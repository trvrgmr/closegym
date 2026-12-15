import { todayISO } from './format.js'
import { workSetsDone, workoutVolume } from './history.js'
import {
  MEAL_TYPES,
  dayTotals,
  dietConsistencyScore,
  formatEntryServing,
  nutritionDay,
  nutritionGoalsOf,
  nutritionHistoryWindow,
  shiftISO,
  waterOfDay,
  wellnessOfDay,
} from './nutrition.js'

export const STORAGE_KEY = 'gym_nutr_ai_v1'

export const AI_PROVIDERS = Object.freeze([
  {
    id: 'gemini',
    label: 'Google Gemini',
    defaultModel: 'gemini-2.5-flash',
    keyPlaceholder: 'AIza...',
    keyRequired: true,
    needsBaseUrl: false,
    hint: 'Free tier available at aistudio.google.com',
  },
  {
    id: 'openai',
    label: 'OpenAI (ChatGPT)',
    defaultModel: 'gpt-4o-mini',
    keyPlaceholder: 'sk-...',
    keyRequired: true,
    needsBaseUrl: false,
    hint: 'platform.openai.com',
  },
  {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    defaultModel: 'claude-sonnet-4-5',
    keyPlaceholder: 'sk-ant-...',
    keyRequired: true,
    needsBaseUrl: false,
    hint: 'console.anthropic.com',
  },
  {
    id: 'compatible',
    label: 'OpenRouter / Ollama',
    defaultModel: 'openai/gpt-4o-mini',
    keyPlaceholder: 'sk-or-... (optional for Ollama)',
    keyRequired: false,
    needsBaseUrl: true,
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    hint: 'OpenRouter, Ollama, LM Studio, DeepSeek, Groq',
  },
])

const round1 = n => Math.round(n * 10) / 10
const round2 = n => Math.round(n * 100) / 100

export function providerMeta(id) {
  return AI_PROVIDERS.find(p => p.id === id) || AI_PROVIDERS[0]
}

/** Normalizes a BYOK AI provider configuration object. */
export function normalizeAiConfig(raw) {
  const meta = providerMeta(raw?.provider)
  const apiKey = typeof raw?.apiKey === 'string' ? raw.apiKey.trim() : ''
  const model = typeof raw?.model === 'string' && raw.model.trim() ? raw.model.trim() : meta.defaultModel
  const baseUrlRaw = typeof raw?.baseUrl === 'string' ? raw.baseUrl.trim() : ''
  const baseUrl = meta.needsBaseUrl ? (baseUrlRaw || meta.defaultBaseUrl || '') : ''
  return {
    provider: meta.id,
    apiKey,
    model,
    baseUrl,
  }
}

/** Reads BYOK AI settings from browser localStorage (never stored on server). */
export function loadNutritionAiConfig() {
  try {
    if (typeof localStorage === 'undefined') return normalizeAiConfig(null)
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return normalizeAiConfig(null)
    return normalizeAiConfig(JSON.parse(raw))
  } catch {
    return normalizeAiConfig(null)
  }
}

/** Saves BYOK AI settings to browser localStorage and returns the normalized config. */
export function saveNutritionAiConfig(cfg) {
  const clean = normalizeAiConfig(cfg)
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(clean))
    }
  } catch { /* ignore storage quota/private mode errors */ }
  return clean
}

/** Clears saved BYOK AI settings from browser localStorage. */
export function clearNutritionAiConfig() {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY)
  } catch { /* ignore */ }
  return normalizeAiConfig(null)
}

/** Returns true when a BYOK config carries enough credentials to call an endpoint. */
export function hasConfiguredByok(cfg) {
  if (!cfg || typeof cfg !== 'object') return false
  const meta = providerMeta(cfg.provider)
  if (meta.needsBaseUrl) return Boolean(String(cfg.baseUrl || '').trim())
  return Boolean(String(cfg.apiKey || '').trim())
}

