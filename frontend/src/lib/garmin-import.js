// Offline Garmin Connect JSON / CSV export importer.
// Supports:
//  - Combined JSON array or `{ days: [...] }` / `{ records: [...] }` with sleep/hrv/rhr/steps/weight fields
//  - Garmin Connect raw sleep JSON (`dailySleepDTO`), HRV JSON (`hrvSummary`), or daily stats objects
//  - CSV exports containing date/calendarDate columns alongside sleep, HRV, RHR, steps, active minutes, or weight.
import { setDayWellness } from './nutrition.js'
import { addWeighIn } from './weigh-ins.js'

const LB_PER_KG = 2.2046226218
const ISO = /^\d{4}-\d{2}-\d{2}$/

const toPos = v => {
  if (v === '' || v == null) return null
  const n = Number(String(v).replace(/,/g, '').trim())
  return Number.isFinite(n) && n > 0 ? n : null
}

const normDate = raw => {
  if (!raw) return null
  const s = String(raw).trim()
  const m = s.match(/(\d{4}-\d{2}-\d{2})/)
  if (m && ISO.test(m[1])) return m[1]
  const dmy = s.match(/^(\d{2})[./](\d{2})[./](\d{4})$/)
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`
  return null
}

const scoreToQuality = score => {
  if (score == null) return null
  if (score >= 88) return 5
  if (score >= 75) return 4
  if (score >= 60) return 3
  if (score >= 40) return 2
  return 1
}

function parseCsvRows(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').filter(l => l.trim())
  if (lines.length < 2) return []
  const splitLine = line => {
    const out = []
    let cur = '', inQ = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++ }
        else inQ = !inQ
      } else if (ch === ',' && !inQ) {
        out.push(cur.trim()); cur = ''
      } else cur += ch
    }
    out.push(cur.trim())
    return out
  }
  const headers = splitLine(lines[0]).map(h => h.replace(/^"|"$/g, '').trim())
  return lines.slice(1).map(l => {
    const cols = splitLine(l)
    const obj = {}
    headers.forEach((h, i) => { obj[h] = cols[i] ?? '' })
    return obj
  })
}

function extractRecord(raw) {
  if (!raw || typeof raw !== 'object') return null
  const dto = raw.dailySleepDTO && typeof raw.dailySleepDTO === 'object' ? raw.dailySleepDTO : null
  const hrvSum = raw.hrvSummary && typeof raw.hrvSummary === 'object' ? raw.hrvSummary : null

  const get = (...keys) => {
    for (const k of keys) {
      if (raw[k] !== undefined && raw[k] !== '') return raw[k]
      if (dto && dto[k] !== undefined && dto[k] !== '') return dto[k]
      if (hrvSum && hrvSum[k] !== undefined && hrvSum[k] !== '') return hrvSum[k]
      const lower = k.toLowerCase()
      const hit = Object.keys(raw).find(rk => rk.toLowerCase().replace(/[^a-z0-9]/g, '') === lower.replace(/[^a-z0-9]/g, ''))
      if (hit && raw[hit] !== undefined && raw[hit] !== '') return raw[hit]
    }
    return undefined
  }

  const date = normDate(get('date', 'calendarDate', 'Date', 'Calendar Date', 'sleepStartTimestampLocal'))
  if (!date) return null

  const w = {}
  const sleepHours = toPos(get('sleepHours', 'sleep_hours'))
  const sleepSec = toPos(get('sleepTimeSeconds', 'sleep_seconds'))
  if (sleepHours != null && sleepHours <= 24) w.sleepHours = Math.round(sleepHours * 100) / 100
  else if (sleepSec != null && sleepSec <= 86400) w.sleepHours = Math.round((sleepSec / 3600) * 100) / 100

  const scoreRaw = dto?.sleepScores?.overall?.value ?? get('sleepScore', 'sleep_score', 'Score', 'Sleep Score')
  const score = toPos(scoreRaw)
  if (score != null && score <= 100) {
    w.sleepScore = Math.round(score)
    const q = scoreToQuality(w.sleepScore)
    if (q != null) w.sleepQuality = q
  }
  const qual = toPos(get('sleepQuality', 'sleep_quality'))
  if (qual != null && qual >= 1 && qual <= 5) w.sleepQuality = Math.round(qual)

  const deepMin = toPos(get('sleepDeepMin', 'deepMin', 'deep_min'))
  const deepSec = toPos(get('deepSleepSeconds', 'deep_seconds'))
  if (deepMin != null) w.sleepDeepMin = Math.round(deepMin)
  else if (deepSec != null) w.sleepDeepMin = Math.round(deepSec / 60)

  const remMin = toPos(get('sleepRemMin', 'remMin', 'rem_min'))
  const remSec = toPos(get('remSleepSeconds', 'rem_seconds'))
  if (remMin != null) w.sleepRemMin = Math.round(remMin)
  else if (remSec != null) w.sleepRemMin = Math.round(remSec / 60)

  const lightMin = toPos(get('sleepLightMin', 'lightMin', 'light_min'))
  const lightSec = toPos(get('lightSleepSeconds', 'light_seconds'))
  if (lightMin != null) w.sleepLightMin = Math.round(lightMin)
  else if (lightSec != null) w.sleepLightMin = Math.round(lightSec / 60)

  const hrv = toPos(get('hrv', 'lastNightAvg', 'hrv_ms', 'Overnight HRV', 'HRV'))
  if (hrv != null && hrv <= 300) w.hrv = Math.round(hrv * 10) / 10

  const rhr = toPos(get('restingHr', 'restingHeartRate', 'resting_hr', 'RHR', 'Resting Heart Rate'))
  if (rhr != null && rhr >= 30 && rhr <= 140) w.restingHr = Math.round(rhr)

  const steps = toPos(get('steps', 'totalSteps', 'Steps'))
  if (steps != null) w.steps = Math.round(steps)

  const activeMin = toPos(get('activeMin', 'active_min', 'Active Minutes'))
  if (activeMin != null) w.activeMin = Math.round(activeMin)
  else {
    const modM = toPos(get('moderateIntensityMinutes')) || 0
    const vigM = toPos(get('vigorousIntensityMinutes')) || 0
    if (modM + vigM > 0) w.activeMin = Math.round(modM + vigM)
  }

  const energy = toPos(get('energy'))
  if (energy != null && energy >= 1 && energy <= 5) w.energy = Math.round(energy)

  const weightRaw = toPos(get('weightKg', 'weight_kg', 'weight', 'Weight'))
  let weightKg = null
  if (weightRaw != null) {
    const kg = weightRaw > 500 ? weightRaw / 1000 : weightRaw
    if (kg >= 20 && kg <= 400) weightKg = Math.round(kg * 100) / 100
  }

  if (!Object.keys(w).length && weightKg == null) return null
  return { date, wellness: w, weightKg }
}

/**
 * Parses a Garmin Connect JSON or CSV export string into normalized daily records.
 */
export function parseGarminExport(rawText) {
  const text = String(rawText || '').trim()
  if (!text) return []
  let items = []
  if (text.startsWith('{') || text.startsWith('[')) {
    const parsed = JSON.parse(text)
    if (Array.isArray(parsed)) items = parsed
    else if (parsed && Array.isArray(parsed.days)) items = parsed.days
    else if (parsed && Array.isArray(parsed.records)) items = parsed.records
    else if (parsed && Array.isArray(parsed.dateWeightList)) items = parsed.dateWeightList
    else if (parsed && typeof parsed === 'object') items = [parsed]
  } else {
    items = parseCsvRows(text)
  }

  const byDate = new Map()
  for (const item of items) {
    const rec = extractRecord(item)
    if (!rec) continue
    const prev = byDate.get(rec.date) || { date: rec.date, wellness: {}, weightKg: null }
    prev.wellness = { ...prev.wellness, ...rec.wellness }
    if (rec.weightKg != null) prev.weightKg = rec.weightKg
    byDate.set(rec.date, prev)
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
}

/**
 * Merges parsed Garmin records into draft state `S` (mutates in place, preserves meals/manual fields).
 */
export function applyGarminImport(S, records, now = Date.now()) {
  if (!S || typeof S !== 'object' || !Array.isArray(records)) {
    return { daysUpdated: 0, weightsAdded: 0 }
  }
  const unit = S.unit === 'lb' ? 'lb' : 'kg'
  let daysUpdated = 0
  let weightsAdded = 0
  if (!Array.isArray(S.bodyweight)) S.bodyweight = []

  for (const rec of records) {
    if (!rec?.date || !ISO.test(rec.date)) continue
    if (rec.wellness && Object.keys(rec.wellness).length > 0) {
      setDayWellness(S, rec.date, rec.wellness, now)
      daysUpdated += 1
    }
    if (rec.weightKg != null) {
      const wVal = unit === 'lb'
        ? Math.round(rec.weightKg * LB_PER_KG * 10) / 10
        : Math.round(rec.weightKg * 10) / 10
      const exists = S.bodyweight.some(b =>
        b?.d === rec.date &&
        (b.src === 'garmin' || (Array.isArray(b.ins) && b.ins.some(i => i?.src === 'garmin')) || Math.abs(Number(b.w) - wVal) < 0.05)
      )
      if (!exists) {
        addWeighIn(S, { d: rec.date, w: wVal, t: new Date(rec.date + 'T07:30:00').getTime(), src: 'garmin' })
        weightsAdded += 1
      }
    }
  }
  return { daysUpdated, weightsAdded }
}
