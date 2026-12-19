// Tests for log_nutrition, log_bodyweight, and log_wellness against a stand-in openGym API
// server (checking schema/sync shapes, unit conversion, 409 conflict retries, dry runs, validation,
// and round-trip compatibility with the read tools).
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import http from 'node:http'
import { logNutrition, logBodyweight, logWellness, WRITE_TOOLS, _resetWriteWindow } from '../src/write-tools.js'
import { getNutritionDay, getBodyweight, getHealthOverview } from '../src/tools.js'
import { _seedStateForTests } from '../src/state.js'

const TOKEN = 'tok.health-secret'
const UID = 'u_health'
const today = () => {
  const d = new Date()
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}
const shiftDay = (iso, delta) => {
  const d = new Date(iso + 'T12:00:00')
  d.setDate(d.getDate() + delta)
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

let api
function stubApi(doc, script = {}) {
  const s = { doc: structuredClone(doc), rev: 12, puts: [], gets: 0, script }
  const server = http.createServer(async (req, res) => {
    const send = (code, body) => {
      res.writeHead(code, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (req.headers.authorization !== 'Bearer ' + TOKEN) return send(401, { error: 'not signed in' })
    if (req.url === '/api/me') return send(200, { user: { id: script.uid || UID, name: 'Alex' } })
    if (req.url === '/api/data' && req.method === 'GET') {
      s.gets++
      return send(200, { state: s.doc, rev: s.rev })
    }
    if (req.url === '/api/data' && req.method === 'PUT') {
      let raw = ''
      for await (const c of req) raw += c
      const body = JSON.parse(raw)
      s.puts.push(body)
      const next = (script.put || [])[s.puts.length - 1]
      if (next) return next(send, s)
      if (body.baseRev !== s.rev) return send(409, { error: 'conflict', rev: s.rev, state: s.doc })
      s.doc = body.state
      s.rev++
      return send(200, { ok: true, rev: s.rev })
    }
    send(404, { error: 'not found' })
  })
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    s.server = server
    s.env = { OPENGYM_URL: `http://127.0.0.1:${server.address().port}`, OPENGYM_TOKEN: TOKEN }
    resolve(s)
  }))
}

const BASE_DOC = () => ({
  unit: 'kg',
  bwDaily: 'first',
  targetW: 76,
  workouts: [],
  routines: [],
  bodyweight: [],
  nutritionGoals: { kcal: 2200, protein: 160, carbs: 220, fat: 70 },
  _wid: 'w-init',
  _ts: 100,
})

afterEach(() => api?.server.close())
beforeEach(() => {
  _resetWriteWindow()
  vi.restoreAllMocks()
})

describe('WRITE_TOOLS registry', () => {
  test('exports log_workout, log_nutrition, log_bodyweight, log_wellness', () => {
    expect(WRITE_TOOLS.map(t => t.name)).toEqual([
      'log_workout',
      'log_nutrition',
      'log_bodyweight',
      'log_wellness',
    ])
  })
})