function toKg(S, w) {
  const n = Number(w)
  if (!Number.isFinite(n) || n <= 0) return null
  return round1(S?.unit === 'lb' ? n / 2.20462 : n)
}

function avgNums(list, decimals = 1) {
  const vals = list.filter(v => Number.isFinite(v) && v > 0)
  if (!vals.length) return null
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length
  return decimals === 0 ? Math.round(mean) : Math.round(mean * 10) / 10
}

/**
 * Builds a compact holistic health telemetry JSON object for AI interpretation:
 * training, nutrition (macros/water/food variety), bodyweight & target weight,
 * body fat % & measurements, sleep, daily activity/steps, energy, and day notes.
 */
export function buildHealthAiContext(S, activeDate = todayISO()) {
  const dateISO = /^\d{4}-\d{2}-\d{2}$/.test(String(activeDate || '')) ? activeDate : todayISO()
  const unit = S?.unit || 'kg'

  // Bodyweight & goals
  const bwRows = (Array.isArray(S?.bodyweight) ? S.bodyweight : [])
    .filter(b => b && b.d && b.d <= dateISO && Number(b.w) > 0)
    .sort((a, b) => a.d.localeCompare(b.d))
  const latestBw = bwRows.length ? bwRows[bwRows.length - 1] : null
  const latestWeightKg = latestBw ? toKg(S, latestBw.w) : null

  // Body fat % & circumference measurements
  const measRows = (Array.isArray(S?.measurements) ? S.measurements : [])
    .filter(m => m && m.d && m.d <= dateISO)
    .sort((a, b) => a.d.localeCompare(b.d))
  const latestMeas = measRows.length ? measRows[measRows.length - 1] : null
  const bfHistory = measRows
    .filter(m => Number.isFinite(Number(m.bodyFat)))
    .slice(-6)
    .map(m => ({ date: m.d, bodyFatPct: m.bodyFat }))

  const latestMeasurements = latestMeas
    ? {
        date: latestMeas.d,
        ...(latestMeas.bodyFat != null ? { bodyFatPct: latestMeas.bodyFat } : {}),
        ...(latestMeas.waist != null ? { waistCm: latestMeas.waist } : {}),
        ...(latestMeas.chest != null ? { chestCm: latestMeas.chest } : {}),
        ...(latestMeas.neck != null ? { neckCm: latestMeas.neck } : {}),
        ...(latestMeas.hips != null ? { hipsCm: latestMeas.hips } : {}),
        ...(latestMeas.abdomen != null ? { abdomenCm: latestMeas.abdomen } : {}),
        ...(Array.isArray(latestMeas.other) && latestMeas.other.some(o => o && o.value != null)
          ? {
              other: latestMeas.other
                .filter(o => o && o.value != null)
                .map(o => ({ name: o.name, value: o.value, unit: o.unit || null })),
            }
          : {}),
      }
    : null

  // Nutrition (active date + 7-day window)
  const goals = nutritionGoalsOf(S)
  const day = nutritionDay(S, dateISO)
  const tot = dayTotals(day)
  const waterMl = waterOfDay(S, dateISO)
  const meals = {}
  let todayItemCount = 0
  for (const m of MEAL_TYPES) {
    const items = day.meals[m] || []
    todayItemCount += items.length
    meals[m] = items.map(it => ({
      name: it.name,
      serving: formatEntryServing(it) || it.serving || '',
      kcal: it.kcal,
      protein: it.protein,
      carbs: it.carbs,
      fat: it.fat,
    }))
  }
  const win = nutritionHistoryWindow(S, dateISO, 7)
  const loggedDays = win.filter(d => d.logged)
  const consistency = dietConsistencyScore(S, dateISO, 7)
  const avgField = f =>
    loggedDays.length > 0
      ? round1(loggedDays.reduce((s, d) => s + (Number(d[f]) || 0), 0) / loggedDays.length)
      : 0
  const avgP = avgField('protein')

  // Wellness (sleep, steps, active minutes, energy) + day notes
  const todayWellness = wellnessOfDay(S, dateISO)
  const winWellness = win.map(d => ({
    date: d.date,
    ...wellnessOfDay(S, d.date),
    waterMl: waterOfDay(S, d.date),
  }))
  const loggedWellness = winWellness.filter(
    r =>
      r.sleepHours != null ||
      r.sleepQuality != null ||
      r.steps != null ||
      r.activeMin != null ||
      r.energy != null ||
      r.waterMl > 0
  )
  const formatDayNote = val => {
    if (typeof val === 'string') return val.trim().slice(0, 240)
    if (!val || typeof val !== 'object') return ''
    const tag = typeof val.tag === 'string' && val.tag.trim() ? `[${val.tag.trim()}]` : ''
    const txt = typeof val.text === 'string' ? val.text.trim() : ''
    return [tag, txt].filter(Boolean).join(' ').slice(0, 240)
  }

  const recentNotes = Object.entries(S?.dayNotes && typeof S.dayNotes === 'object' ? S.dayNotes : {})
    .filter(([d]) => d <= dateISO)
    .map(([date, val]) => ({ date, text: formatDayNote(val) }))
    .filter(x => x.text)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 7)

  // Training (workouts & routines)
  const wStart7 = shiftISO(dateISO, -6)
  const wStart30 = shiftISO(dateISO, -29)
  const workouts = (Array.isArray(S?.workouts) ? S.workouts : [])
    .filter(w => w && w.d && w.d <= dateISO)
    .sort((a, b) => (b.d || '').localeCompare(a.d || ''))
  const recentWorkouts = workouts.slice(0, 10).map(w => ({
    date: w.d,
    name: w.name || null,
    setsDone: workSetsDone(w),
    volume: Math.round(Number(workoutVolume(w)) || 0),
    durationMin: w.end && w.start ? Math.max(1, Math.round((w.end - w.start) / 60000)) : null,
    prs: Array.isArray(w.prs) ? w.prs.length : 0,
    avgHr: w.hr?.avg ?? null,
  }))

  const hasNutrition = todayItemCount > 0 || loggedDays.length > 0 || waterMl > 0
  const hasWeight = latestBw != null || Number(S?.targetW) > 0
  const hasBodyFat = latestMeas?.bodyFat != null || bfHistory.length > 0
  const hasSleep = todayWellness.sleepHours != null || loggedWellness.some(r => r.sleepHours != null)
  const hasActivity =
    todayWellness.steps != null ||
    todayWellness.activeMin != null ||
    loggedWellness.some(r => r.steps != null || r.activeMin != null)
  const hasTraining = workouts.length > 0

  return {
    activeDate: dateISO,
    unit,
    body: {
      latestWeight: latestBw?.w ?? null,
      latestWeightKg,
      latestWeightDate: latestBw?.d ?? null,
      targetWeight: S?.targetW ?? null,
      rateGoal: S?.rateGoal ?? null,
      recentWeights: bwRows.slice(-14).map(b => ({ date: b.d, weight: b.w })),
      latestBodyFatPct: latestMeas?.bodyFat ?? null,
      latestMeasurements,
      bodyFatHistory: bfHistory,
    },
    nutrition: {
      goals,
      today: {
        totals: tot,
        remaining: {
          kcal: Math.max(0, goals.kcal - tot.kcal),
          protein: Math.max(0, round1(goals.protein - tot.protein)),
          carbs: Math.max(0, round1(goals.carbs - tot.carbs)),
          fat: Math.max(0, round1(goals.fat - tot.fat)),
        },
        overTarget: {
          kcal: Math.max(0, tot.kcal - goals.kcal),
          protein: Math.max(0, round1(tot.protein - goals.protein)),
          carbs: Math.max(0, round1(tot.carbs - goals.carbs)),
          fat: Math.max(0, round1(tot.fat - goals.fat)),
        },
        waterMl,
        meals,
      },
      last7Days: {
        loggedDays: loggedDays.length,
        consistencyScore: consistency.score,
        consistencyTier: consistency.tier,
        averages: {
          kcal: Math.round(avgField('kcal')),
          protein: avgP,
          carbs: avgField('carbs'),
          fat: avgField('fat'),
          proteinGPerKg: latestWeightKg && avgP > 0 ? round2(avgP / latestWeightKg) : null,
        },
        history: win.map(d => ({
          date: d.date,
          logged: d.logged,
          kcal: d.kcal,
          protein: d.protein,
          carbs: d.carbs,
          fat: d.fat,
          waterMl: waterOfDay(S, d.date),
        })),
      },
    },
    wellness: {
      today: todayWellness,
      last7DaysAverages: {
        sleepHours: avgNums(winWellness.map(r => r.sleepHours), 1),
        sleepQuality: avgNums(winWellness.map(r => r.sleepQuality), 1),
        steps: avgNums(winWellness.map(r => r.steps), 0),
        activeMin: avgNums(winWellness.map(r => r.activeMin), 0),
        energy: avgNums(winWellness.map(r => r.energy), 1),
        waterMl: avgNums(winWellness.map(r => r.waterMl), 0),
      },
      history: loggedWellness,
      recentNotes,
    },
    training: {
      sessionsLast7Days: workouts.filter(w => w.d >= wStart7).length,
      sessionsLast30Days: workouts.filter(w => w.d >= wStart30).length,
      recentWorkouts,
      routines: (Array.isArray(S?.routines) ? S.routines : []).slice(0, 10).map(r => r.name).filter(Boolean),
    },
    coverage: {
      training: hasTraining,
      nutrition: hasNutrition,
      weight: hasWeight,
      bodyFat: hasBodyFat,
      sleep: hasSleep,
      activity: hasActivity,
    },
  }
}

