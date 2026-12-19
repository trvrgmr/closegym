// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))

import * as ServerStamps from '../../../api/sync-stamps.js'
import { DEF, restoredStateFor, useStore } from '../store/useStore.js'
import { mergeStates, resetIdsOf, sinceReset, stampChange } from './sync-merge.js'
import {
  DEFAULT_NUTRITION_GOALS,
  MEAL_TYPES,
  addMealEntry,
  addWater,
  copyDayEntries,
  copyMealEntries,
  customFoodsOf,
  dayTotals,
  dietConsistencyScore,
  entryTotalGrams,
  formatEntryServing,
  hasNutritionData,
  kcalFromMacros,
  logMealTemplate,
  macroBreakdown,
  mealTemplatesOf,
  mealTotals,
  nutritionDay,
  nutritionGoalsOf,
  nutritionHistoryWindow,
  parseGramsFromServing,
  recentFoodsFromLogs,
  removeCustomFood,
  removeMealEntry,
  removeMealTemplate,
  restoreCustomFood,
  setDayWellness,
  wellnessOfDay,
  restoreMealEntry,
  scaleFoodGrams,
  scaleFoodMacros,
  setNutritionGoals,
  shiftISO,
  smartGramPresets,
  sortedCustomFoods,
  suggestMealForTime,
  updateMealEntry,
  upsertCustomFood,
  upsertMealTemplate,
  waterOfDay,
} from './nutrition.js'

const clone = v => JSON.parse(JSON.stringify(v))

beforeEach(() => {
  localStorage.clear()
  useStore.setState({ S: { ...clone(DEF), _ts: 1 }, user: null, ready: true })
})

afterEach(() => {
  localStorage.clear()
})

