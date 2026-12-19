// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))

import NutritionAiSheet from './NutritionAiSheet.jsx'
import Toast from './Toast.jsx'
import { bindUI } from './ui.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { setLang } from '../lib/i18n.js'
import {
  loadAiHistory,
  saveAiHistoryEntry,
  saveNutritionAiConfig,
} from '../lib/nutrition-ai.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
bindUI(useUI)

const clone = v => JSON.parse(JSON.stringify(v))
let host
let root

beforeEach(async () => {
  localStorage.clear()
  useUI.getState().closeAll()
  useUI.getState().dismissToast()
  useStore.setState({
    S: {
      ...clone(DEF),
      optimizationLevel: 3,
      nutritionGoals: { kcal: 2200, protein: 160, carbs: 220, fat: 70 },
      _ts: 1,
    },
    user: null,
    ready: true,
  })
  await setLang('en')
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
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

function renderSheet(activeDate = '2026-12-15') {
  act(() => {
    root.render(
      <>
        <NutritionAiSheet activeDate={activeDate} close={() => {}} />
        <Toast />
      </>
    )
  })
}

function setTextareaValue(el, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
  setter.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

describe('NutritionAiSheet', () => {
  it('omits optimizationLevel, saves successful analyses to history, and applies recommendedGoals in one tap', async () => {
    saveNutritionAiConfig({ provider: 'gemini', apiKey: 'AIza-demo', model: 'gemini-2.5-flash' })

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        summary: 'Lean bulk surplus recommended.',
        analysis: 'Training volume and proximity to failure justify +250 kcal.',
        sections: [{ title: 'Training', insight: '0-2 RIR across 14 weekly sets.' }],
        tips: ['Hit 180 g protein daily.'],
        recommendedGoals: {
          kcal: 2500,
          protein: 180,
          carbs: 280,
          fat: 73,
          reason: 'Supports lean tissue growth during high-volume block.',
        },
        provider: 'gemini',
        model: 'gemini-2.5-flash',
      }),
    })

    renderSheet()

    const textarea = host.querySelector('.nutr-ai-textarea')
    act(() => {
      setTextareaValue(textarea, 'Should I raise my calories?')
    })

    await act(async () => {
      const analyzeBtn = [...host.querySelectorAll('button.btn.primary')].find(b => b.textContent.includes('Analyze'))
      analyzeBtn.click()
    })

    await vi.waitFor(() => {
      expect(host.querySelector('[data-ai-result]')).not.toBeNull()
    })

    const sentPayload = JSON.parse(fetchSpy.mock.calls[0][1].body)
    expect(sentPayload.optimizationLevel).toBeUndefined()
    expect(sentPayload.context.optimizationLevel).toBeUndefined()

    // Persisted automatically in localStorage history
    const saved = loadAiHistory()
    expect(saved).toHaveLength(1)
    expect(saved[0].summary).toBe('Lean bulk surplus recommended.')
    expect(host.querySelector('[data-ai-history-toggle]')?.textContent).toContain('History (1)')

    // Recommended goals card + 1-tap apply
    const goalCard = host.querySelector('[data-ai-recommended-goals]')
    expect(goalCard).not.toBeNull()
    expect(goalCard.textContent).toContain('2,500 kcal')
    expect(goalCard.textContent).toContain('180 g')
    expect(goalCard.textContent).toContain('280 g')
    expect(goalCard.textContent).toContain('73 g')
    expect(goalCard.textContent).toContain('Supports lean tissue growth')

    const applyBtn = host.querySelector('[data-ai-apply-goals]')
    expect(applyBtn.textContent).toContain('Apply to nutrition goals')

    act(() => {
      applyBtn.click()
    })

    expect(useStore.getState().S.nutritionGoals).toEqual({
      kcal: 2500,
      protein: 180,
      carbs: 280,
      fat: 73,
    })
    expect(applyBtn.textContent).toContain('Applied')
    expect(useUI.getState().toastMsg).toBe('Nutrition goals updated')
    expect(host.textContent).toContain('Nutrition goals updated')
  })

  it('omits recommendedGoals card when recommendedGoals is null', async () => {
    saveNutritionAiConfig({ provider: 'openai', apiKey: 'sk-demo', model: 'gpt-4o-mini' })
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        summary: 'Current intake is well aligned.',
        analysis: 'No macro changes needed right now.',
        sections: [],
        tips: ['Keep protein steady.'],
        recommendedGoals: null,
        provider: 'openai',
        model: 'gpt-4o-mini',
      }),
    })

    renderSheet()
    act(() => {
      setTextareaValue(host.querySelector('.nutr-ai-textarea'), 'Check today')
    })
    await act(async () => {
      const analyzeBtn = [...host.querySelectorAll('button.btn.primary')].find(b => b.textContent.includes('Analyze'))
      analyzeBtn.click()
    })

    await vi.waitFor(() => {
      expect(host.querySelector('[data-ai-result]')).not.toBeNull()
    })
    expect(host.querySelector('[data-ai-recommended-goals]')).toBeNull()
  })

  it('opens on Gemini App tab by default without BYOK key and copies report & Gem instructions without reply import', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    renderSheet()
    expect(host.querySelector('[data-gemini-tab]')).not.toBeNull()
    expect(host.querySelector('[data-gemini-copy]')).not.toBeNull()
    expect(host.querySelector('[data-gemini-download]')).not.toBeNull()

    await act(async () => {
      host.querySelector('[data-gemini-copy]').click()
    })
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText.mock.calls[0][0]).toContain('# openGym Sports Science Telemetry Report')
    expect(writeText.mock.calls[0][0]).toContain('Readiness Matrix:')

    act(() => {
      host.querySelector('[data-gemini-include-prompt]').click()
    })
    await act(async () => {
      host.querySelector('[data-gemini-copy]').click()
    })
    expect(writeText.mock.calls[1][0]).not.toContain('STRICT DATA INTEGRITY')

    act(() => {
      host.querySelector('[data-gemini-gem-toggle]').click()
    })
    await act(async () => {
      host.querySelector('[data-gemini-gem-copy]').click()
    })
    expect(writeText.mock.calls[2][0]).toContain('Lead Sports Scientist')
  })

  it('allows browsing, switching, deleting, and clearing saved analyses in History', () => {
    saveNutritionAiConfig({ provider: 'gemini', apiKey: 'AIza-demo', model: 'gemini-2.5-flash' })
    saveAiHistoryEntry({
      id: 'h1',
      at: new Date('2026-12-10T10:00:00Z').getTime(),
      question: 'Old question',
      summary: 'Earlier cut summary',
      analysis: 'Earlier deficit analysis.',
      sections: [],
      tips: [],
      recommendedGoals: { kcal: 1950, protein: 170, carbs: 180, fat: 60, reason: 'Cut phase' },
      provider: 'gemini',
      model: 'gemini-2.5-flash',
    })
    saveAiHistoryEntry({
      id: 'h2',
      at: new Date('2026-12-14T10:00:00Z').getTime(),
      question: 'Recent question',
      summary: 'Recent maintenance summary',
      analysis: 'Recent maintenance analysis.',
      sections: [],
      tips: [],
      recommendedGoals: null,
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
    })

    renderSheet()

    const toggle = host.querySelector('[data-ai-history-toggle]')
    expect(toggle.textContent).toContain('History (2)')

    act(() => {
      toggle.click()
    })

    const histBox = host.querySelector('[data-ai-history]')
    expect(histBox).not.toBeNull()
    expect(histBox.textContent).toContain('Earlier cut summary')
    expect(histBox.textContent).toContain('Recent maintenance summary')

    // Switch to h1
    act(() => {
      host.querySelector('[data-ai-history-item="h1"]').click()
    })
    expect(host.querySelector('[data-ai-result]')?.textContent).toContain('Earlier deficit analysis.')
    expect(host.querySelector('[data-ai-recommended-goals]')?.textContent).toContain('1,950 kcal')

    // Delete active entry h1 -> clears active result and leaves 1 entry
    act(() => {
      host.querySelector('[data-ai-history-delete="h1"]').click()
    })
    expect(loadAiHistory()).toHaveLength(1)
    expect(host.querySelector('[data-ai-result]')).toBeNull()
    expect(host.querySelector('[data-ai-history-toggle]')?.textContent).toContain('History (1)')

    // Clear remaining history
    act(() => {
      host.querySelector('[data-ai-history-clear]').click()
    })
    expect(loadAiHistory()).toEqual([])
    expect(host.querySelector('[data-ai-history-toggle]')).toBeNull()
  })
})
