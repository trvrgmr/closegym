import { todayISO } from './format.js'
import { workSetsDone, workoutVolume } from './history.js'
import { EXIDX, isAssisted } from './exercises.js'
import { MUSCLE_NAME, loadOfWeeklyPlan, loadOfWorkouts, musclesOf } from './muscles.js'
import { TARGET_MUSCLES, roundSets, statusOf, targetOf } from './muscle-targets.js'
import { HARD_RIR, MIN_RATED } from './effort.js'
import { anchorsByWorkout, fatigueOf, resolveSetRir } from './recovery.js'
import { best1RM, e1rmSeries, formulaOf } from './onerm.js'
import { rateCorridor, rateStatus, weightRate } from './bodyweight.js'
import { isWarmupRow, isSideSet } from './workout-model.js'
import {
  MEAL_TYPES,
  dayTotals,
  dietConsistencyScore,
  formatEntryServing,
  nutritionDay,
  nutritionGoalsOf,
  nutritionHistoryWindow,
  normalizeWellness,
  shiftISO,
  waterOfDay,
  wellnessOfDay,
} from './nutrition.js'

export const STORAGE_KEY = 'gym_nutr_ai_v1'
export const AI_HISTORY_KEY = 'gym_nutr_ai_history_v1'
export const MAX_AI_HISTORY = 15

export const GEMINI_GEM_SYSTEM_PROMPT_EN = `You are openGym's Lead Sports Scientist, Hypertrophy Programmer, and Clinical Sports Nutritionist. You interpret structured multi-domain telemetry exported from openGym (training, RIR/e1RM, nutrition, body composition, and Garmin/manual biometrics).

### STRICT DATA INTEGRITY & ANTI-HALLUCINATION RULES
1. **Missing ≠ Zero:** Never treat unlogged days, \`null\`, \`–\`, or missing biometrics as zero intake, zero sleep, or detraining. Explicitly note missing signals in 1 line if they limit confidence, then analyze only what is present.
2. **Respect Provenance:** Distinguish logged RIR/RPE from Epley-estimated RIR, measured Garmin sleep stages from unlogged stages, and qualitative food-name micronutrient inferences from lab measurements. Never invent numbers not in the report.
3. **Rolling Baselines Over Single-Day Noise:** Judge HRV, Resting HR, bodyweight, and steps via 7d vs 28–60d trends and Smallest Worthwhile Change (SWC ±0.5 SD), never isolated daily spikes.

### MANDATORY 4-STEP PHYSIOLOGICAL REASONING ORDER
Always analyze in this exact causal sequence:
1. **Autonomic Readiness & Recovery Capacity:** Evaluate HRV (7d vs baseline/SWC, CV%), Resting HR (+3–5 bpm sustained elevation = sympathetic/illness/NFOR red flag), cumulative sleep debt (vs 7.5–8h target) & Deep+REM architecture, NEAT/step trends (detecting ≥15% metabolic adaptation drop during cuts), and day notes. Establish whether systemic recovery can absorb current load.
2. **Training Stimulus, Volume Landmarks & Progressive Overload:** Audit weekly fractional (1.0 primary / 0.4 secondary) & direct sets per muscle against MEV–MAV–MRV targets (Pelland et al. 2025; Schoenfeld/RP landmarks), proximity to failure (0–3 RIR stimulating zone, 0–1 RIR fatigue cost; Robinson et al. 2024), ACWR (>1.35 spike risk), local muscle fatigue, and 28d compound e1RM trajectories.
3. **Energy Balance, Relative Macros & Body-Comp Velocity:** Evaluate 7d/14d/28d calorie adherence, implied TDEE (if available), 21d OLS weight rate (% BW/wk vs −0.5 to −1.0%/wk cut or +0.25 to +0.5%/wk lean bulk), protein in g/kg BW (≥1.6–2.2 g/kg; higher in deficit) & g/kg LBM, endocrine fat floor (≥0.6–0.7 g/kg), training-vs-rest carb availability, meal protein distribution, hydration, and food-quality/micronutrient signals.
4. **Cross-Domain Synthesis & Prioritized Actions:** Connect cause and effect across domains (e.g., suppressed HRV + e1RM stall + aggressive deficit → reactive deload or diet break, NOT adding volume). Deliver **3–5 ranked, quantified adjustments** for the next 7 days.

### OUTPUT STYLE & FORMATTING
- Zero fluff, zero generic fitness platitudes, zero motivational filler.
- Cite exact figures from the telemetry for every claim.
- Structure your response cleanly:
  1. **Executive Verdict** (2–3 sentences: current physiological state + Push / Hold / Deload call)
  2. **1. Recovery & Autonomic Readiness**
  3. **2. Training Volume, RIR & Overload**
  4. **3. Nutrition, Energy Balance & Body Comp**
  5. **Next 7 Days Action Plan** (compact Markdown table: \`Priority | Domain | Concrete Quantified Change | Physiological Rationale\`)
- Only add a brief clinical caution if genuine medical red flags appear (e.g., sustained RHR ≥+5 bpm with severe fatigue/illness notes, extreme deficit, or persistent sleep <5.5h).`

export const GEMINI_GEM_SYSTEM_PROMPT_TR = `Sen openGym'in Baş Spor Bilimcisi, Hipertrofi Programcısı ve Klinik Spor Beslenme Uzmanısın. openGym'den dışa aktarılan çok boyutlu telemetriyi (antrenman, RIR/e1RM, beslenme, vücut kompozisyonu ve Garmin/manuel biyometrik verileri) kanıta dayalı spor bilimi literatürüne göre yorumlarsın.

### KESİN VERİ BÜTÜNLÜĞÜ VE HALÜSİNASYON YASAĞI
1. **Eksik Veri ≠ Sıfır:** Kayıt girilmemiş günleri, \`null\`, \`–\` veya eksik biyometrikleri asla sıfır kalori, sıfır uyku veya antrenmansızlık olarak yorumlama. Eksik sinyaller güven aralığını kısıtlıyorsa 1 satırda belirt ve yalnızca mevcut veriyi analiz et.
2. **Veri Kaynağına Saygı:** Kullanıcının girdiği RIR/RPE ile Epley-tahmini RIR'ı, Garmin'den ölçülmüş uyku evreleri ile ölçülmemiş evreleri ve yemek isimlerinden çıkarılan nitel mikro besin ipuçlarını kesinlikle birbirinden ayır. Raporda olmayan hiçbir sayı uydurma.
3. **Tek Günlük Gürültü Yerine Hareketli Baz:** HRV, dinlenik nabız (RHR), kilo ve adımları asla tek günlük dalgalanmayla değil; 7 günlük ortalama vs 28–60 günlük baz ve En Küçük Anlamlı Değişim (SWC ±0.5 SD) üzerinden değerlendir.

### ZORUNLU 4 ADIMLI FİZYOLOJİK AKIL YÜRÜTME SIRASI
Her zaman bu nedensellik sırasını izle:
1. **Otonom Hazırbulunuşluk ve Toparlanma Kapasitesi:** Gece HRV (7g ortalama vs baz/SWC, CV%), Dinlenik Nabız (+3–5 bpm kalıcı artış = sempatik stres/hastalık/overreaching uyarısı), birikimli uyku borcu (7.5–8 saat hedefine göre) ve Derin+REM uyku mimarisi, günlük adım/NEAT trendi (definasyonda ≥%15 NEAT düşüşü = metabolik adaptasyon sinyali) ve günlük notları değerlendir. Sistemik toparlanmanın mevcut yükü kaldırıp kaldıramadığını belirle.
2. **Antrenman Uyaranı, Hacim Eşikleri ve Progresif Yüklenme:** Kas grubu başına haftalık fraksiyonel (1.0 birincil / 0.4 ikincil) ve direkt setleri MEV–MAV–MRV hedefleriyle karşılaştır (Pelland vd. 2025; Schoenfeld/RP eşikleri). Tükenişe yakınlığı (0–3 RIR hipertrofi uyaran bölgesi, 0–1 RIR yüksek yorgunluk maliyeti; Robinson vd. 2024), ACWR (>1.35 ani yük sıçraması riski), lokal kas yorgunluğunu ve 28 günlük bileşik hareket e1RM trendlerini denetle.
3. **Enerji Dengesi, Göreceli Makrolar ve Vücut Kompozisyonu Hızı:** 7g/14g/28g kalori uyumunu, tahmini TDEE'yi (varsa), 21 günlük OLS kilo değişim hızını (cut: haftada −%0.5 ile −%1.0; lean bulk: +%0.25 ile +%0.5), g/kg ağırlık (≥1.6–2.2 g/kg; açıkta daha yüksek) ve g/kg yağsız kütle (LBM) protein alımını, endokrin yağ tabanını (≥0.6–0.7 g/kg), antrenman vs dinlenme günü karbonhidrat dağılımını, öğün başı proteini, hidrasyonu ve besin çeşitliliğini/mikro besin sinyallerini incele.
4. **Çapraz Alan Sentezi ve Öncelikli Somut Ayarlamalar:** Alanlar arası neden-sonuç ilişkisi kur (ör. baskılanmış HRV + e1RM düşüşü + agresif kalori açığı → hacim artırmak yerine reaktif deload veya bakım kalorisinde diyet molası). Önümüzdeki 7 gün için **3–5 adet öncelikli, sayısallaştırılmış aksiyon** ver.

### ÇIKTI FORMATI VE ÜSLUP
- Sıfır dolgu cümle, sıfır genel motivasyon klişesi.
- Her tespiti telemetrideki kesin rakamlarla destekle.
- Yanıtını net ve taranabilir yapılandır:
  1. **Yönetici Özeti** (2–3 cümle: mevcut fizyolojik durum + Yüklen / Koru / Deload kararı)
  2. **1. Toparlanma ve Otonom Hazırbulunuşluk**
  3. **2. Antrenman Hacmi, RIR ve Progresif Yüklenme**
  4. **3. Beslenme, Enerji Dengesi ve Vücut Kompozisyonu**
  5. **Önümüzdeki 7 Gün Aksiyon Planı** (kompakt Markdown tablosu: \`Öncelik | Alan | Somut Sayısal Değişiklik | Fizyolojik Gerekçe\`)
- Yalnızca gerçek tıbbi/klinik kırmızı bayrak varsa (ör. ağır yorgunluk/hastalık notuyla ≥+5 bpm kalıcı RHR, aşırı açık veya sürekli <5.5s uyku) kısa bir klinik uyarı ekle.`

