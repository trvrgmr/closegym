/* Write tools for openGym MCP. Every write goes through the user's own openGym server
   (PUT /api/data with revision + write-id conflict retry, never writing state-<uid>.json
   directly) so every device merges the change on its next sync. */
import { z } from 'zod'
import { isoDate, entryView, withCustomsIndexed } from './tools.js'
import { localUid, invalidate } from './state.js'
import { apiConfig, apiFetch } from './api-client.js'
import { buildLoggedWorkout, appendLoggedWorkout, findDuplicate, BODY_PARTS, LOG_LIMITS } from '../../frontend/src/lib/log-workout.js'
import { friendlyDuration } from './labels.js'
import { uid } from '../../frontend/src/lib/format.js'
import {
  MEAL_TYPES,
  FOOD_NAME_MAX,
  SERVING_MAX,
  NUTRITION_NUM_MAX,
  cleanKcal,
  cleanMacro,
  kcalFromMacros,
  suggestMealForTime,
  addMealEntry,
  addWater,
  waterOfDay,
  nutritionDay,
  dayTotals,
  setDayWellness,
  normalizeWellness,
} from '../../frontend/src/lib/nutrition.js'
import {
  addWeighIn,
  cleanTime,
  timeOf,
  dailyModeOf,
  readingsOf,
  newReadingId,
  DEFAULT_TIME,
} from '../../frontend/src/lib/weigh-ins.js'
import { convertBodyWeight } from '../../frontend/src/lib/units.js'
import { normalizeMeasurementEntry } from '../../frontend/src/lib/measurements.js'
import { DAY_NOTE_TAGS, withDayNote, readDayNote } from '../../frontend/src/lib/day-notes.js'

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const round1 = n => Math.round(Number(n) * 10) / 10
const localIso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
const hhmm = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') }

// Two writers racing the same profile resolve in a round or two; past that something keeps
// writing, and the user is better told than retried at.
const MAX_ATTEMPTS = 3
// Saves per hour, per MCP process. Logging a week someone forgot is a handful; a client looping on
// a write tool is not, and each save is a full profile write on the server that every device pulls.
export const WRITE_LIMIT = 20
const WINDOW_MS = 60 * 60000
let saves = []
export const _resetWriteWindow = () => { saves = [] }

function fail(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

function resolveDate(raw, now) {
  const today = localIso(new Date(now))
  if (raw == null || raw === '') return today
  const s = String(raw).trim()
  if (!ISO_RE.test(s)) throw fail('EINVAL', 'date must be a real YYYY-MM-DD date')
  const d = new Date(s + 'T12:00:00')
  if (Number.isNaN(d.getTime()) || localIso(d) !== s) throw fail('EINVAL', 'date must be a real YYYY-MM-DD date')
  if (s > today) throw fail('EINVAL', 'date cannot be in the future')
  return s
}

/**
 * Shared verified-write lifecycle for every MCP write tool:
 * config check -> rate window -> GET /api/me + localUid guard -> GET /api/data ->
 * up to MAX_ATTEMPTS of apply(S) + PUT /api/data with 409 state reload & retry.
 */
async function runVerifiedWrite({ toolName, dryRun = false, env = process.env, fetchImpl, now = Date.now() }, applyFn) {
  const cfg = apiConfig(env)
  const opts = fetchImpl ? { fetchImpl } : {}
  saves = saves.filter(t => now - t < WINDOW_MS)
  if (!dryRun && saves.length >= WRITE_LIMIT) {
    throw fail('ERATE', `${toolName} reached the ${WRITE_LIMIT}-writes-per-hour safety limit; nothing was saved. Wait a bit, or log the rest in the app.`)
  }

  const me = await apiFetch(cfg, '/api/me', opts)
  const uidVal = me.body?.user?.id
  // A guard that cannot read whose token this is refuses rather than steps aside.
  if (typeof uidVal !== 'string' || !uidVal) {
    throw fail('EAPI', 'the openGym server did not say which profile OPENGYM_TOKEN belongs to (GET /api/me); nothing was saved')
  }
  const local = localUid()
  if (local && local !== uidVal) {
    // The ids go to the operator on stderr, not into the model's context (state.js ambiguousUid).
    console.error(`[opengym-mcp] OPENGYM_TOKEN is for profile ${uidVal}, this server reads ${local}`)
    throw fail('EPROFILE', 'OPENGYM_TOKEN belongs to another profile than the one this server reads: pair again from the right profile, or set OPENGYM_UID to match (the ids are on the server\'s stderr)')
  }

  let got = await apiFetch(cfg, '/api/data', opts)
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const doc = got.body?.state
    if (!doc || typeof doc !== 'object') {
      throw fail('ENOSTATE', 'this profile has no synced data on the server yet: open openGym and sign in on a device once, then try again')
    }
    // The document exactly as the server sent it, plus only what this write touches: anything else
    // filled in here would be stamped as an edit made now and land on every device.
    const S = structuredClone(doc)
    const outcome = applyFn(S, attempt)
    if (outcome.stop) return outcome.response
    if (dryRun) {
      return { logged: false, dry_run: true, would_log: outcome.result, ...(outcome.extraDryRun || {}) }
    }
    const put = await apiFetch(cfg, '/api/data', {
      ...opts,
      method: 'PUT',
      body: { state: S, baseRev: got.body.rev ?? 0, ...(typeof doc._wid === 'string' ? { baseWid: doc._wid } : {}) },
    })
    if (put.status !== 409) {
      invalidate()
      saves.push(now)
      console.error(`[opengym-mcp] ${toolName} ${outcome.logLine}, rev ${put.body?.rev ?? '?'}`)
      return { logged: true, ...outcome.result, revision: put.body?.rev ?? null }
    }
    // Another device wrote in between: rebuild on the current document returned with the 409.
    if (!put.body?.state || typeof put.body.state !== 'object' || typeof put.body.rev !== 'number') {
      throw fail('EAPI', 'the openGym server answered 409 without the current profile; nothing was saved')
    }
    got = { status: 200, body: { state: put.body.state, rev: put.body.rev } }
  }
  throw fail('ECONFLICT', `the profile kept changing on the server (${MAX_ATTEMPTS} attempts); nothing was saved, try again in a moment`)
}

