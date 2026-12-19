import { isoOf, startOfWeek, todayISO, weekStartOf, DAYS, DAYN } from './format.js'
import { effectiveRoutines, effectiveRoutineIds, nextTrainingDay, workoutAt } from './history.js'
import { rirOf } from './effort.js'
import { EXIDX } from './exercises.js'
import { musclesOf, inMuscleOrder, MUSCLE_NAME } from './muscles.js'
import { queueOf, pinState } from './queue.js'
import { scheduleModeOf } from './rotation.js'
import { weighInAt, weightRate } from './bodyweight.js'
import {
  dayTotals,
  hasLoggedMeals,
  normalizeWellness,
  nutritionDay,
  nutritionGoalsOf,
  shiftISO,
} from './nutrition.js'

const ISO = /^\d{4}-\d{2}-\d{2}$/
const round1 = n => Math.round(n * 10) / 10
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

function routineMuscleSlugs(routines) {
  const scores = new Map()
  for (const r of Array.isArray(routines) ? routines : []) {
    for (const ex of Array.isArray(r?.ex) ? r.ex : []) {
      const resolved = EXIDX[ex?.id] ? { ...EXIDX[ex.id], ...ex } : ex
      const weights = musclesOf(resolved)
      for (const [slug, w] of Object.entries(weights)) {
        if (slug === 'cardiovascular system' || !MUSCLE_NAME[slug]) continue
        scores.set(slug, (scores.get(slug) || 0) + w)
      }
    }
  }
  const ranked = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([slug]) => slug)
  return inMuscleOrder(ranked)
}

function targetRirForRoutines(S, routines) {
  const list = Array.isArray(routines) ? routines : []
  if (!list.length) return null
  const explicit = []
  for (const r of list) {
    for (const ex of Array.isArray(r?.ex) ? r.ex : []) {
      if (Number.isFinite(Number(ex?.rir))) explicit.push(Number(ex.rir))
      else if (Number.isFinite(Number(ex?.rpe))) explicit.push(10 - Number(ex.rpe))
    }
  }
  const ids = new Set(list.map(r => r.id).filter(Boolean))
  const recentRirs = []
  if (!explicit.length && ids.size) {
    const workouts = (Array.isArray(S?.workouts) ? S.workouts : [])
      .filter(w => {
        const wIds = Array.isArray(w?.routineIds) ? w.routineIds : [w?.routineId]
        return wIds.some(id => ids.has(id))
      })
      .slice(-4)
    for (const w of workouts) {
      for (const entry of Array.isArray(w?.entries) ? w.entries : []) {
        for (const set of Array.isArray(entry?.sets) ? entry.sets : []) {
          if (!set?.done) continue
          const v = rirOf(set)
          if (v != null) recentRirs.push(v)
        }
      }
    }
  }
  const sample = explicit.length ? explicit : recentRirs
  if (sample.length) {
    const avg = sample.reduce((a, b) => a + b, 0) / sample.length
    if (avg <= 1.2) return '0–1 RIR'
    if (avg <= 2.2) return '1–2 RIR'
    return '2–3 RIR'
  }
  return '1–2 RIR'
}

/**
 * Derives the Next Workout hero card summary from active session, today's schedule,
 * next planned routine, target muscles, target RIR, and hours since last session.
 */