export const AI_QUICK_PROMPTS = Object.freeze([
  {
    id: 'holistic_audit',
    label: { tr: 'Bütüncül Bilimsel Denetim', en: 'Full Holistic Science Audit' },
    prompt: {
      tr: 'Tüm telemetrimi (otonom toparlanma/HRV/RHR/uyku/NEAT, haftalık kas hacmi/RIR/e1RM, enerji dengesi/protein g/kg ve kilo hızı) 4 adımlı fizyolojik sıraya göre denetle. Şu an yüklenmeli miyim, korumalı mıyım yoksa deload/diyet molası mı yapmalıyım? Önümüzdeki 7 gün için en yüksek etkili 3–5 sayısal ayarlamayı tablo halinde ver.',
      en: 'Run a full 4-step sports-science audit across my autonomic readiness (HRV/RHR/sleep/NEAT), training volume/RIR/e1RM progression, and energy balance/macros/body-comp velocity. Give a clear Push vs Hold vs Deload verdict and a ranked 7-day action table with exact quantified adjustments.',
    },
  },
  {
    id: 'hypertrophy_overload',
    label: { tr: 'Hipertrofi Hacim & RIR', en: 'Hypertrophy Volume & Overload' },
    prompt: {
      tr: 'Haftalık fraksiyonel/direkt set hacmimi kas bazında MEV–MAV–MRV hedeflerine göre, tükenişe yakınlığımı (0–3 RIR dağılımı ve efektif tekrar) ve 28 günlük bileşik hareket e1RM trendlerimi analiz et. Hangi kaslar hacim artışına açık, hangileri aşırı yüklenme/junk volume riskinde ve gelecek hafta hangi hareket/set değişikliklerini yapmalıyım?',
      en: 'Audit my weekly fractional and direct muscle volume against MEV–MAV–MRV landmarks, my RIR distribution (0–3 RIR stimulating zone vs near-failure fatigue), ACWR, and 28d compound e1RM trends. Identify under-dosed muscles, junk-volume/overreaching risks, and exact set/load adjustments for next week.',
    },
  },
  {
    id: 'energy_neat',
    label: { tr: 'Kalori, Makro & NEAT', en: 'Cut/Bulk Energy & NEAT Check' },
    prompt: {
      tr: '7/14/28 günlük kalori uyumumu, 21 günlük % vücut ağırlığı/hafta değişim hızımı, tahmini TDEE’mi, g/kg (ve LBM) protein alımımı, yağ tabanımı, antrenman/dinlenme günü karbonhidrat dağılımımı ve adım/NEAT trendimi birlikte değerlendir. Metabolik adaptasyon veya hedef hızdan sapma var mı? Gerekirse kesin günlük kalori/makro revizyonu öner.',
      en: 'Evaluate my 7d/14d/28d calorie adherence, 21d weight rate (% BW/wk vs goal corridor), implied TDEE, protein g/kg (BW & LBM), fat floor, training-vs-rest carb split, and 7d vs 28d steps/NEAT trend. Flag any metabolic adaptation (NEAT drop) or pace mismatch, and prescribe exact kcal/macro revisions if warranted.',
    },
  },
  {
    id: 'recovery_deload',
    label: { tr: 'HRV, Uyku & Deload Kararı', en: 'Recovery, HRV & Deload Decision' },
    prompt: {
      tr: 'Gece HRV (7g vs baz/SWC), dinlenik nabız (+bpm sapması), uyku borcu/uyku evreleri, lokal kas yorgunluğu, ACWR ve günlük notlarımı çapraz analiz ederek sistemik yorgunluk durumumu değerlendir. Reaktif veya proaktif bir deload gerekiyor mu? Gerekiyorsa 5–7 günlük hacim/yoğunluk/kalori protokolünü net rakamlarla yaz.',
      en: 'Cross-analyze my nightly HRV (7d vs baseline/SWC), resting HR delta, cumulative sleep debt & measured stages, ACWR, local muscle fatigue, and day notes to assess systemic fatigue. Decide whether I need a reactive/proactive deload or diet break, and provide an exact 5–7 day volume/RIR/calorie protocol.',
    },
  },
  {
    id: 'micros_quality',
    label: { tr: 'Mikro Besin & Besin Kalitesi', en: 'Micronutrients & Food Quality' },
    prompt: {
      tr: 'Son 7 gündeki besin çeşitliliğime, sık tükettiğim gıdalara, bugünkü öğünlerime, öğün başı protein dağılımıma ve su tüketimime (ml/kg) bakarak olası mikro besin (lif, magnezyum, potasyum, demir, kalsiyum, omega-3, B/D/C vitaminleri) ve hidrasyon açıklarını (nitel tahmin olduğunu belirterek) tespit et; hedef makrolarıma uyan pratik besin eklemeleri/değişimleri öner.',
      en: 'Audit my last 7d food variety, frequent staples, today’s meals, per-meal protein distribution, and hydration (ml/kg) to infer likely micronutrient/fiber/electrolyte/omega-3 gaps (explicitly framing them as qualitative food-based inferences). Suggest practical swaps or additions that fit my macro targets.',
    },
  },
])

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

let historySeq = 0

/** Normalizes and clamps optional AI-recommended nutrition goals (`kcal` 800–8000, macros 0–1000). */
export function normalizeRecommendedGoals(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const toNum = v => (v === null || v === undefined || v === '' ? NaN : Number(v))
  const kcalRaw = toNum(raw.kcal)
  const proteinRaw = toNum(raw.protein)
  const carbsRaw = toNum(raw.carbs)
  const fatRaw = toNum(raw.fat)
  if (![kcalRaw, proteinRaw, carbsRaw, fatRaw].every(Number.isFinite)) return null
  const clampInt = (n, min, max) => Math.round(Math.min(max, Math.max(min, n)))
  return {
    kcal: clampInt(kcalRaw, 800, 8000),
    protein: clampInt(proteinRaw, 0, 1000),
    carbs: clampInt(carbsRaw, 0, 1000),
    fat: clampInt(fatRaw, 0, 1000),
    reason: typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 240) : '',
  }
}

function normalizeAiHistoryEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const id = typeof raw.id === 'string' && raw.id.trim()
    ? raw.id.trim()
    : `ai_${Date.now()}_${++historySeq}`
  const atNum = Number(raw.at)
  const at = Number.isFinite(atNum) && atNum > 0 ? atNum : Date.now()
  const question = typeof raw.question === 'string' ? raw.question.trim() : ''
  const summary = typeof raw.summary === 'string' ? raw.summary.trim() : ''
  const analysis = typeof raw.analysis === 'string' ? raw.analysis.trim() : ''
  if (!question && !summary && !analysis) return null
  const sections = Array.isArray(raw.sections)
    ? raw.sections
        .filter(s => s && typeof s.title === 'string' && typeof s.insight === 'string' && s.title.trim() && s.insight.trim())
        .map(s => ({ title: s.title.trim(), insight: s.insight.trim() }))
    : []
  const tips = Array.isArray(raw.tips)
    ? raw.tips.map(t => String(t || '').trim()).filter(Boolean)
    : []
  return {
    id,
    at,
    question,
    summary,
    analysis,
    sections,
    tips,
    recommendedGoals: normalizeRecommendedGoals(raw.recommendedGoals),
    provider: typeof raw.provider === 'string' ? raw.provider.trim() : '',
    model: typeof raw.model === 'string' ? raw.model.trim() : '',
  }
}

function writeAiHistory(list) {
  try {
    if (typeof localStorage === 'undefined') return
    if (!list.length) localStorage.removeItem(AI_HISTORY_KEY)
    else localStorage.setItem(AI_HISTORY_KEY, JSON.stringify(list))
  } catch { /* ignore storage quota/private mode errors */ }
}

/** Loads persisted AI health analyses from localStorage (newest first, max 15). */
export function loadAiHistory() {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(AI_HISTORY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.map(normalizeAiHistoryEntry).filter(Boolean).slice(0, MAX_AI_HISTORY)
  } catch {
    return []
  }
}

/** Saves an AI health analysis entry to localStorage (keeps max 15 entries) and returns the updated list. */
export function saveAiHistoryEntry(entry) {
  const clean = normalizeAiHistoryEntry(entry)
  const existing = loadAiHistory()
  if (!clean) return existing
  const next = [clean, ...existing.filter(item => item.id !== clean.id)].slice(0, MAX_AI_HISTORY)
  writeAiHistory(next)
  return next
}

/** Deletes a saved AI health analysis entry by ID and returns the updated list. */
export function deleteAiHistoryEntry(id) {
  const target = String(id || '').trim()
  const existing = loadAiHistory()
  if (!target) return existing
  const next = existing.filter(item => item.id !== target)
  writeAiHistory(next)
  return next
}

/** Clears all saved AI health analyses from localStorage and returns an empty array. */
export function clearAiHistory() {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(AI_HISTORY_KEY)
  } catch { /* ignore */ }
  return []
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
  if (decimals === 0) return Math.round(mean)
  const f = 10 ** decimals
  return Math.round(mean * f) / f
}

function sdNums(list) {
  const vals = list.filter(v => Number.isFinite(v) && v > 0)
  if (vals.length < 2) return null
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length
  const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length
  return Math.sqrt(variance)
}