/* ---------- log_workout ---------- */

// The tool's snake_case parameters as the lib's description.
const inputOf = p => ({
  date: p.date,
  start: p.start,
  durationMin: p.duration_min,
  name: p.name,
  note: p.note,
  unit: p.unit,
  exercises: (p.exercises || []).map(ex => ({
    exercise: ex.exercise,
    createCustom: ex.create_custom,
    bodyPart: ex.body_part,
    note: ex.note,
    sets: (ex.sets || []).map(s => ({ reps: s.reps, seconds: s.seconds, weight: s.weight, warmup: s.warmup, failure: s.failure, rir: s.rir, rpe: s.rpe })),
  })),
})

// What was (or would be) saved, read back the way get_workout reads a session, so the user can
// check it in the words the app uses ("12 × 12 kg", "1:00").
function viewOf(w, S, resolved) {
  const withCustoms = { ...S, customEx: [...(S.customEx || []), ...resolved.customEx] }
  return {
    workout_id: w.id,
    date: w.d,
    start: hhmm(w.start),
    duration: w.end > w.start ? friendlyDuration(w.end - w.start) : null,
    name: w.name,
    unit: S.unit === 'lb' ? 'lb' : 'kg',
    volume: w.vol,
    ...(w.note ? { note: w.note } : {}),
    prs: (w.prs || []).map(id => resolved.resolved.find(r => r.id === id)?.name || id),
    exercises: w.entries.map(e => {
      const v = entryView(e, withCustoms)
      const r = resolved.resolved.find(x => x.id === e.id)
      return {
        id: e.id,
        name: v.name,
        ...(r?.input !== undefined && r.input !== v.name ? { you_said: r.input } : {}),
        ...(r?.created ? { new_custom_exercise: true } : {}),
        ...(r?.weightMeans ? { weight_means: r.weightMeans === 'each' ? 'per dumbbell' : 'both dumbbells together' } : {}),
        sets: e.sets.map((row, i) => ({
          label: v.sets[i].label,
          weight: Number(row.w) || 0,
          ...(row.sec != null ? { seconds: row.sec } : { reps: row.r }),
          ...(row.phase === 'warmup' ? { warmup: true } : {}),
          ...(row.failure ? { failure: true } : {}),
          ...(row.rir != null ? { rir: row.rir } : {}),
          ...(row.rpe != null ? { rpe: row.rpe } : {}),
        })),
        ...(e.note ? { note: e.note } : {}),
      }
    }),
  }
}