describe('log_nutrition', () => {
  beforeEach(async () => { api = await stubApi(BASE_DOC()) })

  test('logs food entries under meal ("snack" -> "snacks"), derives kcal when omitted, and increments water_ml', async () => {
    const d = today()
    const r = await logNutrition.handler({
      date: d,
      meal: 'snack',
      entries: [
        { name: 'Whey Shake', grams: 30, protein: 24, carbs: 2, fat: 1.5 },
        { name: 'Banana', grams_per_serving: 120, kcal: 107, protein: 1.3, carbs: 27, fat: 0.4 },
      ],
      water_ml: 500,
    }, { env: api.env })

    expect(r.logged).toBe(true)
    expect(r.date).toBe(d)
    expect(r.meal).toBe('snacks')
    expect(r.added_entries).toHaveLength(2)
    expect(r.added_entries[0]).toMatchObject({
      name: 'Whey Shake',
      serving: '30 g',
      kcal: 118, // 24*4 + 2*4 + 1.5*9 = 117.5 -> 118
      protein: 24,
      carbs: 2,
      fat: 1.5,
    })
    expect(r.added_entries[1].serving).toBe('120 g')
    expect(r.water_ml).toBe(500)
    expect(r.day_totals).toEqual({ kcal: 225, protein: 25.3, carbs: 29, fat: 1.9 })
    expect(r.revision).toBe(13)

    // Stored shape matches nutritionDay / STAMPED_MAPS expectations
    const storedDay = api.doc.nutritionLogs[d]
    expect(storedDay.meals.snacks).toHaveLength(2)
    expect(storedDay.waterMl).toBe(500)
    expect(storedDay._ts).toBeGreaterThan(0)
    expect(api.doc._ts).toBeGreaterThan(100)

    // Water incremental add + set mode
    const r2 = await logNutrition.handler({ date: d, water_ml: 250 }, { env: api.env })
    expect(r2.water_ml).toBe(750)
    const r3 = await logNutrition.handler({ date: d, water_ml: 2000, water_mode: 'set' }, { env: api.env })
    expect(r3.water_ml).toBe(2000)
    const r4 = await logNutrition.handler({ date: d, water_ml: 0, water_mode: 'set' }, { env: api.env })
    expect(r4.water_ml).toBe(0)
    expect(api.doc.nutritionLogs[d].waterMl).toBeUndefined()
  })

  test('dry_run previews totals without writing', async () => {
    const r = await logNutrition.handler({
      meal: 'breakfast',
      entries: [{ name: 'Oats', grams: 80, kcal: 300, protein: 10, carbs: 54, fat: 5 }],
      water_ml: 300,
      dry_run: true,
    }, { env: api.env })
    expect(r.logged).toBe(false)
    expect(r.dry_run).toBe(true)
    expect(r.would_log.day_totals).toEqual({ kcal: 300, protein: 10, carbs: 54, fat: 5 })
    expect(r.would_log.water_ml).toBe(300)
    expect(api.puts).toHaveLength(0)
  })

  test('merges cleanly on 409 conflict when another device logged another meal in between', async () => {
    const d = today()
    api.script.put = [(send, s) => {
      s.doc = {
        ...s.doc,
        nutritionLogs: {
          [d]: {
            meals: {
              breakfast: [{ id: 'phone-1', name: 'Eggs', serving: '150 g', qty: 1, kcal: 220, protein: 18, carbs: 1, fat: 15 }],
              lunch: [],
              dinner: [],
              snacks: [],
            },
            waterMl: 400,
            _ts: 999,
          },
        },
        _wid: 'w-phone',
      }
      s.rev = 13
      send(409, { error: 'conflict', rev: s.rev, state: s.doc })
    }]

    const r = await logNutrition.handler({
      date: d,
      meal: 'lunch',
      entries: [{ name: 'Chicken', grams: 200, kcal: 330, protein: 62, carbs: 0, fat: 7 }],
      water_ml: 500,
    }, { env: api.env })

    expect(r.logged).toBe(true)
    expect(api.puts).toHaveLength(2)
    expect(api.doc.nutritionLogs[d].meals.breakfast).toHaveLength(1)
    expect(api.doc.nutritionLogs[d].meals.lunch).toHaveLength(1)
    expect(r.water_ml).toBe(900)
    expect(r.day_totals).toEqual({ kcal: 550, protein: 80, carbs: 1, fat: 22 })
  })

  test('validates inputs (future date, empty payload, negative set water)', async () => {
    const tomorrow = shiftDay(today(), 1)
    await expect(logNutrition.handler({ date: tomorrow, water_ml: 200 }, { env: api.env }))
      .rejects.toMatchObject({ code: 'EINVAL' })
    await expect(logNutrition.handler({}, { env: api.env }))
      .rejects.toMatchObject({ code: 'EINVAL' })
    await expect(logNutrition.handler({ water_ml: -100, water_mode: 'set' }, { env: api.env }))
      .rejects.toMatchObject({ code: 'EINVAL' })
    expect(api.puts).toHaveLength(0)
  })
})

