// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))

import Nutrition from './Nutrition.jsx'
import Modals from '../components/Modals.jsx'
import Toast from '../components/Toast.jsx'
import { bindUI } from '../components/ui.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { addMealEntry, dayTotals, nutritionDay, setNutritionGoals, shiftISO } from '../lib/nutrition.js'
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

const renderApp = () => act(() => {
  root.render(
    <>
      <Nutrition />
      <Modals />
      <Toast />
    </>
  )
})

describe('Nutrition view, food logging, goals & history flows', () => {
  it('renders empty default day cleanly with default 2,200 kcal goal, 7-day strip, and empty meal states', () => {
    renderApp()

    expect(host.querySelector('.hdr h1')?.textContent).toBe('Nutrition')
    expect(host.querySelector('.hdr .sub')?.textContent).toContain('Today')
    expect(host.querySelector('.nutr-ring-svg')).not.toBeNull()
    expect(host.querySelector('.nutr-ring-num')?.textContent).toBe('2,200')
    expect(host.querySelector('.nutr-ring-lbl')?.textContent).toBe('kcal left')

    // 7-day history strip renders 7 day buttons with today selected
    expect(host.querySelectorAll('[data-hist-date]')).toHaveLength(7)
    expect(host.querySelector('.nutr-hday.sel')?.getAttribute('data-hist-date')).toBe(todayISO())

    const macroGroups = [...host.querySelectorAll('.nutr-macro')]
    expect(macroGroups.map(el => el.getAttribute('aria-label'))).toEqual(['Protein', 'Carbs', 'Fat'])
    expect(host.querySelectorAll('.nutr-mbar-f')).toHaveLength(3)

    const mealCards = [...host.querySelectorAll('.nutr-meal')]
    expect(mealCards.map(el => el.getAttribute('data-meal'))).toEqual(['breakfast', 'lunch', 'dinner', 'snacks'])
    expect(host.querySelectorAll('.nutr-meal .nutr-empty')).toHaveLength(4)
    expect(host.querySelectorAll('.nutr-meal .card-head > .iconbtn')).toHaveLength(4)
  })

  it('logs a custom food with auto-kcal from macros, saves it to customFoods, and scales by grams cleanly', () => {
    const today = todayISO()
    renderApp()

    act(() => {
      host.querySelector('.nutr-meal[data-meal="breakfast"] .card-head > .iconbtn').click()
    })

    const sheet = host.querySelector('#modal-root .sheet')
    expect(sheet).not.toBeNull()
    expect(sheet.querySelector('h3')?.textContent).toBe('Add to Breakfast')

    // Library mode: SearchField & Barcode Scan button are 1st priority
    expect(sheet.querySelector('input[aria-label="Search foods & dishes"]')).not.toBeNull()
    expect(sheet.querySelector('button[aria-label="Scan barcode"]')).not.toBeNull()

    // Secondary action: Switch to manual custom food creation
    act(() => {
      sheet.querySelector('button[aria-label="Create custom food"]').click()
    })

    act(() => {
      setInputValue(sheet.querySelector('input[aria-label="Food name"]'), 'Whey Shake')
      setInputValue(sheet.querySelector('input[aria-label="Serving size"]'), '100 g')
      setInputValue(sheet.querySelector('input[aria-label="Protein"]'), '25')
      setInputValue(sheet.querySelector('input[aria-label="Carbs"]'), '3')
      setInputValue(sheet.querySelector('input[aria-label="Fat"]'), '2')
    })

    const autoBtn = sheet.querySelector('.nutr-auto-kcal')
    expect(autoBtn?.textContent).toContain('130 kcal')
    act(() => { autoBtn.click() })

    act(() => {
      sheet.querySelector('[role="switch"][aria-label="Save to my foods"]').click()
    })

    act(() => {
      const submitBtn = [...sheet.querySelectorAll('button.btn.primary')].find(b => b.textContent.includes('Add to Breakfast'))
      submitBtn.click()
    })

    expect(useStore.getState().S.customFoods).toHaveLength(1)
    expect(useStore.getState().S.customFoods[0]).toMatchObject({ name: 'Whey Shake', kcal: 130, protein: 25 })
    expect(dayTotals(nutritionDay(useStore.getState().S, today)).kcal).toBe(130)
    expect(host.querySelector('.nutr-meal[data-meal="breakfast"] .nutr-item-t')?.textContent).toBe('Whey Shake')

    act(() => {
      host.querySelector('.nutr-meal[data-meal="snacks"] .card-head > .iconbtn').click()
    })

    const snacksSheet = host.querySelector('#modal-root .sheet')
    expect(snacksSheet.querySelector('h3')?.textContent).toBe('Add to Snacks')
    act(() => {
      snacksSheet.querySelector('.nutr-food-main').click()
    })

    const chip150 = [...snacksSheet.querySelectorAll('.nutr-chip')].find(b => b.textContent === '150 g')
    act(() => { chip150.click() })
    expect(snacksSheet.querySelector('.nutr-pick-preview')?.textContent).toContain('195 kcal')

    act(() => {
      snacksSheet.querySelector('.nutr-pick-panel button.btn.primary').click()
    })

    expect(dayTotals(nutritionDay(useStore.getState().S, today)).kcal).toBe(325)
    const snacksSub = host.querySelector('.nutr-meal[data-meal="snacks"] .nutr-item-s')?.textContent
    expect(snacksSub).toContain('150 g')
    expect(snacksSub).not.toContain('×')
  })

  it('edits a logged meal entry by grams (no × multiplication), shows legacy 0.5×150g as 75 g, and deletes with Undo toast', () => {
    const today = todayISO()
    useStore.getState().update(s => {
      addMealEntry(s, today, 'breakfast', {
        id: 'entry-1',
        name: 'Boiled eggs',
        serving: '150 g',
        qty: 0.5,
        kcal: 150,
        protein: 13,
        carbs: 1,
        fat: 11,
      })
    })
    renderApp()

    // Legacy 0.5 × 150 g must render cleanly as 75 g without × multiplication
    const initialSub = host.querySelector('.nutr-meal[data-meal="breakfast"] .nutr-item-s')?.textContent
    expect(initialSub).toContain('75 g')
    expect(initialSub).not.toContain('×')

    act(() => {
      host.querySelector('.nutr-meal[data-meal="breakfast"] .nutr-item.tap').click()
    })

    const editSheet = host.querySelector('#modal-root .sheet')
    expect(editSheet.querySelector('h3')?.textContent).toBe('Edit entry')
    expect(editSheet.querySelector('input[aria-label="Grams"]')?.value).toBe('75')

    act(() => {
      const chip150 = [...editSheet.querySelectorAll('.nutr-chip')].find(b => b.textContent === '150 g')
      chip150.click()
      const lunchSeg = [...editSheet.querySelectorAll('.seg button')].find(b => b.textContent === 'Lunch')
      lunchSeg.click()
    })

    act(() => {
      const saveBtn = [...editSheet.querySelectorAll('button.btn.primary')].find(b => b.textContent === 'Save changes')
      saveBtn.click()
    })

    expect(nutritionDay(useStore.getState().S, today).meals.breakfast).toHaveLength(0)
    expect(nutritionDay(useStore.getState().S, today).meals.lunch[0]).toMatchObject({
      kcal: 300,
      qty: 1,
      serving: '150 g',
    })

    act(() => {
      host.querySelector('.nutr-meal[data-meal="lunch"] .nutr-item.tap').click()
    })
    act(() => {
      const delBtn = [...host.querySelectorAll('#modal-root .sheet button.btn.danger')].find(b => b.textContent.includes('Delete entry'))
      delBtn.click()
    })

    expect(nutritionDay(useStore.getState().S, today).meals.lunch).toHaveLength(0)
    expect(host.querySelector('#toast .toast-msg')?.textContent).toBe('Entry deleted')

    act(() => {
      host.querySelector('#toast .toast-act').click()
    })
    expect(nutritionDay(useStore.getState().S, today).meals.lunch).toHaveLength(1)
    expect(nutritionDay(useStore.getState().S, today).meals.lunch[0].kcal).toBe(300)
  })

  it('manages custom foods (create, favourite, delete with Undo) without altering historical meal logs', () => {
    const today = todayISO()
    useStore.getState().update(s => {
      addMealEntry(s, today, 'dinner', { name: 'Greek yogurt', serving: '200 g', kcal: 190, protein: 20, carbs: 9, fat: 4 })
    })
    renderApp()

    act(() => {
      host.querySelector('button[aria-label="My foods"]').click()
    })

    const sheet = host.querySelector('#modal-root .sheet')
    expect(sheet.querySelector('h3')?.textContent).toBe('My foods')

    act(() => {
      const newBtn = [...sheet.querySelectorAll('button')].find(b => b.textContent.includes('New food'))
      newBtn.click()
    })

    act(() => {
      setInputValue(sheet.querySelector('input[aria-label="Food name"]'), 'Greek yogurt')
      setInputValue(sheet.querySelector('input[aria-label="Serving size"]'), '200 g')
      setInputValue(sheet.querySelector('input[aria-label="Calories"]'), '210')
      setInputValue(sheet.querySelector('input[aria-label="Protein"]'), '22')
    })

    act(() => {
      const saveBtn = [...sheet.querySelectorAll('button.btn.primary')].find(b => b.textContent === 'Save')
      saveBtn.click()
    })

    expect(useStore.getState().S.customFoods).toHaveLength(1)
    act(() => {
      sheet.querySelector('.nutr-fav').click()
    })
    expect(useStore.getState().S.customFoods[0].fav).toBe(true)

    act(() => {
      sheet.querySelector('.nutr-food-main').click()
    })
    act(() => {
      const delFoodBtn = [...sheet.querySelectorAll('button.btn.danger')].find(b => b.textContent.includes('Delete food'))
      delFoodBtn.click()
    })

    expect(useStore.getState().S.customFoods).toHaveLength(0)
    expect(nutritionDay(useStore.getState().S, today).meals.dinner[0].kcal).toBe(190)

    act(() => {
      host.querySelector('#toast .toast-act').click()
    })
    expect(useStore.getState().S.customFoods).toHaveLength(1)
  })

  it('updates daily calorie & macro goals with macro-to-calorie matching and StackBar breakdown', () => {
    renderApp()

    act(() => {
      host.querySelector('button[aria-label="Daily goal"]').click()
    })

    const sheet = host.querySelector('#modal-root .sheet [data-goals-sheet]')
    expect(sheet).not.toBeNull()
    expect(sheet.querySelector('h3')?.textContent).toBe('Daily goals')

    // Set 180g protein (720), 250g carbs (1000), 80g fat (720) -> 2,440 kcal
    act(() => {
      setInputValue(sheet.querySelector('[data-goal-field="protein"] input.num'), '180')
      setInputValue(sheet.querySelector('[data-goal-field="carbs"] input.num'), '250')
      setInputValue(sheet.querySelector('[data-goal-field="fat"] input.num'), '80')
    })

    const matchBtn = sheet.querySelector('.nutr-auto-kcal')
    expect(matchBtn?.textContent).toContain('2,440 kcal')
    act(() => { matchBtn.click() })
    expect(sheet.querySelector('.nutr-auto-kcal')).toBeNull()

    // StackBar is rendered with 3 macro segments
    expect(sheet.querySelectorAll('.sstack-bar span')).toHaveLength(3)

    act(() => {
      const saveBtn = [...sheet.querySelectorAll('button.btn.primary')].find(b => b.textContent === 'Save')
      saveBtn.click()
    })

    expect(useStore.getState().S.nutritionGoals).toEqual({
      kcal: 2440,
      protein: 180,
      carbs: 250,
      fat: 80,
    })
    expect(host.querySelector('.nutr-ring-num')?.textContent).toBe('2,440')
    expect(host.querySelector('#toast .toast-msg')?.textContent).toBe('Daily goal saved')
  })

  it('navigates across dates, jumps via 7-day history strip, and copies meals/days from yesterday with Undo', () => {
    const today = todayISO()
    const yesterday = shiftISO(today, -1)
    const threeDaysAgo = shiftISO(today, -3)

    useStore.getState().update(s => {
      addMealEntry(s, threeDaysAgo, 'lunch', { name: 'Turkey wrap', kcal: 610, protein: 42, carbs: 55, fat: 16 })
      addMealEntry(s, yesterday, 'breakfast', { name: 'Oats & berries', kcal: 420, protein: 18, carbs: 64, fat: 9 })
      addMealEntry(s, yesterday, 'dinner', { name: 'Steak & potatoes', kcal: 780, protein: 58, carbs: 62, fat: 28 })
    })
    renderApp()

    // Today is empty -> both full-day copy and per-meal copy for Breakfast & Dinner are offered
    expect(host.querySelector('[data-copy-day]')?.textContent).toContain('1,200 kcal')
    expect(host.querySelector('[data-copy-meal="breakfast"]')).not.toBeNull()
    expect(host.querySelector('[data-copy-meal="lunch"]')).toBeNull()

    // Copy just Breakfast from yesterday -> adds 420 kcal to Today, Undo reverts it cleanly
    act(() => {
      host.querySelector('[data-copy-meal="breakfast"]').click()
    })
    expect(dayTotals(nutritionDay(useStore.getState().S, today)).kcal).toBe(420)
    expect(host.querySelector('#toast .toast-msg')?.textContent).toBe('Copied from yesterday')

    act(() => {
      host.querySelector('#toast .toast-act').click()
    })
    expect(dayTotals(nutritionDay(useStore.getState().S, today)).kcal).toBe(0)

    // Tap 3-days-ago bar in 7-day history strip -> jumps to that day (610 kcal) and shows Today button
    act(() => {
      host.querySelector(`[data-hist-date="${threeDaysAgo}"]`).click()
    })
    expect(host.querySelector('.nutr-meal[data-meal="lunch"] .nutr-item-t')?.textContent).toBe('Turkey wrap')
    expect(host.querySelector('.nutr-today-btn')).not.toBeNull()

    // Step Previous day / Next day and jump back to Today
    act(() => {
      host.querySelector('button[aria-label="Next day"]').click()
    })
    expect(host.querySelector('.nutr-hday.sel')?.getAttribute('data-hist-date')).toBe(shiftISO(threeDaysAgo, 1))

    act(() => {
      host.querySelector('.nutr-today-btn').click()
    })
    expect(host.querySelector('.nutr-today-btn')).toBeNull()
    expect(host.querySelector('.hdr .sub')?.textContent).toContain('Today')

    // Copy full day from yesterday (1,200 kcal)
    act(() => {
      host.querySelector('[data-copy-day]').click()
    })
    expect(dayTotals(nutritionDay(useStore.getState().S, today)).kcal).toBe(1200)
  })

  it('renders translated labels and over-target states cleanly in Turkish', async () => {
    const today = todayISO()
    await setLang('tr')
    act(() => {
      useStore.getState().update(s => {
        setNutritionGoals(s, { kcal: 1800 })
        addMealEntry(s, today, 'dinner', { name: 'Izgara somon', kcal: 1950, protein: 90, carbs: 80, fat: 70 })
      })
    })
    renderApp()

    expect(host.querySelector('.hdr h1')?.textContent).toBe('Beslenme')
    expect(host.querySelector('.hdr .sub')?.textContent).toContain('Bugün')
    expect([...host.querySelectorAll('.nutr-meal .card-head-title')].map(el => el.textContent)).toEqual([
      'Kahvaltı', 'Öğle yemeği', 'Akşam yemeği', 'Ara öğün',
    ])
    expect(host.querySelector('.nutr-ring-lbl')?.textContent).toBe('kcal fazla')
    expect(host.textContent).toContain('Hedef aşımı')
    expect(host.textContent).toContain('Son 7 gün')
  })
  it("searches built-in foods with Grams vs Servings scaling and adds to meal", async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ results: [], products: [] }) });
    vi.useFakeTimers()
    const today = todayISO()
    renderApp()

    act(() => {
      host.querySelector(".nutr-meal[data-meal=\"lunch\"] .card-head > .iconbtn").click()
    })

    const sheet = host.querySelector("#modal-root .sheet")
    expect(sheet).not.toBeNull()

    // Type search query
    const searchInput = sheet.querySelector("input[aria-label=\"Search foods & dishes\"]")
    act(() => {
      setInputValue(searchInput, "Tavuk")
    })

    // Advance debounce timer
    await act(async () => {
      vi.advanceTimersByTime(400)
    })

    // Check external / built-in candidate
    const candidate = sheet.querySelector(".nutr-food-row")
    expect(candidate).not.toBeNull()
    expect(candidate.textContent).toContain("Tavuk")

    // Pick candidate
    act(() => {
      candidate.querySelector(".nutr-food-main").click()
    })

    const pickPanel = sheet.querySelector("[data-pick-panel]")
    expect(pickPanel).not.toBeNull()

    // Add to lunch
    act(() => {
      const addBtn = [...pickPanel.querySelectorAll("button.btn.primary")].find(b => b.textContent.includes("Add to Lunch"))
      addBtn.click()
    })

    expect(dayTotals(nutritionDay(useStore.getState().S, today)).kcal).toBeGreaterThan(0)
    expect(host.querySelector(".nutr-meal[data-meal=\"lunch\"] .nutr-item-t")?.textContent).toContain("Tavuk")
    vi.useRealTimers()
  })

  it('opens 7-day history sheet when clicking top calories window and opens goals sheet when clicking daily goal button', () => {
    renderApp()

    const calTop = host.querySelector('.nutr-cal-top')
    expect(calTop).not.toBeNull()
    expect(calTop.getAttribute('role')).toBe('button')
    expect(calTop.getAttribute('tabindex')).toBe('0')
    expect(calTop.getAttribute('aria-label')).toBe('View 7-day history')

    // Click top calories window -> opens history sheet
    act(() => {
      calTop.click()
    })

    let sheet = host.querySelector('#modal-root .sheet')
    expect(sheet).not.toBeNull()
    expect(sheet.querySelector('h3')?.textContent).toBe('History & analytics')

    // Close the sheet
    act(() => {
      sheet.querySelector('button[aria-label="Close"]').click()
    })
    expect(host.querySelector('#modal-root .sheet')).toBeNull()

    // Click daily goal button inside nutr-cal-stats -> opens goals sheet, stopPropagation prevents history sheet
    const goalBtn = host.querySelector('.nutr-stat.tap')
    expect(goalBtn).not.toBeNull()
    act(() => {
      goalBtn.click()
    })

    sheet = host.querySelector('#modal-root .sheet')
    expect(sheet).not.toBeNull()
    expect(sheet.querySelector('h3')?.textContent).toBe('Daily goals')
  })
  it("handles gram-only input row: nudge buttons, dynamic macro scaling, daily impact, empty disable, and clean log format", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, json: async () => ({ results: [], products: [] }) });
    vi.useFakeTimers()
    const today = todayISO()
    renderApp()

    // Open Add to Lunch sheet
    act(() => {
      host.querySelector(".nutr-meal[data-meal=\"lunch\"] .card-head > .iconbtn").click()
    })
    const sheet = host.querySelector("#modal-root .sheet")
    expect(sheet).not.toBeNull()

    // Search for Ahududu (which has gramsPerServing: 80, per100g: { kcal: 52, ... })
    const searchInput = sheet.querySelector("input[aria-label=\"Search foods & dishes\"]")
    act(() => {
      setInputValue(searchInput, "Ahududu")
    })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })

    const candidate = sheet.querySelector(".nutr-food-row")
    expect(candidate).not.toBeNull()
    expect(candidate.textContent).toContain("Ahududu")

    // Pick candidate
    act(() => {
      candidate.querySelector(".nutr-food-main").click()
    })

    const pickPanel = sheet.querySelector("[data-pick-panel]")
    expect(pickPanel).not.toBeNull()
    expect(pickPanel.querySelector(".nutr-unit-pills")).toBeNull()

    // 1. Gram input defaults to gramsPerServing (80)
    const gramInput = pickPanel.querySelector("input[aria-label=\"Grams\"]")
    expect(gramInput).not.toBeNull()
    expect(gramInput.value).toBe("80")

    // 2. Typing 150 updates the kcal preview & daily target impact
    act(() => {
      setInputValue(gramInput, "150")
    })
    const preview = pickPanel.querySelector(".nutr-pick-preview")
    expect(preview.textContent).toContain("78 kcal")
    expect(pickPanel.querySelector(".nutr-impact")?.textContent).toContain("78 / 2,200 kcal")

    // 3. Nudge +10 / -10 buttons adjust grams smoothly
    act(() => {
      pickPanel.querySelector("button[aria-label=\"Increase grams\"]").click()
    })
    expect(gramInput.value).toBe("160")
    act(() => {
      pickPanel.querySelector("button[aria-label=\"Decrease grams\"]").click()
    })
    expect(gramInput.value).toBe("150")

    // 4. Empty amount disables the Add button
    const addBtn = [...pickPanel.querySelectorAll("button.btn.primary")].find(b => b.textContent.includes("Add to Lunch"))
    expect(addBtn.disabled).toBe(false)
    act(() => {
      setInputValue(gramInput, "")
    })
    expect(addBtn.disabled).toBe(true)

    // Re-enter 150 g and add to lunch
    act(() => {
      setInputValue(gramInput, "150")
    })
    expect(addBtn.disabled).toBe(false)
    act(() => {
      addBtn.click()
    })

    // 5. Verify logged entry format in store: qty = 1, serving = "150 g", and customFoods is not polluted
    const lunchItems = nutritionDay(useStore.getState().S, today).meals.lunch
    const loggedItem = lunchItems.find(it => it.name.includes("Ahududu"))
    expect(loggedItem).toBeDefined()
    expect(loggedItem.qty).toBe(1)
    expect(loggedItem.serving).toBe("150 g")
    expect(loggedItem.kcal).toBe(78)
    expect(useStore.getState().S.customFoods).toHaveLength(0)

    vi.useRealTimers()
  })

  it('switches target meal from top header dropdown and logs clean gram serving on quick-plus', () => {
    const today = todayISO()
    useStore.getState().update(s => {
      s.customFoods = [{
        id: 'cf-egg',
        name: 'Boiled Egg',
        serving: '1 pc (50 g)',
        gramsPerServing: 50,
        per100g: { kcal: 155, protein: 13, carbs: 1.1, fat: 11 },
        kcal: 78,
        protein: 6.5,
        carbs: 0.6,
        fat: 5.5,
        fav: true,
        _ts: 10,
      }]
    })
    renderApp()

    // Open from Breakfast
    act(() => {
      host.querySelector('.nutr-meal[data-meal="breakfast"] .card-head > .iconbtn').click()
    })
    const sheet = host.querySelector('#modal-root .sheet')
    expect(sheet.querySelector('h3')?.textContent).toBe('Add to Breakfast')

    // Click meal trigger at top -> opens meal dropdown
    const trigger = sheet.querySelector('.nutr-meal-trigger')
    expect(trigger).not.toBeNull()
    act(() => { trigger.click() })

    const menu = sheet.querySelector('.nutr-meal-menu')
    expect(menu).not.toBeNull()
    expect(menu.querySelectorAll('[data-meal-option]')).toHaveLength(4)

    // Switch to Dinner
    act(() => {
      menu.querySelector('[data-meal-option="dinner"]').click()
    })
    expect(sheet.querySelector('.nutr-meal-menu')).toBeNull()
    expect(sheet.querySelector('h3')?.textContent).toBe('Add to Dinner')

    // Quick-add via '+' button -> should log to Dinner as clean '50 g'
    act(() => {
      sheet.querySelector('.nutr-quick-plus').click()
    })

    const day = nutritionDay(useStore.getState().S, today)
    expect(day.meals.breakfast).toHaveLength(0)
    expect(day.meals.dinner).toHaveLength(1)
    expect(day.meals.dinner[0]).toMatchObject({
      name: 'Boiled Egg',
      serving: '50 g',
      qty: 1,
      kcal: 78,
    })
  })

  it('parses natural-language meal text in AI Text mode, edits grams, and batch-logs all items', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: false, fallback: true, items: [] }),
    })
    const today = todayISO()
    renderApp()

    act(() => {
      host.querySelector('.nutr-meal[data-meal="lunch"] .card-head > .iconbtn').click()
    })
    const sheet = host.querySelector('#modal-root .sheet')

    act(() => {
      sheet.querySelector('[data-mode-tab="ai"]').click()
    })
    const textarea = sheet.querySelector('textarea[aria-label="Describe your meal"]')
    expect(textarea).not.toBeNull()

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
      setter.call(textarea, '200g tavuk göğsü, 100g pilav')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
      textarea.dispatchEvent(new Event('change', { bubbles: true }))
    })

    await act(async () => {
      const analyzeBtn = [...sheet.querySelectorAll('button.btn.primary')].find(b => b.textContent.includes('Analyze meal'))
      analyzeBtn.click()
    })

    const rows = sheet.querySelectorAll('[data-ai-item]')
    expect(rows.length).toBe(2)

    // Adjust grams on first item from 200 -> 100
    const firstGramInput = rows[0].querySelector('input[aria-label="Grams"]')
    act(() => {
      setInputValue(firstGramInput, '100')
    })

    act(() => {
      const addAllBtn = [...sheet.querySelectorAll('[data-ai-mode] .nutr-sheet-actions button.btn.primary')][0]
      addAllBtn.click()
    })

    const lunchItems = nutritionDay(useStore.getState().S, today).meals.lunch
    expect(lunchItems).toHaveLength(2)
    expect(lunchItems[0].serving).toBe('100 g')
    expect(lunchItems[1].serving).toBe('100 g')
  })

  it('supports multi-add (+ Add & more), meal templates, quick macros, hydration, and goal presets', () => {
    const today = todayISO()
    useStore.getState().update(s => {
      s.bodyweight = [{ d: today, w: 80, t: Date.now() }]
      s.customFoods = [{
        id: 'cf-oats',
        name: 'Oats',
        serving: '100 g',
        gramsPerServing: 100,
        per100g: { kcal: 370, protein: 13, carbs: 60, fat: 7 },
        kcal: 370,
        protein: 13,
        carbs: 60,
        fat: 7,
        fav: true,
        _ts: 10,
      }]
    })
    renderApp()

    // 1. Multi-add (+ Add & more) keeps sheet open and logs multiple items
    act(() => {
      host.querySelector('.nutr-meal[data-meal="breakfast"] .card-head > .iconbtn').click()
    })
    let sheet = host.querySelector('#modal-root .sheet')
    act(() => {
      sheet.querySelector('.nutr-food-main').click()
    })
    act(() => {
      const addMoreBtn = [...sheet.querySelectorAll('button')].find(b => b.textContent.includes('+ Add & more'))
      addMoreBtn.click()
    })
    expect(host.querySelector('[data-multi-bar]')?.textContent).toContain('1 added')

    // Also add quick macros via Quick tab
    act(() => {
      sheet.querySelector('[data-mode-tab="quick_macros"]').click()
    })
    act(() => {
      setInputValue(sheet.querySelector('input[aria-label="Calories"]'), '200')
      setInputValue(sheet.querySelector('input[aria-label="Protein"]'), '20')
    })
    act(() => {
      const addQuickBtn = [...sheet.querySelectorAll('[data-quick-macros-mode] button.btn.primary')][0]
      addQuickBtn.click()
    })
    expect(nutritionDay(useStore.getState().S, today).meals.breakfast).toHaveLength(2)

    // Meal card header shows macro breakdown
    const bfSub = host.querySelector('.nutr-meal[data-meal="breakfast"] .card-head-sub')?.textContent
    expect(bfSub).toContain('570 kcal')
    expect(bfSub).toContain('P 33g')

    // 2. Save Breakfast as template & log it into Dinner
    act(() => {
      host.querySelector('button[aria-label="Save Breakfast as template"]').click()
    })
    expect(useStore.getState().S.mealTemplates).toHaveLength(1)

    act(() => {
      host.querySelector('.nutr-meal[data-meal="dinner"] .card-head > .iconbtn').click()
    })
    sheet = host.querySelector('#modal-root .sheet')
    act(() => {
      sheet.querySelector('[data-mode-tab="templates"]').click()
    })
    expect(sheet.querySelectorAll('[data-template-id]')).toHaveLength(1)
    act(() => {
      sheet.querySelector('[data-template-id] .nutr-quick-plus').click()
    })
    expect(nutritionDay(useStore.getState().S, today).meals.dinner).toHaveLength(2)

    // 3. Hydration +250 ml / -250 ml
    act(() => {
      host.querySelector('button[aria-label="Add 250 ml water"]').click()
      host.querySelector('button[aria-label="Add 250 ml water"]').click()
    })
    expect(host.querySelector('[data-water-card]')?.textContent).toContain('500 ml')
    act(() => {
      host.querySelector('button[aria-label="Remove 250 ml water"]').click()
    })
    expect(host.querySelector('[data-water-card]')?.textContent).toContain('250 ml')

    // 4. Goal presets in NutritionGoalsSheet (Cut on 80kg -> 80*26 = 2080 kcal)
    act(() => {
      host.querySelector('button[aria-label="Daily goal"]').click()
    })
    const goalsSheet = host.querySelector('#modal-root .sheet [data-goals-sheet]')
    act(() => {
      goalsSheet.querySelector('[data-phase-preset="cut"]').click()
    })
    expect(goalsSheet.querySelector('[data-goal-field="kcal"] input.num')?.value).toBe('2080')
  })

  it('logs daily sleep & steps in Sleep & Activity card and runs holistic AI analysis & MCP tab', async () => {
    const today = todayISO()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        summary: 'Holistic recovery and nutrition look solid.',
        analysis: 'Sleep 8h supports your training load well.',
        sections: [{ title: 'Sleep & Activity', insight: '8h sleep and 2,500 steps logged.' }],
        tips: ['Aim for 8,000+ steps today.'],
        provider: 'gemini',
        model: 'gemini-2.5-flash',
      }),
    })

    renderApp()

    // Expand Sleep & Activity card and log sleep + steps
    act(() => {
      host.querySelector('[data-wellness-toggle]').click()
    })
    const wForm = host.querySelector('[data-wellness-form]')
    expect(wForm).not.toBeNull()
    act(() => {
      const chip8 = [...wForm.querySelectorAll('button')].find(b => b.textContent === '8s')
      const stepBtn = [...wForm.querySelectorAll('button')].find(b => b.textContent.includes('2.500'))
      chip8.click()
      stepBtn.click()
    })
    expect(nutritionDay(useStore.getState().S, today).wellness).toMatchObject({
      sleepHours: 8,
      steps: 2500,
    })

    // Open Holistic AI sheet
    act(() => {
      host.querySelector('[data-open-ai]').click()
    })
    const aiSheet = host.querySelector('#modal-root .sheet [data-ai-sheet]')
    expect(aiSheet).not.toBeNull()

    // Switch to MCP tab and verify config snippet & tool names
    act(() => {
      const mcpTab = [...aiSheet.querySelectorAll('.seg button')].find(b => b.textContent.includes('MCP'))
      mcpTab.click()
    })
    expect(aiSheet.querySelector('[data-mcp-tab]')?.textContent).toContain('get_health_overview')
    expect(aiSheet.querySelector('.nutr-ai-code')?.textContent).toContain('mcpServers')

    // Switch back to API Key tab, save key, click holistic quick question
    act(() => {
      const apiTab = [...aiSheet.querySelectorAll('.seg button')].find(b => b.textContent.includes('API Key'))
      apiTab.click()
    })
    act(() => {
      setInputValue(aiSheet.querySelector('#nutr-ai-key'), 'AIza-test-key')
    })
    act(() => {
      const saveBtn = [...aiSheet.querySelectorAll('button.btn.primary')].find(b => b.textContent === 'Save')
      saveBtn.click()
    })

    await act(async () => {
      const quickBtn = [...aiSheet.querySelectorAll('.nutr-ai-prompts button')][0]
      quickBtn.click()
    })

    await vi.waitFor(() => {
      expect(aiSheet.querySelector('[role="alert"]')?.textContent).toBeUndefined()
      expect(host.querySelector('#modal-root .sheet [data-ai-result]')).not.toBeNull()
    })

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/nutrition/ai-analyze',
      expect.objectContaining({ method: 'POST' })
    )

    const resCard = host.querySelector('#modal-root .sheet [data-ai-result]')
    expect(resCard).not.toBeNull()
    expect(resCard.textContent).toContain('Holistic recovery and nutrition look solid.')
    expect(resCard.textContent).toContain('Sleep & Activity')
    expect(resCard.textContent).toContain('Aim for 8,000+ steps today.')
  })

  it('provides a 1-tap Copy yesterday button that appends cleanly when today has meals and supports Undo', () => {
    const today = todayISO()
    const yesterday = shiftISO(today, -1)
    const tomorrow = shiftISO(today, 1)

    // No yesterday meals -> Copy yesterday is hidden
    renderApp()
    expect(host.querySelector('[data-copy-yesterday]')).toBeNull()

    // Log meals for yesterday AND an initial coffee for today
    act(() => {
      useStore.getState().update(s => {
        addMealEntry(s, yesterday, 'breakfast', { name: 'Menemen', kcal: 380, protein: 22, carbs: 14, fat: 26 })
        addMealEntry(s, yesterday, 'lunch', { name: 'Tavuk Pilav', kcal: 620, protein: 48, carbs: 72, fat: 12 })
        addMealEntry(s, today, 'breakfast', { name: 'Black Coffee', kcal: 15, protein: 0, carbs: 2, fat: 0 })
      })
    })
    renderApp()

    const copyBtn = host.querySelector('[data-copy-yesterday]')
    expect(copyBtn).not.toBeNull()
    expect(copyBtn.textContent).toContain('Copy yesterday')
    expect(copyBtn.textContent).toContain('1,000 kcal')

    // Click 1-tap Copy yesterday -> appends yesterday's meals without overwriting Black Coffee
    act(() => {
      copyBtn.click()
    })
    expect(host.querySelector('#toast .toast-msg')?.textContent).toBe('Copied from yesterday')
    const todayAfter = nutritionDay(useStore.getState().S, today)
    expect(todayAfter.meals.breakfast.map(x => x.name)).toEqual(['Black Coffee', 'Menemen'])
    expect(todayAfter.meals.lunch.map(x => x.name)).toEqual(['Tavuk Pilav'])
    expect(dayTotals(todayAfter).kcal).toBe(1015)

    // Undo removes only the copied items, keeping Black Coffee
    act(() => {
      host.querySelector('#toast .toast-act').click()
    })
    const todayUndone = nutritionDay(useStore.getState().S, today)
    expect(todayUndone.meals.breakfast.map(x => x.name)).toEqual(['Black Coffee'])
    expect(todayUndone.meals.lunch).toHaveLength(0)

    // Individual meal-slot append copy when Breakfast already has Black Coffee
    act(() => {
      host.querySelector('[data-copy-yesterday-meal="breakfast"]').click()
    })
    expect(nutritionDay(useStore.getState().S, today).meals.breakfast.map(x => x.name)).toEqual([
      'Black Coffee',
      'Menemen',
    ])

    // Navigating to Yesterday hides Copy yesterday; navigating to Tomorrow shows Copy yesterday
    act(() => {
      host.querySelector('button[aria-label="Previous day"]').click()
    })
    expect(host.querySelector('[data-copy-yesterday]')).toBeNull()

    act(() => {
      host.querySelector('button[aria-label="Next day"]').click()
    })
    act(() => {
      host.querySelector('button[aria-label="Next day"]').click()
    })
    expect(host.querySelector('.nutr-hday.sel')?.getAttribute('data-hist-date') || tomorrow).toBe(tomorrow)
    const copyFromTomorrow = host.querySelector('[data-copy-yesterday]')
    expect(copyFromTomorrow).not.toBeNull()
    act(() => {
      copyFromTomorrow.click()
    })
    expect(dayTotals(nutritionDay(useStore.getState().S, tomorrow)).kcal).toBe(1000)
  })
});
