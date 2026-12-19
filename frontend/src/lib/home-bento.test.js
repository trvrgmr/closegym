import { describe, expect, it } from 'vitest'
import { addMealEntry, setDayWellness, setNutritionGoals, shiftISO } from './nutrition.js'
import {
  activityStreakSummary,
  biometricSummary,
  dailyNutritionSummary,
  formatSleepDuration,
  nextWorkoutSummary,
  weeklyStepsSummary,
  weightTrendSummary,
} from './home-bento.js'

const makeState = (over = {}) => ({
  unit: 'kg',
  weekStart: 1,
  effort: 'rir',
  bodyweight: [],
  routines: [],
  workouts: [],
  week: {},
  dayPlan: {},
  nutritionLogs: {},
  nutritionGoals: { kcal: 2200, protein: 160, carbs: 220, fat: 70 },
  ...over,
})

describe('home-bento selectors', () => {
  it('computes Next Workout summary with status, target muscles, RIR, and elapsed time', () => {
    const now = new Date('2026-12-15T18:00:00').getTime() // Tuesday (getDay() = 2)
    const S = makeState({
      routines: [
        {
          id: 'r-upper',
          name: 'Upper Body A',
          ex: [
            { id: '0025', sets: 3, reps: 8, rir: 1 }, // Barbell Bench Press
            { id: '0027', sets: 3, reps: 8, rir: 1 },
          ],
        },
      ],
      week: { 2: ['r-upper'] },
      workouts: [
        {
          id: 'w1',
          d: '2026-12-14',
          start: now - 35 * 3600000,
          end: now - 34 * 3600000,
          routineIds: ['r-upper'],
          entries: [],
        },
      ],
    })

    const res = nextWorkoutSummary(S, now)
    expect(res.status).toBe('training')
    expect(res.title).toBe('Upper Body A')
    expect(res.muscleSlugs).toContain('chest')
    expect(res.targetRir).toBe('0–1 RIR')
    expect(res.lastSessionAgo?.hours).toBe(34)
    expect(res.todayRoutineIds).toEqual(['r-upper'])
  })

  it('computes consecutive activity streak and 7-dot matrix from workout + nutrition history', () => {
    const now = new Date('2026-12-15T12:00:00').getTime()
    const today = '2026-12-15'
    const S = makeState({
      workouts: [
        { id: 'w1', d: shiftISO(today, -2), start: now - 2 * 86400000, entries: [] },
      ],
    })
    addMealEntry(S, today, 'breakfast', { name: 'Eggs', kcal: 300, protein: 24, carbs: 2, fat: 20 }, now)
    addMealEntry(S, shiftISO(today, -1), 'lunch', { name: 'Chicken', kcal: 500, protein: 45, carbs: 40, fat: 10 }, now)
    addMealEntry(S, shiftISO(today, -3), 'dinner', { name: 'Salmon', kcal: 600, protein: 40, carbs: 30, fat: 30 }, now)

    const streak = activityStreakSummary(S, now)
    expect(streak.streakDays).toBe(4)
    expect(streak.completedToday).toBe(true)
    expect(streak.weekDots).toHaveLength(7)
    expect(streak.weekDots.filter(d => d.isToday)).toHaveLength(1)
  })

  it('computes daily nutrition totals, remaining kcal, and macro percentages', () => {
    const S = makeState()
    setNutritionGoals(S, { kcal: 2600, protein: 180, carbs: 280, fat: 80 })
    addMealEntry(S, '2026-12-15', 'lunch', {
      name: 'Bowl',
      kcal: 2150,
      protein: 150,
      carbs: 210,
      fat: 60,
    })

    const nut = dailyNutritionSummary(S, '2026-12-15')
    expect(nut.kcal).toBe(2150)
    expect(nut.targetKcal).toBe(2600)
    expect(nut.remainingKcal).toBe(450)
    expect(nut.protein).toBe(150)
    expect(nut.carbs).toBe(210)
    expect(nut.fat).toBe(60)
  })

  it('computes weight trend latest weigh-in, 7d moving average, and weekly rate', () => {
    const now = new Date('2026-12-15T10:00:00').getTime()
    const S = makeState({
      unit: 'kg',
      bodyweight: [
        { d: '2026-11-28', w: 72.6 },
        { d: '2026-12-01', w: 72.5 },
        { d: '2026-12-04', w: 72.3 },
        { d: '2026-12-07', w: 72.2 },
        { d: '2026-12-10', w: 72.0 },
        { d: '2026-12-13', w: 71.9 },
        { d: '2026-12-15', w: 71.8 },
      ],
    })

    const wt = weightTrendSummary(S, now)
    expect(wt.latest?.w).toBe(71.8)
    expect(wt.avg7d).toBe(71.9)
    expect(wt.weeklyRate).toBeLessThan(0)
  })

  it('computes sleep score, single-line duration, HRV/RHR vs 7d baseline, and NEAT steps kcal', () => {
    const now = new Date('2026-12-15T09:00:00').getTime()
    const today = '2026-12-15'
    const S = makeState({
      bodyweight: [{ d: today, w: 74 }],
    })
    for (let i = 1; i <= 7; i++) {
      setDayWellness(S, shiftISO(today, -i), {
        sleepHours: 7.5,
        sleepQuality: 4,
        hrv: 60,
        restingHr: 56,
      })
    }
    setDayWellness(S, today, {
      sleepHours: 7.7,
      sleepQuality: 4,
      hrv: 64,
      restingHr: 54,
      steps: 8420,
    })

    const bio = biometricSummary(S, today, now)
    expect(bio.sleep.score).toBeGreaterThanOrEqual(80)
    expect(bio.sleep.stages.deepPct + bio.sleep.stages.remPct + bio.sleep.stages.lightPct).toBe(100)
    expect(formatSleepDuration(bio.sleep.minutes, 'en')).toBe('7h 42m')
    expect(formatSleepDuration(bio.sleep.minutes, 'tr')).toBe('7s 42dk')
    expect(bio.hrv).toEqual({ value: 64, avg7d: 60, delta: 4 })
    expect(bio.restingHr).toEqual({ value: 54, avg7d: 56, delta: -2 })
    expect(bio.steps.count).toBe(8420)
    expect(bio.steps.neatKcal).toBeGreaterThan(250)
    expect(bio.steps.pct).toBe(84)
  })

  it('computes weekly step averages and supports navigating to previous weeks', () => {
    const now = new Date('2026-12-15T10:00:00').getTime() // Tuesday, week starts Mon 2026-12-14
    const S = makeState({ weekStart: 1 })
    // Current week (Dec 14 - Dec 20)
    setDayWellness(S, '2026-12-14', { steps: 9000 })
    setDayWellness(S, '2026-12-15', { steps: 11000 })
    // Previous week (Dec 7 - Dec 13)
    setDayWellness(S, '2026-12-08', { steps: 7000 })
    setDayWellness(S, '2026-12-10', { steps: 9000 })

    const cur = weeklyStepsSummary(S, 0, now)
    expect(cur.startDate).toBe('2026-12-14')
    expect(cur.avgSteps).toBe(10000)
    expect(cur.loggedDays).toBe(2)
    expect(cur.prevAvgSteps).toBe(8000)
    expect(cur.deltaFromPrev).toBe(2000)

    const prev = weeklyStepsSummary(S, -1, now)
    expect(prev.startDate).toBe('2026-12-07')
    expect(prev.avgSteps).toBe(8000)
    expect(prev.loggedDays).toBe(2)
    expect(prev.days).toHaveLength(7)
  })
})