describe('log_bodyweight', () => {
  beforeEach(async () => { api = await stubApi(BASE_DOC()) })

  test('logs weigh-in in profile unit and records optional body_fat in measurements without clobbering existing measurements', async () => {
    const d = today()
    api.doc.measurements = [{ d, t: 50, waist: 82, bodyFat: 18, other: [{ id: 'neck', name: 'Neck', value: 39, unit: 'cm' }] }]

    const r = await logBodyweight.handler({
      date: d,
      time: '07:30',
      weight: 78.4,
      body_fat: 16.2,
    }, { env: api.env })

    expect(r).toMatchObject({
      logged: true,
      date: d,
      time: '07:30',
      unit: 'kg',
      weight: 78.4,
      daily_weight: 78.4,
      daily_mode: 'first',
      readings_today: 1,
      body_fat_pct: 16.2,
      revision: 13,
    })

    expect(api.doc.bodyweight).toHaveLength(1)
    expect(api.doc.bodyweight[0].ins[0]).toMatchObject({ at: '07:30', w: 78.4 })
    expect(api.doc.measurements[0]).toMatchObject({ d, waist: 82, bodyFat: 16.2 })
    expect(api.doc.measurements[0].other).toHaveLength(1)
  })

  test('converts lb input to kg profile and handles 409 unit switch consistently', async () => {
    const d = today()
    // First test straight conversion without conflict
    const r1 = await logBodyweight.handler({ date: d, time: '08:00', weight: 176.4, unit: 'lb' }, { env: api.env })
    expect(r1.unit).toBe('kg')
    expect(r1.weight).toBe(80)
    expect(api.doc.measurements).toBeUndefined() // not added when body_fat omitted

    // Now test 409 when another device switched profile unit to lb in between
    api.puts.length = 0
    api.script.put = [(send, s) => {
      s.doc = { ...s.doc, unit: 'lb', _wid: 'w-unit-lb' }
      s.rev = 14
      send(409, { error: 'conflict', rev: s.rev, state: s.doc })
    }]
    const past = shiftDay(d, -1)
    const r2 = await logBodyweight.handler({ date: past, weight: 80 }, { env: api.env })
    expect(r2.logged).toBe(true)
    expect(r2.unit).toBe('lb')
    // Input 80 was captured in kg on the first read, then converted to lb after the 409 unit switch
    expect(r2.weight).toBe(176.4)
  })

  test('dry_run and validation bounds', async () => {
    const dry = await logBodyweight.handler({ weight: 79.1, body_fat: 15, dry_run: true }, { env: api.env })
    expect(dry.logged).toBe(false)
    expect(dry.dry_run).toBe(true)
    expect(dry.would_log.weight).toBe(79.1)
    expect(api.puts).toHaveLength(0)

    await expect(logBodyweight.handler({ weight: -5 }, { env: api.env })).rejects.toMatchObject({ code: 'EINVAL' })
    await expect(logBodyweight.handler({ weight: 800 }, { env: api.env })).rejects.toMatchObject({ code: 'EINVAL' })
    await expect(logBodyweight.handler({ weight: 80, body_fat: 110 }, { env: api.env })).rejects.toMatchObject({ code: 'EINVAL' })
    await expect(logBodyweight.handler({ weight: 80, date: shiftDay(today(), 1) }, { env: api.env })).rejects.toMatchObject({ code: 'EINVAL' })
  })
})

