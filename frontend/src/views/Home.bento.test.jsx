// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { useStore, DEF } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { setLang, exerciseNameFor } from '../lib/i18n.js'
import { WEATHER_CACHE_KEY } from '../lib/weather.js'
import { todayISO } from '../lib/format.js'
import { addMealEntry, setDayWellness, setNutritionGoals, shiftISO } from '../lib/nutrition.js'
import { bwSheet, startFlow, starterPlanSheet } from '../sheets.jsx'
import Modals from '../components/Modals.jsx'
import Home from './Home.jsx'

const nav = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => nav }))
vi.mock('../sheets.jsx', () => ({
  bwSheet: vi.fn(),
  startFlow: vi.fn(),
  starterPlanSheet: vi.fn(),
}))

let host, root

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  nav.mockClear()
  bwSheet.mockClear()
  startFlow.mockClear()
  starterPlanSheet.mockClear()
  localStorage.clear()
  useUI.getState().closeAll()
  await setLang('en')
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  act(() => {
    useUI.getState().closeAll()
    root.unmount()
  })
  host.remove()
  localStorage.clear()
  await setLang('en')
})

function seedBentoState() {
  const today = todayISO()
  const dow = new Date(today + 'T12:00:00').getDay()
  const S = {
    ...JSON.parse(JSON.stringify(DEF)),
    routines: [
      {
        id: 'r-upper',
        name: 'Upper Body A',
        ex: [
          { id: '0025', sets: 3, reps: 8, rir: 1 },
          { id: '0027', sets: 3, reps: 10, rir: 1 },
        ],
      },
    ],
    week: { [dow]: ['r-upper'] },
    workouts: [
      {
        id: 'w-prev',
        d: shiftISO(today, -1),
        start: Date.now() - 35 * 3600000,
        end: Date.now() - 34 * 3600000,
        routineIds: ['r-upper'],
        entries: [],
      },
    ],
    bodyweight: [
      { d: shiftISO(today, -14), w: 72.4 },
      { d: shiftISO(today, -10), w: 72.3 },
      { d: shiftISO(today, -7), w: 72.2 },
      { d: shiftISO(today, -5), w: 72.0 },
      { d: shiftISO(today, -3), w: 71.9 },
      { d: today, w: 71.8 },
    ],
    active: null,
  }
  setNutritionGoals(S, { kcal: 2600, protein: 180, carbs: 280, fat: 80 })
  addMealEntry(S, today, 'lunch', { name: 'Chicken Bowl', kcal: 2150, protein: 150, carbs: 210, fat: 60 })
  addMealEntry(S, shiftISO(today, -1), 'lunch', { name: 'Meal', kcal: 2200, protein: 160, carbs: 220, fat: 65 })
  for (let i = 1; i <= 7; i++) {
    setDayWellness(S, shiftISO(today, -i), { sleepHours: 7.5, sleepQuality: 4, hrv: 60, restingHr: 56 })
  }
  setDayWellness(S, today, {
    sleepHours: 7.7,
    sleepQuality: 4,
    hrv: 64,
    restingHr: 54,
    steps: 8420,
  })
  useStore.setState({ S, user: null, ready: true })
}

const renderHome = () => act(() => {
  root.render(
    <>
      <Home />
      <Modals />
    </>
  )
})