const setSchema = z.object({
  reps: z.number().int().min(1).max(LOG_LIMITS.maxReps).optional().describe('Reps done. Give reps for a rep exercise, or seconds for a hold, never both in one exercise.'),
  seconds: z.number().min(1).max(LOG_LIMITS.maxSec).optional().describe('Seconds held, for a timed exercise (plank, hang, wall sit).'),
  weight: z.number().min(0).optional().describe('Load in `unit`. Omit or 0 for bodyweight. On an assistance machine it is the help (less is better). For dumbbells: as the profile logs that exercise (see weight_means in the reply).'),
  warmup: z.boolean().optional().describe('A warm-up set: kept out of volume, PRs and the next suggested weight.'),
  failure: z.boolean().optional().describe('Taken to failure.'),
  rir: z.number().min(0).max(10).optional().describe('Reps in reserve, if the user said it. Not with rpe.'),
  rpe: z.number().min(6).max(10).optional().describe('RPE, if the user said it. Not with rir.'),
})

export const logWorkout = {
  name: 'log_workout',
  description: [
    'Log a workout the user describes into their openGym history (it syncs to all their devices). Turn what they said into exercises and one entry per set:',
    '"curls, 12 kg, 12/12/10" is three sets of {reps, weight: 12}; "3 sets of 12, except the last was 10" is 12, 12, 10.',
    'Ask instead of assuming when the weight, the number of sets or the reps are unclear.',
    'Exercises are matched against the user\'s library by name or id. A common name resolves to the library\'s default variant ("shoulder press" is the barbell one): when the reply\'s `name` differs from `you_said` and the variant matters (dumbbell vs barbell, machine vs cable), confirm with the user, or pass an id. If a name matches several exercises, or none, nothing is saved and `problems` lists candidates: ask the user which one, then call again with its id.',
    'Only set create_custom for an exercise the user confirms is not in the library.',
    'Call with dry_run: true first when you had to interpret anything, show the user the preview, and log it once they agree.',
    'Calling again with the same description does not log it twice. Cardio (time and speed) and supersets are not supported here.',
  ].join(' '),
  schema: {
    date: isoDate().optional().describe('YYYY-MM-DD the session was done; defaults to today. Not in the future.'),
    start: z.string().regex(HHMM_RE, 'HH:MM, 24 h').optional().describe('Start time HH:MM, if the user said it. Without it a session logged today ends now; one in the past starts at 18:00.'),
    duration_min: z.number().min(1).max(LOG_LIMITS.maxDurationMin).optional().describe('How long the session took, in minutes, if known.'),
    name: z.string().max(80).optional().describe('A name for the session, e.g. "Arms" or "Push day". Defaults to "Workout".'),
    note: z.string().max(500).optional().describe('A note on the whole session.'),
    unit: z.enum(['kg', 'lb']).optional().describe('The unit the user gave weights in; defaults to the profile\'s. Converted when it differs.'),
    exercises: z.array(z.object({
      exercise: z.string().min(1).max(120).describe('Exercise name as the user said it ("dumbbell curl"), or an exercise id from an earlier answer.'),
      create_custom: z.boolean().optional().describe('Create this as the user\'s own exercise when the library has nothing matching. Only after the user confirms.'),
      body_part: z.enum(BODY_PARTS).optional().describe('Body part of a new custom exercise, when its name does not say.'),
      note: z.string().max(280).optional().describe('A note on this exercise today.'),
      sets: z.array(setSchema).min(1).max(LOG_LIMITS.maxSets),
    })).min(1).max(LOG_LIMITS.maxExercises),
    dry_run: z.boolean().optional().describe('Build and return the preview without saving anything.'),
    allow_duplicate: z.boolean().optional().describe('Log it even though the same sets are already logged that day (a genuine second session). Give it a different start or name too.'),
  },
  handler: async (params, { env = process.env, fetchImpl } = {}) => {
    // One clock for every attempt: a retry after a conflict files the same workout, not a later one.
    const now = Date.now()
    const input = inputOf({ ...params, date: params.date || localIso(new Date(now)) })
    // A description without a unit is in the profile's, as the profile was when first read: a
    // retry after another device switched kg <-> lb reads the same numbers the same way.
    let unit = null, meanings = null

    return runVerifiedWrite({ toolName: 'log_workout', dryRun: params.dry_run === true, env, fetchImpl, now }, (S) => {
      unit = unit || (S.unit === 'lb' ? 'lb' : 'kg')
      const built = withCustomsIndexed(S, () => buildLoggedWorkout(S, input, { now, unit, meanings }))
      if (built.problems) {
        return {
          stop: true,
          response: { logged: false, problems: built.problems, next: 'Nothing was saved. Settle these with the user (pick a candidate id, fix a set) and call again.' },
        }
      }
      meanings = meanings || Object.fromEntries(built.workout.entries.map(e => [e.id, e.target?.dbLoad || 'as']))
      const preview = viewOf(built.workout, S, built)
      if (params.dry_run) {
        const dup = findDuplicate(S, built.workout)
        return {
          ok: true,
          result: preview,
          extraDryRun: dup && (dup.sameRequest || !params.allow_duplicate) ? { duplicate_of: dup.workout.id } : {},
        }
      }
      const added = withCustomsIndexed({ customEx: [...(S.customEx || []), ...built.customEx] }, () =>
        appendLoggedWorkout(S, built, { now, allowDuplicate: params.allow_duplicate === true }))
      if (!added.added) {
        return {
          stop: true,
          response: {
            logged: false,
            duplicate: true,
            workout_id: added.workout.id,
            date: added.workout.d,
            message: 'This session is already in the history; nothing was added. If it really was a second session, call again with allow_duplicate: true and a different start or name.',
          },
        }
      }
      const sets = added.workout.entries.reduce((n, e) => n + e.sets.length, 0)
      return {
        ok: true,
        result: viewOf(added.workout, S, built),
        logLine: `saved ${added.workout.id} for ${added.workout.d} (${added.workout.entries.length} exercises, ${sets} sets)`,
      }
    })
  },
}

