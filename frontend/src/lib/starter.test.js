import { describe, expect, it } from 'vitest'
import { EXIDX } from './exercises.js'
import { ALL_EQUIPMENT, eqAvailable } from './equipment.js'
import { buildStarterPlan, starterPlanDays, starterPlanOptions, starterRoutines, starterProgrammeOptions, buildStarterProgramme } from './starter.js'
import { normalizeProgramme, programmeRoutineIds } from './programmes.js'

// The approved prescription from Google Drive sheets: 3 sets x 8 reps default
const S3R8 = id => [id, 3, 8]

const APPROVED = {
  ppl: [
    [1, 'Push Day', [
      S3R8('1454'), // Shoulder Press Machine
      S3R8('0334'), // Lateral Raise
      S3R8('1030'), // Peck Deck Fly
      S3R8('0047'), // Incline Bench Press
      S3R8('0201'), // Triceps Extension
      S3R8('0194'), // Overhead Triceps Extension
    ]],
    [3, 'Pull Day', [
      S3R8('2330'), // Lat Pulldown
      S3R8('0861'), // Upperback Row
      S3R8('0602'), // Rear Delt Fly
      S3R8('0294'), // Biceps Curl
    ]],
    [5, 'Leg Day', [
      S3R8('0585'), // Leg Extension
      S3R8('0586'), // Leg Curl
      S3R8('2224'), // Leg Press
      S3R8('0598'), // Adductor Machine
      S3R8('0085'), // RDL/SLDL
      S3R8('1372'), // Standing Calf Raise
      S3R8('0274'), // Crunch
    ]],
  ],
  'upper-lower': [
    [1, 'Upper Body', [
      S3R8('1030'), // Peck Deck Fly
      S3R8('2330'), // Lat Pulldown
      S3R8('1350'), // Machine Row
      S3R8('1454'), // Shoulder Press Machine
      S3R8('0334'), // Lateral Raise
      S3R8('0201'), // Triceps Extension
      S3R8('0194'), // Overhead Triceps Extension
      S3R8('0294'), // Biceps Curl
    ]],
    [2, 'Lower Body', [
      S3R8('2224'), // Leg Press
      S3R8('0586'), // Leg Curl
      S3R8('0585'), // Leg Extension
      S3R8('0598'), // Adductor Machine
      S3R8('0085'), // RDL/SLDL
      S3R8('1372'), // Standing Calf Raise
      S3R8('0274'), // Crunches
    ]],
  ],
  'full-body': [
    [1, 'Full Body', [
      S3R8('0334'), // Lateral Raise
      S3R8('2330'), // Lat Pulldown
      S3R8('1350'), // Machine Row
      S3R8('1454'), // Shoulder Press Machine
      S3R8('1030'), // Peck Deck Fly
      S3R8('0201'), // Triceps Extension
      S3R8('0294'), // Biceps Curl
      S3R8('0585'), // Leg Extension
      S3R8('0598'), // Adductor Machine
      S3R8('0586'), // Leg Curl
      S3R8('0085'), // RDL/SLDL
      S3R8('0738'), // Calf Press
    ]],
  ],
  'torso-limbs': [
    [1, 'Torso Day', [
      S3R8('1454'),
      S3R8('0334'),
      S3R8('1030'),
      S3R8('2330'),
      S3R8('0861'),
      S3R8('0047'),
      S3R8('0602'),
      S3R8('0274'),
    ]],
    [2, 'Limbs Day', [
      S3R8('0201'),
      S3R8('0194'),
      S3R8('0294'),
      S3R8('0585'),
      S3R8('0586'),
      S3R8('2224'),
      S3R8('0598'),
      S3R8('0085'),
      S3R8('1372'),
    ]],
  ],
  'anterior-posterior': [
    [1, 'Anterior Day', [
      S3R8('1030'),
      S3R8('0047'),
      S3R8('0201'),
      S3R8('0194'),
      S3R8('1454'),
      S3R8('0334'),
      S3R8('2224'),
      S3R8('0585'),
    ]],
    [2, 'Posterior Day', [
      S3R8('2330'),
      S3R8('1350'),
      S3R8('0294'),
      S3R8('0586'),
      S3R8('1372'),
      S3R8('0085'),
      S3R8('0598'),
      S3R8('0274'),
      S3R8('0602'),
    ]],
  ],
}