export function nextWorkoutSummary(S, now = Date.now()) {
  const today = isoOf(new Date(now)) || todayISO()
  const routines = Array.isArray(S?.routines) ? S.routines : []
  const todayRoutines = effectiveRoutines(S, today)
  const todayRoutineIds = effectiveRoutineIds(S, today)
  const loggedToday = (Array.isArray(S?.workouts) ? S.workouts : []).filter(w => w?.d === today)
  const queueIds = queueOf(S)?.ids || []
  const coveredToday = id => !queueIds.includes(id) && loggedToday.some(w => (Array.isArray(w.routineIds) ? w.routineIds : [w.routineId]).includes(id))
  const doneToday = (todayRoutines.length > 0 && todayRoutines.every(r => coveredToday(r.id)) && loggedToday.at(-1)) || null

  const rotating = scheduleModeOf(S) === 'rotation'
  const liveQ = queueOf(S)
  const plannerQueue = !!liveQ && !liveQ?.rotationId
  const next = !S?.active && !todayRoutines.length && !(rotating && !plannerQueue)
    ? nextTrainingDay(S, today)
    : null

  const editingSaved = !!S?.active?.editingWorkoutId
  const isRescheduled = S?.dayPlan?.[today] !== undefined && pinState(S, S.dayPlan[today]) !== 'done'

  let status = 'rest'
  if (S?.active) status = editingSaved ? 'editing' : 'in_progress'
  else if (doneToday) status = 'done'
  else if (todayRoutines.length > 0) status = 'training'
  else if (!routines.length) status = 'empty'

  const activeRoutine = S?.active
    ? (routines.find(r => r.id === S.active.routineId || (Array.isArray(S.active.routineIds) && S.active.routineIds.includes(r.id))) || {
        name: S.active.name,
        ex: S.active.entries || [],
      })
    : null

  const shownRoutines = S?.active
    ? [activeRoutine].filter(Boolean)
    : todayRoutines.length
      ? todayRoutines
      : next?.routine
        ? [next.routine]
        : []

  const title = S?.active
    ? (S.active.name || activeRoutine?.name || '')
    : doneToday
      ? (doneToday.name || todayRoutines.map(r => r.name).join(' + '))
      : todayRoutines.length
        ? todayRoutines.map(r => r.name).join(' + ')
        : next?.routine?.name || null

  const muscleSlugs = routineMuscleSlugs(shownRoutines)
  const targetRir = targetRirForRoutines(S, shownRoutines)

  // Time elapsed since last completed workout
  const completed = (Array.isArray(S?.workouts) ? S.workouts : [])
    .map(w => {
      const ts = Number.isFinite(w?.end) && w.end > 0 ? w.end : workoutAt(w)
      return Number.isFinite(ts) ? { w, ts } : null
    })
    .filter(Boolean)
    .sort((a, b) => b.ts - a.ts)

  let lastSessionAgo = null
  if (completed.length) {
    const diffMs = Math.max(0, now - completed[0].ts)
    const hours = Math.floor(diffMs / 3600000)
    const days = Math.floor(hours / 24)
    lastSessionAgo = { hours, days, ts: completed[0].ts }
  }

  return {
    status,
    title,
    muscleSlugs,
    targetRir,
    lastSessionAgo,
    todayRoutines,
    todayRoutineIds,
    doneToday,
    nextWeekday: next ? DAYN[next.weekday] : null,
    isRescheduled,
    hasRoutines: routines.length > 0,
  }
}

/**
 * Computes consecutive daily activity streak (workout or logged nutrition) and the
 * 7-dot weekly completion matrix aligned to the user's weekStart preference.
 */
export function activityStreakSummary(S, now = Date.now()) {
  const today = isoOf(new Date(now)) || todayISO()
  const workoutDates = new Set()
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    if (ISO.test(String(w?.d || ''))) workoutDates.add(w.d)
  }

  const nutritionDates = new Set()
  const logs = S?.nutritionLogs && typeof S.nutritionLogs === 'object' ? S.nutritionLogs : {}
  for (const [d, raw] of Object.entries(logs)) {
    if (ISO.test(d) && hasLoggedMeals(raw)) nutritionDates.add(d)
  }

  const activeDates = new Set([...workoutDates, ...nutritionDates])

  let streakDays = 0
  let cursor = activeDates.has(today) ? today : shiftISO(today, -1)
  while (cursor && activeDates.has(cursor)) {
    streakDays += 1
    cursor = shiftISO(cursor, -1)
    if (streakDays >= 3650) break
  }

  const ws = weekStartOf(S)
  const wkStart = startOfWeek(today, ws)
  const weekDots = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(wkStart)
    d.setDate(wkStart.getDate() + i)
    const iso = isoOf(d)
    const planned = effectiveRoutineIds(S, iso).length > 0
    weekDots.push({
      iso,
      dayLabel: DAYS[d.getDay()],
      dayNum: d.getDate(),
      isToday: iso === today,
      isFuture: iso > today,
      completed: activeDates.has(iso),
      workoutDone: workoutDates.has(iso),
      planned,
    })
  }

  return {
    streakDays,
    completedToday: activeDates.has(today),
    weekDots,
  }
}

