import { uid, todayISO } from './format.js'

/** Locale-safe Turkish ASCII folding + lowercase for consistent search matching. */
export function foldTurkish(str) {
  return String(str || '')
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .replace(/ı/g, 'i')
    .replace(/Ğ/g, 'g')
    .replace(/ğ/g, 'g')
    .replace(/Ü/g, 'u')
    .replace(/ü/g, 'u')
    .replace(/Ş/g, 's')
    .replace(/ş/g, 's')
    .replace(/Ö/g, 'o')
    .replace(/ö/g, 'o')
    .replace(/Ç/g, 'c')
    .replace(/ç/g, 'c')
    .toLowerCase()
}

export const DEFAULT_NUTRITION_GOALS = Object.freeze({
  kcal: 2200,
  protein: 160,
  carbs: 220,
  fat: 70,
})

export const MEAL_TYPES = Object.freeze(['breakfast', 'lunch', 'dinner', 'snacks'])

export const FOOD_NAME_MAX = 120
export const SERVING_MAX = 60
export const NUTRITION_NUM_MAX = 50000

const ISO = /^\d{4}-\d{2}-\d{2}$/
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const round1 = n => Math.round(n * 10) / 10
const round2 = n => Math.round(n * 100) / 100
const pad2 = n => String(n).padStart(2, '0')

/** DST-safe calendar day arithmetic at local noon. */
export function shiftISO(dateISO, deltaDays = 0) {
  if (!ISO.test(String(dateISO || ''))) return ''
  const d = new Date(dateISO + 'T12:00:00')
  if (Number.isNaN(d.getTime())) return ''
  d.setDate(d.getDate() + Math.trunc(Number(deltaDays) || 0))
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

export function cleanKcal(v, fallback = 0) {
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0) return fallback
  return Math.round(Math.min(n, NUTRITION_NUM_MAX))
}

export function cleanMacro(v, fallback = 0) {
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0) return fallback
  return round1(Math.min(n, NUTRITION_NUM_MAX))
}

function cleanGoalNum(v, fallback) {
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.round(Math.min(n, NUTRITION_NUM_MAX))
}

/** Standard Atwater estimate: 4 kcal/g protein, 4 kcal/g carbs, 9 kcal/g fat. */
export function kcalFromMacros(protein, carbs, fat) {
  return Math.round(cleanMacro(protein) * 4 + cleanMacro(carbs) * 4 + cleanMacro(fat) * 9)
}

/** Calorie and percentage breakdown for protein, carbs, and fat targets/intake. */
export function macroBreakdown(protein, carbs, fat) {
  const pG = cleanMacro(protein)
  const cG = cleanMacro(carbs)
  const fG = cleanMacro(fat)
  const proteinKcal = Math.round(pG * 4)
  const carbsKcal = Math.round(cG * 4)
  const fatKcal = Math.round(fG * 9)
  const kcal = proteinKcal + carbsKcal + fatKcal
  if (!(kcal > 0)) {
    return {
      kcal: 0,
      proteinKcal: 0,
      carbsKcal: 0,
      fatKcal: 0,
      proteinPct: 0,
      carbsPct: 0,
      fatPct: 0,
      shares: { protein: 0, carbs: 0, fat: 0 },
    }
  }
  const raw = [
    (proteinKcal / kcal) * 100,
    (carbsKcal / kcal) * 100,
    (fatKcal / kcal) * 100,
  ]
  const floors = raw.map(x => Math.floor(x))
  let rem = 100 - (floors[0] + floors[1] + floors[2])
  const order = [0, 1, 2].sort((a, b) => (raw[b] - floors[b]) - (raw[a] - floors[a]))
  for (let i = 0; i < order.length && rem > 0; i++, rem--) {
    floors[order[i]] += 1
  }
  return {
    kcal,
    proteinKcal,
    carbsKcal,
    fatKcal,
    proteinPct: floors[0],
    carbsPct: floors[1],
    fatPct: floors[2],
    shares: {
      protein: proteinKcal / kcal,
      carbs: carbsKcal / kcal,
      fat: fatKcal / kcal,
    },
  }
}

/** Scales a 1x food's calories and macros by `qty` servings/multiplier. */
export function scaleFoodMacros(base, qty = 1) {
  const qRaw = Number(qty)
  const q = Number.isFinite(qRaw) && qRaw > 0 ? round2(Math.min(qRaw, 1000)) : 1
  return {
    qty: q,
    kcal: cleanKcal((Number(base?.kcal) || 0) * q),
    protein: cleanMacro((Number(base?.protein) || 0) * q),
    carbs: cleanMacro((Number(base?.carbs) || 0) * q),
    fat: cleanMacro((Number(base?.fat) || 0) * q),
  }
}

