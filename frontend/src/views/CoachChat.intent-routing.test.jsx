// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CoachChat from './CoachChat.jsx'
import { askCoach, refinePlan, requestReview } from '../lib/coach-api.js'
import { CONSENT_VERSION } from '../lib/coach.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = { S: null, pending: null, job: null, nav: vi.fn(), toast: vi.fn(), openSheet: vi.fn(), refresh: vi.fn() }
  state.storeSnapshot = () => ({
    S: state.S,
    user: { id: 'u1' },
    ready: true,
    config: { coach: { enabled: true } },
    coachLocal: null,
    update: mut => mut(state.S),
  })
  state.uiSnapshot = () => ({ toast: state.toast, openSheet: state.openSheet })
  return state
})

vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector(mocks.storeSnapshot())
  useStore.getState = mocks.storeSnapshot
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const useUI = selector => (selector ? selector(mocks.uiSnapshot()) : mocks.uiSnapshot())
  useUI.getState = mocks.uiSnapshot
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.nav, useLocation: () => ({ state: null }) }))
vi.mock('../lib/coach-api.js', () => ({
  awaitedJob: () => null,
  settleAwaited: vi.fn(),
  useCoachStatus: () => ({
    pending: mocks.pending,
    job: mocks.job,
    cap: null,
    loading: false,
    lastError: null,
    last: null,
    refresh: mocks.refresh,
    maxMessageLen: 2200,
  }),
  resolvePending: vi.fn(() => Promise.resolve({})),
  refinePlan: vi.fn(() => Promise.resolve({})),
  requestReview: vi.fn(() => Promise.resolve({})),
  askCoach: vi.fn(() => Promise.resolve({})),
  requestDebrief: vi.fn(() => Promise.resolve({})),
  requestPlan: vi.fn(() => Promise.resolve({})),
  cohortStats: vi.fn(() => Promise.resolve({ ok: false })),
  setCohortShare: vi.fn(() => Promise.resolve({ ok: true })),
  jobErrorText: () => 'err',
  JOB_ERRORS: {},
  ensureAiConsent: vi.fn(() => Promise.resolve(true)),
  isDeclined: e => e?.code === 'declined',
}))
vi.mock('../sheets.jsx', () => ({ startFlow: vi.fn(), confirmSheet: vi.fn() }))
vi.mock('../lib/api.js', () => ({
  api: vi.fn(() => Promise.resolve({})), IS_APPLE: false, IS_ANDROID: false, BIO: 'biometrics',
}))
vi.mock('../coach.css', () => ({}))

function type(el, value) {
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

const state = ({ routines = [] } = {}) => ({
  unit: 'kg', lang: 'en', customEx: [], workouts: [], bodyweight: [], exWeights: {},
  dayPlan: {}, routines, week: {},
  coach: {
    consent: { agreedAt: '2026-07-01T00:00:00Z', version: CONSENT_VERSION },
    profile: { goal: 'muscle', experience: 'new', daysPerWeek: 3, sessionMin: 60, preferredDays: [1, 3, 5], equipment: [] },
    log: [], snapshots: [], chat: [{ id: 'c1', role: 'user', kind: 'intake', at: 1 }], timings: []
  },
})

let host, root
beforeEach(() => {
  vi.clearAllMocks()
  mocks.pending = null
  mocks.job = null
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => { root.unmount() })
  host.remove()
})

const mount = () => act(() => { root.render(<CoachChat />) })
const send = async text => {
  act(() => { type(host.querySelector('.composer textarea'), text) })
  await act(async () => {
    host.querySelector('.composer .send').dispatchEvent(new Event('click', { bubbles: true }))
    await Promise.resolve()
  })
}