/* ---------- log_nutrition ---------- */

const foodEntrySchema = z.object({
  name: z.string().min(1).max(FOOD_NAME_MAX).describe('Food name, e.g. "Chicken breast" or "Oats".'),
  grams: z.number().positive().max(5000).optional().describe('Portion weight in grams (1 to 5000). Sets serving label to "<grams> g" unless serving is given.'),
  grams_per_serving: z.number().positive().max(5000).optional().describe('Alias for grams when logging a single serving in grams.'),
  serving: z.string().max(SERVING_MAX).optional().describe('Serving description if grams is not given, e.g. "1 scoop (30 g)".'),
  kcal: z.number().min(0).max(NUTRITION_NUM_MAX).optional().describe('Calories for the logged portion. Derived from macros (4/4/9) if omitted.'),
  protein: z.number().min(0).max(NUTRITION_NUM_MAX).optional().describe('Protein in grams for the logged portion (defaults to 0).'),
  carbs: z.number().min(0).max(NUTRITION_NUM_MAX).optional().describe('Carbs in grams for the logged portion (defaults to 0).'),
  fat: z.number().min(0).max(NUTRITION_NUM_MAX).optional().describe('Fat in grams for the logged portion (defaults to 0).'),
  food_id: z.string().max(120).optional().describe('Optional saved custom food id.'),
})

function prepareFoodEntries(rawEntries, now) {
  if (rawEntries == null) return []
  if (!Array.isArray(rawEntries)) throw fail('EINVAL', 'entries must be an array of food items')
  if (rawEntries.length > 50) throw fail('EINVAL', 'at most 50 food entries per call')
  return rawEntries.map((raw, i) => {
    if (!raw || typeof raw !== 'object') throw fail('EINVAL', `entries[${i}] must be an object`)
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, FOOD_NAME_MAX) : ''
    if (!name) throw fail('EINVAL', `entries[${i}].name is required`)
    const gramsRaw = raw.grams ?? raw.grams_per_serving ?? raw.gramsPerServing
    let grams = null
    if (gramsRaw != null) {
      grams = Number(gramsRaw)
      if (!Number.isFinite(grams) || grams <= 0 || grams > 5000) {
        throw fail('EINVAL', `entries[${i}].grams must be between 0 and 5000`)
      }
    }
    const serving = typeof raw.serving === 'string' && raw.serving.trim()
      ? raw.serving.trim().slice(0, SERVING_MAX)
      : grams != null
        ? `${round1(grams)} g`
        : ''
    for (const k of ['kcal', 'protein', 'carbs', 'fat']) {
      if (raw[k] != null && (!Number.isFinite(Number(raw[k])) || Number(raw[k]) < 0)) {
        throw fail('EINVAL', `entries[${i}].${k} must be a non-negative number`)
      }
    }
    const protein = cleanMacro(raw.protein ?? 0)
    const carbs = cleanMacro(raw.carbs ?? 0)
    const fat = cleanMacro(raw.fat ?? 0)
    const kcal = raw.kcal != null ? cleanKcal(raw.kcal) : kcalFromMacros(protein, carbs, fat)
    const foodId = typeof (raw.food_id ?? raw.foodId) === 'string' ? String(raw.food_id ?? raw.foodId).trim() : ''
    return {
      id: uid(),
      name,
      serving,
      qty: 1,
      kcal,
      protein,
      carbs,
      fat,
      ...(foodId ? { foodId } : {}),
      at: now + i,
    }
  })
}