/** Extracts grams/ml from a serving label like `"150 g"`, `"1 avuç (80 g)"`, or `"200 ml"`. */
export function parseGramsFromServing(serving, fallback = null) {
  const s = typeof serving === 'string' ? serving.trim() : ''
  if (!s) return fallback
  const paren = s.match(/\(\s*(\d+(?:[.,]\d+)?)\s*(?:g|gr|gram|grams|ml)\b/i)
  const direct = paren || s.match(/(\d+(?:[.,]\d+)?)\s*(?:g|gr|gram|grams|ml)\b/i)
  if (!direct) return fallback
  const n = Number(direct[1].replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0) return fallback
  return round1(Math.min(n, NUTRITION_NUM_MAX))
}

/** Total grams for a meal entry (multiplying serving grams by legacy `qty` when > 0), or null if non-gram. */
export function entryTotalGrams(entry) {
  if (!isMap(entry)) return null
  const g = parseGramsFromServing(entry.serving, null)
  if (!(g > 0)) return null
  const q = Number(entry.qty)
  const mult = Number.isFinite(q) && q > 0 ? q : 1
  return round1(Math.min(g * mult, NUTRITION_NUM_MAX))
}

/** Formats an entry's serving as clean total grams (e.g. `"75 g"`), falling back to raw serving if non-gram. */
export function formatEntryServing(entry) {
  const g = entryTotalGrams(entry)
  if (g != null && g > 0) return `${g} g`
  return typeof entry?.serving === 'string' ? entry.serving.trim() : ''
}

/** Derives canonical per-100g nutrition values from any food/entry object. */
export function per100gOfFood(food) {
  if (!isMap(food)) return { kcal: 0, protein: 0, carbs: 0, fat: 0 }
  if (isMap(food.per100g)) {
    return {
      kcal: cleanKcal(food.per100g.kcal),
      protein: cleanMacro(food.per100g.protein),
      carbs: cleanMacro(food.per100g.carbs),
      fat: cleanMacro(food.per100g.fat),
    }
  }
  const baseGrams = Number(food.gramsPerServing) > 0
    ? Number(food.gramsPerServing)
    : parseGramsFromServing(food.serving, 100)
  const ratio = baseGrams > 0 ? 100 / baseGrams : 1
  return {
    kcal: cleanKcal((Number(food.kcal) || 0) * ratio),
    protein: cleanMacro((Number(food.protein) || 0) * ratio),
    carbs: cleanMacro((Number(food.carbs) || 0) * ratio),
    fat: cleanMacro((Number(food.fat) || 0) * ratio),
  }
}

/** Scales a food item directly to `grams` (1..5000 g) and returns canonical gram-only entry values. */
export function scaleFoodGrams(food, grams = 100) {
  const gRaw = Number(grams)
  const g = Number.isFinite(gRaw) && gRaw > 0 ? round1(Math.max(1, Math.min(5000, gRaw))) : 100
  const p100 = per100gOfFood(food)
  const ratio = g / 100
  return {
    grams: g,
    serving: `${g} g`,
    qty: 1,
    per100g: p100,
    kcal: cleanKcal(p100.kcal * ratio),
    protein: cleanMacro(p100.protein * ratio),
    carbs: cleanMacro(p100.carbs * ratio),
    fat: cleanMacro(p100.fat * ratio),
  }
}

/** Returns 4 category/portion-aware gram preset chips for quick entry. */
export function smartGramPresets(food) {
  const cat = String(food?.category || '').toLowerCase()
  const defG = Number(food?.gramsPerServing) > 0
    ? Number(food.gramsPerServing)
    : parseGramsFromServing(food?.serving, 100)
  if (cat === 'oil' || cat === 'nut' || defG <= 25) return [5, 10, 15, 30]
  if (cat === 'supplement' || defG <= 50) return [15, 30, 50, 100]
  if (cat === 'beverage' || defG >= 200) return [100, 150, 200, 250]
  return [50, 100, 150, 200]
}

/** Suggests the most likely meal slot based on local time of day. */
export function suggestMealForTime(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date)
  const h = Number.isNaN(d.getTime()) ? 12 : d.getHours()
  if (h >= 5 && h < 11) return 'breakfast'
  if (h >= 11 && h < 16) return 'lunch'
  if (h >= 16 && h < 21) return 'dinner'
  return 'snacks'
}

/** Normalized daily calorie & macro targets from state `S` (tolerant of missing/partial keys). */
export function nutritionGoalsOf(S) {
  const raw = isMap(S?.nutritionGoals) ? S.nutritionGoals : {}
  return {
    kcal: cleanGoalNum(raw.kcal, DEFAULT_NUTRITION_GOALS.kcal),
    protein: cleanGoalNum(raw.protein, DEFAULT_NUTRITION_GOALS.protein),
    carbs: cleanGoalNum(raw.carbs, DEFAULT_NUTRITION_GOALS.carbs),
    fat: cleanGoalNum(raw.fat, DEFAULT_NUTRITION_GOALS.fat),
  }
}

export function emptyMeals() {
  return { breakfast: [], lunch: [], dinner: [], snacks: [] }
}

/** Normalized meal entry, or null if malformed / completely blank. */
export function normalizeMealEntry(raw) {
  if (!isMap(raw)) return null
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, FOOD_NAME_MAX) : ''
  const serving = typeof raw.serving === 'string' ? raw.serving.trim().slice(0, SERVING_MAX) : ''
  const kcal = cleanKcal(raw.kcal)
  const protein = cleanMacro(raw.protein)
  const carbs = cleanMacro(raw.carbs)
  const fat = cleanMacro(raw.fat)
  if (!name && kcal === 0 && protein === 0 && carbs === 0 && fat === 0) return null
  const q = Number(raw.qty)
  const qty = Number.isFinite(q) && q > 0 ? round2(Math.min(q, 1000)) : 1
  const id = raw.id != null && String(raw.id).trim() ? String(raw.id).trim() : uid()
  const out = { id, name, serving, qty, kcal, protein, carbs, fat }
  if (typeof raw.foodId === 'string' && raw.foodId.trim()) out.foodId = raw.foodId.trim()
  if (Number.isFinite(Number(raw.at)) && Number(raw.at) > 0) out.at = Math.round(Number(raw.at))
  return out
}