describe('CoachChat Intent Routing & Dispatcher', () => {
  describe('When user has NO routines (empty routines array)', () => {
    it('routes normal questions to askCoach (Mode A) instead of forcing refinePlan', async () => {
      mocks.S = state({ routines: [] })
      mount()

      await send('How much protein should I eat per day?')
      expect(askCoach).toHaveBeenCalledWith('How much protein should I eat per day?')
      expect(refinePlan).not.toHaveBeenCalled()
      expect(requestReview).not.toHaveBeenCalled()
    })

    it('routes Turkish analytical queries to askCoach (Mode A)', async () => {
      mocks.S = state({ routines: [] })
      mount()

      await send('Bugünkü antrenman performansım ve kalori dengem nasıl?')
      expect(askCoach).toHaveBeenCalledWith('Bugünkü antrenman performansım ve kalori dengem nasıl?')
      expect(refinePlan).not.toHaveBeenCalled()
    })

    it('routes explicit program creation requests to refinePlan (Mode B)', async () => {
      mocks.S = state({ routines: [] })
      mount()

      await send('Bana 4 günlük hypertrophy split hazırla')
      expect(refinePlan).toHaveBeenCalledWith('Bana 4 günlük hypertrophy split hazırla')
      expect(askCoach).not.toHaveBeenCalled()
    })

    it('routes English workout plan creation requests to refinePlan (Mode B)', async () => {
      mocks.S = state({ routines: [] })
      mount()

      await send('Create a new 3-day workout plan for me')
      expect(refinePlan).toHaveBeenCalledWith('Create a new 3-day workout plan for me')
      expect(askCoach).not.toHaveBeenCalled()
    })

    it('falls back to askCoach when user requests a routine review without any existing routines', async () => {
      mocks.S = state({ routines: [] })
      mount()

      await send('Rutinimi incele')
      expect(askCoach).toHaveBeenCalledWith('Rutinimi incele')
      expect(requestReview).not.toHaveBeenCalled()
      expect(refinePlan).not.toHaveBeenCalled()
    })
  })

  describe('When user HAS existing routines', () => {
    const existingRoutines = [{ id: 'r1', name: 'Upper Body', ex: [{ id: '0001' }] }]

    it('routes normal questions to askCoach (Mode A)', async () => {
      mocks.S = state({ routines: existingRoutines })
      mount()

      await send('Bench press yaparken dirseklerim ağrıyor, ne önerirsin?')
      expect(askCoach).toHaveBeenCalledWith('Bench press yaparken dirseklerim ağrıyor, ne önerirsin?')
      expect(refinePlan).not.toHaveBeenCalled()
      expect(requestReview).not.toHaveBeenCalled()
    })

    it('routes explicit program generation requests to refinePlan (Mode B)', async () => {
      mocks.S = state({ routines: existingRoutines })
      mount()

      await send('Yepyeni bir 5 günlük program yaz')
      expect(refinePlan).toHaveBeenCalledWith('Yepyeni bir 5 günlük program yaz')
      expect(askCoach).not.toHaveBeenCalled()
    })

    it('routes explicit review requests to requestReview when routines exist', async () => {
      mocks.S = state({ routines: existingRoutines })
      mount()

      await send('Rutinimi incele ve hareketleri güncelle')
      expect(requestReview).toHaveBeenCalledWith('Rutinimi incele ve hareketleri güncelle')
      expect(askCoach).not.toHaveBeenCalled()
      expect(refinePlan).not.toHaveBeenCalled()
    })

    it('routes English exercise change requests to requestReview', async () => {
      mocks.S = state({ routines: existingRoutines })
      mount()

      await send('Change exercise in my routine')
      expect(requestReview).toHaveBeenCalledWith('Change exercise in my routine')
      expect(askCoach).not.toHaveBeenCalled()
    })
  })

  describe('When a create plan proposal is pending on screen', () => {
    it('routes any refinement message directly to refinePlan (Mode B Refinement)', async () => {
      mocks.S = state({ routines: [] })
      mocks.pending = {
        id: 'p1',
        kind: 'create',
        bundle: {
          opengym_plan: 1,
          name: 'Draft Plan',
          summary: 'A new draft',
          routines: [{ id: 'r1', name: 'Day 1', ex: [] }],
          week: {},
        },
      }
      mount()

      await send('Salı gününü bacak yap, çarşambayı dinlenme yap')
      expect(refinePlan).toHaveBeenCalledWith('Salı gününü bacak yap, çarşambayı dinlenme yap')
      expect(askCoach).not.toHaveBeenCalled()
    })
  })
})