/**
 * Daily calories & P/C/F macro totals vs targets for the Calories & Macros card.
 */
export function dailyNutritionSummary(S, dateISO = todayISO()) {
  const goals = nutritionGoalsOf(S)
  const day = nutritionDay(S, dateISO)
  const tot = dayTotals(day)
  const pctOf = (val, target) => (target > 0 ? clamp(Math.round((val / target) * 100), 0, 100) : 0)
  return {
    kcal: tot.kcal,
    targetKcal: goals.kcal,
    remainingKcal: Math.max(0, goals.kcal - tot.kcal),
    overKcal: Math.max(0, tot.kcal - goals.kcal),
    kcalPct: pctOf(tot.kcal, goals.kcal),
    protein: tot.protein,
    targetProtein: goals.protein,
    proteinPct: pctOf(tot.protein, goals.protein),
    carbs: tot.carbs,
    targetCarbs: goals.carbs,
    carbsPct: pctOf(tot.carbs, goals.carbs),
    fat: tot.fat,
    targetFat: goals.fat,
    fatPct: pctOf(tot.fat, goals.fat),
    hasMeals: hasLoggedMeals(day),
  }
}

/**
 * Weight trend summary: latest morning weigh-in, 7-day moving average, and weekly rate of change.
 */
export function weightTrendSummary(S, now = Date.now()) {
  const today = isoOf(new Date(now)) || todayISO()
  const rows = (Array.isArray(S?.bodyweight) ? S.bodyweight : [])
    .filter(b => b && ISO.test(String(b.d || '')) && Number(b.w) > 0)
    .map(b => ({ ...b, w: Number(b.w), at: weighInAt(b) }))
    .sort((a, b) => (a.d !== b.d ? a.d.localeCompare(b.d) : a.at - b.at))

  if (!rows.length) {
    return {
      unit: S?.unit || 'kg',
      latest: null,
      avg7d: null,
      weeklyRate: null,
      deltaFromPrev: null,
    }
  }

  const latest = rows[rows.length - 1]
  const prev = rows.length > 1 ? rows[rows.length - 2] : null
  const deltaFromPrev = prev ? round1(latest.w - prev.w) : null

  const winStart = shiftISO(today, -6)
  const in7d = rows.filter(b => b.d >= winStart && b.d <= today)
  const avg7d = in7d.length
    ? round1(in7d.reduce((sum, b) => sum + b.w, 0) / in7d.length)
    : null

  let weeklyRate = null
  const rate = weightRate(rows, { now })
  if (rate.enough) {
    weeklyRate = round1(rate.perWeek)
  } else {
    const prevStart = shiftISO(today, -13)
    const prevEnd = shiftISO(today, -7)
    const prev7d = rows.filter(b => b.d >= prevStart && b.d <= prevEnd)
    if (in7d.length && prev7d.length) {
      const prevAvg = prev7d.reduce((s, b) => s + b.w, 0) / prev7d.length
      weeklyRate = round1(avg7d - prevAvg)
    }
  }

  return {
    unit: S?.unit || 'kg',
    latest,
    avg7d,
    weeklyRate,
    deltaFromPrev,
  }
}

/**
 * Reads normalized biometric/wellness values for `dateISO`, checking both
 * `S.nutritionLogs[dateISO].wellness` and optional `S.biometrics[dateISO]`.
 */
export function biometricsOfDay(S, dateISO) {
  if (!ISO.test(String(dateISO || ''))) return null
  const logW = S?.nutritionLogs?.[dateISO]?.wellness
  const bioW = S?.biometrics?.[dateISO]
  if (!logW && !bioW) return null
  return normalizeWellness({ ...(logW || {}), ...(bioW || {}) })
}

