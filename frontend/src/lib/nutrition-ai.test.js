// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  STORAGE_KEY,
  analyzeHealthWithAi,
  buildHealthAiContext,
  clearNutritionAiConfig,
  hasConfiguredByok,
  loadNutritionAiConfig,
  saveNutritionAiConfig,
} from './nutrition-ai.js'

describe('nutrition-ai config storage & holistic context', () => {
  const origFetch = globalThis.fetch

  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    globalThis.fetch = origFetch
    localStorage.clear()
  })

  it('saves, loads, validates, and clears BYOK AI configuration in localStorage', () => {
    const empty = loadNutritionAiConfig()
    expect(empty.provider).toBe('gemini')
    expect(empty.apiKey).toBe('')
    expect(hasConfiguredByok(empty)).toBe(false)

    const saved = saveNutritionAiConfig({
      provider: 'openai',
      apiKey: '  sk-test-1234  ',
      model: 'gpt-4o-mini',
    })
    expect(saved).toEqual({
      provider: 'openai',
      apiKey: 'sk-test-1234',
      model: 'gpt-4o-mini',
      baseUrl: '',
    })
    expect(hasConfiguredByok(saved)).toBe(true)
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY))).toEqual(saved)

    const compat = saveNutritionAiConfig({
      provider: 'compatible',
      apiKey: '',
      model: 'llama3.1',
      baseUrl: 'http://127.0.0.1:11434/v1',
    })
    expect(hasConfiguredByok(compat)).toBe(true)

    const cleared = clearNutritionAiConfig()
    expect(hasConfiguredByok(cleared)).toBe(false)
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('builds a holistic context across workouts, nutrition, target weight, body fat %, sleep, steps, and notes', () => {
    const today = '2026-12-15'
    const S = {
      unit: 'kg',
      targetW: 76,
      rateGoal: -0.4,
      bodyweight: [
        { d: '2026-12-08', w: 80.5 },
        { d: '2026-12-15', w: 79.8 },
      ],
      measurements: [
        { d: '2026-12-01', bodyFat: 16.5, waist: 84, other: [] },
        { d: '2026-12-15', bodyFat: 15.8, waist: 82.5, chest: 102, other: [] },
      ],
      nutritionGoals: { kcal: 2300, protein: 170, carbs: 240, fat: 70 },
      nutritionLogs: {
        '2026-12-15': {
          waterMl: 2000,
          wellness: { sleepHours: 7.5, sleepQuality: 4, steps: 9500, activeMin: 50, energy: 4 },
          meals: {
            breakfast: [{ id: 'f1', name: 'Yulaf Ezmesi', serving: '80 g', kcal: 300, protein: 10, carbs: 52, fat: 5.5 }],
            lunch: [{ id: 'f2', name: 'Tavuk Göğsü', serving: '200 g', kcal: 330, protein: 62, carbs: 0, fat: 7.2 }],
            dinner: [],
            snacks: [],
          },
          _ts: 100,
        },
      },
      dayNotes: {
        '2026-12-15': 'Enerji yuksek, squat PR yakin',
      },
      routines: [{ id: 'r1', name: 'Upper Power', ex: [] }],
      workouts: [
        {
          id: 'w1',
          d: '2026-12-14',
          name: 'Lower',
          start: 1000000,
          end: 4600000,
          prs: ['0025'],
          hr: { avg: 138 },
          entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }, { w: 100, r: 5, done: true }] }],
        },
      ],
    }

    const ctx = buildHealthAiContext(S, today)
    expect(ctx.body.latestWeight).toBe(79.8)
    expect(ctx.body.targetWeight).toBe(76)
    expect(ctx.body.latestBodyFatPct).toBe(15.8)
    expect(ctx.body.latestMeasurements.waistCm).toBe(82.5)
    expect(ctx.nutrition.today.totals.kcal).toBe(630)
    expect(ctx.nutrition.today.waterMl).toBe(2000)
    expect(ctx.nutrition.today.meals.breakfast[0].name).toBe('Yulaf Ezmesi')
    expect(ctx.wellness.today).toEqual({
      sleepHours: 7.5,
      sleepQuality: 4,
      steps: 9500,
      activeMin: 50,
      energy: 4,
    })
    expect(ctx.wellness.recentNotes[0].text).toContain('squat PR')
    expect(ctx.training.sessionsLast7Days).toBe(1)
    expect(ctx.training.recentWorkouts[0]).toMatchObject({
      name: 'Lower',
      setsDone: 2,
      prs: 1,
      avgHr: 138,
    })
    expect(ctx.coverage).toEqual({
      training: true,
      nutrition: true,
      weight: true,
      bodyFat: true,
      sleep: true,
      activity: true,
    })
  })

  it('calls /api/nutrition/ai-analyze with BYOK config and handles success & error payloads', async () => {
    saveNutritionAiConfig({ provider: 'gemini', apiKey: 'AIza-demo', model: 'gemini-2.5-flash' })

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        summary: 'Genel durum dengeli.',
        analysis: 'Antrenman hacmin ve protein alimin uyumlu.',
        sections: [{ title: 'Uyku', insight: '7.5 saat uyku toparlanmayi destekliyor.' }],
        tips: ['Adim sayisini 10.000 civarinda tut.'],
        provider: 'gemini',
        model: 'gemini-2.5-flash',
      }),
    })

    const res = await analyzeHealthWithAi({
      S: {},
      activeDate: '2026-12-15',
      question: 'Genel durumumu yorumla',
      lang: 'tr',
    })

    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    const [url, init] = globalThis.fetch.mock.calls[0]
    expect(url).toBe('/api/nutrition/ai-analyze')
    const sent = JSON.parse(init.body)
    expect(sent.provider).toBe('gemini')
    expect(sent.apiKey).toBe('AIza-demo')
    expect(sent.context.activeDate).toBe('2026-12-15')

    expect(res).toMatchObject({
      ok: true,
      summary: 'Genel durum dengeli.',
      sections: [{ title: 'Uyku', insight: '7.5 saat uyku toparlanmayi destekliyor.' }],
      tips: ['Adim sayisini 10.000 civarinda tut.'],
    })

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ ok: false, error: 'Invalid API key' }),
    })

    const errRes = await analyzeHealthWithAi({
      S: {},
      activeDate: '2026-12-15',
      question: 'Test',
      lang: 'tr',
    })
    expect(errRes).toEqual({ ok: false, error: 'Invalid API key' })
  })
})