/** Normalized wellness/biometric record `{ sleepHours?, sleepQuality?, steps?, activeMin?, energy?, hrv?, restingHr?, sleepScore?, sleepDeepMin?, sleepRemMin?, sleepLightMin? }`, or null when empty. */
export function normalizeWellness(raw) {
  if (!isMap(raw)) return null
  const out = {}
  const sh = Number(raw.sleepHours)
  if (Number.isFinite(sh) && sh > 0) out.sleepHours = round1(Math.min(24, Math.max(0.5, sh)))
  const sq = Number(raw.sleepQuality)
  if (Number.isFinite(sq) && sq >= 1 && sq <= 5) out.sleepQuality = Math.round(sq)
  const st = Number(raw.steps)
  if (Number.isFinite(st) && st > 0) out.steps = Math.round(Math.min(200000, st))
  const am = Number(raw.activeMin)
  if (Number.isFinite(am) && am > 0) out.activeMin = Math.round(Math.min(1440, am))
  const en = Number(raw.energy)
  if (Number.isFinite(en) && en >= 1 && en <= 5) out.energy = Math.round(en)
  const hrv = Number(raw.hrv)
  if (Number.isFinite(hrv) && hrv >= 5 && hrv <= 300) out.hrv = Math.round(hrv)
  const rhr = Number(raw.restingHr)
  if (Number.isFinite(rhr) && rhr >= 25 && rhr <= 220) out.restingHr = Math.round(rhr)
  const sc = Number(raw.sleepScore)
  if (Number.isFinite(sc) && sc >= 1 && sc <= 100) out.sleepScore = Math.round(sc)
  const sd = Number(raw.sleepDeepMin)
  if (Number.isFinite(sd) && sd > 0) out.sleepDeepMin = Math.round(Math.min(720, sd))
  const sr = Number(raw.sleepRemMin)
  if (Number.isFinite(sr) && sr > 0) out.sleepRemMin = Math.round(Math.min(720, sr))
  const sl = Number(raw.sleepLightMin)
  if (Number.isFinite(sl) && sl > 0) out.sleepLightMin = Math.round(Math.min(960, sl))
  return Object.keys(out).length > 0 ? out : null
}

/** Normalized day record `{ meals: { breakfast, lunch, dinner, snacks }, _ts, waterMl?, wellness? }` for `dateISO`. */
export function nutritionDay(S, dateISO) {
  const logs = isMap(S?.nutritionLogs) ? S.nutritionLogs : {}
  const raw = ISO.test(String(dateISO || '')) && isMap(logs[dateISO]) ? logs[dateISO] : null
  const meals = emptyMeals()
  if (raw && isMap(raw.meals)) {
    for (const m of MEAL_TYPES) {
      if (!Array.isArray(raw.meals[m])) continue
      meals[m] = raw.meals[m].map(normalizeMealEntry).filter(Boolean)
    }
  }
  const waterMl = cleanKcal(raw?.waterMl, 0)
  const wellness = normalizeWellness(raw?.wellness)
  const out = { meals, _ts: Number(raw?._ts) || 0 }
  if (waterMl > 0) out.waterMl = waterMl
  if (wellness) out.wellness = wellness
  return out
}

/** Daily sleep & activity wellness metrics for `dateISO` (nulls when unlogged). */
export function wellnessOfDay(S, dateISO) {
  const logs = isMap(S?.nutritionLogs) ? S.nutritionLogs : {}
  const raw = ISO.test(String(dateISO || '')) && isMap(logs[dateISO]) ? logs[dateISO] : null
  const w = normalizeWellness(raw?.wellness)
  return {
    sleepHours: w?.sleepHours ?? null,
    sleepQuality: w?.sleepQuality ?? null,
    steps: w?.steps ?? null,
    activeMin: w?.activeMin ?? null,
    energy: w?.energy ?? null,
  }
}

/** Updates one or more daily sleep/activity wellness fields on `dateISO` (`0`/`null`/`''` clears) and stamps `_ts`. */
export function setDayWellness(s, dateISO, patch, now = Date.now()) {
  if (!isMap(s) || !ISO.test(String(dateISO || '')) || !isMap(patch)) return null
  if (!isMap(s.nutritionLogs)) s.nutritionLogs = {}
  const day = nutritionDay(s, dateISO)
  const merged = { ...(day.wellness || {}) }
  for (const k of ['sleepHours', 'sleepQuality', 'steps', 'activeMin', 'energy', 'hrv', 'restingHr', 'sleepScore', 'sleepDeepMin', 'sleepRemMin', 'sleepLightMin']) {
    if (!Object.prototype.hasOwnProperty.call(patch, k)) continue
    const v = patch[k]
    if (v === null || v === undefined || v === '' || Number(v) <= 0) delete merged[k]
    else merged[k] = Number(v)
  }
  const next = normalizeWellness(merged)
  if (next) day.wellness = next
  else delete day.wellness
  day._ts = Math.max(Number(now) || 0, day._ts + 1)
  s.nutritionLogs[dateISO] = day
  return next
}

/** Water intake (in ml) logged on `dateISO`. */
export function waterOfDay(S, dateISO) {
  const logs = isMap(S?.nutritionLogs) ? S.nutritionLogs : {}
  const raw = ISO.test(String(dateISO || '')) && isMap(logs[dateISO]) ? logs[dateISO] : null
  return cleanKcal(raw?.waterMl, 0)
}