describe('log_wellness', () => {
  beforeEach(async () => { api = await stubApi(BASE_DOC()) })

  test('merges wellness metrics into S.nutritionLogs[date].wellness without erasing existing meals, water, or other fields, and stores notes in S.dayNotes', async () => {
    const d = today()
    api.doc.nutritionLogs = {
      [d]: {
        meals: { breakfast: [{ id: 'm1', name: 'Oats', serving: '60 g', qty: 1, kcal: 220, protein: 8, carbs: 38, fat: 4 }], lunch: [], dinner: [], snacks: [] },
        waterMl: 1000,
        wellness: { sleepHours: 7.0, steps: 5000 },
        _ts: 50,
      },
    }

    const r = await logWellness.handler({
      date: d,
      sleep_quality: 4,
      sleep_score: 86,
      hrv: 64,
      resting_hr: 53,
      sleep_stages: { deep_min: 95, rem_min: 110, light_min: 215 },
      active_min: 45,
      energy: 4,
      notes: 'Felt well recovered',
      note_tag: 'rest',
    }, { env: api.env })

    expect(r.logged).toBe(true)
    expect(r.wellness).toEqual({
      sleepHours: 7.0,
      sleepQuality: 4,
      sleepScore: 86,
      hrv: 64,
      restingHr: 53,
      sleepDeepMin: 95,
      sleepRemMin: 110,
      sleepLightMin: 215,
      steps: 5000,
      activeMin: 45,
      energy: 4,
    })
    expect(r.notes).toEqual({ tag: 'rest', text: 'Felt well recovered' })
    expect(api.doc.nutritionLogs[d].meals.breakfast).toHaveLength(1)
    expect(api.doc.nutritionLogs[d].waterMl).toBe(1000)
    expect(api.doc.dayNotes[d]).toMatchObject({ tag: 'rest', text: 'Felt well recovered' })

    // Passing 0/null clears only that metric
    const r2 = await logWellness.handler({ date: d, energy: 0, hrv: null }, { env: api.env })
    expect(r2.wellness.energy).toBeUndefined()
    expect(r2.wellness.hrv).toBeUndefined()
    expect(r2.wellness.sleepScore).toBe(86)
  })

  test('dry_run and validation', async () => {
    const dry = await logWellness.handler({ sleep_hours: 8, steps: 10200, dry_run: true }, { env: api.env })
    expect(dry.logged).toBe(false)
    expect(dry.dry_run).toBe(true)
    expect(dry.would_log.wellness).toEqual({ sleepHours: 8, steps: 10200 })
    expect(api.puts).toHaveLength(0)

    await expect(logWellness.handler({}, { env: api.env })).rejects.toMatchObject({ code: 'EINVAL' })
    await expect(logWellness.handler({ hrv: 2 }, { env: api.env })).rejects.toMatchObject({ code: 'EINVAL' })
    await expect(logWellness.handler({ resting_hr: 10 }, { env: api.env })).rejects.toMatchObject({ code: 'EINVAL' })
    await expect(logWellness.handler({ date: shiftDay(today(), 1), steps: 1000 }, { env: api.env })).rejects.toMatchObject({ code: 'EINVAL' })
  })

  test('stderr audit log omits token and names tool + revision', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await logWellness.handler({ steps: 9500 }, { env: api.env })
      const lines = spy.mock.calls.map(c => c.join(' ')).filter(l => l.includes('log_wellness'))
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain('rev 13')
      expect(lines[0]).not.toContain(TOKEN)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('round-trip compatibility with MCP read tools', () => {
  beforeEach(async () => { api = await stubApi(BASE_DOC()) })

  test('writes from log_nutrition, log_bodyweight, and log_wellness are read back cleanly by get_nutrition_day, get_bodyweight, and get_health_overview', async () => {
    const d = today()
    await logNutrition.handler({
      date: d,
      meal: 'lunch',
      entries: [{ name: 'Salmon Rice Bowl', grams: 350, kcal: 620, protein: 42, carbs: 64, fat: 20 }],
      water_ml: 1500,
    }, { env: api.env })
    await logBodyweight.handler({
      date: d,
      time: '07:15',
      weight: 78.2,
      body_fat: 15.6,
    }, { env: api.env })
    await logWellness.handler({
      date: d,
      sleep_hours: 7.8,
      sleep_quality: 4,
      sleep_score: 85,
      hrv: 62,
      resting_hr: 54,
      steps: 9800,
      active_min: 52,
      energy: 4,
      notes: 'Solid training day',
    }, { env: api.env })

    _seedStateForTests(structuredClone(api.doc))

    const nutDay = getNutritionDay.handler({ date: d })
    expect(nutDay.water_ml).toBe(1500)
    expect(nutDay.totals).toEqual({ kcal: 620, protein: 42, carbs: 64, fat: 20 })
    expect(nutDay.meals.lunch.items[0]).toMatchObject({ name: 'Salmon Rice Bowl', serving: '350 g' })
    expect(nutDay.wellness).toMatchObject({ sleepHours: 7.8, sleepScore: 85, hrv: 62, restingHr: 54, steps: 9800 })

    const bw = getBodyweight.handler({ limit: 5 })
    expect(bw.latest).toMatchObject({ date: d, weight: 78.2 })

    const ov = getHealthOverview.handler({ days: 7, end_date: d })
    expect(ov.body.latest_weight.weight).toBe(78.2)
    expect(ov.body.latest_measurements.body_fat_pct).toBe(15.6)
    expect(ov.nutrition.today.totals.kcal).toBe(620)
    expect(ov.wellness.today).toMatchObject({ sleepHours: 7.8, hrv: 62, restingHr: 54, sleepScore: 85 })
    expect(ov.wellness.day_notes[0].text).toBe('Solid training day')
  })
})