export const logNutrition = {
  name: 'log_nutrition',
  description: [
    'Log food entries and/or water intake for a date into the user\'s openGym nutrition logs (syncs to all devices).',
    'Appends one or more food entries (name, grams or serving, kcal, protein, carbs, fat) to a meal (breakfast, lunch, dinner, snack/snacks), and/or updates daily water_ml (add or set).',
    'Pass dry_run: true to preview the resulting day totals without saving.',
  ].join(' '),
  schema: {
    date: isoDate().optional().describe('Calendar date as YYYY-MM-DD (defaults to today; not in the future).'),
    meal: z.enum(['breakfast', 'lunch', 'dinner', 'snack', 'snacks']).optional().describe('Meal slot: breakfast, lunch, dinner, or snack/snacks. Defaults based on time of day when entries are provided.'),
    entries: z.array(foodEntrySchema).min(1).max(50).optional().describe('One or more food items to append to the meal.'),
    water_ml: z.number().min(-20000).max(20000).optional().describe('Water intake in ml to add (default) or set (when water_mode is "set"), clamped 0..20000.'),
    water_mode: z.enum(['add', 'set']).optional().describe('How water_ml is applied: "add" increments existing water (default), "set" replaces the day total.'),
    dry_run: z.boolean().optional().describe('Preview what would be logged without saving anything.'),
  },
  handler: async (params = {}, { env = process.env, fetchImpl } = {}) => {
    const now = Date.now()
    const date = resolveDate(params.date ?? params.d, now)
    const prepared = prepareFoodEntries(params.entries ?? params.items, now)
    const rawMeal = params.meal
    let mealKey = null
    if (rawMeal != null) {
      const normalized = rawMeal === 'snack' ? 'snacks' : rawMeal
      if (!MEAL_TYPES.includes(normalized)) throw fail('EINVAL', 'meal must be breakfast, lunch, dinner, or snack/snacks')
      mealKey = normalized
    } else if (prepared.length > 0) {
      mealKey = suggestMealForTime(new Date(now))
    }

    const waterRaw = params.water_ml ?? params.waterMl
    const waterMode = params.water_mode ?? params.waterMode ?? 'add'
    if (waterMode !== 'add' && waterMode !== 'set') throw fail('EINVAL', 'water_mode must be "add" or "set"')
    let waterNum = null
    if (waterRaw != null) {
      waterNum = Number(waterRaw)
      if (!Number.isFinite(waterNum)) throw fail('EINVAL', 'water_ml must be a finite number')
      if (waterMode === 'set' && waterNum < 0) throw fail('EINVAL', 'water_ml cannot be negative when water_mode is "set"')
    }
    if (prepared.length === 0 && waterNum == null) {
      throw fail('EINVAL', 'provide at least one food entry or water_ml to log')
    }

    return runVerifiedWrite({ toolName: 'log_nutrition', dryRun: params.dry_run === true, env, fetchImpl, now }, (S) => {
      const added = []
      for (let i = 0; i < prepared.length; i++) {
        const entry = addMealEntry(S, date, mealKey, prepared[i], now + i)
        if (!entry) throw fail('EINVAL', `entries[${i}] could not be normalized`)
        added.push(entry)
      }
      if (waterNum != null) {
        const delta = waterMode === 'set' ? Math.round(waterNum) - waterOfDay(S, date) : Math.round(waterNum)
        addWater(S, date, delta, now + prepared.length)
      }
      S._ts = Math.max(now, (Number(S._ts) || 0) + 1)

      const day = nutritionDay(S, date)
      const waterMl = waterOfDay(S, date)
      const totals = dayTotals(day)
      const result = {
        date,
        ...(added.length ? {
          meal: mealKey,
          added_entries: added.map(e => ({
            id: e.id,
            name: e.name,
            serving: e.serving,
            kcal: e.kcal,
            protein: e.protein,
            carbs: e.carbs,
            fat: e.fat,
          })),
        } : {}),
        water_ml: waterMl,
        day_totals: totals,
      }
      return {
        ok: true,
        result,
        logLine: `saved ${added.length} ${mealKey || 'nutrition'} item(s), water ${waterMl} ml for ${date}`,
      }
    })
  },
}