/** Increments or decrements water intake (in ml, clamped 0..20000) on `dateISO` and stamps `_ts`. */
export function addWater(s, dateISO, deltaMl, now = Date.now()) {
  if (!isMap(s) || !ISO.test(String(dateISO || ''))) return 0
  if (!isMap(s.nutritionLogs)) s.nutritionLogs = {}
  const day = nutritionDay(s, dateISO)
  const cur = cleanKcal(day.waterMl, 0)
  const next = Math.max(0, Math.min(20000, Math.round(cur + (Number(deltaMl) || 0))))
  if (next > 0) day.waterMl = next
  else delete day.waterMl
  day._ts = Math.max(Number(now) || 0, day._ts + 1)
  s.nutritionLogs[dateISO] = day
  return next
}

/** Whether a day record (`{ meals }`) carries at least one logged food item. */
export function hasLoggedMeals(day) {
  if (!isMap(day?.meals)) return false
  return MEAL_TYPES.some(m => Array.isArray(day.meals[m]) && day.meals[m].some(e => normalizeMealEntry(e) != null))
}

/** Whether state `S` holds any custom foods, meal templates, or logged nutrition entries (for `useStore` `hasData`). */
export function hasNutritionData(S) {
  if (!isMap(S)) return false
  if (Array.isArray(S.customFoods) && S.customFoods.length > 0) return true
  if (Array.isArray(S.mealTemplates) && S.mealTemplates.length > 0) return true
  if (!isMap(S.nutritionLogs)) return false
  return Object.values(S.nutritionLogs).some(
    d => hasLoggedMeals(d) || cleanKcal(d?.waterMl, 0) > 0 || normalizeWellness(d?.wellness) != null
  )
}

/** Summed `{ kcal, protein, carbs, fat }` for one meal's entries array. */
export function mealTotals(entries) {
  let kcal = 0, protein = 0, carbs = 0, fat = 0
  for (const raw of Array.isArray(entries) ? entries : []) {
    const it = normalizeMealEntry(raw)
    if (!it) continue
    kcal += it.kcal
    protein += it.protein
    carbs += it.carbs
    fat += it.fat
  }
  return {
    kcal: Math.round(kcal),
    protein: round1(protein),
    carbs: round1(carbs),
    fat: round1(fat),
  }
}

/** Summed `{ kcal, protein, carbs, fat }` across all four meals of a day record. */
export function dayTotals(day) {
  let kcal = 0, protein = 0, carbs = 0, fat = 0
  const meals = isMap(day?.meals) ? day.meals : {}
  for (const m of MEAL_TYPES) {
    const sub = mealTotals(meals[m])
    kcal += sub.kcal
    protein += sub.protein
    carbs += sub.carbs
    fat += sub.fat
  }
  return {
    kcal: Math.round(kcal),
    protein: round1(protein),
    carbs: round1(carbs),
    fat: round1(fat),
  }
}

/** Chronological daily intake window ending on `endISO` (default 7 days). */
export function nutritionHistoryWindow(S, endISO, days = 7) {
  if (!ISO.test(String(endISO || ''))) return []
  const count = Math.max(1, Math.min(365, Math.trunc(Number(days) || 7)))
  const goals = nutritionGoalsOf(S)
  const out = []
  for (let i = count - 1; i >= 0; i--) {
    const date = shiftISO(endISO, -i)
    const day = nutritionDay(S, date)
    const tot = dayTotals(day)
    const logged = hasLoggedMeals(day)
    out.push({
      date,
      kcal: tot.kcal,
      protein: tot.protein,
      carbs: tot.carbs,
      fat: tot.fat,
      goalKcal: goals.kcal,
      ratio: goals.kcal > 0 ? round2(tot.kcal / goals.kcal) : 0,
      over: goals.kcal > 0 && tot.kcal > goals.kcal,
      logged,
    })
  }
  return out
}

/** Normalized custom food entry, or null if invalid / unnamed. */
export function normalizeCustomFood(raw) {
  if (!isMap(raw)) return null
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, FOOD_NAME_MAX) : ''
  if (!name) return null
  const serving = typeof raw.serving === 'string' ? raw.serving.trim().slice(0, SERVING_MAX) : ''
  const id = raw.id != null && String(raw.id).trim() ? String(raw.id).trim() : uid()
  const out = {
    id,
    name,
    serving,
    kcal: cleanKcal(raw.kcal),
    protein: cleanMacro(raw.protein),
    carbs: cleanMacro(raw.carbs),
    fat: cleanMacro(raw.fat),
    fav: Boolean(raw.fav),
    _ts: Number(raw._ts) || 0,
  }
  if (raw.barcode != null && String(raw.barcode).trim()) {
    const cleanBarcode = String(raw.barcode).trim().replace(/[\s-]+/g, '').slice(0, 64)
    if (cleanBarcode) out.barcode = cleanBarcode
  }
  if (typeof raw.brand === 'string' && raw.brand.trim()) {
    out.brand = raw.brand.trim().slice(0, 80)
  }
  const gps = Number(raw.gramsPerServing)
  if (Number.isFinite(gps) && gps > 0) {
    out.gramsPerServing = round1(Math.min(gps, NUTRITION_NUM_MAX))
  }
  if (isMap(raw.per100g)) {
    out.per100g = {
      kcal: cleanKcal(raw.per100g.kcal),
      protein: cleanMacro(raw.per100g.protein),
      carbs: cleanMacro(raw.per100g.carbs),
      fat: cleanMacro(raw.per100g.fat),
    }
  }
  return out
}

/** Clean list of saved custom foods from state `S`. */
export function customFoodsOf(S) {
  if (!Array.isArray(S?.customFoods)) return []
  return S.customFoods.map(normalizeCustomFood).filter(Boolean)
}

