// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore, DEF } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { setLang } from '../lib/i18n.js'
import { todayISO } from '../lib/format.js'
import { addMealEntry, addWater, nutritionDay, setDayWellness, shiftISO } from '../lib/nutrition.js'
import { biometricSummary } from '../lib/home-bento.js'
import { dayNoteOf } from '../lib/day-notes.js'
import { setNav } from '../lib/nav.js'
import Health from './Health.jsx'
import SleepDetailSheet from '../components/SleepDetailSheet.jsx'

let host, root

function setInputValue(el, value) {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set
  setter.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  useUI.getState().closeAll()
  await setLang('en')
  useStore.setState({
    S: {
      ...JSON.parse(JSON.stringify(DEF)),
      nutritionLogs: {},
      dayNotes: {},
      bodyweight: [{ d: todayISO(), w: 75 }],
    },
    user: null,
    ready: true,
  })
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

describe('Health biometric logging view', () => {
  it('renders empty state cleanly with en-dash placeholders and 7 recent days', () => {
    act(() => { root.render(<Health />) })

    expect(host.querySelector('[data-health-view]')).not.toBeNull()
    expect(host.querySelector('[data-health-sleep-score]')?.textContent).toBe('–')
    expect(host.querySelector('[data-health-sleep-dur]')?.textContent).toBe('No sleep logged')
    expect(host.textContent).toContain('No 7d baseline yet')
    expect(host.querySelectorAll('[data-health-recent-day]')).toHaveLength(7)
    expect(host.textContent).not.toContain('—')
  })

  it('logs complete sleep, HRV, RHR, sleep stages, activity, and notes while preserving meals, water, and sync stamps', () => {
    const today = todayISO()
    useStore.getState().update(s => {
      addMealEntry(s, today, 'breakfast', { name: 'Oats', kcal: 420, protein: 20, carbs: 60, fat: 9 }, 1000)
      addWater(s, today, 1500, 1001)
      for (let i = 1; i <= 4; i++) {
        setDayWellness(s, shiftISO(today, -i), { hrv: 60, restingHr: 56, sleepHours: 7.5 })
      }
    })

    act(() => { root.render(<Health />) })

    act(() => {
      setInputValue(host.querySelector('[data-health-input="sleepScore"]'), '89')
      setInputValue(host.querySelector('[data-health-input="sleepHours"]'), '7.7')
      setInputValue(host.querySelector('[data-health-input="hrv"]'), '66')
      setInputValue(host.querySelector('[data-health-input="restingHr"]'), '53')
      setInputValue(host.querySelector('[data-health-input="deepMin"]'), '110')
      setInputValue(host.querySelector('[data-health-input="remMin"]'), '115')
      setInputValue(host.querySelector('[data-health-input="lightMin"]'), '237')
      setInputValue(host.querySelector('[data-health-input="steps"]'), '9250')
      setInputValue(host.querySelector('[data-health-input="activeMin"]'), '52')
      setInputValue(host.querySelector('[data-health-input="notes"]'), 'Slept deeply after rest day')
      host.querySelector('[data-health-qual="5"]').click()
      host.querySelector('[data-health-energy="4"]').click()
    })

    act(() => {
      host.querySelector('[data-health-form]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    const nextS = useStore.getState().S
    const day = nutritionDay(nextS, today)
    expect(day.meals.breakfast).toHaveLength(1)
    expect(day.waterMl).toBe(1500)
    expect(day._ts).toBeGreaterThan(1001)
    expect(day.wellness).toEqual({
      sleepScore: 89,
      sleepHours: 7.7,
      sleepQuality: 5,
      hrv: 66,
      restingHr: 53,
      sleepDeepMin: 110,
      sleepRemMin: 115,
      sleepLightMin: 237,
      steps: 9250,
      activeMin: 52,
      energy: 4,
    })
    expect(dayNoteOf(nextS, today)?.text).toBe('Slept deeply after rest day')

    const summary = biometricSummary(nextS, today)
    expect(summary.sleep.score).toBe(89)
    expect(summary.sleep.stages).toEqual({
      deepMin: 110,
      remMin: 115,
      lightMin: 237,
      deepPct: 24,
      remPct: 25,
      lightPct: 51,
    })
    expect(summary.hrv).toEqual({ value: 66, avg7d: 60, delta: 6 })
    expect(summary.restingHr).toEqual({ value: 53, avg7d: 56, delta: -3 })

    expect(host.querySelector('[data-health-sleep-score]')?.textContent).toBe('89')
    expect(host.querySelector('[data-health-sleep-dur]')?.textContent).toBe('7h 42m')
    expect(host.textContent).toContain('+6 ms vs 7d avg')
    expect(host.textContent).toContain('−3 bpm vs 7d avg')
  })

  it('switches between recent days to edit past biometrics and clears a day without removing meals', () => {
    const today = todayISO()
    const yesterday = shiftISO(today, -1)
    useStore.getState().update(s => {
      addMealEntry(s, yesterday, 'lunch', { name: 'Chicken', kcal: 500, protein: 45, carbs: 40, fat: 12 }, 2000)
      setDayWellness(s, yesterday, { sleepHours: 6.5, hrv: 55, restingHr: 58 }, 2001)
    })

    act(() => { root.render(<Health />) })

    act(() => {
      host.querySelector(`[data-health-recent-day="${yesterday}"]`).click()
    })

    expect(host.querySelector('[data-health-date-label]')?.textContent).toBe('Yesterday')
    expect(host.querySelector('[data-health-input="sleepHours"]')?.value).toBe('6.5')
    expect(host.querySelector('[data-health-input="hrv"]')?.value).toBe('55')

    act(() => {
      setInputValue(host.querySelector('[data-health-input="sleepScore"]'), '78')
      setInputValue(host.querySelector('[data-health-input="deepMin"]'), '80')
      host.querySelector('[data-health-form]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    let day = nutritionDay(useStore.getState().S, yesterday)
    expect(day.wellness.sleepScore).toBe(78)
    expect(day.wellness.sleepDeepMin).toBe(80)
    expect(day.wellness.hrv).toBe(55)
    expect(day.meals.lunch).toHaveLength(1)

    act(() => {
      host.querySelector('[data-health-clear]').click()
    })

    day = nutritionDay(useStore.getState().S, yesterday)
    expect(day.wellness).toBeUndefined()
    expect(day.meals.lunch).toHaveLength(1)
  })
})

describe('SleepDetailSheet inline sleep & biometric editing', () => {
  it('opens with Log sleep & biometrics flow when empty and saves score, duration, quality, HRV, RHR, and stage minutes', () => {
    const today = todayISO()
    useStore.getState().update(s => {
      for (let i = 1; i <= 3; i++) {
        setDayWellness(s, shiftISO(today, -i), { hrv: 60, restingHr: 55 })
      }
      setDayWellness(s, today, { steps: 7200 })
    })

    act(() => { root.render(<SleepDetailSheet dateISO={today} close={() => {}} />) })

    // Empty sleep/biometrics starts with inline edit form open
    expect(host.querySelector('[data-sleep-edit-form]')).not.toBeNull()

    // Cancelling shows "Log sleep & biometrics" button so user can re-open cleanly
    act(() => {
      host.querySelector('[data-sleep-edit-toggle]').click()
    })
    expect(host.querySelector('[data-sleep-edit-form]')).toBeNull()
    expect(host.querySelector('[data-sleep-edit-toggle]')?.textContent).toContain('Log sleep & biometrics')

    act(() => {
      host.querySelector('[data-sleep-edit-toggle]').click()
    })

    act(() => {
      setInputValue(host.querySelector('[data-sleep-input="sleepHours"]'), '8')
      setInputValue(host.querySelector('[data-sleep-input="sleepScore"]'), '92')
      setInputValue(host.querySelector('[data-sleep-input="hrv"]'), '67')
      setInputValue(host.querySelector('[data-sleep-input="restingHr"]'), '52')
      setInputValue(host.querySelector('[data-sleep-input="sleepDeepMin"]'), '105')
      setInputValue(host.querySelector('[data-sleep-input="sleepRemMin"]'), '120')
      setInputValue(host.querySelector('[data-sleep-input="sleepLightMin"]'), '255')
      host.querySelector('[data-sleep-qual="5"]').click()
    })

    act(() => {
      host.querySelector('[data-sleep-edit-form]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    const saved = nutritionDay(useStore.getState().S, today).wellness
    expect(saved).toMatchObject({
      sleepHours: 8,
      sleepScore: 92,
      sleepQuality: 5,
      hrv: 67,
      restingHr: 52,
      sleepDeepMin: 105,
      sleepRemMin: 120,
      sleepLightMin: 255,
      steps: 7200,
    })

    expect(host.querySelector('[data-sleep-edit-form]')).toBeNull()
    expect(host.querySelector('[data-sleep-edit-toggle]')?.textContent).toContain('Edit')
    expect(host.querySelector('.sleep-sheet-score-val')?.textContent).toBe('92')
    expect(host.querySelector('.sleep-sheet-dur')?.textContent).toBe('8h 0m')
    expect(host.textContent).toContain('+7 ms vs 7d avg')
    expect(host.textContent).toContain('−3 bpm vs 7d avg')
    expect(host.textContent).toContain('1h 45m (22%)')
    expect(host.textContent).not.toContain('—')
  })

  it('clears manual sleepScore when left blank while preserving 7d baseline and stage fallback', () => {
    const today = todayISO()
    useStore.getState().update(s => {
      setDayWellness(s, today, { sleepHours: 7.7, sleepQuality: 4, sleepScore: 95, hrv: 64, restingHr: 54 })
    })

    act(() => { root.render(<SleepDetailSheet dateISO={today} close={() => {}} />) })
    expect(host.querySelector('.sleep-sheet-score-val')?.textContent).toBe('95')

    act(() => {
      host.querySelector('[data-sleep-edit-toggle]').click()
    })
    act(() => {
      setInputValue(host.querySelector('[data-sleep-input="sleepScore"]'), '')
      host.querySelector('[data-sleep-edit-form]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    const saved = nutritionDay(useStore.getState().S, today).wellness
    expect(saved.sleepScore).toBeUndefined()
    expect(saved.sleepHours).toBe(7.7)
    expect(Number(host.querySelector('.sleep-sheet-score-val')?.textContent)).toBeGreaterThanOrEqual(80)
  })

  it('navigates to /health when clicking Open Sleep & Activity and closes the sheet', () => {
    const close = vi.fn()
    const navigate = vi.fn()
    setNav(navigate)

    act(() => { root.render(<SleepDetailSheet dateISO={todayISO()} close={close} />) })
    act(() => {
      host.querySelector('[data-sleep-open-health]').click()
    })

    expect(close).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('/health')

    act(() => { root.render(<Health />) })
    act(() => {
      host.querySelector('[data-back="/home"]').click()
    })
    expect(navigate).toHaveBeenCalledWith('/home')
  })
})