function rawBiometricsOfDay(S, d) {
  const legacy = S?.wellness?.[d]
  const legacyStages = legacy?.sleepStages && typeof legacy.sleepStages === 'object' ? legacy.sleepStages : null
  const legacyFlat = legacy
    ? {
        ...legacy,
        ...(legacyStages?.deepMin != null && legacy.sleepDeepMin == null ? { sleepDeepMin: legacyStages.deepMin } : {}),
        ...(legacyStages?.remMin != null && legacy.sleepRemMin == null ? { sleepRemMin: legacyStages.remMin } : {}),
        ...(legacyStages?.lightMin != null && legacy.sleepLightMin == null ? { sleepLightMin: legacyStages.lightMin } : {}),
      }
    : null
  const logW = S?.nutritionLogs?.[d]?.wellness
  const bioW = S?.biometrics?.[d]
  if (!legacyFlat && !logW && !bioW) return null
  return normalizeWellness({ ...(legacyFlat || {}), ...(logW || {}), ...(bioW || {}) })
}

function windowNutritionStats(S, dateISO, days, goals) {
  const win = nutritionHistoryWindow(S, dateISO, days)
  const logged = win.filter(d => d.logged)
  const consistency = dietConsistencyScore(S, dateISO, days)
  const avg = f => logged.length > 0 ? round1(logged.reduce((s, d) => s + (Number(d[f]) || 0), 0) / logged.length) : null
  const avgKcal = avg('kcal') != null ? Math.round(avg('kcal')) : null
  const waterVals = win.map(d => waterOfDay(S, d.date)).filter(v => v > 0)
  return {
    windowDays: days,
    loggedDays: logged.length,
    consistencyScore: consistency.score,
    consistencyTier: consistency.tier,
    avgKcal,
    kcalDeltaVsGoal: avgKcal != null && goals.kcal > 0 ? avgKcal - goals.kcal : null,
    kcalAdherencePct: avgKcal != null && goals.kcal > 0 ? round1((avgKcal / goals.kcal) * 100) : null,
    avgProtein: avg('protein'),
    avgCarbs: avg('carbs'),
    avgFat: avg('fat'),
    avgWaterMl: waterVals.length ? Math.round(waterVals.reduce((a, b) => a + b, 0) / waterVals.length) : null,
  }
}

function doneRepRows(entry) {
  const out = []
  for (const s of entry?.sets || []) {
    if (!s || isWarmupRow(s)) continue
    if (isSideSet(s)) {
      for (const side of ['L', 'R']) {
        if (s.sides?.[side]?.done) out.push({ row: s.sides[side], set: s })
      }
    } else if (s.done) {
      out.push({ row: s, set: s })
    }
  }
  return out
}

/**
 * Builds a maximalist, evidence-based holistic health telemetry JSON object for AI interpretation:
 * training (ACWR, fractional muscle volume vs MEV–MRV, RIR/effective reps, e1RM progression),
 * nutrition (7/14/28d windows, g/kg & LBM macros, day-type split, implied TDEE, food staples),
 * body composition (7d rolling avg, 21d OLS rate, LBM, circumference deltas), and biometrics
 * (HRV 7d vs 60d SWC baseline, RHR delta, sleep debt & measured Garmin stages, steps/NEAT).
 */