/** Saved custom foods sorted with favourites pinned first, then newest `_ts` first. */
export function sortedCustomFoods(S) {
  return [...customFoodsOf(S)].sort((a, b) => (Number(b.fav) - Number(a.fav)) || ((b._ts || 0) - (a._ts || 0)))
}

/** Updates `s.nutritionGoals` in a store draft `s` and returns the normalized goals. */
export function setNutritionGoals(s, patch) {
  if (!isMap(s)) return DEFAULT_NUTRITION_GOALS
  const cur = nutritionGoalsOf(s)
  const next = nutritionGoalsOf({ nutritionGoals: { ...cur, ...(isMap(patch) ? patch : {}) } })
  s.nutritionGoals = next
  return next
}

/** Appends a normalized meal entry to `s.nutritionLogs[dateISO].meals[meal]`, stamped `now`. */
export function addMealEntry(s, dateISO, meal, item, now = Date.now()) {
  if (!isMap(s) || !ISO.test(String(dateISO || ''))) return null
  const mealKey = MEAL_TYPES.includes(meal) ? meal : 'snacks'
  const entry = normalizeMealEntry({ ...item, id: item?.id || uid(), at: item?.at || now })
  if (!entry) return null
  if (!isMap(s.nutritionLogs)) s.nutritionLogs = {}
  const day = nutritionDay(s, dateISO)
  day.meals[mealKey].push(entry)
  day._ts = Math.max(Number(now) || 0, day._ts + 1)
  s.nutritionLogs[dateISO] = day
  return entry
}

/** Copies all entries of `meal` from `fromISO` into `toISO` with fresh IDs; returns added entries. */
export function copyMealEntries(s, fromISO, toISO, meal, now = Date.now()) {
  if (!isMap(s) || !ISO.test(String(fromISO || '')) || !ISO.test(String(toISO || '')) || fromISO === toISO) return []
  if (!MEAL_TYPES.includes(meal)) return []
  const srcDay = nutritionDay(s, fromISO)
  const srcItems = srcDay.meals[meal]
  if (!srcItems.length) return []
  if (!isMap(s.nutritionLogs)) s.nutritionLogs = {}
  const dstDay = nutritionDay(s, toISO)
  const added = []
  for (let i = 0; i < srcItems.length; i++) {
    const clone = normalizeMealEntry({ ...srcItems[i], id: uid(), at: (Number(now) || Date.now()) + i })
    if (!clone) continue
    dstDay.meals[meal].push(clone)
    added.push(clone)
  }
  if (!added.length) return []
  dstDay._ts = Math.max(Number(now) || 0, dstDay._ts + 1)
  s.nutritionLogs[toISO] = dstDay
  return added
}

/** Copies all four meals from `fromISO` into `toISO` with fresh IDs; returns `{ count, entriesByMeal }`. */
export function copyDayEntries(s, fromISO, toISO, now = Date.now()) {
  const entriesByMeal = emptyMeals()
  if (!isMap(s) || !ISO.test(String(fromISO || '')) || !ISO.test(String(toISO || '')) || fromISO === toISO) {
    return { count: 0, entriesByMeal }
  }
  const srcDay = nutritionDay(s, fromISO)
  if (!hasLoggedMeals(srcDay)) return { count: 0, entriesByMeal }
  if (!isMap(s.nutritionLogs)) s.nutritionLogs = {}
  const dstDay = nutritionDay(s, toISO)
  let count = 0
  for (const meal of MEAL_TYPES) {
    for (const item of srcDay.meals[meal]) {
      const clone = normalizeMealEntry({ ...item, id: uid(), at: (Number(now) || Date.now()) + count })
      if (!clone) continue
      dstDay.meals[meal].push(clone)
      entriesByMeal[meal].push(clone)
      count += 1
    }
  }
  if (count > 0) {
    dstDay._ts = Math.max(Number(now) || 0, dstDay._ts + 1)
    s.nutritionLogs[toISO] = dstDay
  }
  return { count, entriesByMeal }
}

/** Re-inserts a removed meal entry at `index` (for Undo), stamped `now`. */
export function restoreMealEntry(s, dateISO, meal, entry, index = -1, now = Date.now()) {
  if (!isMap(s) || !ISO.test(String(dateISO || ''))) return null
  const mealKey = MEAL_TYPES.includes(meal) ? meal : 'snacks'
  const clean = normalizeMealEntry(entry)
  if (!clean) return null
  if (!isMap(s.nutritionLogs)) s.nutritionLogs = {}
  const day = nutritionDay(s, dateISO)
  if (day.meals[mealKey].some(x => x.id === clean.id)) return clean
  const list = day.meals[mealKey]
  if (Number.isInteger(index) && index >= 0 && index <= list.length) list.splice(index, 0, clean)
  else list.push(clean)
  day._ts = Math.max(Number(now) || 0, day._ts + 1)
  s.nutritionLogs[dateISO] = day
  return clean
}

/**
 * Updates an existing meal entry in `s.nutritionLogs[dateISO]` (and moves it if `patch.meal` is
 * another valid meal key), stamped `now`. Returns the updated entry, or null if not found.
 */
