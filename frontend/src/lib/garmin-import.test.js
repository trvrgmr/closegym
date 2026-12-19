import { describe, expect, it } from 'vitest'
import { applyGarminImport, parseGarminExport } from './garmin-import.js'

describe('garmin-import', () => {
  it('parses Garmin JSON sleepDTO + hrvSummary + weight', () => {
    const raw = JSON.stringify([
      {
        calendarDate: '2026-12-18',
        dailySleepDTO: {
          sleepTimeSeconds: 27000,
          deepSleepSeconds: 5100,
          remSleepSeconds: 5400,
          lightSleepSeconds: 16500,
          sleepScores: { overall: { value: 84 } },
        },
        hrvSummary: { lastNightAvg: 63.5 },
        restingHeartRate: 54,
        totalSteps: 10200,
        moderateIntensityMinutes: 30,
        vigorousIntensityMinutes: 15,
        weightKg: 79.4,
      },
    ])
    const rows = parseGarminExport(raw)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      date: '2026-12-18',
      weightKg: 79.4,
      wellness: {
        sleepHours: 7.5,
        sleepScore: 84,
        sleepQuality: 4,
        sleepDeepMin: 85,
        sleepRemMin: 90,
        sleepLightMin: 275,
        hrv: 63.5,
        restingHr: 54,
        steps: 10200,
        activeMin: 45,
      },
    })
  })

  it('parses Garmin CSV exports and merges without overwriting meals or duplicating weights', () => {
    const csv = [
      'Date,Sleep Hours,Sleep Score,HRV,Resting Heart Rate,Steps,Weight',
      '2026-12-19,7.2,81,59,55,9400,79.2',
    ].join('\n')
    const rows = parseGarminExport(csv)
    const S = {
      unit: 'kg',
      nutritionLogs: {
        '2026-12-19': {
          waterMl: 1000,
          meals: { breakfast: [{ name: 'Oats', kcal: 300 }], lunch: [], dinner: [], snacks: [] },
          wellness: { energy: 4 },
          _ts: 1,
        },
      },
      bodyweight: [],
    }
    const res1 = applyGarminImport(S, rows, 500)
    expect(res1).toEqual({ daysUpdated: 1, weightsAdded: 1 })
    expect(S.nutritionLogs['2026-12-19'].meals.breakfast).toHaveLength(1)
    expect(S.nutritionLogs['2026-12-19'].wellness).toMatchObject({ energy: 4, sleepHours: 7.2, sleepScore: 81, hrv: 59, restingHr: 55, steps: 9400 })
    expect(S.bodyweight[0]).toMatchObject({ d: '2026-12-19', w: 79.2 })
    expect(S.bodyweight[0].ins?.[0]?.src).toBe('garmin')

    const res2 = applyGarminImport(S, rows, 600)
    expect(res2.weightsAdded).toBe(0)
  })
})