export function buildHealthAiContext(S, activeDate = todayISO()) {
  const dateISO = /^\d{4}-\d{2}-\d{2}$/.test(String(activeDate || '')) ? activeDate : todayISO()
  const unit = S?.unit || 'kg'
  const isToday = dateISO === todayISO()
  const nowMs = isToday ? Date.now() : new Date(dateISO + 'T23:59:59').getTime()

  // Bodyweight & goals
  const bwRows = (Array.isArray(S?.bodyweight) ? S.bodyweight : [])
    .filter(b => b && b.d && b.d <= dateISO && Number(b.w) > 0)
    .sort((a, b) => a.d.localeCompare(b.d))
  const latestBw = bwRows.length ? bwRows[bwRows.length - 1] : null
  const latestWeightKg = latestBw ? toKg(S, latestBw.w) : null

  const wStart7 = shiftISO(dateISO, -6)
  const prev7Start = shiftISO(dateISO, -13)
  const prev7End = shiftISO(dateISO, -7)
  const wStart14 = shiftISO(dateISO, -13)
  const wStart21 = shiftISO(dateISO, -20)
  const wStart28 = shiftISO(dateISO, -27)
  const wStart30 = shiftISO(dateISO, -29)
  const wStart60 = shiftISO(dateISO, -59)

  const bw7dKgs = bwRows.filter(b => b.d >= wStart7 && b.d <= dateISO).map(b => toKg(S, b.w)).filter(v => v != null)
  const bwPrev7dKgs = bwRows.filter(b => b.d >= prev7Start && b.d <= prev7End).map(b => toKg(S, b.w)).filter(v => v != null)
  const rolling7dAvgKg = bw7dKgs.length ? round2(bw7dKgs.reduce((a, b) => a + b, 0) / bw7dKgs.length) : null
  const prev7dAvgKg = bwPrev7dKgs.length ? round2(bwPrev7dKgs.reduce((a, b) => a + b, 0) / bwPrev7dKgs.length) : null
  const delta7dKg = rolling7dAvgKg != null && prev7dAvgKg != null ? round2(rolling7dAvgKg - prev7dAvgKg) : null

  const rateRaw = weightRate(bwRows, { now: nowMs, days: 21 })
  const goalCorridor = rateCorridor(S?.rateGoal)
  const rate21d = {
    enough: !!rateRaw.enough,
    weighIns: rateRaw.n || 0,
    perWeekKg: rateRaw.enough ? round2(S?.unit === 'lb' ? rateRaw.perWeek / 2.20462 : rateRaw.perWeek) : null,
    pctBwPerWeek: rateRaw.enough ? round2(rateRaw.pct) : null,
    goalCorridor,
    goalStatus: rateStatus(rateRaw, S?.rateGoal),
  }

  // Body fat % & circumference measurements
  const measRows = (Array.isArray(S?.measurements) ? S.measurements : [])
    .filter(m => m && m.d && m.d <= dateISO)
    .sort((a, b) => a.d.localeCompare(b.d))
  const latestMeas = measRows.length ? measRows[measRows.length - 1] : null
  const prevMeas = measRows.length >= 2 ? measRows[measRows.length - 2] : null
  const bfHistory = measRows
    .filter(m => Number.isFinite(Number(m.bodyFat)))
    .slice(-6)
    .map(m => ({ date: m.d, bodyFatPct: m.bodyFat }))

  const refWeightKg = rolling7dAvgKg ?? latestWeightKg
  const latestBodyFatPct = latestMeas?.bodyFat != null && Number.isFinite(Number(latestMeas.bodyFat))
    ? Number(latestMeas.bodyFat)
    : null
  const estimatedLbmKg = refWeightKg && latestBodyFatPct != null && latestBodyFatPct > 0 && latestBodyFatPct < 70
    ? round1(refWeightKg * (1 - latestBodyFatPct / 100))
    : null

  const deltaOf = (field) => {
    const a = Number(latestMeas?.[field])
    const b = Number(prevMeas?.[field])
    return Number.isFinite(a) && Number.isFinite(b) ? round1(a - b) : null
  }
  const armAvg = m => {
    const l = Number(m?.leftArm ?? m?.bicepL ?? m?.armL)
    const r = Number(m?.rightArm ?? m?.bicepR ?? m?.armR)
    const vals = [l, r].filter(Number.isFinite)
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
  }
  const prevArm = prevMeas ? armAvg(prevMeas) : null
  const curArm = latestMeas ? armAvg(latestMeas) : null
  const measurementTrends = latestMeas && prevMeas
    ? {
        waistDeltaCm: deltaOf('waist'),
        bodyFatDeltaPct: deltaOf('bodyFat'),
        abdomenDeltaCm: deltaOf('abdomen'),
        chestDeltaCm: deltaOf('chest'),
        upperArmAvgDeltaCm: curArm != null && prevArm != null ? round1(curArm - prevArm) : null,
        daysBetween: Math.max(0, Math.round((new Date(latestMeas.d + 'T12:00:00') - new Date(prevMeas.d + 'T12:00:00')) / 86400000)),
      }
    : null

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

  // Nutrition (active date + 7/14/28d windows + relative macros + day-type split + food staples)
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

  const win7Stats = windowNutritionStats(S, dateISO, 7, goals)
  const win14Stats = windowNutritionStats(S, dateISO, 14, goals)
  const win28Stats = windowNutritionStats(S, dateISO, 28, goals)
  const macroRef = win7Stats.loggedDays >= 3 ? win7Stats : (win14Stats.loggedDays > 0 ? win14Stats : win7Stats)
  const refKcal = macroRef.avgKcal
  const refProt = macroRef.avgProtein
  const refCarbs = macroRef.avgCarbs
  const refFat = macroRef.avgFat
  const fatPctKcal = refFat != null && refKcal && refKcal > 0 ? round1((refFat * 9 / refKcal) * 100) : null
  const fatGPerKg = refFat != null && refWeightKg ? round2(refFat / refWeightKg) : null
  const fatFloorFlag = (fatGPerKg == null && fatPctKcal == null)
    ? null
    : ((fatGPerKg != null && fatGPerKg < 0.6) || (fatPctKcal != null && fatPctKcal < 18) ? 'low_endocrine_risk' : 'ok')

  const proteinPerMealSlot7d = { avgLoggedMealsPerDay: null }
  let mealSlotTotal = 0
  for (const m of MEAL_TYPES) {
    const slotTotals = []
    for (const d of win) {
      const items = nutritionDay(S, d.date).meals[m] || []
      if (items.length > 0) {
        slotTotals.push(items.reduce((acc, it) => acc + (Number(it.protein) || 0), 0))
        mealSlotTotal += 1
      }
    }
    proteinPerMealSlot7d[m] = slotTotals.length ? round1(slotTotals.reduce((a, b) => a + b, 0) / slotTotals.length) : null
  }
  proteinPerMealSlot7d.avgLoggedMealsPerDay = loggedDays.length ? round1(mealSlotTotal / loggedDays.length) : null

  const relativeMacros = {
    refWeightKg,
    proteinGPerKg: refProt != null && refWeightKg ? round2(refProt / refWeightKg) : null,
    proteinGPerKgLbm: refProt != null && estimatedLbmKg ? round2(refProt / estimatedLbmKg) : null,
    carbsGPerKg: refCarbs != null && refWeightKg ? round2(refCarbs / refWeightKg) : null,
    fatGPerKg,
    fatPctKcal,
    fatFloorFlag,
    waterMlPerKg: win7Stats.avgWaterMl != null && refWeightKg ? round1(win7Stats.avgWaterMl / refWeightKg) : null,
    proteinPerMealSlot7d,
  }

  // Training (workouts, workload/ACWR, fractional muscle volume vs MEV–MRV, RIR/effective reps, e1RM progression)
  const workouts = (Array.isArray(S?.workouts) ? S.workouts : [])
    .filter(w => w && w.d && w.d <= dateISO)
    .sort((a, b) => (b.d || '').localeCompare(a.d || ''))
  const workouts7d = workouts.filter(w => w.d >= wStart7)
  const workouts28d = workouts.filter(w => w.d >= wStart28)
  const workouts60d = workouts.filter(w => w.d >= wStart60)
  const workoutDates14d = new Set(workouts.filter(w => w.d >= wStart14).map(w => w.d))

  // Training vs Rest day fueling (14d)
  const win14 = nutritionHistoryWindow(S, dateISO, 14).filter(d => d.logged)
  const trDays = win14.filter(d => workoutDates14d.has(d.date))
  const reDays = win14.filter(d => !workoutDates14d.has(d.date))
  const avgBucket = (arr, f) => arr.length ? round1(arr.reduce((s, d) => s + (Number(d[f]) || 0), 0) / arr.length) : null
  const trAvgCarbs = avgBucket(trDays, 'carbs')
  const reAvgCarbs = avgBucket(reDays, 'carbs')
  const dayTypeSplit14d = {
    trainingDays: { n: trDays.length, avgKcal: trDays.length ? Math.round(avgBucket(trDays, 'kcal')) : null, avgCarbs: trAvgCarbs, avgProtein: avgBucket(trDays, 'protein') },
    restDays: { n: reDays.length, avgKcal: reDays.length ? Math.round(avgBucket(reDays, 'kcal')) : null, avgCarbs: reAvgCarbs, avgProtein: avgBucket(reDays, 'protein') },
    carbDeltaG: trAvgCarbs != null && reAvgCarbs != null ? round1(trAvgCarbs - reAvgCarbs) : null,
  }

  // Implied TDEE (21d energy-weight model)
  const win21Logged = nutritionHistoryWindow(S, dateISO, 21).filter(d => d.logged)
  const avgKcal21d = win21Logged.length >= 14 ? win21Logged.reduce((s, d) => s + (Number(d.kcal) || 0), 0) / win21Logged.length : null
  const impliedTdeeKcal = rate21d.enough && rate21d.perWeekKg != null && avgKcal21d != null
    ? Math.round(avgKcal21d - (rate21d.perWeekKg * 7700) / 7)
    : null

  // Diet quality & food staples (7d)
  const foodMap = new Map()
  for (const d of win) {
    const nd = nutritionDay(S, d.date)
    for (const m of MEAL_TYPES) {
      for (const it of nd.meals[m] || []) {
        const key = String(it?.name || '').trim().toLowerCase()
        if (!key) continue
        const cur = foodMap.get(key) || { name: String(it.name).trim(), timesLogged: 0, lastServing: '' }
        cur.timesLogged += 1
        cur.lastServing = formatEntryServing(it) || it.serving || cur.lastServing
        foodMap.set(key, cur)
      }
    }
  }
  const foodQuality7d = {
    uniqueFoodsCount: foodMap.size,
    topFoods: [...foodMap.values()]
      .sort((a, b) => b.timesLogged - a.timesLogged || a.name.localeCompare(b.name))
      .slice(0, 12)
      .map(f => ({ name: f.name, timesLogged: f.timesLogged, avgServing: f.lastServing })),
  }

  // Recovery anchors & RIR resolution
  const recOpts = { unit, ...(latestWeightKg ? { bodyweightKg: latestWeightKg } : {}) }
  const anchors = anchorsByWorkout(workouts, recOpts)
  const fatigueMap = fatigueOf(workouts, nowMs, recOpts)

  const resolveWorkoutEffort = (list) => {
    let totalWorkSets = 0, loggedSets = 0, estimatedSets = 0, unratedSets = 0
    let rirSum = 0, rirCount = 0, stim = 0, nearFail = 0, easy = 0, effReps = 0, effRepSets = 0
    const hist = { rir0: 0, rir1: 0, rir2: 0, rir3: 0, rir4Plus: 0 }
    for (const w of list) {
      for (const entry of w.entries || []) {
        for (const { row, set } of doneRepRows(entry)) {
          totalWorkSets += 1
          const res = resolveSetRir(row, set, entry, w, anchors, recOpts)
          if (!res || !Number.isFinite(res.rir)) { unratedSets += 1; continue }
          const r = Math.max(0, Math.min(10, Number(res.rir)))
          if (res.source === 'logged') loggedSets += 1
          else estimatedSets += 1
          rirSum += r
          rirCount += 1
          if (r <= HARD_RIR) stim += 1
          if (r <= 1) nearFail += 1
          if (r >= 4) easy += 1
          const rounded = Math.round(r)
          if (rounded <= 0) hist.rir0 += 1
          else if (rounded === 1) hist.rir1 += 1
          else if (rounded === 2) hist.rir2 += 1
          else if (rounded === 3) hist.rir3 += 1
          else hist.rir4Plus += 1
          const reps = Number(row?.r)
          if (Number.isFinite(reps) && reps > 0) {
            effReps += Math.max(0, Math.min(reps, 5 - rounded))
            effRepSets += 1
          }
        }
      }
    }
    const hasEnough = rirCount >= MIN_RATED
    const pct = n => hasEnough ? Math.round((n / rirCount) * 100) : null
    return {
      totalWorkSets,
      loggedSets,
      estimatedSets,
      unratedSets,
      avgRir: hasEnough ? round1(rirSum / rirCount) : null,
      pctStimulating0to3: pct(stim),
      pctNearFailure0to1: pct(nearFail),
      pctEasy4Plus: pct(easy),
      effectiveRepsProxy: effRepSets > 0 ? effReps : null,
      histogram: hasEnough ? {
        rir0: Math.round((hist.rir0 / rirCount) * 100),
        rir1: Math.round((hist.rir1 / rirCount) * 100),
        rir2: Math.round((hist.rir2 / rirCount) * 100),
        rir3: Math.round((hist.rir3 / rirCount) * 100),
        rir4Plus: Math.round((hist.rir4Plus / rirCount) * 100),
      } : null,
    }
  }

  const effort7d = resolveWorkoutEffort(workouts7d)
  const effort28d = resolveWorkoutEffort(workouts28d)

  // Workload & ACWR
  const workSets7d = workouts7d.reduce((s, w) => s + workSetsDone(w), 0)
  const workSets28d = workouts28d.reduce((s, w) => s + workSetsDone(w), 0)
  const hardSets7d = (() => {
    let n = 0
    for (const w of workouts7d) {
      for (const entry of w.entries || []) {
        for (const { row, set } of doneRepRows(entry)) {
          const res = resolveSetRir(row, set, entry, w, anchors, recOpts)
          if (res && Number.isFinite(res.rir) && res.rir <= HARD_RIR) n += 1
        }
      }
    }
    return n
  })()
  const avgWeeklyWorkSets28d = round1(workSets28d / 4)
  const setAcwr = avgWeeklyWorkSets28d >= 8 ? round2(workSets7d / avgWeeklyWorkSets28d) : null
  const acwrZone = setAcwr == null
    ? null
    : setAcwr < 0.75 ? 'deload_low' : setAcwr <= 1.25 ? 'optimal' : setAcwr <= 1.40 ? 'caution_spike' : 'high_risk'
  const durList = workouts28d
    .map(w => (w.end && w.start ? Math.max(1, Math.round((w.end - w.start) / 60000)) : null))
    .filter(v => v != null)
  const workload = {
    sessions7d: workouts7d.length,
    sessions28d: workouts28d.length,
    avgSessionDurationMin28d: durList.length ? Math.round(durList.reduce((a, b) => a + b, 0) / durList.length) : null,
    workSets7d,
    hardSets7d,
    avgWeeklyWorkSets28d,
    setAcwr,
    acwrZone,
  }

  // Per-muscle volume vs MEV–MRV landmarks
  const load7d = loadOfWorkouts(workouts7d)
  const load28d = loadOfWorkouts(workouts28d)
  const plannedLoad = loadOfWeeklyPlan(S)
  const direct7d = {}
  const hardFrac7d = {}
  const muscleDates7d = {}
  for (const w of workouts7d) {
    const seenToday = {}
    for (const entry of w.entries || []) {
      const ex = EXIDX[entry.id] || entry.exercise || entry
      const map = musclesOf(ex)
      const rows = doneRepRows(entry)
      if (!rows.length) continue
      for (const [slug, wt] of Object.entries(map)) {
        if (wt >= 0.99) direct7d[slug] = (direct7d[slug] || 0) + rows.length
        seenToday[slug] = (seenToday[slug] || 0) + rows.length * wt
        for (const { row, set } of rows) {
          const res = resolveSetRir(row, set, entry, w, anchors, recOpts)
          if (res && Number.isFinite(res.rir) && res.rir <= HARD_RIR) {
            hardFrac7d[slug] = (hardFrac7d[slug] || 0) + wt
          }
        }
      }
    }
    for (const [slug, frac] of Object.entries(seenToday)) {
      if (frac >= 1.0) {
        if (!muscleDates7d[slug]) muscleDates7d[slug] = new Set()
        muscleDates7d[slug].add(w.d)
      }
    }
  }
  const slugSet = new Set([...TARGET_MUSCLES, ...Object.keys(load7d).filter(k => (load7d[k] || 0) > 0)])
  const muscleVolume = [...slugSet].map(slug => {
    const frac7 = roundSets(load7d[slug] || 0)
    const chronic = roundSets((load28d[slug] || 0) / 4)
    const targetRange = targetOf(S, slug)
    const fat = round2(Number(fatigueMap?.[slug]) || 0)
    return {
      slug,
      name: MUSCLE_NAME[slug] || slug,
      fractionalSets7d: frac7,
      directSets7d: direct7d[slug] || 0,
      hardFractionalSets7d: roundSets(hardFrac7d[slug] || 0),
      plannedWeeklySets: roundSets(plannedLoad[slug] || 0),
      chronicWeeklyAvg28d: chronic,
      acwr: chronic >= 2 ? round2(frac7 / chronic) : null,
      frequency7d: muscleDates7d[slug]?.size || 0,
      targetRange,
      status: targetRange ? statusOf(frac7, targetRange) : null,
      fatigueScore: fat,
      fatigueState: fat < 0.25 ? 'ready' : fat <= 0.5 ? 'recovering' : 'fatigued',
    }
  })

  // Top Lift e1RM Progression (top 8 frequent non-assisted rep lifts in 60d)
  const liftCounts = new Map()
  for (const w of workouts60d) {
    for (const entry of w.entries || []) {
      const id = entry?.id
      if (!id || isAssisted(id)) continue
      const ex = EXIDX[id] || entry.exercise
      if (!ex) continue
      const rows = doneRepRows(entry)
      if (!rows.some(({ row }) => Number(row?.r) > 0)) continue
      const cur = liftCounts.get(id) || { id, name: ex.n || id, count28d: 0, count60d: 0 }
      cur.count60d += 1
      if (w.d >= wStart28) cur.count28d += 1
      liftCounts.set(id, cur)
    }
  }
  const formula = formulaOf(S)
  const filteredS = { ...S, workouts: [...workouts].reverse() } // chronological for e1rmSeries
  const liftProgression = [...liftCounts.values()]
    .sort((a, b) => b.count28d - a.count28d || b.count60d - a.count60d)
    .slice(0, 8)
    .map(item => {
      const series = e1rmSeries(filteredS, item.id, formula)
      if (!series.length) return null
      const latest = series[series.length - 1]
      const best = best1RM(filteredS, item.id, formula)
      const baseStart = shiftISO(dateISO, -35)
      const baseEnd = shiftISO(dateISO, -14)
      const basePts = series.filter(p => p.d >= baseStart && p.d <= baseEnd)
      const baseline28dE1rm = basePts.length ? round1(basePts[0].y) : null
      const latestE1rm = round1(latest.y)
      const delta28dPct = baseline28dE1rm && baseline28dE1rm > 0
        ? round1(((latestE1rm - baseline28dE1rm) / baseline28dE1rm) * 100)
        : null
      const trend = delta28dPct == null
        ? 'insufficient'
        : delta28dPct >= 1.5 ? 'progressing' : delta28dPct < -2.5 ? 'regressing' : 'plateau'
      return {
        exId: item.id,
        name: item.name,
        sessions28d: item.count28d,
        latestDate: latest.d,
        latestTopSet: `${round1(latest.w)} ${unit} × ${latest.r}`,
        latestE1rm,
        baseline28dE1rm,
        allTimeBestE1rm: best ? round1(best.est) : latestE1rm,
        delta28dPct,
        trend,
      }
    })
    .filter(Boolean)

  // Recent workouts (last 10, backward-compatible + enriched fields)
  const recentWorkouts = workouts.slice(0, 10).map(w => {
    let rirSum = 0, rirN = 0, hard = 0
    const pmSet = new Set()
    for (const entry of w.entries || []) {
      const ex = EXIDX[entry.id] || entry.exercise || entry
      for (const [slug, wt] of Object.entries(musclesOf(ex))) {
        if (wt >= 0.99) pmSet.add(MUSCLE_NAME[slug] || slug)
      }
      for (const { row, set } of doneRepRows(entry)) {
        const res = resolveSetRir(row, set, entry, w, anchors, recOpts)
        if (res && Number.isFinite(res.rir)) {
          rirSum += res.rir
          rirN += 1
          if (res.rir <= HARD_RIR) hard += 1
        }
      }
    }
    return {
      date: w.d,
      name: w.name || null,
      setsDone: workSetsDone(w),
      hardSetsDone: hard,
      avgRir: rirN > 0 ? round1(rirSum / rirN) : null,
      primaryMuscles: [...pmSet].slice(0, 4),
      volume: Math.round(Number(workoutVolume(w)) || 0),
      durationMin: w.end && w.start ? Math.max(1, Math.round((w.end - w.start) / 60000)) : null,
      prs: Array.isArray(w.prs) ? w.prs.length : 0,
      avgHr: w.hr?.avg ?? null,
    }
  })

  // Wellness & Biometrics (strict provenance: ONLY raw measured values, zero synthetic estimates)
  const extraBio = (d) => {
    const raw = rawBiometricsOfDay(S, d)
    if (!raw) return {}
    return {
      ...(raw.hrv != null ? { hrv: raw.hrv } : {}),
      ...(raw.restingHr != null ? { restingHr: raw.restingHr } : {}),
      ...(raw.sleepScore != null ? { sleepScore: raw.sleepScore } : {}),
      ...(raw.sleepDeepMin != null ? { sleepDeepMin: raw.sleepDeepMin } : {}),
      ...(raw.sleepRemMin != null ? { sleepRemMin: raw.sleepRemMin } : {}),
      ...(raw.sleepLightMin != null ? { sleepLightMin: raw.sleepLightMin } : {}),
    }
  }
  const todayWellnessBase = wellnessOfDay(S, dateISO)
  const todayExtra = extraBio(dateISO)
  const todayWellness = { ...todayWellnessBase, ...todayExtra }
  const todayStagesMeasured = !!(todayExtra.sleepDeepMin != null || todayExtra.sleepRemMin != null || todayExtra.sleepLightMin != null)

  const winWellness = win.map(d => ({
    date: d.date,
    ...wellnessOfDay(S, d.date),
    ...extraBio(d.date),
    waterMl: waterOfDay(S, d.date),
  }))
  const loggedWellness = winWellness.filter(
    r =>
      r.sleepHours != null ||
      r.sleepQuality != null ||
      r.steps != null ||
      r.activeMin != null ||
      r.energy != null ||
      r.hrv != null ||
      r.restingHr != null ||
      r.sleepScore != null ||
      r.sleepDeepMin != null ||
      r.sleepRemMin != null ||
      r.sleepLightMin != null ||
      r.waterMl > 0
  )

  // 28d & 60d prior baselines for HRV, RHR, Sleep, NEAT
  const prior60 = []
  for (let i = 1; i <= 60; i++) {
    const d = shiftISO(dateISO, -i)
    const raw = rawBiometricsOfDay(S, d)
    if (raw) prior60.push({ date: d, ...raw })
  }
  const last28Bio = []
  for (let i = 0; i < 28; i++) {
    const d = shiftISO(dateISO, -i)
    const raw = rawBiometricsOfDay(S, d)
    if (raw) last28Bio.push({ date: d, ...raw })
  }

  // HRV baseline & SWC (Plews/Buchheit)
  const hrv7Vals = winWellness.map(r => r.hrv).filter(v => Number.isFinite(v) && v > 0)
  const hrvBaseVals = prior60.map(r => r.hrv).filter(v => Number.isFinite(v) && v > 0)
  const hrvAvg7d = hrv7Vals.length ? round1(hrv7Vals.reduce((a, b) => a + b, 0) / hrv7Vals.length) : null
  const hrvSd7d = sdNums(hrv7Vals)
  const hrvBaseMean = hrvBaseVals.length >= 7 ? round1(hrvBaseVals.reduce((a, b) => a + b, 0) / hrvBaseVals.length) : null
  const hrvBaseSd = hrvBaseVals.length >= 7 ? round1(sdNums(hrvBaseVals) || 0) : null
  const hrvSwc = hrvBaseSd != null ? round1(0.5 * hrvBaseSd) : null
  const hrvDeltaPct = hrvAvg7d != null && hrvBaseMean ? round1(((hrvAvg7d - hrvBaseMean) / hrvBaseMean) * 100) : null
  const zScoreLn = (() => {
    if (hrv7Vals.length < 3 || hrvBaseVals.length < 7) return null
    const ln7 = hrv7Vals.map(Math.log)
    const lnB = hrvBaseVals.map(Math.log)
    const m7 = ln7.reduce((a, b) => a + b, 0) / ln7.length
    const mB = lnB.reduce((a, b) => a + b, 0) / lnB.length
    const sdB = sdNums(lnB)
    return sdB && sdB > 0 ? round2((m7 - mB) / sdB) : null
  })()
  const hrvStatus = (() => {
    if (hrv7Vals.length < 3 || hrvBaseMean == null) return 'insufficient_data'
    const band = Math.max(hrvSwc || 0, hrvBaseMean * 0.05)
    if (hrvAvg7d < hrvBaseMean - band || (zScoreLn != null && zScoreLn < -0.5)) return 'suppressed'
    if (hrvAvg7d > hrvBaseMean + band || (zScoreLn != null && zScoreLn > 0.5)) return 'elevated'
    return 'normal'
  })()
  const hrvStats = {
    latest: todayWellness.hrv ?? (hrv7Vals.length ? hrv7Vals[hrv7Vals.length - 1] : null),
    avg7d: hrvAvg7d,
    n7d: hrv7Vals.length,
    cv7dPct: hrvAvg7d && hrvSd7d != null ? round1((hrvSd7d / hrvAvg7d) * 100) : null,
    baselineMean: hrvBaseMean,
    baselineSd: hrvBaseSd,
    baselineDaysUsed: hrvBaseVals.length,
    swcMs: hrvSwc,
    deltaPct: hrvDeltaPct,
    zScoreLn,
    status: hrvStatus,
  }

  // Resting HR baseline
  const rhr7Vals = winWellness.map(r => r.restingHr).filter(v => Number.isFinite(v) && v > 0)
  const rhrBaseVals = prior60.map(r => r.restingHr).filter(v => Number.isFinite(v) && v > 0)
  const rhrAvg7d = rhr7Vals.length ? round1(rhr7Vals.reduce((a, b) => a + b, 0) / rhr7Vals.length) : null
  const rhrBaseMean = rhrBaseVals.length >= 7 ? round1(rhrBaseVals.reduce((a, b) => a + b, 0) / rhrBaseVals.length) : null
  const rhrDeltaBpm = rhrAvg7d != null && rhrBaseMean != null ? round1(rhrAvg7d - rhrBaseMean) : null
  let consecutiveElevatedDays = 0
  if (rhrBaseMean != null) {
    for (let i = 0; i < 7; i++) {
      const r = rawBiometricsOfDay(S, shiftISO(dateISO, -i))
      if (r?.restingHr != null && r.restingHr >= rhrBaseMean + 3) consecutiveElevatedDays += 1
      else break
    }
  }
  const rhrStatus = rhr7Vals.length < 2 || rhrBaseMean == null
    ? 'insufficient_data'
    : (rhrDeltaBpm >= 5 || consecutiveElevatedDays >= 3)
      ? 'red_flag'
      : (rhrDeltaBpm >= 3 || consecutiveElevatedDays >= 2) ? 'mild_elevation' : 'normal'
  const restingHrStats = {
    latest: todayWellness.restingHr ?? (rhr7Vals.length ? rhr7Vals[rhr7Vals.length - 1] : null),
    avg7d: rhrAvg7d,
    n7d: rhr7Vals.length,
    baselineMean: rhrBaseMean,
    deltaBpm: rhrDeltaBpm,
    consecutiveElevatedDays,
    status: rhrStatus,
  }

  // Sleep duration, debt & measured Garmin stages
  const sleep7Vals = winWellness.map(r => r.sleepHours).filter(v => Number.isFinite(v) && v > 0)
  const sleep28Vals = last28Bio.map(r => r.sleepHours).filter(v => Number.isFinite(v) && v > 0)
  const stageRows7 = winWellness.filter(r => r.sleepDeepMin != null || r.sleepRemMin != null || r.sleepLightMin != null)
  const measuredStages7d = (() => {
    if (!stageRows7.length) return null
    const avgDeepMin = avgNums(stageRows7.map(r => r.sleepDeepMin), 0) || 0
    const avgRemMin = avgNums(stageRows7.map(r => r.sleepRemMin), 0) || 0
    const avgLightMin = avgNums(stageRows7.map(r => r.sleepLightMin), 0) || 0
    const total = avgDeepMin + avgRemMin + avgLightMin
    if (total <= 0) return null
    const avgDeepPct = round1((avgDeepMin / total) * 100)
    const avgRemPct = round1((avgRemMin / total) * 100)
    const avgLightPct = round1((avgLightMin / total) * 100)
    return {
      nNights: stageRows7.length,
      avgDeepMin, avgDeepPct,
      avgRemMin, avgRemPct,
      avgLightMin, avgLightPct,
      restorativePct: round1(avgDeepPct + avgRemPct),
    }
  })()
  const sleepStats = {
    avg7dHours: avgNums(sleep7Vals, 1),
    avg28dHours: avgNums(sleep28Vals, 1),
    n7d: sleep7Vals.length,
    cumulativeDebt7dVs7_5h: sleep7Vals.length ? round1(sleep7Vals.reduce((s, h) => s + Math.max(0, 7.5 - h), 0)) : null,
    nightsUnder6h7d: sleep7Vals.filter(h => h < 6).length,
    nightsUnder7h7d: sleep7Vals.filter(h => h < 7).length,
    avgScore7d: avgNums(winWellness.map(r => r.sleepScore), 0),
    measuredStages7d,
  }

  // NEAT / Steps trend
  const stepGoal = Number(S?.stepGoal) > 0 ? Math.round(Number(S.stepGoal)) : 10000
  const steps7Vals = winWellness.map(r => r.steps).filter(v => Number.isFinite(v) && v > 0)
  const steps28Vals = last28Bio.map(r => r.steps).filter(v => Number.isFinite(v) && v > 0)
  const avgSteps7d = avgNums(steps7Vals, 0)
  const avgSteps28d = avgNums(steps28Vals, 0)
  const kcalPerStep = refWeightKg ? Math.min(0.065, Math.max(0.025, refWeightKg * 0.0005)) : 0.04
  const deltaPctVs28d = avgSteps7d != null && avgSteps28d ? round1(((avgSteps7d - avgSteps28d) / avgSteps28d) * 100) : null
  const neatDropWarning = avgSteps7d != null && avgSteps28d != null && steps28Vals.length >= 7
    ? (deltaPctVs28d <= -15 || (avgSteps28d - avgSteps7d) >= 1500)
    : null
  const neatStats = {
    stepGoal,
    avgSteps7d,
    avgSteps28d,
    n7d: steps7Vals.length,
    n28d: steps28Vals.length,
    avgActiveMin7d: avgNums(winWellness.map(r => r.activeMin), 0),
    estNeatKcal7d: avgSteps7d != null ? Math.round(avgSteps7d * kcalPerStep) : null,
    deltaPctVs28d,
    neatDropWarning,
  }

  // Cross-domain readiness matrix
  const avgEnergy7d = avgNums(winWellness.map(r => r.energy), 1)
  const aboveMrvCount = muscleVolume.filter(m => m.status === 'above').length
  const regressingCount = liftProgression.filter(l => l.trend === 'regressing').length
  const signals = {
    hrvSuppressed: hrvStats.status === 'insufficient_data' ? null : hrvStats.status === 'suppressed',
    rhrElevated: restingHrStats.status === 'insufficient_data' ? null : restingHrStats.status !== 'normal',
    sleepDebtHigh: sleepStats.avg7dHours == null ? null : (sleepStats.avg7dHours < 6.5 || (sleepStats.cumulativeDebt7dVs7_5h ?? 0) >= 6.0),
    volumeSpikeOrOverMrv: workload.sessions28d === 0 ? null : ((setAcwr != null && setAcwr > 1.35) || aboveMrvCount >= 3),
    strengthRegression: liftProgression.filter(l => l.trend !== 'insufficient').length < 2 ? null : regressingCount >= 2,
    aggressiveDeficitOrLowEnergy: (rate21d.pctBwPerWeek == null && avgEnergy7d == null)
      ? null
      : ((rate21d.pctBwPerWeek != null && rate21d.pctBwPerWeek < -1.0) || (avgEnergy7d != null && avgEnergy7d <= 2.5)),
    neatAdaptationDrop: neatStats.neatDropWarning,
  }
  const evaluatedSignalsCount = Object.values(signals).filter(v => v !== null).length
  const activeRedFlags = Object.entries(signals).filter(([, v]) => v === true).map(([k]) => k)
  const suggestedAction = evaluatedSignalsCount < 2
    ? 'insufficient_data'
    : activeRedFlags.length >= 2
      ? 'reactive_deload_or_diet_break'
      : activeRedFlags.length === 1
        ? 'hold_volume_prioritize_recovery'
        : 'push_progressive_overload'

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
      latestBodyFatPct,
      latestMeasurements,
      bodyFatHistory: bfHistory,
      rolling7dAvgKg,
      prev7dAvgKg,
      delta7dKg,
      rate21d,
      estimatedLbmKg,
      measurementTrends,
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
      windows: { d7: win7Stats, d14: win14Stats, d28: win28Stats },
      relativeMacros,
      dayTypeSplit14d,
      impliedTdeeKcal,
      foodQuality7d,
    },
    wellness: {
      today: {
        ...todayWellness,
        ...(todayStagesMeasured ? { sleepStagesMeasured: true } : {}),
      },
      last7DaysAverages: {
        sleepHours: avgNums(winWellness.map(r => r.sleepHours), 1),
        sleepQuality: avgNums(winWellness.map(r => r.sleepQuality), 1),
        steps: avgNums(winWellness.map(r => r.steps), 0),
        activeMin: avgNums(winWellness.map(r => r.activeMin), 0),
        energy: avgNums(winWellness.map(r => r.energy), 1),
        waterMl: avgNums(winWellness.map(r => r.waterMl), 0),
        ...(avgNums(winWellness.map(r => r.hrv), 1) != null ? { hrv: avgNums(winWellness.map(r => r.hrv), 1) } : {}),
        ...(avgNums(winWellness.map(r => r.restingHr), 1) != null ? { restingHr: avgNums(winWellness.map(r => r.restingHr), 1) } : {}),
        ...(avgNums(winWellness.map(r => r.sleepScore), 0) != null ? { sleepScore: avgNums(winWellness.map(r => r.sleepScore), 0) } : {}),
      },
      history: loggedWellness,
      recentNotes,
      hrv: hrvStats,
      restingHr: restingHrStats,
      sleep: sleepStats,
      neat: neatStats,
    },
    training: {
      sessionsLast7Days: workouts.filter(w => w.d >= wStart7).length,
      sessionsLast30Days: workouts.filter(w => w.d >= wStart30).length,
      recentWorkouts,
      routines: (Array.isArray(S?.routines) ? S.routines : []).slice(0, 10).map(r => r.name).filter(Boolean),
      workload,
      muscleVolume,
      effort: { scale: S?.effort === 'rpe' ? 'rpe' : 'rir', last7d: effort7d, last28d: effort28d },
      liftProgression,
    },
    readinessMatrix: {
      signals,
      activeRedFlags,
      evaluatedSignalsCount,
      suggestedAction,
    },
    coverage: {
      training: hasTraining,
      nutrition: hasNutrition,
      weight: hasWeight,
      bodyFat: hasBodyFat,
      sleep: hasSleep,
      activity: hasActivity,
      hrv: hrvStats.n7d > 0 || hrvStats.baselineDaysUsed > 0,
      restingHr: restingHrStats.n7d > 0,
      sleepStages: measuredStages7d != null,
      effortLogged: effort28d.loggedSets > 0,
      measurements: latestMeasurements != null,
    },
  }
}