function rollingBaseline(S, dateISO, field, days = 7) {
  const vals = []
  for (let i = 1; i <= days; i++) {
    const d = shiftISO(dateISO, -i)
    const b = biometricsOfDay(S, d)
    const v = Number(b?.[field])
    if (Number.isFinite(v) && v > 0) vals.push(v)
  }
  if (!vals.length) return null
  return round1(vals.reduce((a, b) => a + b, 0) / vals.length)
}

/**
 * Formats minutes as a single-line duration (`7h 42m` in EN, `7s 42dk` in TR).
 */
export function formatSleepDuration(minutes, lang = 'en') {
  if (!(Number(minutes) > 0)) return null
  const total = Math.round(Number(minutes))
  const h = Math.floor(total / 60)
  const m = total % 60
  const isTr = String(lang || '').toLowerCase().startsWith('tr')
  if (isTr) return m > 0 ? `${h}s ${m}dk` : `${h}s 0dk`
  return m > 0 ? `${h}h ${m}m` : `${h}h 0m`
}

/**
 * Derives Sleep score, single-line duration, sleep-stage bar percentages, Nightly HRV + RHR
 * vs 7d rolling baseline, and Daily Steps + estimated NEAT kcal contribution.
 */
export function biometricSummary(S, dateISO = todayISO(), now = Date.now()) {
  const today = ISO.test(String(dateISO || '')) ? dateISO : (isoOf(new Date(now)) || todayISO())
  const bio = biometricsOfDay(S, today)

  const sleepHours = bio?.sleepHours ?? null
  const sleepQuality = bio?.sleepQuality ?? null
  const sleepMinutes = sleepHours != null ? Math.round(sleepHours * 60) : null

  let sleepScore = bio?.sleepScore ?? null
  if (sleepScore == null && sleepHours != null) {
    // Straightforward sleep score from duration vs 8h target + user's sleep quality rating (1..5)
    const durRatio = sleepHours <= 8
      ? clamp(sleepHours / 8, 0, 1)
      : clamp(1 - (sleepHours - 8) * 0.08, 0.75, 1)
    const durPts = durRatio * 100
    const qualPts = sleepQuality != null ? clamp((sleepQuality / 5) * 100, 20, 100) : durPts
    sleepScore = Math.round(clamp(durPts * 0.68 + qualPts * 0.32, 10, 100))
  }

  let sleepStages = null
  if (bio?.sleepDeepMin || bio?.sleepRemMin || bio?.sleepLightMin) {
    const deepMin = bio.sleepDeepMin || 0
    const remMin = bio.sleepRemMin || 0
    const lightMin = bio.sleepLightMin || Math.max(0, (sleepMinutes || 0) - deepMin - remMin)
    const sum = Math.max(1, deepMin + remMin + lightMin)
    const deepPct = Math.round((deepMin / sum) * 100)
    const remPct = Math.round((remMin / sum) * 100)
    const lightPct = Math.max(0, 100 - deepPct - remPct)
    sleepStages = { deepMin, remMin, lightMin, deepPct, remPct, lightPct }
  } else if (sleepMinutes != null && sleepMinutes > 0) {
    const q = sleepQuality ?? 3
    const deepPct = q >= 4 ? 22 : q === 3 ? 18 : 14
    const remPct = q >= 4 ? 24 : q === 3 ? 21 : 17
    const lightPct = 100 - deepPct - remPct
    const deepMin = Math.round((sleepMinutes * deepPct) / 100)
    const remMin = Math.round((sleepMinutes * remPct) / 100)
    const lightMin = Math.max(0, sleepMinutes - deepMin - remMin)
    sleepStages = { deepMin, remMin, lightMin, deepPct, remPct, lightPct }
  }

  const hrvVal = bio?.hrv ?? null
  const hrvAvg7d = rollingBaseline(S, today, 'hrv', 7)
  const hrvDelta = hrvVal != null && hrvAvg7d != null ? Math.round(hrvVal - hrvAvg7d) : null

  const rhrVal = bio?.restingHr ?? null
  const rhrAvg7d = rollingBaseline(S, today, 'restingHr', 7)
  const rhrDelta = rhrVal != null && rhrAvg7d != null ? Math.round(rhrVal - rhrAvg7d) : null

  const stepsCount = bio?.steps ?? null
  const stepsTarget = Number(S?.stepGoal) > 0 ? Math.round(Number(S.stepGoal)) : 10000
  const stepsPct = stepsCount != null && stepsTarget > 0
    ? clamp(Math.round((stepsCount / stepsTarget) * 100), 0, 100)
    : 0
  const stepsPctRaw = stepsCount != null && stepsTarget > 0
    ? Math.round((stepsCount / stepsTarget) * 100)
    : 0

  // Weight-adjusted NEAT estimate (~0.0005 kcal per step per kg bodyweight, fallback ~0.037 kcal/step)
  const bwRows = (Array.isArray(S?.bodyweight) ? S.bodyweight : []).filter(b => Number(b?.w) > 0)
  const latestRawW = bwRows.length ? Number(bwRows[bwRows.length - 1].w) : null
  const weightKg = latestRawW ? (S?.unit === 'lb' ? latestRawW / 2.20462 : latestRawW) : null
  const kcalPerStep = weightKg ? clamp(weightKg * 0.0005, 0.025, 0.065) : 0.037
  const neatKcal = stepsCount != null ? Math.round(stepsCount * kcalPerStep) : null

  return {
    dateISO: today,
    sleep: {
      score: sleepScore,
      hours: sleepHours,
      minutes: sleepMinutes,
      quality: sleepQuality,
      stages: sleepStages,
    },
    hrv: {
      value: hrvVal,
      avg7d: hrvAvg7d,
      delta: hrvDelta,
    },
    restingHr: {
      value: rhrVal,
      avg7d: rhrAvg7d,
      delta: rhrDelta,
    },
    steps: {
      count: stepsCount,
      target: stepsTarget,
      pct: stepsPct,
      pctRaw: stepsPctRaw,
      neatKcal,
    },
  }
}