describe('lib/nutrition pure domain helpers', () => {
  it('normalizes nutrition goals with tolerant fallbacks', () => {
    expect(nutritionGoalsOf(null)).toEqual(DEFAULT_NUTRITION_GOALS)
    expect(nutritionGoalsOf({})).toEqual(DEFAULT_NUTRITION_GOALS)
    expect(nutritionGoalsOf({ nutritionGoals: { kcal: 2650, protein: -10, carbs: '280', fat: NaN } })).toEqual({
      kcal: 2650,
      protein: DEFAULT_NUTRITION_GOALS.protein,
      carbs: 280,
      fat: DEFAULT_NUTRITION_GOALS.fat,
    })
  })

  it('computes kcalFromMacros, macroBreakdown, and scaleFoodMacros accurately', () => {
    expect(kcalFromMacros(30, 50, 10)).toBe(410)
    expect(kcalFromMacros(-5, 'bad', 0)).toBe(0)

    const bd = macroBreakdown(180, 250, 70)
    // 720 + 1000 + 630 = 2350 kcal
    expect(bd.kcal).toBe(2350)
    expect(bd.proteinKcal).toBe(720)
    expect(bd.carbsKcal).toBe(1000)
    expect(bd.fatKcal).toBe(630)
    expect(bd.proteinPct + bd.carbsPct + bd.fatPct).toBe(100)
    expect(macroBreakdown(0, 0, 0)).toMatchObject({ kcal: 0, proteinPct: 0, carbsPct: 0, fatPct: 0 })

    expect(scaleFoodMacros({ kcal: 155, protein: 13, carbs: 1.2, fat: 11 }, 1.5)).toEqual({
      qty: 1.5,
      kcal: 233,
      protein: 19.5,
      carbs: 1.8,
      fat: 16.5,
    })
  })

  it('shifts ISO dates cleanly and builds a 7-day history window', () => {
    expect(shiftISO('2026-11-01', -1)).toBe('2026-10-31')
    expect(shiftISO('2026-12-31', 1)).toBe('2027-01-01')
    expect(shiftISO('bad-date', 1)).toBe('')

    const s = {}
    setNutritionGoals(s, { kcal: 2000 })
    addMealEntry(s, '2026-11-03', 'lunch', { name: 'Bowl', kcal: 1850 }, 100)
    addMealEntry(s, '2026-11-05', 'dinner', { name: 'Feast', kcal: 2300 }, 200)

    const win = nutritionHistoryWindow(s, '2026-11-05', 7)
    expect(win).toHaveLength(7)
    expect(win[0].date).toBe('2026-10-30')
    expect(win[6].date).toBe('2026-11-05')
    expect(win[0]).toMatchObject({ kcal: 0, logged: false, over: false })
    expect(win.find(d => d.date === '2026-11-03')).toMatchObject({ kcal: 1850, logged: true, over: false })
    expect(win[6]).toMatchObject({ kcal: 2300, logged: true, over: true })
  })

  it('copies individual meals and full days with fresh IDs without mutating source logs', () => {
    const s = {}
    const orig1 = addMealEntry(s, '2026-11-04', 'breakfast', { name: 'Oats', kcal: 350, protein: 14 }, 100)
    const orig2 = addMealEntry(s, '2026-11-04', 'dinner', { name: 'Salmon', kcal: 520, protein: 42 }, 200)

    const mealCopied = copyMealEntries(s, '2026-11-04', '2026-11-05', 'breakfast', 300)
    expect(mealCopied).toHaveLength(1)
    expect(mealCopied[0].id).not.toBe(orig1.id)
    expect(nutritionDay(s, '2026-11-05').meals.breakfast[0]).toMatchObject({ name: 'Oats', kcal: 350 })
    expect(nutritionDay(s, '2026-11-05').meals.dinner).toHaveLength(0)

    const dayCopied = copyDayEntries(s, '2026-11-04', '2026-11-06', 400)
    expect(dayCopied.count).toBe(2)
    expect(dayTotals(nutritionDay(s, '2026-11-06')).kcal).toBe(870)
    expect(dayCopied.entriesByMeal.dinner[0].id).not.toBe(orig2.id)
  })

  it('normalizes day logs and computes meal & day totals cleanly', () => {
    expect(MEAL_TYPES).toEqual(['breakfast', 'lunch', 'dinner', 'snacks'])
    const empty = nutritionDay({}, '2026-11-05')
    expect(empty).toEqual({
      meals: { breakfast: [], lunch: [], dinner: [], snacks: [] },
      _ts: 0,
    })
    expect(dayTotals(empty)).toEqual({ kcal: 0, protein: 0, carbs: 0, fat: 0 })

    const s = {}
    const e1 = addMealEntry(s, '2026-11-05', 'breakfast', {
      name: '  Oats & milk ',
      serving: '150 g',
      kcal: 320.4,
      protein: 16.24,
      carbs: 48.1,
      fat: 7.05,
    }, 1000)
    const e2 = addMealEntry(s, '2026-11-05', 'lunch', {
      name: 'Chicken & rice',
      serving: '300 g',
      kcal: 540,
      protein: 48,
      carbs: 62,
      fat: 9,
    }, 1005)

    expect(e1.name).toBe('Oats & milk')
    expect(e1.kcal).toBe(320)
    expect(e1.protein).toBe(16.2)
    expect(e2.id).toBeTruthy()

    const day = nutritionDay(s, '2026-11-05')
    expect(mealTotals(day.meals.breakfast)).toEqual({ kcal: 320, protein: 16.2, carbs: 48.1, fat: 7.1 })
    expect(dayTotals(day)).toEqual({ kcal: 860, protein: 64.2, carbs: 110.1, fat: 16.1 })
    expect(hasNutritionData(s)).toBe(true)
  })

  it('updates, moves, removes, and restores meal entries cleanly', () => {
    const s = {}
    const first = addMealEntry(s, '2026-11-05', 'lunch', { name: 'Soup', kcal: 120 }, 900)
    const added = addMealEntry(s, '2026-11-05', 'lunch', {
      name: 'Greek yogurt',
      serving: '200 g',
      kcal: 190,
      protein: 20,
      carbs: 9,
      fat: 4,
    }, 1000)

    const moved = updateMealEntry(s, '2026-11-05', 'lunch', added.id, {
      meal: 'snacks',
      qty: 1.5,
      kcal: 285,
      protein: 30,
    }, 2000)

    expect(moved.kcal).toBe(285)
    expect(moved.qty).toBe(1.5)
    expect(nutritionDay(s, '2026-11-05').meals.lunch.map(x => x.id)).toEqual([first.id])
    expect(nutritionDay(s, '2026-11-05').meals.snacks).toHaveLength(1)

    const removed = removeMealEntry(s, '2026-11-05', 'snacks', added.id, 3000)
    removeMealEntry(s, '2026-11-05', 'lunch', first.id, 3001)
    expect(removed?.id).toBe(added.id)
    const afterDay = nutritionDay(s, '2026-11-05')
    expect(dayTotals(afterDay).kcal).toBe(0)
    expect(afterDay._ts).toBe(3001)
    expect(hasNutritionData(s)).toBe(false)

    restoreMealEntry(s, '2026-11-05', 'snacks', removed, 0, 3500)
    expect(nutritionDay(s, '2026-11-05').meals.snacks[0]).toMatchObject({ id: added.id, kcal: 285 })
  })

  it('sorts favourites first, restores deleted custom foods, and deduplicates recent foods', () => {
    const s = {}
    const plain = upsertCustomFood(s, { name: 'Apple', serving: '1 pc', kcal: 95, carbs: 25, fav: false }, 100)
    const fav = upsertCustomFood(s, {
      name: 'Whey Isolate',
      serving: '1 scoop (30 g)',
      kcal: 120,
      protein: 25,
      carbs: 2,
      fat: 1,
      fav: true,
    }, 50)
    expect(sortedCustomFoods(s).map(f => f.id)).toEqual([fav.id, plain.id])

    upsertCustomFood(s, { id: fav.id, kcal: 125 }, 200)
    expect(customFoodsOf(s).find(f => f.id === fav.id)).toMatchObject({ name: 'Whey Isolate', kcal: 125, fav: true })

    addMealEntry(s, '2026-11-04', 'Breakfast', { name: 'Banana', serving: '1 medium', kcal: 105, protein: 1.3, carbs: 27, fat: 0.4 }, 300)
    addMealEntry(s, '2026-11-05', 'snacks', { name: 'Whey Isolate', serving: '1 scoop (30 g)', qty: 2, kcal: 250, protein: 50, carbs: 4, fat: 2, foodId: fav.id }, 400)
    addMealEntry(s, '2026-11-05', 'breakfast', { name: 'banana', serving: '1 medium', kcal: 105, protein: 1.3, carbs: 27, fat: 0.4 }, 350)

    const recent = recentFoodsFromLogs(s, 10)
    expect(recent).toHaveLength(2)
    expect(recent[0]).toMatchObject({ name: 'Whey Isolate', kcal: 125, protein: 25, foodId: fav.id })
    expect(recent[1]).toMatchObject({ name: 'banana', kcal: 105 })

    const removed = removeCustomFood(s, fav.id)
    expect(removed?.id).toBe(fav.id)
    expect(customFoodsOf(s).map(f => f.id)).toEqual([plain.id])
    restoreCustomFood(s, removed, 0)
    expect(customFoodsOf(s).map(f => f.id)).toEqual([fav.id, plain.id])
  })

  it('preserves barcode, brand, gramsPerServing, and per100g metadata on custom foods', () => {
    const s = {}
    const saved = upsertCustomFood(s, {
      name: 'Protein Bar',
      brand: 'OpenBar',
      barcode: '8690001234567',
      serving: '1 bar (60 g)',
      gramsPerServing: 60,
      per100g: { kcal: 350, protein: 33.3, carbs: 35, fat: 8.3 },
      kcal: 210,
      protein: 20,
      carbs: 21,
      fat: 5,
      fav: false,
    }, 100)

    expect(saved).toMatchObject({
      barcode: '8690001234567',
      brand: 'OpenBar',
      gramsPerServing: 60,
      per100g: { kcal: 350, protein: 33.3, carbs: 35, fat: 8.3 },
    })

    // Updating fav preserves metadata fields
    const updated = upsertCustomFood(s, { id: saved.id, fav: true }, 200)
    expect(updated).toMatchObject({
      id: saved.id,
      fav: true,
      barcode: '8690001234567',
      brand: 'OpenBar',
      gramsPerServing: 60,
      per100g: { kcal: 350, protein: 33.3, carbs: 35, fat: 8.3 },
    })
  })

  it('computes clean gram servings without × multiplication, scales by grams, and tracks hydration & templates', () => {
    expect(parseGramsFromServing('1 avuç (80 g)')).toBe(80)
    expect(parseGramsFromServing('150 g')).toBe(150)
    expect(parseGramsFromServing('2 pcs', null)).toBeNull()

    expect(entryTotalGrams({ serving: '150 g', qty: 0.5 })).toBe(75)
    expect(formatEntryServing({ serving: '150 g', qty: 0.5 })).toBe('75 g')

    const scaled = scaleFoodGrams({ per100g: { kcal: 200, protein: 20, carbs: 10, fat: 8 } }, 75)
    expect(scaled).toMatchObject({ grams: 75, serving: '75 g', qty: 1, kcal: 150, protein: 15, carbs: 7.5, fat: 6 })

    expect(smartGramPresets({ category: 'oil' })).toEqual([5, 10, 15, 30])
    expect(smartGramPresets({ category: 'meat', gramsPerServing: 150 })).toEqual([50, 100, 150, 200])

    expect(suggestMealForTime(new Date('2026-12-15T08:30:00'))).toBe('breakfast')
    expect(suggestMealForTime(new Date('2026-12-15T13:00:00'))).toBe('lunch')
    expect(suggestMealForTime(new Date('2026-12-15T18:30:00'))).toBe('dinner')
    expect(suggestMealForTime(new Date('2026-12-15T22:30:00'))).toBe('snacks')

    const s = {}
    expect(addWater(s, '2026-12-15', 250, 100)).toBe(250)
    expect(addWater(s, '2026-12-15', 500, 200)).toBe(750)
    expect(waterOfDay(s, '2026-12-15')).toBe(750)
    expect(hasNutritionData(s)).toBe(true)

    const tpl = upsertMealTemplate(s, {
      id: 'tpl-1',
      name: 'Post-Workout',
      items: [
        { name: 'Whey', serving: '30 g', kcal: 120, protein: 24, carbs: 2, fat: 1 },
        { name: 'Banana', serving: '120 g', kcal: 107, protein: 1.3, carbs: 27.6, fat: 0.4 },
      ],
    }, 300)
    expect(mealTemplatesOf(s)).toHaveLength(1)
    const logged = logMealTemplate(s, '2026-12-15', 'snacks', tpl, 400)
    expect(logged).toHaveLength(2)
    expect(waterOfDay(s, '2026-12-15')).toBe(750)
    expect(removeMealTemplate(s, 'tpl-1')?.id).toBe('tpl-1')
    expect(mealTemplatesOf(s)).toHaveLength(0)

    // Wellness (sleep, steps, active minutes, energy)
    expect(wellnessOfDay({}, '2026-12-15')).toEqual({
      sleepHours: null,
      sleepQuality: null,
      steps: null,
      activeMin: null,
      energy: null,
    })
    expect(nutritionDay({}, '2026-12-15')).toEqual({
      meals: { breakfast: [], lunch: [], dinner: [], snacks: [] },
      _ts: 0,
    })

    const ws = {}
    const wSaved = setDayWellness(ws, '2026-12-15', { sleepHours: 30, steps: 9200, activeMin: 45, energy: 4 }, 500)
    expect(wSaved).toEqual({ sleepHours: 24, steps: 9200, activeMin: 45, energy: 4 })
    expect(hasNutritionData(ws)).toBe(true)
    setDayWellness(ws, '2026-12-15', { sleepHours: 0, steps: 0, activeMin: 0, energy: 0 }, 600)
    expect(wellnessOfDay(ws, '2026-12-15').steps).toBeNull()
    expect(hasNutritionData(ws)).toBe(false)
  })
})

