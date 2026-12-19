import { describe, expect, it } from 'vitest'
import { rateCorridor } from './bodyweight.js'
import { isoOf } from './format.js'
import { dayTotals, hasLoggedMeals, nutritionDay, shiftISO } from './nutrition.js'
import { buildGeminiMarkdownReport, buildHealthAiContext } from './nutrition-ai.js'
import { buildRealisticTestState } from './testSeed.js'

describe('buildRealisticTestState (3-month human test dataset)', () => {
  it('generates 90 days of workouts, nutrition (on/over/under/unlogged), weigh-ins, body fat, sleep/steps, and day notes', () => {
    const fixedNow = new Date('2026-12-15T14:00:00')
    const today = isoOf(fixedNow)
    const S = buildRealisticTestState(fixedNow)

    expect(S.lang).toBe('tr')
    expect(S.routines).toHaveLength(3)
    expect(S.workouts.length).toBeGreaterThanOrEqual(25)
    expect(S.workouts.some(w => w.hr?.avg > 0)).toBe(true)

    expect(S.targetW).toBe(76)
    expect(rateCorridor(S.rateGoal)).not.toBeNull()
    expect(S.bodyweight.length).toBeGreaterThanOrEqual(30)
    expect(S.measurements.some(m => Number.isFinite(m.bodyFat))).toBe(true)

    // Verify 90-day nutritionLogs contain realistic human variety
    let loggedCount = 0
    let cheatCount = 0
    let lowCount = 0
    let unloggedCount = 0
    let goodSleepCount = 0
    let shortSleepCount = 0

    for (let i = 0; i < 90; i++) {
      const iso = shiftISO(today, -i)
      const day = nutritionDay(S, iso)
      const tot = dayTotals(day)
      if (!hasLoggedMeals(day)) {
        unloggedCount++
      } else {
        loggedCount++
        if (tot.kcal > S.nutritionGoals.kcal + 400) cheatCount++
        else if (i > 0 && tot.kcal < S.nutritionGoals.kcal - 450) lowCount++
      }
      if (day.wellness?.sleepHours >= 7) goodSleepCount++
      if (day.wellness?.sleepHours > 0 && day.wellness.sleepHours < 6) shortSleepCount++
    }

    expect(loggedCount).toBeGreaterThanOrEqual(65)
    expect(cheatCount).toBeGreaterThanOrEqual(5)
    expect(lowCount).toBeGreaterThanOrEqual(4)
    expect(unloggedCount).toBeGreaterThanOrEqual(3)
    expect(goodSleepCount).toBeGreaterThanOrEqual(30)
    expect(shortSleepCount).toBeGreaterThanOrEqual(5)

    // Today has partial meals (breakfast + lunch) + water so user can finish the day
    const todayTotals = dayTotals(nutritionDay(S, today))
    expect(todayTotals.kcal).toBeGreaterThan(800)
    expect(todayTotals.kcal).toBeLessThan(S.nutritionGoals.kcal)
    expect(S.customFoods.length).toBeGreaterThanOrEqual(4)
    expect(S.mealTemplates.length).toBeGreaterThanOrEqual(3)

    // Holistic AI context reads all maximalist domains + formatted Turkish day notes cleanly
    const ctx = buildHealthAiContext(S, today)
    expect(ctx.coverage).toEqual({
      training: true,
      effortLogged: true,
      nutrition: true,
      weight: true,
      bodyFat: true,
      measurements: true,
      sleep: true,
      sleepStages: false,
      hrv: true,
      restingHr: true,
      activity: true,
    })
    expect(buildGeminiMarkdownReport(S, today, { lang: 'en', includeSystemPrompt: true })).toContain('Weekly Muscle Volume')
    expect(ctx.wellness.recentNotes.length).toBeGreaterThanOrEqual(3)
    expect(ctx.wellness.recentNotes[0].text.length).toBeGreaterThan(5)
  })
})