describe('Home Asymmetric Bento Dashboard', () => {
  it('renders openGym top header, single Day & Weather card, and 3+1 asymmetric rows without artificial wellness scores', () => {
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify({
      lat: 41.01,
      lon: 28.97,
      city: 'Istanbul',
      tempC: 14,
      code: 1,
      isDay: 1,
      fetchedAt: Date.now(),
    }))
    seedBentoState()
    renderHome()

    expect(host.querySelector('.bento-app-title')?.textContent).toBe('openGym')
    const dayWeather = host.querySelector('[data-bento-day-weather]')
    expect(dayWeather).not.toBeNull()
    expect(dayWeather.textContent).toContain('14°C')
    expect(dayWeather.textContent).toContain('Partly cloudy')
    expect(dayWeather.textContent).toContain('Istanbul')

    expect(host.querySelector('.bento-row-hero')).not.toBeNull()
    expect(host.querySelector('.bento-row-mid')).not.toBeNull()
    expect(host.querySelector('.bento-row-bottom')).not.toBeNull()

    // Row 1: Next Workout card + CTA
    const hero = host.querySelector('.bento-hero-workout')
    expect(hero.textContent).toContain('Training Day')
    expect(hero.textContent).toContain('Upper Body A')
    expect(hero.textContent).toContain('0–1 RIR')
    expect(hero.textContent).toContain('34h ago')

    const cta = hero.querySelector('.bento-cta-btn')
    expect(cta.textContent).toContain('Start Workout')
    act(() => cta.click())
    expect(startFlow).toHaveBeenCalledWith(['r-upper'])

    // Row 1: Streak Card (bento card matching Next Workout card height)
    const streak = host.querySelector('[data-bento-streak]')
    expect(streak).not.toBeNull()
    expect(streak.classList.contains('bento-card')).toBe(true)
    expect(streak.querySelector('.bento-streak-count')?.textContent).toBe('2')
    expect(streak.querySelectorAll('.bento-sdot')).toHaveLength(7)

    // No artificial wellness scores
    expect(host.textContent).not.toMatch(/Diet consistency|Readiness|Body battery|Biological age/i)
  })

  it('renders Row 2 Calories & Macros, Sleep card without HRV/RHR labels on face, and Weight Trend card', () => {
    seedBentoState()
    renderHome()

    // Calories & Macros
    const cal = host.querySelector('[data-bento-cal]')
    expect(cal.textContent).toContain('2,150')
    expect(cal.textContent).toContain('2,600 kcal')
    expect(cal.textContent).toContain('450 kcal left')
    expect(cal.querySelectorAll('.bento-macro-row')).toHaveLength(3)

    // Quick-add food button opens NutritionFoodSheet without navigating away
    act(() => cal.querySelector('.bento-plus-btn').click())
    expect(nav).not.toHaveBeenCalledWith('/nutrition')
    expect(document.body.textContent).toMatch(/Add to (Breakfast|Lunch|Dinner|Snacks)/)
    act(() => useUI.getState().closeAll())

    // Sleep card face must NOT display HRV or Resting HR text labels
    const sleepCard = host.querySelector('[data-bento-sleep]')
    expect(sleepCard.textContent).toContain('/100')
    expect(sleepCard.querySelector('.bento-sleep-dur')?.textContent).toBe('7h 42m')
    expect(sleepCard.textContent).not.toMatch(/HRV|Resting HR|Dinlenme Nabzı/i)
    expect(sleepCard.querySelectorAll('.bento-seg')).toHaveLength(3)

    // Weight Trend card
    const weightCard = host.querySelector('[data-bento-weight]')
    expect(weightCard.textContent).toContain('71.8 kg')
    expect(weightCard.textContent).toContain('7d avg')
    act(() => weightCard.click())
    expect(bwSheet).toHaveBeenCalledTimes(1)

    // Row 3 Daily Steps
    const stepsCard = host.querySelector('[data-bento-steps]')
    expect(stepsCard.textContent).toContain('8,420')
    expect(stepsCard.textContent).toContain('10,000')
    expect(stepsCard.textContent).toContain('84%')
    expect(stepsCard.textContent).toMatch(/\+\d+ kcal/)

    // Row 4 AI Health Analysis card opens NutritionAiSheet
    const aiCard = host.querySelector('[data-bento-ai]')
    expect(aiCard).not.toBeNull()
    expect(aiCard.textContent).toContain('AI Health Analysis')
    act(() => aiCard.click())
    expect(document.body.textContent).toContain('Gemini App')
    expect(document.body.textContent).toContain('Analysis focus')
    act(() => useUI.getState().closeAll())
  })

  it('opens Sleep Detail bottom sheet with Nightly HRV and Resting HR vs 7d rolling baseline on Sleep card tap', () => {
    seedBentoState()
    renderHome()

    act(() => host.querySelector('[data-bento-sleep]').click())
    const sheet = document.querySelector('[data-sleep-detail-sheet]')
    expect(sheet).not.toBeNull()
    expect(sheet.textContent).toContain('Nightly HRV')
    expect(sheet.textContent).toContain('64 ms')
    expect(sheet.textContent).toContain('+4 ms vs 7d avg')
    expect(sheet.textContent).toContain('Resting HR')
    expect(sheet.textContent).toContain('54 bpm')
    expect(sheet.textContent).toContain('−2 bpm vs 7d avg')
  })

  it('opens Weekly Steps bottom sheet on Steps card tap and navigates to previous weeks', () => {
    seedBentoState()
    const today = todayISO()
    // Seed an additional step entry 7 days ago so previous week has a different average
    useStore.getState().update(s => {
      setDayWellness(s, shiftISO(today, -7), { steps: 6000 })
    })
    renderHome()

    act(() => host.querySelector('[data-bento-steps]').click())
    const sheet = document.querySelector('[data-steps-detail-sheet]')
    expect(sheet).not.toBeNull()
    expect(sheet.textContent).toContain('Weekly Steps')
    expect(sheet.querySelector('[data-steps-week-label]')?.textContent).toBe('This week')
    expect(sheet.querySelectorAll('[data-steps-day]')).toHaveLength(7)
    expect(sheet.querySelector('[data-steps-next-week]').disabled).toBe(true)

    act(() => sheet.querySelector('[data-steps-prev-week]').click())
    expect(sheet.querySelector('[data-steps-week-label]')?.textContent).not.toBe('This week')
    expect(sheet.querySelector('[data-steps-next-week]').disabled).toBe(false)
    expect(sheet.textContent).toContain('6,000')
  })

  it('localizes cleanly to Turkish while keeping muscle & exercise names in English and Weight labeled Kilo', async () => {
    seedBentoState()
    await setLang('tr')
    renderHome()

    expect(host.querySelector('.bento-hero-workout').textContent).toContain('Antrenman Günü')
    expect(host.querySelector('.bento-hero-muscles').textContent).toContain('Chest')
    expect(host.querySelector('.bento-hero-muscles').textContent).not.toContain('Göğüs')
    expect(exerciseNameFor({ id: '0025', n: 'barbell bench press' })).toBe('barbell bench press')
    expect(host.querySelector('.bento-cta-btn').textContent).toContain('Antrenmana Başla')
    expect(host.querySelector('[data-bento-streak]').textContent).toContain('gün seri')
    expect(host.querySelector('.bento-sleep-dur')?.textContent).toBe('7s 42dk')
    expect(host.querySelector('[data-bento-weight] .bento-card-lbl')?.textContent).toBe('Kilo')
    expect(host.querySelector('[data-bento-ai]')?.textContent).toContain('Yapay Zeka Sağlık Analizi')

    const css = readFileSync(`${process.cwd()}/src/index.css`, 'utf8')
    expect(css).toMatch(/\.bento-row-mid\{[^}]*align-items:stretch/)
    expect(css).toMatch(/\.bento-sleep-dur\{[^}]*white-space:nowrap/)
    expect(css).toMatch(/\.bento-streak-card\{/)
  })

  it('handles completely empty state gracefully, offers Load starter plan, and respects module/weight toggles', () => {
    useStore.setState({
      S: { ...JSON.parse(JSON.stringify(DEF)), routines: [], workouts: [], bodyweight: [], nutritionLogs: {}, active: null },
      user: null,
      ready: true,
    })
    renderHome()

    expect(host.querySelector('.bento-hero-workout').textContent).toContain('No Plan')
    expect(host.querySelector('[data-bento-sleep]').textContent).toContain('No sleep logged')
    expect(host.querySelector('[data-bento-weight]').textContent).toContain('No weigh-ins')
    expect(host.querySelector('[data-bento-steps]').textContent).toContain('0 / 10,000')

    const starterBtn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('Load starter plan'))
    expect(starterBtn).toBeTruthy()
    act(() => starterBtn.click())
    expect(starterPlanSheet).toHaveBeenCalledTimes(1)

    // Module toggles: disabling nutrition and showWeightCard hides those cards cleanly
    act(() => {
      useStore.setState(s => ({ S: { ...s.S, modules: { nutrition: false }, showWeightCard: false } }))
    })
    expect(host.querySelector('[data-bento-cal]')).toBeNull()
    expect(host.querySelector('[data-bento-weight]')).toBeNull()
    expect(host.querySelector('[data-bento-sleep]')).not.toBeNull()
  })
})