describe('useStore persistence & sync-merge integration', () => {
  it('persists nutrition state to localStorage without touching workouts, routines, or bodyweight', () => {
    vi.useFakeTimers()
    try {
      const existingWorkout = { id: 'w1', d: '2026-11-04', start: 100, end: 200, entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }] }] }
      useStore.getState().update(s => {
        s.workouts = [existingWorkout]
        s.bodyweight = [{ d: '2026-11-04', w: 80.5, t: 150 }]
      })

      useStore.getState().update(s => {
        setNutritionGoals(s, { kcal: 2500, protein: 180 })
        const food = upsertCustomFood(s, { name: 'Skyr', serving: '200 g', kcal: 130, protein: 22, carbs: 8, fat: 0.5 })
        addMealEntry(s, '2026-11-05', 'breakfast', { ...food, foodId: food.id })
      })

      vi.advanceTimersByTime(500)
      const savedRaw = JSON.parse(localStorage.getItem('gym_state_v1'))
      expect(savedRaw.nutritionGoals).toEqual({ kcal: 2500, protein: 180, carbs: 220, fat: 70 })
      expect(savedRaw.customFoods).toHaveLength(1)
      expect(dayTotals(savedRaw.nutritionLogs['2026-11-05']).kcal).toBe(130)
      expect(savedRaw.workouts).toEqual([existingWorkout])
      expect(savedRaw.bodyweight).toHaveLength(1)

      const nutritionOnlyLocal = { ...clone(DEF), _ts: 500, customFoods: [{ id: 'cf1', name: 'Oats', kcal: 300, _ts: 500 }] }
      expect(restoredStateFor(nutritionOnlyLocal, { ...clone(DEF), _ts: 100 }, true)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('merges nutritionGoals, nutritionLogs across days, and customFoods with deletion tombstones & server parity', () => {
    const T = 1_800_000_000_000
    const change = (prev, wall, mut) => {
      const next = clone(prev)
      mut(next)
      next._ts = stampChange(prev, next, wall)
      return next
    }

    const base = change(clone(DEF), T, s => {
      upsertCustomFood(s, { id: 'f1', name: 'Oats', serving: '100 g', kcal: 370, protein: 13, carbs: 60, fat: 7 }, T)
      upsertCustomFood(s, { id: 'f2', name: 'Whey', serving: '30 g', kcal: 120, protein: 24, carbs: 2, fat: 1 }, T)
      addMealEntry(s, '2026-11-04', 'breakfast', { id: 'e1', name: 'Oats', kcal: 370, protein: 13, carbs: 60, fat: 7 }, T)
    })

    const devA = change(base, T + 1000, s => {
      setNutritionGoals(s, { kcal: 2600 })
      upsertCustomFood(s, { id: 'f1', protein: 14 }, T + 1000)
      removeCustomFood(s, 'f2')
      addMealEntry(s, '2026-11-05', 'lunch', { id: 'e2', name: 'Rice & beef', kcal: 650, protein: 45, carbs: 70, fat: 18 }, T + 1000)
    })

    const devB = change(base, T + 2000, s => {
      upsertCustomFood(s, { id: 'f1', name: 'Rolled Oats' }, T + 2000)
      removeMealEntry(s, '2026-11-04', 'breakfast', 'e1', T + 2000)
      addMealEntry(s, '2026-11-06', 'dinner', { id: 'e3', name: 'Salmon', kcal: 480, protein: 42, carbs: 0, fat: 32 }, T + 2000)
    })

    const serverCopy = clone(devA)
    ServerStamps.stampPut(base, serverCopy, { overRead: true, stamped: true, now: T + 1500 })

    for (const merged of [mergeStates(devB, serverCopy), mergeStates(serverCopy, devB)]) {
      expect(merged.nutritionGoals.kcal).toBe(2600)
      expect(merged.customFoods.map(f => f.id)).toEqual(['f1'])
      expect(merged.customFoods[0]).toMatchObject({ id: 'f1', name: 'Rolled Oats', protein: 14 })
      expect(dayTotals(merged.nutritionLogs['2026-11-04']).kcal).toBe(0)
      expect(dayTotals(merged.nutritionLogs['2026-11-05']).kcal).toBe(650)
      expect(dayTotals(merged.nutritionLogs['2026-11-06']).kcal).toBe(480)
    }

    const ids = resetIdsOf(devA)
    expect(ids.customFoods).toContain('f1')
    expect(ids.nutritionLogs).toContain('2026-11-05')
    const wiped = sinceReset(devA, T + 5000, ids)
    expect(wiped.customFoods).toEqual([])
    expect(wiped.nutritionLogs).toEqual({})
  })
})

