// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AI_HISTORY_KEY,
  AI_QUICK_PROMPTS,
  GEMINI_GEM_SYSTEM_PROMPT_EN,
  GEMINI_GEM_SYSTEM_PROMPT_TR,
  MAX_AI_HISTORY,
  STORAGE_KEY,
  analyzeHealthWithAi,
  buildGeminiMarkdownReport,
  buildHealthAiContext,
  clearAiHistory,
  clearNutritionAiConfig,
  deleteAiHistoryEntry,
  hasConfiguredByok,
  loadAiHistory,
  loadNutritionAiConfig,
  normalizeRecommendedGoals,
  saveAiHistoryEntry,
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
    expect(ctx.optimizationLevel).toBeUndefined()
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
    expect(ctx.coverage).toMatchObject({
      training: true,
      nutrition: true,
      weight: true,
      bodyFat: true,
      sleep: true,
      activity: true,
      hrv: false,
      restingHr: false,
      sleepStages: false,
      measurements: true,
    })
    expect(ctx.readinessMatrix).toBeTruthy()
    expect(ctx.training.muscleVolume.length).toBeGreaterThan(0)
    expect(ctx.nutrition.windows.d7.loggedDays).toBe(1)
    expect(ctx.nutrition.relativeMacros.proteinGPerKg).toBeGreaterThan(0)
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

  it('includes optional HRV, restingHr, and sleepScore in wellness context when logged', () => {
    const today = '2026-12-15'
    const S = {
      nutritionLogs: {
        '2026-12-14': { wellness: { sleepHours: 7.2, hrv: 58, restingHr: 56 }, _ts: 1 },
        '2026-12-15': { wellness: { sleepHours: 7.8, sleepScore: 88, hrv: 64, restingHr: 54 }, _ts: 2 },
      },
    }
    const ctx = buildHealthAiContext(S, today)
    expect(ctx.wellness.today).toMatchObject({ sleepHours: 7.8, sleepScore: 88, hrv: 64, restingHr: 54 })
    expect(ctx.wellness.last7DaysAverages.hrv).toBe(61)
    expect(ctx.wellness.last7DaysAverages.restingHr).toBe(55)
  })

  it('omits optimizationLevel in single maximalist mode and normalizes recommendedGoals', async () => {
    expect(buildHealthAiContext({}, '2026-12-15').optimizationLevel).toBeUndefined()

    expect(normalizeRecommendedGoals(null)).toBeNull()
    expect(normalizeRecommendedGoals({ kcal: 'bad', protein: 150, carbs: 200, fat: 60 })).toBeNull()
    expect(normalizeRecommendedGoals({
      kcal: 500,
      protein: 1500,
      carbs: -10,
      fat: 65.4,
      reason: '  Adjust surplus  ',
    })).toEqual({
      kcal: 800,
      protein: 1000,
      carbs: 0,
      fat: 65,
      reason: 'Adjust surplus',
    })

    saveNutritionAiConfig({ provider: 'openai', apiKey: 'sk-test', model: 'gpt-4o-mini' })
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        summary: 'Increase calories slightly.',
        analysis: 'Training volume is high.',
        sections: [],
        tips: [],
        recommendedGoals: { kcal: 9500, protein: 185, carbs: 320, fat: 75, reason: 'Support recovery' },
        provider: 'openai',
        model: 'gpt-4o-mini',
      }),
    })

    const res = await analyzeHealthWithAi({
      S: {},
      activeDate: '2026-12-15',
      question: 'Should I adjust macros?',
      lang: 'en',
    })

    const sent = JSON.parse(globalThis.fetch.mock.calls[0][1].body)
    expect(sent.optimizationLevel).toBeUndefined()
    expect(sent.context.optimizationLevel).toBeUndefined()
    expect(res.recommendedGoals).toEqual({
      kcal: 8000,
      protein: 185,
      carbs: 320,
      fat: 75,
      reason: 'Support recovery',
    })
  })

  it('builds a maximalist Markdown report for Gemini App with provenance, Readiness Matrix, and verification JSON', () => {
    const today = '2026-12-15'
    const S = {
      unit: 'kg',
      nutritionGoals: { kcal: 2400, protein: 180, carbs: 260, fat: 70 },
      bodyweight: [{ d: '2026-12-15', w: 80 }],
      nutritionLogs: {
        '2026-12-15': {
          wellness: { sleepHours: 6.0, sleepScore: 70, sleepDeepMin: 60, sleepRemMin: 80, sleepLightMin: 220, hrv: 45, restingHr: 60, steps: 7000 },
          meals: { breakfast: [], lunch: [], dinner: [], snacks: [] },
        },
      },
      workouts: [],
    }
    const mdFull = buildGeminiMarkdownReport(S, today, { lang: 'tr', includeSystemPrompt: true })
    expect(mdFull).toContain(GEMINI_GEM_SYSTEM_PROMPT_TR.slice(0, 60))
    expect(mdFull).toContain('# openGym Sports Science Telemetry Report')
    expect(mdFull).toContain('Readiness Matrix:')
    expect(mdFull).toContain('measured')
    expect(mdFull).toContain('```json')
    expect(mdFull).toContain(AI_QUICK_PROMPTS[0].prompt.tr)

    const mdDataOnly = buildGeminiMarkdownReport(S, today, { lang: 'en', question: 'Check HRV', includeSystemPrompt: false })
    expect(mdDataOnly).not.toContain(GEMINI_GEM_SYSTEM_PROMPT_EN.slice(0, 60))
    expect(mdDataOnly).toContain('Check HRV')
    expect(mdDataOnly).toContain('Missing ≠ Zero')
    expect(mdDataOnly).not.toContain('—')
  })

  it('persists, caps at 15, deletes, and clears AI analysis history safely', () => {
    expect(loadAiHistory()).toEqual([])

    localStorage.setItem(AI_HISTORY_KEY, '{corrupt')
    expect(loadAiHistory()).toEqual([])

    for (let i = 1; i <= 18; i++) {
      saveAiHistoryEntry({
        id: `entry-${i}`,
        at: 1000 + i,
        question: `Q${i}`,
        summary: `Summary ${i}`,
        analysis: `Analysis ${i}`,
        sections: [{ title: 'Sec', insight: 'Val' }],
        tips: ['Tip 1'],
        recommendedGoals: i === 18 ? { kcal: 2400, protein: 180, carbs: 250, fat: 75, reason: 'Gain' } : null,
        provider: 'gemini',
        model: 'gemini-2.5-flash',
      })
    }

    const loaded = loadAiHistory()
    expect(loaded).toHaveLength(MAX_AI_HISTORY)
    expect(loaded[0].id).toBe('entry-18')
    expect(loaded[0].recommendedGoals).toEqual({ kcal: 2400, protein: 180, carbs: 250, fat: 75, reason: 'Gain' })
    expect(loaded[loaded.length - 1].id).toBe('entry-4')

    const afterDelete = deleteAiHistoryEntry('entry-18')
    expect(afterDelete).toHaveLength(14)
    expect(afterDelete.some(x => x.id === 'entry-18')).toBe(false)

    expect(clearAiHistory()).toEqual([])
    expect(localStorage.getItem(AI_HISTORY_KEY)).toBeNull()
  })

  it('remains safe when localStorage is undefined (SSR)', () => {
    const origStorage = globalThis.localStorage
    vi.stubGlobal('localStorage', undefined)
    try {
      expect(loadAiHistory()).toEqual([])
      expect(saveAiHistoryEntry({ id: 'ssr-1', question: 'Q', summary: 'S', analysis: 'A' })).toHaveLength(1)
      expect(deleteAiHistoryEntry('ssr-1')).toEqual([])
      expect(clearAiHistory()).toEqual([])
    } finally {
      vi.stubGlobal('localStorage', origStorage)
    }
  })
})