function weekStepsBlock(S, startDate, today, target) {
  const days = []
  let totalSteps = 0
  let loggedDays = 0
  let daysOnTarget = 0

  for (let i = 0; i < 7; i++) {
    const iso = shiftISO(startDate, i)
    const dObj = new Date(iso + 'T12:00:00')
    const bio = biometricsOfDay(S, iso)
    const steps = bio?.steps ?? null
    if (steps != null && steps > 0) {
      totalSteps += steps
      loggedDays += 1
      if (steps >= target) daysOnTarget += 1
    }
    days.push({
      iso,
      dayLabel: DAYS[dObj.getDay()],
      dayNum: dObj.getDate(),
      steps,
      target,
      pct: steps != null && target > 0 ? clamp(Math.round((steps / target) * 100), 0, 100) : 0,
      hitTarget: steps != null && steps >= target,
      isToday: iso === today,
      isFuture: iso > today,
    })
  }

  const avgSteps = loggedDays > 0 ? Math.round(totalSteps / loggedDays) : null
  return {
    startDate,
    endDate: shiftISO(startDate, 6),
    days,
    totalSteps,
    loggedDays,
    daysOnTarget,
    avgSteps,
  }
}

/**
 * Computes weekly step averages, daily breakdown, and comparison against the prior week
 * for a given `weekOffset` (0 = current week, -1 = previous week, etc.).
 */
export function weeklyStepsSummary(S, weekOffset = 0, now = Date.now()) {
  const today = isoOf(new Date(now)) || todayISO()
  const ws = weekStartOf(S)
  const safeOffset = Math.min(0, Math.trunc(Number(weekOffset) || 0))
  const curWkStart = isoOf(startOfWeek(today, ws))
  const targetStart = shiftISO(curWkStart, safeOffset * 7)
  const prevStart = shiftISO(targetStart, -7)
  const target = Number(S?.stepGoal) > 0 ? Math.round(Number(S.stepGoal)) : 10000

  const current = weekStepsBlock(S, targetStart, today, target)
  const previous = weekStepsBlock(S, prevStart, today, target)
  const deltaFromPrev = current.avgSteps != null && previous.avgSteps != null
    ? current.avgSteps - previous.avgSteps
    : null

  return {
    weekOffset: safeOffset,
    target,
    ...current,
    prevAvgSteps: previous.avgSteps,
    deltaFromPrev,
  }
}
