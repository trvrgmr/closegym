// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))

import NutritionFoodSheet from './NutritionFoodSheet.jsx'
import Toast from './Toast.jsx'
import { bindUI } from './ui.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { addMealEntry, dayTotals, nutritionDay, shiftISO, upsertCustomFood } from '../lib/nutrition.js'
import { todayISO } from '../lib/format.js'
import { setLang } from '../lib/i18n.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
bindUI(useUI)

const clone = v => JSON.parse(JSON.stringify(v))
let host, root

function setInputValue(input, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

beforeEach(async () => {
  localStorage.clear()
  useUI.getState().closeAll()
  useUI.getState().dismissToast()
  useStore.setState({ S: { ...clone(DEF), _ts: 1 }, user: null, ready: true })
  await setLang('en')
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  act(() => {
    useUI.getState().closeAll()
    useUI.getState().dismissToast()
    root.unmount()
  })
  host.remove()
  localStorage.clear()
  await setLang('en')
})

function renderSheet({ sheetKey, ...props } = {}) {
  const close = props.close || vi.fn()
  act(() => {
    root.render(
      <>
        <NutritionFoodSheet key={sheetKey} dateISO={todayISO()} initialMeal="breakfast" close={close} {...props} />
        <Toast />
      </>
    )
  })
  return close
}

describe('NutritionFoodSheet barcode persistence and favourites/recents prominence', () => {
  it('shows inline "Save custom food with this barcode" when barcode lookup fails, saves to customFoods, and resolves future lookups offline in 0 ms', async () => {
    const today = todayISO()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ status: 0 }),
    })

    const close = renderSheet()

    // Open barcode scanner & perform manual barcode lookup for an unknown Turkish product
    act(() => {
      host.querySelector('button[aria-label="Scan barcode"]').click()
    })
    const bcInput = host.querySelector('input[aria-label="Barcode number"]')
    expect(bcInput).not.toBeNull()
    act(() => {
      setInputValue(bcInput, '8690 5040 99999')
    })

    await act(async () => {
      const lookupBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Lookup')
      lookupBtn.click()
    })

    // Inline not-found card with "Save custom food with this barcode" action is visible
    const notFoundCard = host.querySelector('[data-barcode-not-found]')
    expect(notFoundCard).not.toBeNull()
    expect(notFoundCard.textContent).toContain('Barcode not found')
    expect(notFoundCard.textContent).toContain('8690504099999')

    const saveBarcodeBtn = host.querySelector('[data-save-barcode-food]')
    expect(saveBarcodeBtn?.textContent).toContain('Save custom food with this barcode')

    // Click "Save custom food with this barcode" -> opens custom food view with barcode pre-filled & save switch ON
    act(() => {
      saveBarcodeBtn.click()
    })

    const prefilledBc = host.querySelector('input[aria-label="Barcode (optional)"]')
    expect(prefilledBc?.value).toBe('8690504099999')

    // Fill details & submit -> saves into S.customFoods AND logs to breakfast
    act(() => {
      setInputValue(host.querySelector('input[aria-label="Food name"]'), 'Süzme Peynir')
      setInputValue(host.querySelector('input[aria-label="Serving size"]'), '100 g')
      setInputValue(host.querySelector('input[aria-label="Calories"]'), '215')
      setInputValue(host.querySelector('input[aria-label="Protein"]'), '14')
      setInputValue(host.querySelector('input[aria-label="Carbs"]'), '3')
      setInputValue(host.querySelector('input[aria-label="Fat"]'), '16')
    })

    const saveSwitch = host.querySelector('[role="switch"][aria-label="Save to my foods"]')
    expect(saveSwitch?.getAttribute('aria-checked')).toBe('true')

    act(() => {
      const addBtn = [...host.querySelectorAll('button.btn.primary')].find(b => b.textContent.includes('Add to Breakfast'))
      addBtn.click()
    })

    expect(close).toHaveBeenCalled()
    expect(useStore.getState().S.customFoods).toHaveLength(1)
    expect(useStore.getState().S.customFoods[0]).toMatchObject({
      name: 'Süzme Peynir',
      barcode: '8690504099999',
      kcal: 215,
    })
    expect(dayTotals(nutritionDay(useStore.getState().S, today)).kcal).toBe(215)

    // Subsequent barcode lookup resolves directly from S.customFoods with ZERO network calls
    fetchSpy.mockClear()
    renderSheet({ sheetKey: 'reopened' })
    act(() => {
      host.querySelector('button[aria-label="Scan barcode"]').click()
    })
    act(() => {
      setInputValue(host.querySelector('input[aria-label="Barcode number"]'), '8690-5040-99999')
    })
    await act(async () => {
      const lookupBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Lookup')
      lookupBtn.click()
    })

    expect(fetchSpy).not.toHaveBeenCalled()
    const pickPanel = host.querySelector('[data-pick-panel]')
    expect(pickPanel).not.toBeNull()
    expect(pickPanel.textContent).toContain('Süzme Peynir')
    expect(pickPanel.textContent).toContain('My foods')
  })

  it('supports saving a barcode custom food to customFoods without logging via "Save food only"', async () => {
    const today = todayISO()
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ status: 0 }),
    })

    const close = renderSheet()
    act(() => {
      host.querySelector('button[aria-label="Scan barcode"]').click()
    })
    act(() => {
      setInputValue(host.querySelector('input[aria-label="Barcode number"]'), '8691112223334')
    })
    await act(async () => {
      const lookupBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Lookup')
      lookupBtn.click()
    })
    act(() => {
      host.querySelector('[data-save-barcode-food]').click()
    })

    act(() => {
      setInputValue(host.querySelector('input[aria-label="Food name"]'), 'Yulaf Sütü')
      setInputValue(host.querySelector('input[aria-label="Calories"]'), '46')
    })

    act(() => {
      const saveOnlyBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Save food only')
      expect(saveOnlyBtn).toBeTruthy()
      saveOnlyBtn.click()
    })

    expect(close).not.toHaveBeenCalled()
    expect(useStore.getState().S.customFoods).toHaveLength(1)
    expect(useStore.getState().S.customFoods[0]).toMatchObject({
      name: 'Yulaf Sütü',
      barcode: '8691112223334',
    })
    expect(dayTotals(nutritionDay(useStore.getState().S, today)).kcal).toBe(0)
    expect(host.querySelector('#toast .toast-msg')?.textContent).toBe('Food saved')
  })

  it('surfaces starred favourites and recents at the top of library view for 1-tap logging', () => {
    const today = todayISO()
    const yesterday = shiftISO(today, -1)

    act(() => {
      useStore.getState().update(s => {
        upsertCustomFood(s, {
          id: 'cf-plain',
          name: 'Plain Rice Cake',
          serving: '30 g',
          gramsPerServing: 30,
          kcal: 110,
          protein: 2,
          carbs: 24,
          fat: 0.5,
          fav: false,
        }, 200)
        upsertCustomFood(s, {
          id: 'cf-fav',
          name: 'Starred Whey Isolate',
          serving: '30 g',
          gramsPerServing: 30,
          kcal: 120,
          protein: 26,
          carbs: 1,
          fat: 1,
          fav: true,
        }, 100)
        addMealEntry(s, yesterday, 'dinner', {
          name: 'Recent Grilled Salmon',
          serving: '150 g',
          kcal: 310,
          protein: 34,
          carbs: 0,
          fat: 18,
        }, 300)
      })
    })

    renderSheet()

    const sections = [...host.querySelectorAll('.nutr-library > [data-section]')]
    expect(sections.map(el => el.getAttribute('data-section'))).toEqual(['favorites', 'recent', 'saved'])
    expect(sections[0].textContent).toContain('Favourites')
    expect(sections[0].textContent).toContain('Starred Whey Isolate')
    expect(sections[1].textContent).toContain('Recent')
    expect(sections[1].textContent).toContain('Recent Grilled Salmon')
    expect(sections[2].textContent).toContain('Saved foods')
    expect(sections[2].textContent).toContain('Plain Rice Cake')

    // 1-tap '+' on favourite food logs immediately without opening pick panel
    act(() => {
      sections[0].querySelector('.nutr-quick-plus').click()
    })
    expect(nutritionDay(useStore.getState().S, today).meals.breakfast).toHaveLength(1)
    expect(nutritionDay(useStore.getState().S, today).meals.breakfast[0]).toMatchObject({
      name: 'Starred Whey Isolate',
      serving: '30 g',
      kcal: 120,
    })
  })

  it('surfaces matching starred favourites above search results when searching', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ results: [], products: [] }) })
    vi.useFakeTimers()

    act(() => {
      useStore.getState().update(s => {
        upsertCustomFood(s, {
          id: 'cf-tavuk-fav',
          name: 'My Tavuk Meal Prep',
          serving: '200 g',
          gramsPerServing: 200,
          kcal: 330,
          protein: 52,
          carbs: 10,
          fat: 6,
          fav: true,
        }, 100)
      })
    })

    renderSheet()
    const searchInput = host.querySelector('input[aria-label="Search foods & dishes"]')
    act(() => {
      setInputValue(searchInput, 'Tavuk')
    })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })

    const sections = [...host.querySelectorAll('.nutr-library > [data-section]')]
    expect(sections[0].getAttribute('data-section')).toBe('favorites')
    expect(sections[0].textContent).toContain('My Tavuk Meal Prep')
    expect(sections.some(s => s.getAttribute('data-section') === 'results')).toBe(true)
    const favIdx = sections.findIndex(s => s.getAttribute('data-section') === 'favorites')
    const resIdx = sections.findIndex(s => s.getAttribute('data-section') === 'results')
    expect(favIdx).toBeLessThan(resIdx)
    vi.useRealTimers()
  })
})