export function updateMealEntry(s, dateISO, meal, entryId, patch, now = Date.now()) {
  if (!isMap(s) || !ISO.test(String(dateISO || '')) || entryId == null || !isMap(patch)) return null
  if (!isMap(s.nutritionLogs)) return null
  const day = nutritionDay(s, dateISO)
  const id = String(entryId)
  const searchMeals = MEAL_TYPES.includes(meal) ? [meal, ...MEAL_TYPES.filter(m => m !== meal)] : MEAL_TYPES
  for (const fromMeal of searchMeals) {
    const idx = day.meals[fromMeal].findIndex(x => x.id === id)
    if (idx < 0) continue
    const cur = day.meals[fromMeal][idx]
    const targetMeal = MEAL_TYPES.includes(patch.meal) ? patch.meal : fromMeal
    const { meal: _omitMeal, ...rest } = patch
    const updated = normalizeMealEntry({ ...cur, ...rest, id: cur.id })
    if (!updated) return null
    if (targetMeal === fromMeal) {
      day.meals[fromMeal][idx] = updated
    } else {
      day.meals[fromMeal].splice(idx, 1)
      day.meals[targetMeal].push(updated)
    }
    day._ts = Math.max(Number(now) || 0, day._ts + 1)
    s.nutritionLogs[dateISO] = day
    return updated
  }
  return null
}

/**
 * Removes `entryId` from `s.nutritionLogs[dateISO]`. Keeps a stamped `{ meals, _ts: now }` record
 * even when the day becomes empty so multi-device `mergeStampedMap` propagates the removal.
 */
export function removeMealEntry(s, dateISO, meal, entryId, now = Date.now()) {
  if (!isMap(s) || !ISO.test(String(dateISO || '')) || entryId == null) return null
  if (!isMap(s.nutritionLogs) || !isMap(s.nutritionLogs[dateISO])) return null
  const day = nutritionDay(s, dateISO)
  const id = String(entryId)
  const searchMeals = MEAL_TYPES.includes(meal) ? [meal, ...MEAL_TYPES.filter(m => m !== meal)] : MEAL_TYPES
  for (const m of searchMeals) {
    const idx = day.meals[m].findIndex(x => x.id === id)
    if (idx < 0) continue
    const [removed] = day.meals[m].splice(idx, 1)
    day._ts = Math.max(Number(now) || 0, day._ts + 1)
    s.nutritionLogs[dateISO] = day
    return removed
  }
  return null
}

/** Creates or updates a saved food in `s.customFoods` (preserving sync `_f`/`_u` metadata). */
export function upsertCustomFood(s, food, now = Date.now()) {
  if (!isMap(s) || !isMap(food)) return null
  if (!Array.isArray(s.customFoods)) s.customFoods = []
  const wantId = food.id != null && String(food.id).trim() ? String(food.id).trim() : null
  const idx = wantId ? s.customFoods.findIndex(x => x && String(x.id) === wantId) : -1
  if (idx >= 0) {
    const prev = s.customFoods[idx]
    const ts = Math.max(Number(now) || 0, (Number(prev?._ts) || 0) + 1)
    const clean = normalizeCustomFood({ ...prev, ...food, id: prev.id, _ts: ts })
    if (!clean) return null
    const merged = {
      ...(isMap(prev._f) ? { _f: prev._f } : {}),
      ...(isMap(prev._u) ? { _u: prev._u } : {}),
      ...clean,
    }
    s.customFoods[idx] = merged
    return normalizeCustomFood(merged)
  }
  const clean = normalizeCustomFood({ ...food, id: wantId || uid(), _ts: Math.max(Number(now) || 0, 1) })
  if (!clean) return null
  s.customFoods.unshift(clean)
  return clean
}

/** Removes a saved food from `s.customFoods` by id and returns the removed normalized food. */
export function removeCustomFood(s, foodId) {
  if (!isMap(s) || !Array.isArray(s.customFoods) || foodId == null) return null
  const id = String(foodId)
  const idx = s.customFoods.findIndex(x => x && String(x.id) === id)
  if (idx < 0) return null
  const [removed] = s.customFoods.splice(idx, 1)
  return normalizeCustomFood(removed) || removed
}

/** Re-inserts a deleted custom food (preserving its `id` so `stampDeletions` records `-now`). */
export function restoreCustomFood(s, food, index = 0) {
  if (!isMap(s) || !isMap(food)) return null
  if (!Array.isArray(s.customFoods)) s.customFoods = []
  const clean = normalizeCustomFood(food)
  if (!clean) return null
  if (s.customFoods.some(x => x && String(x.id) === clean.id)) return clean
  const raw = {
    ...(isMap(food._f) ? { _f: food._f } : {}),
    ...(isMap(food._u) ? { _u: food._u } : {}),
    ...clean,
  }
  if (Number.isInteger(index) && index >= 0 && index <= s.customFoods.length) s.customFoods.splice(index, 0, raw)
  else s.customFoods.unshift(raw)
  return clean
}

/** Deduplicated recently logged foods across `S.nutritionLogs` (newest date & entry first). */
export function recentFoodsFromLogs(S, limit = 15) {
  if (!isMap(S?.nutritionLogs) || !(limit > 0)) return []
  const dates = Object.keys(S.nutritionLogs).filter(k => ISO.test(k)).sort().reverse()
  const mealOrder = [...MEAL_TYPES].reverse()
  const seen = new Set()
  const out = []
  for (const d of dates) {
    const raw = S.nutritionLogs[d]
    if (!isMap(raw?.meals)) continue
    for (const m of mealOrder) {
      const items = Array.isArray(raw.meals[m]) ? raw.meals[m] : []
      for (let i = items.length - 1; i >= 0; i--) {
        const it = normalizeMealEntry(items[i])
        if (!it || !it.name) continue
        const key = it.foodId ? `id:${it.foodId}` : `n:${it.name.toLowerCase()}|${it.serving.toLowerCase()}`
        if (seen.has(key)) continue
        seen.add(key)
        const baseQty = it.qty > 0 ? it.qty : 1
        out.push({
          name: it.name,
          serving: it.serving,
          kcal: cleanKcal(it.kcal / baseQty),
          protein: cleanMacro(it.protein / baseQty),
          carbs: cleanMacro(it.carbs / baseQty),
          fat: cleanMacro(it.fat / baseQty),
          ...(it.foodId ? { foodId: it.foodId } : {}),
        })
        if (out.length >= limit) return out
      }
    }
  }
  return out
}

