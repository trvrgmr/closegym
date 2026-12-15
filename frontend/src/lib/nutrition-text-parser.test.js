import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseMealText, parseMealTextLocal } from './nutrition-text-parser.js'

describe('nutrition-text-parser: AI & offline natural-language meal parser', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('parses Turkish meal descriptions with grams, spoons, pieces, and fractions into exact grams', () => {
    const items = parseMealTextLocal(
      '200g tavuk göğsü, 150g pirinç pilavı, 1 yemek kaşığı zeytinyağı, 2 haşlanmış yumurta, yarım avokado',
      [],
      'tr'
    )

    expect(items.length).toBe(5)
    expect(items[0]).toMatchObject({ grams: 200, serving: '200 g', matched: true })
    expect(items[0].name).toContain('Tavuk')

    expect(items[1]).toMatchObject({ grams: 150, serving: '150 g', matched: true })

    // 1 yemek kaşığı -> 15 g
    expect(items[2]).toMatchObject({ grams: 15, serving: '15 g', matched: true })
    expect(items[2].name.toLowerCase()).toContain('zeytin')

    // 2 adet yumurta -> ~100-120 g (2 * gramsPerServing)
    expect(items[3].grams).toBeGreaterThanOrEqual(80)
    expect(items[3].serving).toBe(`${items[3].grams} g`)

    // yarim avokado -> half of avocado serving grams
    expect(items[4].grams).toBeGreaterThan(0)
    expect(items[4].grams).toBeLessThan(150)
    expect(items[4].serving).toBe(`${items[4].grams} g`)
  })

  it('prioritizes customFoods when matching food names and converts scoop/cup units', () => {
    const customFoods = [
      {
        id: 'cf-whey',
        name: 'My Whey Isolate',
        serving: '30 g',
        gramsPerServing: 30,
        per100g: { kcal: 400, protein: 80, carbs: 5, fat: 4 },
        kcal: 120,
        protein: 24,
        carbs: 1.5,
        fat: 1.2,
      },
    ]

    const items = parseMealTextLocal('1.5 ölçek My Whey Isolate', customFoods, 'tr')
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      name: 'My Whey Isolate',
      grams: 45,
      serving: '45 g',
      kcal: 180,
      protein: 36,
      foodId: 'cf-whey',
      matched: true,
    })
  })

  it('uses AI Coach endpoint when available and falls back to local parser on fallback/error', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        source: 'ai',
        items: [
          {
            name: 'Izgara Tavuk Göğsü',
            grams: 200,
            per100g: { kcal: 165, protein: 31, carbs: 0, fat: 3.6 },
          },
        ],
      }),
    })

    const aiRes = await parseMealText('200g ızgara tavuk göğsü', { lang: 'tr' })
    expect(aiRes.source).toBe('ai')
    expect(aiRes.items).toHaveLength(1)
    expect(aiRes.items[0]).toMatchObject({
      name: 'Izgara Tavuk Göğsü',
      grams: 200,
      serving: '200 g',
      kcal: 330,
      protein: 62,
    })

    // Graceful fallback when Coach is unavailable
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({ ok: false, fallback: true, items: [] }),
    })

    const localRes = await parseMealText('100g yulaf ezmesi', { lang: 'tr' })
    expect(localRes.source).toBe('local')
    expect(localRes.items).toHaveLength(1)
    expect(localRes.items[0]).toMatchObject({ grams: 100, serving: '100 g', matched: true })
  })
})