describe('dietConsistencyScore adherence & consistency calculation', () => {
  it('handles null, undefined, empty state, and missing goals with complete null-safety', () => {
    const resNull = dietConsistencyScore(null, '2026-11-06')
    expect(resNull).toMatchObject({
      score: 0,
      loggedDays: 0,
      totalDays: 7,
      avgKcal: 0,
      goalKcal: DEFAULT_NUTRITION_GOALS.kcal,
      tier: 'low',
      label: 'Building habit',
    })
    expect(resNull.history).toHaveLength(7)
    expect(resNull.history.every(d => !d.logged && d.score === 0)).toBe(true)

    const resEmpty = dietConsistencyScore({}, '2026-11-06')
    expect(resEmpty.score).toBe(0)
    expect(resEmpty.loggedDays).toBe(0)

    // Handled safely without division by zero when goals are 0
    const resZeroGoals = dietConsistencyScore({ nutritionGoals: { kcal: 0, protein: 0 } }, '2026-11-06')
    expect(resZeroGoals.score).toBe(0)
    expect(resZeroGoals.goalKcal).toBe(DEFAULT_NUTRITION_GOALS.kcal)

    // Tolerates missing/invalid endISO by falling back to todayISO()
    const resNoEnd = dietConsistencyScore(null)
    expect(resNoEnd.history).toHaveLength(7)
    expect(resNoEnd.totalDays).toBe(7)

    // Custom days parameter
    const res14 = dietConsistencyScore(null, '2026-11-06', 14)
    expect(res14.totalDays).toBe(14)
    expect(res14.history).toHaveLength(14)

    // Invalid days fallback
    expect(dietConsistencyScore(null, '2026-11-06', 0).totalDays).toBe(7)
    expect(dietConsistencyScore(null, '2026-11-06', -5).totalDays).toBe(7)
    expect(dietConsistencyScore(null, '2026-11-06', 'invalid').totalDays).toBe(7)
  })

  it('scores 100 for perfect calorie precision (within ±10%) and protein adherence (>=90%)', () => {
    const s = {}
    setNutritionGoals(s, { kcal: 2000, protein: 150 })
    // Day 1: Exactly on target
    addMealEntry(s, '2026-11-01', 'lunch', { name: 'Balanced', kcal: 2000, protein: 150 })
    // Day 2: Within +10% kcal (2200), protein 135 (exactly 90%)
    addMealEntry(s, '2026-11-02', 'lunch', { name: 'Upper edge', kcal: 2200, protein: 135 })
    // Day 3: Within -10% kcal (1800), protein 160 (>90%)
    addMealEntry(s, '2026-11-03', 'lunch', { name: 'Lower edge', kcal: 1800, protein: 160 })

    const res = dietConsistencyScore(s, '2026-11-03', 3)
    expect(res.loggedDays).toBe(3)
    expect(res.totalDays).toBe(3)
    expect(res.score).toBe(100)
    expect(res.tier).toBe('optimal')
    expect(res.label).toBe('Optimal')
    expect(res.history.every(d => d.score === 100)).toBe(true)
  })

  it('scales calorie precision linearly between 10% and 50% deviation and floors at 0 for >50%', () => {
    const s = {}
    setNutritionGoals(s, { kcal: 2000, protein: 100 })

    // Day 1: 20% deviation (2400 kcal -> delta = 0.20): calPrecision = 100 * (1 - 0.10/0.40) = 75.
    // Protein is 100g (100% >= 90% -> proteinAdherence = 100).
    // Day score = round(0.7 * 75 + 0.3 * 100) = round(52.5 + 30) = 83.
    addMealEntry(s, '2026-11-01', 'lunch', { name: '20pct over', kcal: 2400, protein: 100 })

    // Day 2: 30% deviation (1400 kcal -> delta = 0.30): calPrecision = 100 * (1 - 0.20/0.40) = 50.
    // Protein is 90g (90% >= 90% -> proteinAdherence = 100).
    // Day score = round(0.7 * 50 + 0.3 * 100) = round(35 + 30) = 65.
    addMealEntry(s, '2026-11-02', 'lunch', { name: '30pct under', kcal: 1400, protein: 90 })

    // Day 3: 50% deviation (3000 kcal -> delta = 0.50): calPrecision = 100 * (1 - 0.40/0.40) = 0.
    // Protein is 90g (proteinAdherence = 100).
    // Day score = round(0.7 * 0 + 0.3 * 100) = 30.
    addMealEntry(s, '2026-11-03', 'lunch', { name: '50pct over', kcal: 3000, protein: 90 })

    // Day 4: 60% deviation (>50% -> calPrecision = 0).
    // Protein is 90g (proteinAdherence = 100).
    // Day score = round(0.7 * 0 + 0.3 * 100) = 30.
    addMealEntry(s, '2026-11-04', 'lunch', { name: '60pct over', kcal: 3200, protein: 90 })

    const res = dietConsistencyScore(s, '2026-11-04', 4)
    expect(res.history[0].score).toBe(83)
    expect(res.history[1].score).toBe(65)
    expect(res.history[2].score).toBe(30)
    expect(res.history[3].score).toBe(30)

    // Composite: round((83 + 65 + 30 + 30) / 4) = round(208 / 4) = 52.
    expect(res.score).toBe(52)
    expect(res.tier).toBe('fair')
    expect(res.label).toBe('Fair')
  })

  it('evaluates protein adherence proportionally when below 90% of target', () => {
    const s = {}
    setNutritionGoals(s, { kcal: 2000, protein: 100 })
    // Goal protein is 100. 90% threshold is 90g.
    // If protein is 45g: proteinAdherence = (45 / 90) * 100 = 50.
    // Kcal is 2000 (delta = 0 -> calPrecision = 100).
    // Day score = round(0.7 * 100 + 0.3 * 50) = round(70 + 15) = 85.
    addMealEntry(s, '2026-11-01', 'dinner', { name: 'Low protein', kcal: 2000, protein: 45 })

    // Day 2: 0g protein: proteinAdherence = 0.
    // Kcal is 2000 (calPrecision = 100).
    // Day score = round(0.7 * 100 + 0.3 * 0) = 70.
    addMealEntry(s, '2026-11-02', 'dinner', { name: 'Zero protein', kcal: 2000, protein: 0 })

    const res = dietConsistencyScore(s, '2026-11-02', 2)
    expect(res.history[0].score).toBe(85)
    expect(res.history[1].score).toBe(70)
    // Composite: round((85 + 70) / 2) = round(77.5) = 78
    expect(res.score).toBe(78)
    expect(res.tier).toBe('good')
    expect(res.label).toBe('Good')
  })

  it('assigns 0 to unlogged days and dilutes the composite score', () => {
    const s = {}
    setNutritionGoals(s, { kcal: 2000, protein: 100 })
    // Log only 1 day out of 7 with perfect adherence (score 100)
    addMealEntry(s, '2026-11-07', 'lunch', { name: 'Only day', kcal: 2000, protein: 100 })

    const res = dietConsistencyScore(s, '2026-11-07', 7)
    expect(res.loggedDays).toBe(1)
    expect(res.totalDays).toBe(7)
    expect(res.avgKcal).toBe(2000)
    // Composite score: round(100 / 7) = 14
    expect(res.score).toBe(14)
    expect(res.tier).toBe('low')
    expect(res.label).toBe('Building habit')
    expect(res.history[6].logged).toBe(true)
    expect(res.history[6].score).toBe(100)
    expect(res.history[0].logged).toBe(false)
    expect(res.history[0].score).toBe(0)
  })

  it('verifies tier thresholds: optimal (>=85), good (>=70), fair (>=50), low (<50)', () => {
    const makeScoreRes = targetDayScore => {
      const s = {}
      setNutritionGoals(s, { kcal: 2000, protein: 100 })
      if (targetDayScore === 85) {
        // calPrecision = 100 (70pts), proteinAdherence = 50 (15pts) -> 85
        addMealEntry(s, '2026-11-01', 'lunch', { name: 'Meal', kcal: 2000, protein: 45 })
      } else if (targetDayScore === 70) {
        // calPrecision = 100 (70pts), proteinAdherence = 0 (0pts) -> 70
        addMealEntry(s, '2026-11-01', 'lunch', { name: 'Meal', kcal: 2000, protein: 0 })
      } else if (targetDayScore === 50) {
        // delta = 0.30 -> kcal 2600 (+30%), protein 45g (50%) -> 35 + 15 = 50
        addMealEntry(s, '2026-11-01', 'lunch', { name: 'Meal', kcal: 2600, protein: 45 })
      } else if (targetDayScore === 40) {
        // delta = 0.50 -> calPrecision = 0. protein = 90g -> proteinAdherence = 100 (30pts) -> dayScore = 30
        addMealEntry(s, '2026-11-01', 'lunch', { name: 'Meal', kcal: 3000, protein: 90 })
      }
      return dietConsistencyScore(s, '2026-11-01', 1)
    }

    const opt = makeScoreRes(85)
    expect(opt.score).toBe(85)
    expect(opt.tier).toBe('optimal')
    expect(opt.label).toBe('Optimal')

    const good = makeScoreRes(70)
    expect(good.score).toBe(70)
    expect(good.tier).toBe('good')
    expect(good.label).toBe('Good')

    const fair = makeScoreRes(50)
    expect(fair.score).toBe(50)
    expect(fair.tier).toBe('fair')
    expect(fair.label).toBe('Fair')

    const low = makeScoreRes(40)
    expect(low.score).toBe(30)
    expect(low.tier).toBe('low')
    expect(low.label).toBe('Building habit')
  })

  it('correctly populates history items with date, kcal, goalKcal, logged, score, over, dow, dayNum', () => {
    const s = {}
    setNutritionGoals(s, { kcal: 2100, protein: 140 })
    // '2026-11-06' is a Friday (dow = 5), dayNum = 6
    addMealEntry(s, '2026-11-06', 'dinner', { name: 'Surplus dinner', kcal: 2500, protein: 150 })

    const res = dietConsistencyScore(s, '2026-11-06', 7)
    const todayItem = res.history[6]
    expect(todayItem).toMatchObject({
      date: '2026-11-06',
      kcal: 2500,
      goalKcal: 2100,
      logged: true,
      over: true,
      dow: 5,
      dayNum: 6,
    })
    expect(typeof todayItem.score).toBe('number')
    expect(todayItem.score).toBeGreaterThan(0)

    const prevItem = res.history[5] // 2026-11-05 is Thursday (dow = 4), dayNum = 5
    expect(prevItem).toMatchObject({
      date: '2026-11-05',
      kcal: 0,
      goalKcal: 2100,
      logged: false,
      over: false,
      score: 0,
      dow: 4,
      dayNum: 5,
    })
  })

  it('normalizes custom food barcodes and appends copyDayEntries without overwriting existing items', () => {
    const s = {}
    const saved = upsertCustomFood(s, {
      name: 'Sütaş Ayran',
      barcode: ' 8690-5040 12345 ',
      serving: '200 g',
      kcal: 74,
      protein: 4,
    }, 100)
    expect(saved.barcode).toBe('8690504012345')

    addMealEntry(s, '2026-11-04', 'breakfast', { name: 'Yesterday Oats', kcal: 300 }, 100)
    addMealEntry(s, '2026-11-05', 'breakfast', { name: 'Today Coffee', kcal: 20 }, 200)

    const res = copyDayEntries(s, '2026-11-04', '2026-11-05', 300)
    expect(res.count).toBe(1)
    const bf = nutritionDay(s, '2026-11-05').meals.breakfast
    expect(bf.map(x => x.name)).toEqual(['Today Coffee', 'Yesterday Oats'])
    expect(dayTotals(nutritionDay(s, '2026-11-05')).kcal).toBe(320)
  })
})