/** Counts how often each food (by `foodId` and folded name) has been logged across `S.nutritionLogs`. */
export function foodFrequencyMap(S) {
  const counts = new Map()
  if (!isMap(S?.nutritionLogs)) return counts
  for (const raw of Object.values(S.nutritionLogs)) {
    if (!isMap(raw?.meals)) continue
    for (const m of MEAL_TYPES) {
      const items = Array.isArray(raw.meals[m]) ? raw.meals[m] : []
      for (const item of items) {
        const it = normalizeMealEntry(item)
        if (!it) continue
        if (it.foodId) counts.set(it.foodId, (counts.get(it.foodId) || 0) + 1)
        if (it.name) {
          const nk = foldTurkish(it.name)
          counts.set(nk, (counts.get(nk) || 0) + 1)
        }
      }
    }
  }
  return counts
}

/** Returns most frequently logged foods for a specific meal slot (`breakfast`/`lunch`/`dinner`/`snacks`). */
export function frequentFoodsForMeal(S, meal, limit = 6) {
  if (!isMap(S?.nutritionLogs) || !(limit > 0)) return []
  const mealKey = MEAL_TYPES.includes(meal) ? meal : 'snacks'
  const dates = Object.keys(S.nutritionLogs).filter(k => ISO.test(k)).sort().reverse()
  const byKey = new Map()
  for (const d of dates) {
    const items = Array.isArray(S.nutritionLogs[d]?.meals?.[mealKey]) ? S.nutritionLogs[d].meals[mealKey] : []
    for (let i = items.length - 1; i >= 0; i--) {
      const it = normalizeMealEntry(items[i])
      if (!it || !it.name) continue
      const key = it.foodId ? `id:${it.foodId}` : `n:${foldTurkish(it.name)}`
      const totalG = entryTotalGrams(it)
      const p100 = per100gOfFood({
        ...it,
        gramsPerServing: totalG || 100,
      })
      const existing = byKey.get(key)
      if (existing) {
        existing.count += 1
      } else {
        const g = totalG || 100
        const ratio = g / 100
        byKey.set(key, {
          count: 1,
          lastAt: it.at || 0,
          food: {
            ...(it.foodId ? { id: it.foodId, foodId: it.foodId } : {}),
            name: it.name,
            serving: totalG ? `${totalG} g` : it.serving,
            gramsPerServing: totalG || 100,
            per100g: p100,
            kcal: cleanKcal(p100.kcal * ratio),
            protein: cleanMacro(p100.protein * ratio),
            carbs: cleanMacro(p100.carbs * ratio),
            fat: cleanMacro(p100.fat * ratio),
          },
        })
      }
    }
  }
  return [...byKey.values()]
    .sort((a, b) => (b.count - a.count) || (b.lastAt - a.lastAt))
    .slice(0, limit)
    .map(x => x.food)
}

/** Sorted (newest first) ISO dates in `S.nutritionLogs` that have at least one logged meal. */
export function loggedDatesOf(S) {
  if (!isMap(S?.nutritionLogs)) return []
  return Object.keys(S.nutritionLogs)
    .filter(k => ISO.test(k) && hasLoggedMeals(S.nutritionLogs[k]))
    .sort()
    .reverse()
}

/** Normalized meal template `{ id, name, items, _ts }`, or null if unnamed / empty. */
export function normalizeMealTemplate(raw) {
  if (!isMap(raw)) return null
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, FOOD_NAME_MAX) : ''
  if (!name) return null
  const rawItems = Array.isArray(raw.items) ? raw.items : []
  const items = rawItems
    .map(it => {
      const clean = normalizeMealEntry(it)
      if (!clean) return null
      const g = entryTotalGrams(clean)
      const out = {
        name: clean.name,
        serving: g ? `${g} g` : clean.serving,
        grams: g || 100,
        kcal: clean.kcal,
        protein: clean.protein,
        carbs: clean.carbs,
        fat: clean.fat,
      }
      if (clean.foodId) out.foodId = clean.foodId
      if (isMap(it?.per100g)) {
        out.per100g = {
          kcal: cleanKcal(it.per100g.kcal),
          protein: cleanMacro(it.per100g.protein),
          carbs: cleanMacro(it.per100g.carbs),
          fat: cleanMacro(it.per100g.fat),
        }
      }
      return out
    })
    .filter(Boolean)
  if (!items.length) return null
  const id = raw.id != null && String(raw.id).trim() ? String(raw.id).trim() : uid()
  return { id, name, items, _ts: Number(raw._ts) || 0 }
}

/** Saved meal templates sorted newest `_ts` first. */
export function mealTemplatesOf(S) {
  if (!Array.isArray(S?.mealTemplates)) return []
  return S.mealTemplates
    .map(normalizeMealTemplate)
    .filter(Boolean)
    .sort((a, b) => (b._ts || 0) - (a._ts || 0))
}