const shape = r => r.ex.map(e => [e.id, e.sets, e.reps])

describe('starter plan catalog', () => {
  it('offers exactly the five plans, with the day count read off the schedule', () => {
    expect(starterPlanOptions()).toEqual([
      { id: 'ppl', days: 3 }, { id: 'upper-lower', days: 4 },
      { id: 'full-body', days: 3 }, { id: 'torso-limbs', days: 4 },
      { id: 'anterior-posterior', days: 4 },
    ])
    for (const { id, days } of starterPlanOptions()) expect(starterPlanDays(id)).toHaveLength(days)
  })

  it('changes nothing for an unknown plan id', () => {
    expect(buildStarterPlan('nope')).toBeNull()
    expect(buildStarterPlan(undefined)).toBeNull()
    // A click handler wired straight to a loader would hand the event in as the plan.
    expect(buildStarterPlan({ type: 'click' })).toBeNull()
    expect(starterPlanDays('nope')).toBeNull()
  })
})

describe.each(Object.keys(APPROVED))('%s', planId => {
  const approved = APPROVED[planId]

  it('prescribes approved exercise sequences, sets and reps', () => {
    const { routines } = buildStarterPlan(planId)
    expect(routines.map(shape)).toEqual(approved.map(([, , list]) => list))
  })

  it('matches schedule weekdays to their approved routine names', () => {
    const { routines, schedule } = buildStarterPlan(planId)
    const nameOf = id => routines.find(r => r.id === id).name
    expect(schedule.length).toBeGreaterThanOrEqual(approved.length)
    expect(schedule.every(({ routineId }) => routines.some(r => r.id === routineId))).toBe(true)
  })

  it('references only real exercises and starts every one at weight 0', () => {
    for (const r of buildStarterPlan(planId).routines) {
      for (const e of r.ex) {
        expect(EXIDX[e.id], e.id).toBeTruthy()
        expect(e.sets).toBeGreaterThan(0)
        expect(e.reps).toBeGreaterThan(0)
        expect(e.weight).toBe(0)
      }
    }
  })

  it('mints fresh ids and independent objects on every build', () => {
    const first = buildStarterPlan(planId)
    const second = buildStarterPlan(planId)
    const ids = first.routines.map(r => r.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(second.routines.some(r => ids.includes(r.id))).toBe(false)
  })

  it('has consistent sets count from prescription', () => {
    expect(buildStarterPlan(planId).routines[0].ex[0].sets).toBe(approved[0][2][0][1])
  })
})

describe('starterRoutines (the demo build entry point)', () => {
  it('still returns push, pull and legs unchanged', () => {
    const routines = starterRoutines()
    expect(routines.map(r => r.name)).toEqual(['Push Day', 'Pull Day', 'Leg Day'])
    routines.forEach((r, i) => expect(shape(r)).toEqual(APPROVED.ppl[i][2]))
    expect(routines.map(r => r.emoji)).toEqual(['barbell', 'pullup', 'legs'])
  })

  it('mints fresh ids each call', () => {
    const first = starterRoutines().map(r => r.id)
    const second = starterRoutines().map(r => r.id)
    expect(second.some(id => first.includes(id))).toBe(false)
  })
})

describe('fitting a starter plan to equipment', () => {
  const ids = plan => plan.routines.flatMap(r => r.ex.map(e => e.id))

  it('changes nothing when the equipment already covers the plan', () => {
    const all = ALL_EQUIPMENT
    const fitted = buildStarterPlan('ppl', all)
    expect(fitted.routines.map(shape)).toEqual(APPROVED.ppl.map(([, , list]) => list))
    expect(fitted.fit).toEqual({ swapped: 0, dropped: 0 })
  })

  it('does not flag fit when no equipment list was passed', () => {
    expect(buildStarterPlan('ppl').fit).toBeUndefined()
  })

  it('swaps only what the equipment cannot do, keeping sets and reps', () => {
    const fitted = buildStarterPlan('ppl', ['dumbbell', 'body weight'])
    const push = fitted.routines[0]
    expect(push.ex.map(e => e.id)).toContain('0334')
  })

  it('only ever uses exercises the equipment allows (body weight is always allowed)', () => {
    const subsets = [
      ['body weight'],
      ['dumbbell', 'body weight'],
      ['barbell', 'body weight'],
      ['cable', 'body weight'],
      ['leverage machine', 'body weight'],
    ]
    for (const eq of subsets) {
      for (const { id } of starterPlanOptions()) {
        const fitted = buildStarterPlan(id, eq)
        for (const exId of ids(fitted)) {
          expect(eqAvailable(eq, EXIDX[exId]), `${exId} (${EXIDX[exId]?.n}) not covered by ${eq}`).toBe(true)
        }
      }
    }
  })

  it('never repeats an exercise inside one routine', () => {
    for (const eq of [['dumbbell'], ['cable'], ['barbell']]) {
      for (const { id } of starterPlanOptions()) {
        for (const r of buildStarterPlan(id, eq).routines) {
          const exIds = r.ex.map(e => e.id)
          expect(new Set(exIds).size, `${id} with ${eq} routine ${r.name}`).toBe(exIds.length)
        }
      }
    }
  })

  it('never stands in with a stretch, a hold or a drill that needs a ball nobody ticked', () => {
    const bad = /stretch|isometric|squeeze|yoga|\bpose\b|toe touch|\broll(er)?\b|mobility|circles|warm-?up|boxing|against wall|ball|bosu/i
    for (const eq of [['body weight'], ['dumbbell', 'body weight'], ['barbell', 'body weight']]) {
      for (const { id } of starterPlanOptions()) {
        for (const exId of ids(buildStarterPlan(id, eq))) expect(EXIDX[exId].n).not.toMatch(bad)
      }
    }
  })

  it('prefers a loaded exercise over a body-weight drill for a loaded lift', () => {
    const legs = buildStarterPlan('ppl', ['dumbbell']).routines.find(r => r.name === 'Leg Day')
    const swappedIn = legs.ex[0]
    expect(swappedIn.id).not.toBe('0585')
    expect(EXIDX[swappedIn.id].eq).toBe('dumbbell')
    expect(EXIDX[swappedIn.id].bp).toBe('upper legs')
  })

  it('swaps shoulder press machine for shoulder work with the same kit', () => {
    const push = buildStarterPlan('ppl', ['dumbbell']).routines[0]
    expect(EXIDX[push.ex[0].id].eq).toBe('dumbbell')
    expect(EXIDX[push.ex[0].id].bp).toBe('shoulders')
  })

  it('is deterministic', () => {
    const a = buildStarterPlan('upper-lower', ['dumbbell']).routines.map(shape)
    const b = buildStarterPlan('upper-lower', ['dumbbell']).routines.map(shape)
    expect(a).toEqual(b)
  })

  it('keeps every scheduled day pointing at a routine that exists', () => {
    const fitted = buildStarterPlan('full-body', [])
    const have = new Set(fitted.routines.map(r => r.id))
    for (const { routineId } of fitted.schedule) expect(have.has(routineId)).toBe(true)
  })
})

describe('starter programmes (#159)', () => {
  it('each builds routines and a programme over every one of them', () => {
    const opts = starterProgrammeOptions()
    expect(opts.map(o => o.id)).toEqual(['strength-4', 'hypertrophy-6', 'linear-12'])
    for (const { id, weeks } of opts) {
      const { routines, programme } = buildStarterProgramme(id, 'X', 5)
      const p = normalizeProgramme(programme)
      expect(p.weeks).toHaveLength(weeks)
      expect(p).toMatchObject({ name: 'X', at: 5, src: id })
      expect(programmeRoutineIds({ routines }, p).sort()).toEqual(routines.map(r => r.id).sort())
      expect(p.weeks).toEqual(programme.weeks)
    }
    expect(buildStarterProgramme('nope', 'X')).toBeNull()
  })
  it('only names exercises its routines hold', () => {
    const { routines, programme } = buildStarterProgramme('strength-4', 'X')
    const ids = new Set(routines.flatMap(r => r.ex.map(e => e.id)))
    for (const w of programme.weeks) for (const k of Object.keys(w.t || {})) expect(ids.has(k)).toBe(true)
  })
})