export const buildNutritionAiContext = buildHealthAiContext

/**
 * Generates a compact, LLM-ready Markdown report with tables, provenance tags,
 * `Missing ≠ Zero` guardrails, and a fenced JSON verification snapshot for Gemini App.
 */
export function buildGeminiMarkdownReport(
  S,
  activeDate = todayISO(),
  { lang = 'tr', question = '', includeSystemPrompt = true } = {}
) {
  const ctx = buildHealthAiContext(S, activeDate)
  const isTr = lang !== 'en'
  const fmt = (v, suffix = '') => (v === null || v === undefined || v === '' ? '– (unlogged)' : `${v}${suffix}`)
  const yn = (ok, detail = '') => (ok ? `✓${detail ? ` (${detail})` : ''}` : '✗ unlogged')

  const qText = String(question || '').trim() || (
    isTr ? AI_QUICK_PROMPTS[0].prompt.tr : AI_QUICK_PROMPTS[0].prompt.en
  )

  const lines = []
  if (includeSystemPrompt) {
    lines.push(isTr ? GEMINI_GEM_SYSTEM_PROMPT_TR : GEMINI_GEM_SYSTEM_PROMPT_EN)
    lines.push('\n---\n')
  }

  lines.push(`# openGym Sports Science Telemetry Report`)
  lines.push(`- **Report Date:** ${ctx.activeDate} | **Unit:** ${ctx.unit} | **Mode:** Maximalist Evidence-Based`)
  lines.push(`- **Data Coverage (Missing ≠ Zero):**`)
  lines.push(`  - Training: ${yn(ctx.coverage.training, `${ctx.training.workload.sessions28d} sessions / 28d`)}`)
  lines.push(`  - Effort (RIR/RPE): ${yn(ctx.coverage.effortLogged || ctx.training.effort.last28d.estimatedSets > 0, `${ctx.training.effort.last28d.loggedSets} logged, ${ctx.training.effort.last28d.estimatedSets} Epley-est. / 28d`)}`)
  lines.push(`  - Nutrition: ${yn(ctx.coverage.nutrition, `${ctx.nutrition.windows.d7.loggedDays}/7d, ${ctx.nutrition.windows.d28.loggedDays}/28d logged`)}`)
  lines.push(`  - Weight & Comp: ${yn(ctx.coverage.weight, `latest ${ctx.body.latestWeightKg ?? '–'} kg, n=${ctx.body.rate21d.weighIns} in 21d; BF%: ${ctx.body.latestBodyFatPct != null ? ctx.body.latestBodyFatPct + '%' : 'unlogged'}`)}`)
  lines.push(`  - Biometrics (Garmin/Manual): Sleep ${ctx.coverage.sleep ? '✓' : '✗'} | Sleep Stages ${ctx.coverage.sleepStages ? '✓ measured' : '✗ unlogged'} | HRV ${ctx.coverage.hrv ? '✓' : '✗'} | RHR ${ctx.coverage.restingHr ? '✓' : '✗'} | Steps/NEAT ${ctx.coverage.activity ? '✓' : '✗'}`)
  lines.push('\n---\n')

  // Section 1: Recovery & NEAT
  const { hrv, restingHr, sleep, neat } = ctx.wellness
  lines.push('## 1. Autonomic Readiness, Sleep & NEAT (Recovery Capacity)')
  lines.push(`**Readiness Matrix:** \`${ctx.readinessMatrix.suggestedAction}\` | **Active Flags (${ctx.readinessMatrix.activeRedFlags.length}):** ${ctx.readinessMatrix.activeRedFlags.length ? ctx.readinessMatrix.activeRedFlags.join(', ') : 'None'} (${ctx.readinessMatrix.evaluatedSignalsCount}/7 signals available)\n`)
  lines.push('| Metric | Latest / 7d Avg | Baseline (28–60d) | Delta / Band | Status |')
  lines.push('|---|---|---|---|---|')
  lines.push(`| Nightly HRV (ms) | ${hrv.avg7d != null ? `${hrv.avg7d} ms (n=${hrv.n7d}, CV ${hrv.cv7dPct ?? '–'}%)` : '– (unlogged)'} | ${hrv.baselineMean != null ? `${hrv.baselineMean} ± ${hrv.baselineSd ?? '–'} ms (SWC ±${hrv.swcMs ?? '–'})` : '–'} | ${hrv.deltaPct != null ? `${hrv.deltaPct > 0 ? '+' : ''}${hrv.deltaPct}% (LnZ ${hrv.zScoreLn ?? '–'})` : '–'} | ${hrv.status} |`)
  lines.push(`| Resting HR (bpm) | ${restingHr.avg7d != null ? `${restingHr.avg7d} bpm (n=${restingHr.n7d})` : '– (unlogged)'} | ${restingHr.baselineMean != null ? `${restingHr.baselineMean} bpm` : '–'} | ${restingHr.deltaBpm != null ? `${restingHr.deltaBpm > 0 ? '+' : ''}${restingHr.deltaBpm} bpm (${restingHr.consecutiveElevatedDays}d ≥+3)` : '–'} | ${restingHr.status} |`)
  lines.push(`| Sleep Duration | ${sleep.avg7dHours != null ? `${sleep.avg7dHours} h (n=${sleep.n7d})` : '– (unlogged)'} | ${sleep.avg28dHours != null ? `${sleep.avg28dHours} h (28d)` : '–'} | ${sleep.cumulativeDebt7dVs7_5h != null ? `Debt vs 7.5h: ${sleep.cumulativeDebt7dVs7_5h} h (<6h: ${sleep.nightsUnder6h7d}n)` : '–'} | ${ctx.readinessMatrix.signals.sleepDebtHigh === true ? 'debt_high' : sleep.avg7dHours != null ? 'ok' : 'unlogged'} |`)
  lines.push(`| Sleep Score / Stages | ${sleep.avgScore7d != null ? `Score ${sleep.avgScore7d}` : '–'} | ${sleep.measuredStages7d ? `Deep ${sleep.measuredStages7d.avgDeepPct}% · REM ${sleep.measuredStages7d.avgRemPct}% (Restorative ${sleep.measuredStages7d.restorativePct}%)` : '– (unlogged)'} | – | ${sleep.measuredStages7d ? 'measured' : 'unlogged'} |`)
  lines.push(`| Daily Steps / NEAT | ${neat.avgSteps7d != null ? `${neat.avgSteps7d} /d (~${neat.estNeatKcal7d ?? '–'} kcal)` : '– (unlogged)'} | ${neat.avgSteps28d != null ? `${neat.avgSteps28d} /d (Goal ${neat.stepGoal})` : `Goal ${neat.stepGoal}`} | ${neat.deltaPctVs28d != null ? `${neat.deltaPctVs28d > 0 ? '+' : ''}${neat.deltaPctVs28d}%` : '–'} | ${neat.neatDropWarning === true ? 'NEAT DROP' : neat.avgSteps7d != null ? 'normal' : 'unlogged'} |`)
  lines.push(`| Energy (1–5) & Water | ${ctx.wellness.last7DaysAverages.energy != null ? `Energy ${ctx.wellness.last7DaysAverages.energy}` : '–'} | ${ctx.wellness.last7DaysAverages.waterMl != null ? `Water ${ctx.wellness.last7DaysAverages.waterMl} ml (${ctx.nutrition.relativeMacros.waterMlPerKg ?? '–'} ml/kg)` : '–'} | – | – |`)
  if (ctx.wellness.recentNotes.length) {
    lines.push('\n**Recent Day Notes (max 7):**')
    for (const n of ctx.wellness.recentNotes) lines.push(`- \`${n.date}\`: ${n.text}`)
  }

  // Section 2: Training & Hypertrophy
  const { workload, effort, muscleVolume, liftProgression, recentWorkouts } = ctx.training
  lines.push('\n---\n')
  lines.push('## 2. Training Stimulus, Hypertrophy Volume & Progression')
  lines.push(`- **Global Workload:** ${workload.sessions7d} sessions/7d (${workload.sessions28d}/28d) · **${workload.workSets7d}** work sets/7d (**${workload.hardSets7d}** hard sets ≤3 RIR) · 28d Avg: ${workload.avgWeeklyWorkSets28d} sets/wk · **ACWR:** ${workload.setAcwr ?? '–'} (\`${workload.acwrZone ?? 'insufficient'}\`)`)
  lines.push(`- **Proximity to Failure (28d):** Avg RIR **${effort.last28d.avgRir ?? '–'}** | **0–3 RIR (Stimulating):** ${fmt(effort.last28d.pctStimulating0to3, '%')} | **0–1 RIR (Near-Failure):** ${fmt(effort.last28d.pctNearFailure0to1, '%')} | **4+ RIR:** ${fmt(effort.last28d.pctEasy4Plus, '%')} *(Source: ${effort.last28d.loggedSets} logged, ${effort.last28d.estimatedSets} Epley-est., ${effort.last28d.unratedSets} unrated)*`)
  lines.push(`- **7d Effective Reps Proxy:** ${effort.last7d.effectiveRepsProxy ?? '–'} *(heuristic: reps within 5 of failure)*`)

  lines.push('\n### Weekly Muscle Volume vs MEV–MRV Landmarks (Fractional: 1.0 Primary / 0.4 Secondary)')
  lines.push('| Muscle | 7d Frac Sets | 7d Direct | 7d Hard (≤3 RIR) | Freq/7d | Target (MEV–MRV) | Status | 28d Avg/wk (ACWR) | Local Fatigue |')
  lines.push('|---|---|---|---|---|---|---|---|---|')
  for (const m of muscleVolume) {
    const rangeText = m.targetRange ? `${m.targetRange[0]}–${m.targetRange[1]}` : '–'
    lines.push(`| ${m.name} | ${m.fractionalSets7d} | ${m.directSets7d} | ${m.hardFractionalSets7d} | ${m.frequency7d}× | ${rangeText} | ${m.status ?? '–'} | ${m.chronicWeeklyAvg28d} (${m.acwr ?? '–'}) | ${m.fatigueScore} (${m.fatigueState}) |`)
  }

  if (liftProgression.length) {
    lines.push('\n### Top Lift e1RM Progression')
    lines.push('| Lift | 28d Sess | Latest Top Set | Latest e1RM | 28d Baseline | Δ 28d | All-Time Best | Trend |')
    lines.push('|---|---|---|---|---|---|---|---|')
    for (const l of liftProgression) {
      lines.push(`| ${l.name} | ${l.sessions28d} | ${l.latestTopSet} | ${l.latestE1rm} ${ctx.unit} | ${l.baseline28dE1rm != null ? `${l.baseline28dE1rm} ${ctx.unit}` : '–'} | ${l.delta28dPct != null ? `${l.delta28dPct > 0 ? '+' : ''}${l.delta28dPct}%` : '–'} | ${l.allTimeBestE1rm} ${ctx.unit} | ${l.trend} |`)
    }
  }

  if (recentWorkouts.length) {
    lines.push('\n### Recent Sessions (Last 7)')
    lines.push(`| Date | Session | Work Sets | Hard Sets | Avg RIR | Volume (${ctx.unit}) | Dur (min) | Avg HR | PRs |`)
    lines.push('|---|---|---|---|---|---|---|---|---|')
    for (const w of recentWorkouts.slice(0, 7)) {
      lines.push(`| ${w.date} | ${w.name || 'Workout'} | ${w.setsDone} | ${w.hardSetsDone} | ${w.avgRir ?? '–'} | ${w.volume} | ${w.durationMin ?? '–'} | ${w.avgHr ?? '–'} | ${w.prs} |`)
    }
  }

  // Section 3: Nutrition
  const { goals, today, windows, relativeMacros, dayTypeSplit14d, impliedTdeeKcal, foodQuality7d } = ctx.nutrition
  lines.push('\n---\n')
  lines.push('## 3. Nutrition, Macro Landmarks & Energy Balance')
  lines.push(`- **Daily Targets:** ${goals.kcal} kcal | P ${goals.protein}g | C ${goals.carbs}g | F ${goals.fat}g`)
  lines.push(`- **Implied TDEE (21d energy-weight model):** ${impliedTdeeKcal != null ? `${impliedTdeeKcal} kcal (est.)` : '– (requires ≥6 weigh-ins/21d & ≥14 logged nutrition days)'}\n`)
  lines.push('| Window | Logged | Avg kcal (Δ vs Goal) | Adherence | Protein (g/kg BW · g/kg LBM) | Carbs (g/kg) | Fat (g/kg · %kcal) | Consistency |')
  lines.push('|---|---|---|---|---|---|---|---|')
  lines.push(`| Today (${ctx.activeDate}) | ${Object.values(today.meals).some(a => a.length > 0) ? 'yes' : 'no'} | ${today.totals.kcal} (${today.totals.kcal - goals.kcal >= 0 ? '+' : ''}${today.totals.kcal - goals.kcal}) | ${goals.kcal > 0 ? `${Math.round((today.totals.kcal / goals.kcal) * 100)}%` : '–'} | ${today.totals.protein}g | ${today.totals.carbs}g | ${today.totals.fat}g | – |`)
  for (const [label, w] of [['7d Avg', windows.d7], ['14d Avg', windows.d14], ['28d Avg', windows.d28]]) {
    const pCell = label === '7d Avg' && w.avgProtein != null
      ? `${w.avgProtein}g (${relativeMacros.proteinGPerKg ?? '–'} · ${relativeMacros.proteinGPerKgLbm ?? '–'})`
      : w.avgProtein != null ? `${w.avgProtein}g` : '–'
    const cCell = label === '7d Avg' && w.avgCarbs != null
      ? `${w.avgCarbs}g (${relativeMacros.carbsGPerKg ?? '–'})`
      : w.avgCarbs != null ? `${w.avgCarbs}g` : '–'
    const fCell = label === '7d Avg' && w.avgFat != null
      ? `${w.avgFat}g (${relativeMacros.fatGPerKg ?? '–'} · ${relativeMacros.fatPctKcal ?? '–'}%)`
      : w.avgFat != null ? `${w.avgFat}g` : '–'
    lines.push(`| ${label} (logged days) | ${w.loggedDays}/${w.windowDays} | ${w.avgKcal != null ? `${w.avgKcal} (${w.kcalDeltaVsGoal >= 0 ? '+' : ''}${w.kcalDeltaVsGoal})` : '–'} | ${w.kcalAdherencePct != null ? `${w.kcalAdherencePct}%` : '–'} | ${pCell} | ${cCell} | ${fCell} | ${w.consistencyScore}/100 (${w.consistencyTier}) |`)
  }
  const pm = relativeMacros.proteinPerMealSlot7d
  lines.push(`\n- **Macro Guardrails:** Fat floor: \`${relativeMacros.fatFloorFlag ?? 'insufficient'}\` | Training vs Rest Day (14d): Training \`${dayTypeSplit14d.trainingDays.avgKcal ?? '–'} kcal / ${dayTypeSplit14d.trainingDays.avgCarbs ?? '–'}g C\` (n=${dayTypeSplit14d.trainingDays.n}) vs Rest \`${dayTypeSplit14d.restDays.avgKcal ?? '–'} kcal / ${dayTypeSplit14d.restDays.avgCarbs ?? '–'}g C\` (n=${dayTypeSplit14d.restDays.n}) | Avg Protein by Meal (7d): B ${pm.breakfast ?? '–'}g · L ${pm.lunch ?? '–'}g · D ${pm.dinner ?? '–'}g · S ${pm.snacks ?? '–'}g`)

  // Section 4: Body Composition
  lines.push('\n---\n')
  lines.push('## 4. Body Composition & Rate of Change')
  lines.push(`- **Weight:** Latest **${ctx.body.latestWeightKg ?? '–'} kg** (${ctx.body.latestWeightDate ?? 'unlogged'}) | **7d Rolling Avg:** ${ctx.body.rolling7dAvgKg ?? '–'} kg (Δ vs prior 7d: ${ctx.body.delta7dKg != null ? `${ctx.body.delta7dKg > 0 ? '+' : ''}${ctx.body.delta7dKg}` : '–'} kg) | **Target:** ${ctx.body.targetWeight ?? '–'} ${ctx.unit}`)
  lines.push(`- **21d OLS Rate of Change:** **${ctx.body.rate21d.perWeekKg ?? '–'} kg/wk (${ctx.body.rate21d.pctBwPerWeek ?? '–'}% BW/wk)** *(n=${ctx.body.rate21d.weighIns})* | Status: **\`${ctx.body.rate21d.goalStatus ?? 'insufficient'}\`**`)
  lines.push(`- **Body Comp & Measurements:** Body Fat: ${ctx.body.latestBodyFatPct != null ? `${ctx.body.latestBodyFatPct}%` : 'unlogged'} | Est. LBM: ${ctx.body.estimatedLbmKg != null ? `${ctx.body.estimatedLbmKg} kg` : '–'} | Waist: ${ctx.body.latestMeasurements?.waistCm ?? '–'} cm (Δ ${ctx.body.measurementTrends?.waistDeltaCm ?? '–'} cm) | Abdomen: ${ctx.body.latestMeasurements?.abdomenCm ?? '–'} cm | Chest: ${ctx.body.latestMeasurements?.chestCm ?? '–'} cm`)

  // Section 5: Diet Quality
  lines.push('\n---\n')
  lines.push('## 5. Diet Quality & Logged Food Signals (Last 7d)')
  lines.push(`- **Unique Foods (7d):** ${foodQuality7d.uniqueFoodsCount} | **Top Staples:** ${foodQuality7d.topFoods.length ? foodQuality7d.topFoods.map(f => `${f.name} (${f.timesLogged}×${f.avgServing ? `, ${f.avgServing}` : ''})`).join(', ') : '– (unlogged)'}`)
  const mealBullets = MEAL_TYPES
    .map(m => (today.meals[m]?.length ? `- **${m}:** ${today.meals[m].map(it => `${it.name} (${it.serving || `${it.kcal} kcal`})`).join(', ')}` : null))
    .filter(Boolean)
  if (mealBullets.length) {
    lines.push(`- **Today's Logged Meals (${ctx.activeDate}):**`)
    lines.push(...mealBullets)
  } else {
    lines.push(`- **Today's Logged Meals (${ctx.activeDate}):** No meals logged yet today`)
  }

  // Section 6: Verification JSON
  const compactSnapshot = {
    date: ctx.activeDate,
    readinessAction: ctx.readinessMatrix.suggestedAction,
    activeRedFlags: ctx.readinessMatrix.activeRedFlags,
    hrv: { avg7d: hrv.avg7d, base: hrv.baselineMean, deltaPct: hrv.deltaPct, lnZ: hrv.zScoreLn },
    rhr: { avg7d: restingHr.avg7d, base: restingHr.baselineMean, deltaBpm: restingHr.deltaBpm },
    sleep: { avg7dH: sleep.avg7dHours, debt7dH: sleep.cumulativeDebt7dVs7_5h, restorativePct: sleep.measuredStages7d?.restorativePct ?? null },
    neat: { steps7d: neat.avgSteps7d, steps28d: neat.avgSteps28d, deltaPct: neat.deltaPctVs28d },
    training: { sets7d: workload.workSets7d, hardSets7d: workload.hardSets7d, acwr: workload.setAcwr, avgRir28d: effort.last28d.avgRir, pct0to3Rir: effort.last28d.pctStimulating0to3 },
    nutrition: { logged7d: windows.d7.loggedDays, avgKcal7d: windows.d7.avgKcal, pGPerKg: relativeMacros.proteinGPerKg, fGPerKg: relativeMacros.fatGPerKg, impliedTdee: impliedTdeeKcal },
    body: { avg7dKg: ctx.body.rolling7dAvgKg, ratePctWk: ctx.body.rate21d.pctBwPerWeek, goalStatus: ctx.body.rate21d.goalStatus },
  }
  lines.push('\n---\n')
  lines.push('## 6. Compact Telemetry Verification Block')
  lines.push('```json')
  lines.push(JSON.stringify(compactSnapshot, null, 2))
  lines.push('```')
  lines.push('\n---\n')
  lines.push('## Analysis Request')
  lines.push(qText)
  return lines.join('\n')
}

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

/** Sends the maximalist holistic health context + user question to `/api/nutrition/ai-analyze`. */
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
      recommendedGoals: normalizeRecommendedGoals(data.recommendedGoals),
      provider: data.provider || cfg.provider,
      model: data.model || cfg.model,
    }
  } catch (e) {
    return { ok: false, error: e?.message || 'Network error' }
  }
}

export const analyzeNutritionWithAi = analyzeHealthWithAi