/** Creates or updates a meal template in `s.mealTemplates` (preserving sync `_f`/`_u` metadata). */
export function upsertMealTemplate(s, tpl, now = Date.now()) {
  if (!isMap(s) || !isMap(tpl)) return null
  if (!Array.isArray(s.mealTemplates)) s.mealTemplates = []
  const wantId = tpl.id != null && String(tpl.id).trim() ? String(tpl.id).trim() : null
  const idx = wantId ? s.mealTemplates.findIndex(x => x && String(x.id) === wantId) : -1
  if (idx >= 0) {
    const prev = s.mealTemplates[idx]
    const ts = Math.max(Number(now) || 0, (Number(prev?._ts) || 0) + 1)
    const clean = normalizeMealTemplate({ ...prev, ...tpl, id: prev.id, _ts: ts })
    if (!clean) return null
    const merged = {
      ...(isMap(prev._f) ? { _f: prev._f } : {}),
      ...(isMap(prev._u) ? { _u: prev._u } : {}),
      ...clean,
    }
    s.mealTemplates[idx] = merged
    return normalizeMealTemplate(merged)
  }
  const clean = normalizeMealTemplate({ ...tpl, id: wantId || uid(), _ts: Math.max(Number(now) || 0, 1) })
  if (!clean) return null
  s.mealTemplates.unshift(clean)
  return clean
}

/** Removes a meal template by id and returns the removed normalized template. */
export function removeMealTemplate(s, tplId) {
  if (!isMap(s) || !Array.isArray(s.mealTemplates) || tplId == null) return null
  const id = String(tplId)
  const idx = s.mealTemplates.findIndex(x => x && String(x.id) === id)
  if (idx < 0) return null
  const [removed] = s.mealTemplates.splice(idx, 1)
  return normalizeMealTemplate(removed) || removed
}

/** Logs every item in a saved meal template into `dateISO` / `meal` with clean gram servings. */
export function logMealTemplate(s, dateISO, meal, tpl, now = Date.now()) {
  if (!isMap(s) || !ISO.test(String(dateISO || '')) || !isMap(tpl)) return []
  const items = Array.isArray(tpl.items) ? tpl.items : []
  const added = []
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    const g = Number(it.grams) > 0 ? Number(it.grams) : parseGramsFromServing(it.serving, null)
    const entry = addMealEntry(s, dateISO, meal, {
      name: it.name,
      serving: g ? `${g} g` : (it.serving || ''),
      qty: 1,
      kcal: it.kcal,
      protein: it.protein,
      carbs: it.carbs,
      fat: it.fat,
      ...(it.foodId ? { foodId: it.foodId } : {}),
    }, (Number(now) || Date.now()) + i)
    if (entry) added.push(entry)
  }
  return added
}

/**
 * Calculates a 0-100 diet adherence score over the last N days (default 7).
 * Evaluates calorie precision (70%) and protein adherence (30%) on logged days.
 */
export function dietConsistencyScore(S, endISO, days = 7) {
  const resolvedEnd = ISO.test(String(endISO || '')) ? String(endISO) : todayISO()
  const dNum = Math.trunc(Number(days))
  const count = Number.isFinite(dNum) && dNum > 0 ? Math.min(365, dNum) : 7
  const goals = nutritionGoalsOf(S)
  const targetKcal = goals.kcal
  const targetProtein = goals.protein

  const history = []
  let dayScoresSum = 0
  let loggedDays = 0
  let loggedKcalSum = 0

  for (let i = count - 1; i >= 0; i--) {
    const date = shiftISO(resolvedEnd, -i)
    const day = nutritionDay(S, date)
    const tot = dayTotals(day)
    const logged = hasLoggedMeals(day)

    let dayScore = 0
    if (logged) {
      loggedDays += 1
      loggedKcalSum += tot.kcal

      // Calorie precision (70% weight of the day)
      let calPrecision = 0
      if (targetKcal > 0) {
        const delta = Math.abs(tot.kcal - targetKcal) / targetKcal
        if (delta <= 0.10) {
          calPrecision = 100
        } else if (delta <= 0.50) {
          calPrecision = Math.max(0, 100 * (1 - (delta - 0.10) / 0.40))
        } else {
          calPrecision = 0
        }
      }

      // Protein adherence (30% weight of the day)
      let proteinAdherence = 0
      if (targetProtein > 0) {
        if (tot.protein >= 0.9 * targetProtein) {
          proteinAdherence = 100
        } else {
          proteinAdherence = Math.max(0, Math.min(100, (tot.protein / (0.9 * targetProtein)) * 100))
        }
      } else {
        proteinAdherence = 100
      }

      dayScore = Math.round(0.7 * calPrecision + 0.3 * proteinAdherence)
    }

    dayScoresSum += dayScore

    const dObj = new Date(date + 'T12:00:00')
    const dow = Number.isNaN(dObj.getTime()) ? 0 : dObj.getDay()
    const dayNum = Number(date.slice(8, 10)) || 0

    history.push({
      date,
      kcal: tot.kcal,
      goalKcal: targetKcal,
      logged,
      score: dayScore,
      over: Boolean(targetKcal > 0 && tot.kcal > targetKcal),
      dow,
      dayNum,
    })
  }

  const score = Math.min(100, Math.max(0, Math.round(dayScoresSum / count)))
  const avgKcal = loggedDays > 0 ? Math.round(loggedKcalSum / loggedDays) : 0

  let tier = 'low'
  let label = 'Building habit'
  if (score >= 85) {
    tier = 'optimal'
    label = 'Optimal'
  } else if (score >= 70) {
    tier = 'good'
    label = 'Good'
  } else if (score >= 50) {
    tier = 'fair'
    label = 'Fair'
  }

  return {
    score,
    loggedDays,
    totalDays: count,
    avgKcal,
    goalKcal: targetKcal,
    tier,
    label,
    history,
  }
}