/* ---------- log_bodyweight ---------- */

export const logBodyweight = {
  name: 'log_bodyweight',
  description: [
    'Log a body weight weigh-in (and optional body fat percentage) for a date into the openGym profile (syncs to all devices).',
    'Converts weight if unit differs from the profile unit, stores the reading in S.bodyweight, and records optional body_fat in S.measurements.',
    'Pass dry_run: true to preview without saving.',
  ].join(' '),
  schema: {
    date: isoDate().optional().describe('Calendar date as YYYY-MM-DD (defaults to today; not in the future).'),
    time: z.string().regex(HHMM_RE, 'HH:MM, 24 h').optional().describe('Weigh-in time HH:MM (24h). Defaults to current time for today, or 08:00 for past dates.'),
    weight: z.number().positive().max(1500).describe('Body weight in `unit` (defaults to the profile unit).'),
    unit: z.enum(['kg', 'lb']).optional().describe('Unit of weight ("kg" or "lb"); defaults to the profile unit and converts if different.'),
    body_fat: z.number().min(0).max(100).optional().describe('Optional body fat percentage (0 to 100) recorded for the same date in measurements.'),
    dry_run: z.boolean().optional().describe('Preview what would be logged without saving anything.'),
  },
  handler: async (params = {}, { env = process.env, fetchImpl } = {}) => {
    const now = Date.now()
    const today = localIso(new Date(now))
    const date = resolveDate(params.date ?? params.d, now)

    const rawWeight = Number(params.weight)
    if (!Number.isFinite(rawWeight) || rawWeight <= 0) throw fail('EINVAL', 'weight must be a positive number')

    let rawUnit = params.unit
    if (rawUnit != null && rawUnit !== 'kg' && rawUnit !== 'lb') {
      throw fail('EINVAL', 'unit must be "kg" or "lb"')
    }

    const rawTime = params.time ?? params.at
    let at
    if (rawTime != null) {
      at = cleanTime(rawTime)
      if (!at) throw fail('EINVAL', 'time must be HH:MM (24 h)')
    } else {
      at = date === today ? timeOf(now) : DEFAULT_TIME
    }

    const rawBf = params.body_fat ?? params.bodyFat
    let bodyFat = null
    if (rawBf != null) {
      const bf = Number(rawBf)
      if (!Number.isFinite(bf) || bf < 0 || bf > 100) {
        throw fail('EINVAL', 'body_fat must be between 0 and 100')
      }
      bodyFat = round1(bf)
    }

    // Captured once from the initial profile read so a 409 after unit switch still converts the input.
    let inputUnit = rawUnit || null
    const readingId = newReadingId()

    return runVerifiedWrite({ toolName: 'log_bodyweight', dryRun: params.dry_run === true, env, fetchImpl, now }, (S) => {
      const profileUnit = S.unit === 'lb' ? 'lb' : 'kg'
      inputUnit = inputUnit || profileUnit
      const maxForUnit = inputUnit === 'lb' ? 1500 : 700
      if (rawWeight > maxForUnit) {
        throw fail('EINVAL', `weight looks too heavy (max ${maxForUnit} ${inputUnit})`)
      }
      const converted = round1(convertBodyWeight(rawWeight, inputUnit, profileUnit))
      const reading = addWeighIn(S, { d: date, at, w: converted, t: now, id: readingId })
      if (!reading) throw fail('EINVAL', 'could not record weigh-in')

      if (bodyFat != null) {
        S.measurements = Array.isArray(S.measurements) ? S.measurements : []
        const idx = S.measurements.findIndex(e => e && e.d === date)
        if (idx >= 0) {
          const cur = S.measurements[idx]
          S.measurements[idx] = { ...cur, bodyFat, t: Math.max(now, (Number(cur.t) || 0) + 1) }
        } else {
          S.measurements.push(normalizeMeasurementEntry({ d: date, t: now, bodyFat }, S.customMeasurements || []))
          S.measurements.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0))
        }
      }
      S._ts = Math.max(now, (Number(S._ts) || 0) + 1)

      const day = S.bodyweight.find(b => b && b.d === date)
      const result = {
        date,
        time: reading.at || at,
        unit: profileUnit,
        weight: reading.w,
        daily_weight: day.w,
        daily_mode: dailyModeOf(S),
        readings_today: readingsOf(day).length,
        ...(bodyFat != null ? { body_fat_pct: bodyFat } : {}),
      }
      return {
        ok: true,
        result,
        logLine: `saved ${reading.w} ${profileUnit} for ${date}${bodyFat != null ? ` (${bodyFat}% BF)` : ''}`,
      }
    })
  },
}