export const buildNutritionAiContext = buildHealthAiContext

/** Fetches available model IDs from the backend BYOK proxy for the selected provider. */
export async function fetchAiModels({ provider, apiKey, baseUrl, signal } = {}) {
  try {
    const res = await fetch('/api/nutrition/ai-models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, apiKey, baseUrl }),
      signal: signal || AbortSignal.timeout(16000),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data?.ok) {
      return { ok: false, models: [], error: data?.error || `HTTP ${res.status}` }
    }
    return { ok: true, models: Array.isArray(data.models) ? data.models : [] }
  } catch (e) {
    return { ok: false, models: [], error: e?.message || 'Failed to fetch models' }
  }
}

/** Sends the holistic health context + user question to `/api/nutrition/ai-analyze`. */
export async function analyzeHealthWithAi({
  S,
  activeDate,
  question,
  lang = 'tr',
  config,
  signal,
} = {}) {
  const q = String(question || '').trim()
  if (!q) return { ok: false, error: 'Question is required' }

  const cfg = normalizeAiConfig(config || loadNutritionAiConfig())
  const context = buildHealthAiContext(S, activeDate)
  const payload = {
    question: q,
    context,
    lang: lang === 'en' ? 'en' : 'tr',
    ...(hasConfiguredByok(cfg)
      ? {
          provider: cfg.provider,
          apiKey: cfg.apiKey,
          model: cfg.model,
          baseUrl: cfg.baseUrl,
        }
      : {}),
  }

  try {
    const res = await fetch('/api/nutrition/ai-analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: signal || AbortSignal.timeout(35000),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        error: data?.error || `HTTP ${res.status}`,
      }
    }
    return {
      ok: true,
      summary: data.summary || '',
      analysis: data.analysis || '',
      sections: Array.isArray(data.sections) ? data.sections : [],
      tips: Array.isArray(data.tips) ? data.tips : [],
      provider: data.provider || cfg.provider,
      model: data.model || cfg.model,
    }
  } catch (e) {
    return { ok: false, error: e?.message || 'Network error' }
  }
}

export const analyzeNutritionWithAi = analyzeHealthWithAi