/* ---------- log_wellness ---------- */

const sleepStagesSchema = z.object({
  deep_min: z.number().int().min(0).max(720).optional().describe('Deep sleep minutes (0 clears, 1 to 720 sets).'),
  rem_min: z.number().int().min(0).max(720).optional().describe('REM sleep minutes (0 clears, 1 to 720 sets).'),
  light_min: z.number().int().min(0).max(960).optional().describe('Light sleep minutes (0 clears, 1 to 960 sets).'),
})

function checkedWellnessMetric(raw, name, { min = 1, max, integer = false } = {}) {
  if (raw === null || raw === 0 || raw === '') return raw === '' ? null : raw
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) throw fail('EINVAL', `${name} must be a non-negative number or null`)
  if (n === 0) return 0
  if (integer && !Number.isInteger(n)) throw fail('EINVAL', `${name} must be a whole number`)
  if (n < min || n > max) throw fail('EINVAL', `${name} must be between ${min} and ${max} (or 0/null to clear)`)
  return n
}

export const logWellness = {
  name: 'log_wellness',
  description: [
    'Log or merge daily wellness and recovery metrics for a date into the user\'s openGym profile (syncs to all devices).',
    'Only fields provided are updated in S.nutritionLogs[date].wellness (existing meals, water, and untouched wellness metrics stay intact). Passing 0 or null clears a metric. Optional notes or note_tag update S.dayNotes[date].',
    'Pass dry_run: true to preview without saving.',
  ].join(' '),
  schema: {
    date: isoDate().optional().describe('Calendar date as YYYY-MM-DD (defaults to today; not in the future).'),
    sleep_hours: z.number().min(0).max(24).nullable().optional().describe('Sleep duration in hours (0.5 to 24, or 0/null to clear).'),
    sleep_quality: z.number().int().min(0).max(5).nullable().optional().describe('Subjective sleep quality 1 to 5 (0/null clears).'),
    sleep_score: z.number().int().min(0).max(100).nullable().optional().describe('Sleep score 1 to 100 from wearable (0/null clears).'),
    hrv: z.number().min(0).max(300).nullable().optional().describe('Nightly HRV in ms, 5 to 300 (0/null clears).'),
    resting_hr: z.number().min(0).max(220).nullable().optional().describe('Resting heart rate in bpm, 25 to 220 (0/null clears).'),
    sleep_stages: sleepStagesSchema.optional().describe('Optional sleep stage durations in minutes: deep_min, rem_min, light_min.'),
    steps: z.number().int().min(0).max(200000).nullable().optional().describe('Daily step count (0/null clears).'),
    active_min: z.number().int().min(0).max(1440).nullable().optional().describe('Active minutes for the day (0/null clears).'),
    energy: z.number().int().min(0).max(5).nullable().optional().describe('Daily energy rating 1 to 5 (0/null clears).'),
    notes: z.string().max(500).nullable().optional().describe('Optional daily note text stored in S.dayNotes[date] (empty or null clears text).'),
    note_tag: z.enum(DAY_NOTE_TAGS).nullable().optional().describe('Optional day note tag: sick, travel, rest, or injured (null clears).'),
    dry_run: z.boolean().optional().describe('Preview what would be logged without saving anything.'),
  },
  handler: async (params = {}, { env = process.env, fetchImpl } = {}) => {
    const now = Date.now()
    const date = resolveDate(params.date ?? params.d, now)

    const patch = {}
    const assign = (snakeKey, camelKey, destKey, opts) => {
      const hasSnake = Object.prototype.hasOwnProperty.call(params, snakeKey) && params[snakeKey] !== undefined
      const hasCamel = camelKey && Object.prototype.hasOwnProperty.call(params, camelKey) && params[camelKey] !== undefined
      if (!hasSnake && !hasCamel) return
      const val = hasSnake ? params[snakeKey] : params[camelKey]
      patch[destKey] = checkedWellnessMetric(val, snakeKey, opts)
    }

    assign('sleep_hours', 'sleepHours', 'sleepHours', { min: 0.5, max: 24 })
    assign('sleep_quality', 'sleepQuality', 'sleepQuality', { min: 1, max: 5, integer: true })
    assign('sleep_score', 'sleepScore', 'sleepScore', { min: 1, max: 100, integer: true })
    assign('hrv', null, 'hrv', { min: 5, max: 300 })
    assign('resting_hr', 'restingHr', 'restingHr', { min: 25, max: 220 })
    assign('steps', null, 'steps', { min: 1, max: 200000, integer: true })
    assign('active_min', 'activeMin', 'activeMin', { min: 1, max: 1440, integer: true })
    assign('energy', null, 'energy', { min: 1, max: 5, integer: true })
    assign('sleep_deep_min', 'sleepDeepMin', 'sleepDeepMin', { min: 1, max: 720, integer: true })
    assign('sleep_rem_min', 'sleepRemMin', 'sleepRemMin', { min: 1, max: 720, integer: true })
    assign('sleep_light_min', 'sleepLightMin', 'sleepLightMin', { min: 1, max: 960, integer: true })

    const stages = params.sleep_stages ?? params.sleepStages
    if (stages != null) {
      if (typeof stages !== 'object' || Array.isArray(stages)) throw fail('EINVAL', 'sleep_stages must be an object')
      const pickStage = (a, b, c, dest, max) => {
        for (const k of [a, b, c]) {
          if (Object.prototype.hasOwnProperty.call(stages, k) && stages[k] !== undefined) {
            patch[dest] = checkedWellnessMetric(stages[k], `sleep_stages.${a}`, { min: 1, max, integer: true })
            return
          }
        }
      }
      pickStage('deep_min', 'deepMin', 'deep', 'sleepDeepMin', 720)
      pickStage('rem_min', 'remMin', 'rem', 'sleepRemMin', 720)
      pickStage('light_min', 'lightMin', 'light', 'sleepLightMin', 960)
    }

    const hasNotes = Object.prototype.hasOwnProperty.call(params, 'notes') && params.notes !== undefined
    const hasNoteTag = (Object.prototype.hasOwnProperty.call(params, 'note_tag') && params.note_tag !== undefined) ||
      (Object.prototype.hasOwnProperty.call(params, 'noteTag') && params.noteTag !== undefined)
    const rawTag = Object.prototype.hasOwnProperty.call(params, 'note_tag') ? params.note_tag : params.noteTag
    if (hasNoteTag && rawTag !== null && !DAY_NOTE_TAGS.includes(rawTag)) {
      throw fail('EINVAL', `note_tag must be one of ${DAY_NOTE_TAGS.join(', ')} or null`)
    }
    if (hasNotes && params.notes !== null && typeof params.notes !== 'string') {
      throw fail('EINVAL', 'notes must be a string or null')
    }

    const hasWellnessPatch = Object.keys(patch).length > 0
    if (!hasWellnessPatch && !hasNotes && !hasNoteTag) {
      throw fail('EINVAL', 'provide at least one wellness metric or notes field to log')
    }

    return runVerifiedWrite({ toolName: 'log_wellness', dryRun: params.dry_run === true, env, fetchImpl, now }, (S) => {
      if (hasWellnessPatch) {
        setDayWellness(S, date, patch, now)
      }
      let noteResult
      if (hasNotes || hasNoteTag) {
        const prev = readDayNote(S.dayNotes?.[date])
        const nextTag = hasNoteTag ? rawTag : (prev?.tag || null)
        const nextText = hasNotes ? (params.notes ?? '') : (prev?.text || '')
        S.dayNotes = withDayNote(S.dayNotes, date, { tag: nextTag, text: nextText }, now)
        noteResult = readDayNote(S.dayNotes[date])
      }
      S._ts = Math.max(now, (Number(S._ts) || 0) + 1)

      const wellness = normalizeWellness(S.nutritionLogs?.[date]?.wellness) || null
      const result = {
        date,
        wellness,
        ...(noteResult !== undefined ? { notes: noteResult } : {}),
      }
      const updatedKeys = [...Object.keys(patch), ...(hasNotes ? ['notes'] : []), ...(hasNoteTag ? ['note_tag'] : [])]
      return {
        ok: true,
        result,
        logLine: `saved wellness (${updatedKeys.join(', ')}) for ${date}`,
      }
    })
  },
}

export const WRITE_TOOLS = [logWorkout, logNutrition, logBodyweight, logWellness]
