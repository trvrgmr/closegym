import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { fmtDate, fmtNum, todayISO } from '../lib/format.js'
import { getLang, t } from '../lib/i18n.js'
import { normalizeWellness, setDayWellness, shiftISO } from '../lib/nutrition.js'
import { biometricsOfDay, biometricSummary, formatSleepDuration } from '../lib/home-bento.js'
import { canNoteDay, dayNoteOf, withDayNote } from '../lib/day-notes.js'
import { applyGarminImport, parseGarminExport } from '../lib/garmin-import.js'
import { nav } from '../lib/nav.js'
import Icon from '../components/Icon.jsx'
import DateField from '../components/DateField.jsx'
import { Button } from '../components/ui.jsx'

function clampOptionalNum(raw, min, max, decimals = 0) {
  if (raw === '' || raw == null) return 0
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 0
  const clamped = Math.min(max, Math.max(min, n))
  if (decimals > 0) {
    const f = 10 ** decimals
    return Math.round(clamped * f) / f
  }
  return Math.round(clamped)
}

function formatBaselineDelta(delta, unit, avg7d, lowerIsBetter = false) {
  if (delta != null && avg7d != null) {
    const sign = delta > 0 ? '+' : delta < 0 ? '−' : '±'
    const good = lowerIsBetter ? delta <= 0 : delta >= 0
    return {
      text: `${sign}${fmtNum(Math.abs(delta))} ${unit} ${t('vs 7d avg')}`,
      tone: delta === 0 ? 'neutral' : good ? 'good' : 'warn',
      baselineText: `${t('7d avg')}: ${fmtNum(avg7d)} ${unit}`,
    }
  }
  if (avg7d != null) {
    return {
      text: `${t('7d avg')}: ${fmtNum(avg7d)} ${unit}`,
      tone: 'neutral',
      baselineText: null,
    }
  }
  return {
    text: t('No 7d baseline yet'),
    tone: 'neutral',
    baselineText: null,
  }
}

function readHealthDay(S, dateISO) {
  const legacy = S?.wellness?.[dateISO]
  const legacyStages = legacy?.sleepStages && typeof legacy.sleepStages === 'object' ? legacy.sleepStages : null
  const legacyNormalized = legacy
    ? normalizeWellness({
        ...legacy,
        ...(legacyStages?.deepMin != null && legacy.sleepDeepMin == null ? { sleepDeepMin: legacyStages.deepMin } : {}),
        ...(legacyStages?.remMin != null && legacy.sleepRemMin == null ? { sleepRemMin: legacyStages.remMin } : {}),
        ...(legacyStages?.lightMin != null && legacy.sleepLightMin == null ? { sleepLightMin: legacyStages.lightMin } : {}),
      })
    : null
  const primary = biometricsOfDay(S, dateISO)
  const bio = primary || legacyNormalized
    ? normalizeWellness({ ...(legacyNormalized || {}), ...(primary || {}) })
    : null
  const noteText = dayNoteOf(S, dateISO)?.text || (typeof legacy?.notes === 'string' ? legacy.notes : '')
  return { bio, noteText }
}

function relativeDayLabel(dateISO, todayKey) {
  if (dateISO === todayKey) return t('Today')
  if (dateISO === shiftISO(todayKey, -1)) return t('Yesterday')
  return fmtDate(dateISO, true)
}

export default function Health() {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const lang = getLang()
  const todayKey = todayISO()
  const garminFileRef = useRef(null)

  const onImportGarminFile = async e => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const records = parseGarminExport(text)
      if (!records.length) {
        useUI.getState().toast(t('No Garmin biometric rows found'))
        return
      }
      let summary = { daysUpdated: 0, weightsAdded: 0 }
      update(d => { summary = applyGarminImport(d, records) })
      useUI.getState().toast(t('Imported {0} days from Garmin', Math.max(summary.daysUpdated, summary.weightsAdded)))
    } catch {
      useUI.getState().toast(t('Could not parse Garmin file'))
    }
  }

  const [selectedDate, setSelectedDate] = useState(todayKey)
  const activeDate = selectedDate && selectedDate <= todayKey ? selectedDate : todayKey

  const dayRecord = useMemo(() => readHealthDay(S, activeDate), [S, activeDate])
  const bio = useMemo(() => biometricSummary(S, activeDate), [S, activeDate])
  const snapshotKey = useMemo(
    () => JSON.stringify({ d: activeDate, bio: dayRecord.bio, note: dayRecord.noteText }),
    [activeDate, dayRecord]
  )

  const [sleepScore, setSleepScore] = useState('')
  const [sleepHours, setSleepHours] = useState('')
  const [sleepQuality, setSleepQuality] = useState(0)
  const [hrv, setHrv] = useState('')
  const [restingHr, setRestingHr] = useState('')
  const [deepMin, setDeepMin] = useState('')
  const [remMin, setRemMin] = useState('')
  const [lightMin, setLightMin] = useState('')
  const [steps, setSteps] = useState('')
  const [activeMin, setActiveMin] = useState('')
  const [energy, setEnergy] = useState(0)
  const [notes, setNotes] = useState('')

  useEffect(() => {
    const b = dayRecord.bio
    setSleepScore(b?.sleepScore != null ? String(b.sleepScore) : '')
    setSleepHours(b?.sleepHours != null ? String(b.sleepHours) : '')
    setSleepQuality(b?.sleepQuality ?? 0)
    setHrv(b?.hrv != null ? String(b.hrv) : '')
    setRestingHr(b?.restingHr != null ? String(b.restingHr) : '')
    setDeepMin(b?.sleepDeepMin != null ? String(b.sleepDeepMin) : '')
    setRemMin(b?.sleepRemMin != null ? String(b.sleepRemMin) : '')
    setLightMin(b?.sleepLightMin != null ? String(b.sleepLightMin) : '')
    setSteps(b?.steps != null ? String(b.steps) : '')
    setActiveMin(b?.activeMin != null ? String(b.activeMin) : '')
    setEnergy(b?.energy ?? 0)
    setNotes(dayRecord.noteText || '')
  }, [snapshotKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const { sleep, hrv: hrvSummary, restingHr: rhrSummary, steps: stepsSummary } = bio
  const durationText = formatSleepDuration(sleep.minutes, lang)
  const hrvMeta = formatBaselineDelta(hrvSummary.delta, 'ms', hrvSummary.avg7d, false)
  const rhrMeta = formatBaselineDelta(rhrSummary.delta, 'bpm', rhrSummary.avg7d, true)

  const recentDays = useMemo(() => {
    const rows = []
    for (let i = 0; i < 7; i++) {
      const iso = shiftISO(todayKey, -i)
      const summary = biometricSummary(S, iso)
      const { bio: raw } = readHealthDay(S, iso)
      rows.push({ iso, summary, raw })
    }
    return rows
  }, [S, todayKey])

  const handleSave = e => {
    e.preventDefault()
    const trimmedNote = notes.trim()
    update(s => {
      setDayWellness(s, activeDate, {
        sleepScore: clampOptionalNum(sleepScore, 1, 100),
        sleepHours: clampOptionalNum(sleepHours, 0.5, 24, 1),
        sleepQuality: sleepQuality > 0 ? sleepQuality : 0,
        hrv: clampOptionalNum(hrv, 5, 300),
        restingHr: clampOptionalNum(restingHr, 25, 220),
        sleepDeepMin: clampOptionalNum(deepMin, 1, 720),
        sleepRemMin: clampOptionalNum(remMin, 1, 720),
        sleepLightMin: clampOptionalNum(lightMin, 1, 960),
        steps: clampOptionalNum(steps, 1, 200000),
        activeMin: clampOptionalNum(activeMin, 1, 1440),
        energy: energy > 0 ? energy : 0,
      })
      if (canNoteDay(activeDate, todayKey)) {
        const existingNote = dayNoteOf(s, activeDate)
        const existingText = existingNote?.text || ''
        if (trimmedNote !== existingText) {
          s.dayNotes = withDayNote(s.dayNotes, activeDate, {
            tag: existingNote?.tag || null,
            text: trimmedNote,
          })
        }
      }
    })
    useUI.getState().toast(t('Health metrics saved'))
  }

  const handleClearDay = () => {
    update(s => {
      setDayWellness(s, activeDate, {
        sleepScore: 0,
        sleepHours: 0,
        sleepQuality: 0,
        hrv: 0,
        restingHr: 0,
        sleepDeepMin: 0,
        sleepRemMin: 0,
        sleepLightMin: 0,
        steps: 0,
        activeMin: 0,
        energy: 0,
      })
      if (canNoteDay(activeDate, todayKey)) {
        const existingNote = dayNoteOf(s, activeDate)
        if (existingNote?.text) {
          s.dayNotes = withDayNote(s.dayNotes, activeDate, {
            tag: existingNote.tag || null,
            text: '',
          })
        }
      }
    })
    useUI.getState().toast(t('Day metrics cleared'))
  }

  const fieldStyle = { background: 'var(--surface-2)', color: 'var(--label)' }

  return (
    <div className="narrow" data-health-view>
      <header className="hdr" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="iconbtn"
            data-back="/home"
            onClick={() => nav('/home')}
            aria-label={t('Home')}
          >
            <Icon name="chevronLeft" />
          </button>
          <div>
            <h1 style={{ margin: 0 }}>{t('Health & Biometrics')}</h1>
            <div className="muted small" data-health-date-label>{relativeDayLabel(activeDate, todayKey)}</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="btn sm"
            data-health-prev-day
            aria-label={t('Previous day')}
            onClick={() => setSelectedDate(shiftISO(activeDate, -1))}
          >
            <Icon name="chevronLeft" size={16} />
          </button>
          <div style={{ minWidth: 132 }}>
            <DateField
              value={activeDate}
              max={todayKey}
              onChange={v => { if (v) setSelectedDate(v <= todayKey ? v : todayKey) }}
              label={t('Date')}
            />
          </div>
          <button
            type="button"
            className="btn sm"
            data-health-next-day
            aria-label={t('Next day')}
            disabled={activeDate >= todayKey}
            onClick={() => setSelectedDate(d => {
              const next = shiftISO(d || todayKey, 1)
              return next > todayKey ? todayKey : next
            })}
          >
            <Icon name="chevronRight" size={16} />
          </button>
        </div>
      </header>

      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <input
          ref={garminFileRef}
          type="file"
          accept=".json,.csv,application/json,text/csv"
          hidden
          data-garmin-file-input
          onChange={onImportGarminFile}
        />
        <Button size="sm" variant="tinted" type="button" onClick={() => garminFileRef.current?.click()} data-garmin-import-btn>
          <Icon name="download" size={14} />
          <span>{t('Import Garmin data (JSON/CSV)')}</span>
        </Button>
      </div>

      {/* Summary & 7-day rolling baselines */}
      <section className="card" data-health-summary style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="sleep-sheet-hero">
          <div className="sleep-sheet-score-block">
            <span className="sleep-sheet-score-val tnum" data-health-sleep-score>
              {sleep.score != null ? fmtNum(sleep.score) : '–'}
            </span>
            <span className="sleep-sheet-score-unit tnum">/100</span>
          </div>
          <div className="sleep-sheet-hero-meta">
            <div className="sleep-sheet-dur tnum" data-health-sleep-dur>
              {durationText || t('No sleep logged')}
            </div>
            <div className="sleep-sheet-qual">
              {sleep.quality != null
                ? t('Sleep quality {0}/5', sleep.quality)
                : t('Log sleep or sync wearable')}
            </div>
          </div>
        </div>

        <div className="sleep-sheet-stages-card">
          <div className="sleep-stage-bar" aria-label={t('Sleep stages')}>
            {sleep.stages ? (
              <>
                <span className="sleep-stage-seg deep" style={{ width: `${sleep.stages.deepPct}%` }} />
                <span className="sleep-stage-seg rem" style={{ width: `${sleep.stages.remPct}%` }} />
                <span className="sleep-stage-seg light" style={{ width: `${sleep.stages.lightPct}%` }} />
              </>
            ) : (
              <span className="sleep-stage-seg empty" style={{ width: '100%' }} />
            )}
          </div>
          {sleep.stages ? (
            <div className="sleep-stage-legend">
              <div className="sleep-stage-item">
                <span className="sleep-stage-dot deep" />
                <span className="sleep-stage-name">{t('Deep')}</span>
                <span className="sleep-stage-val tnum">
                  {formatSleepDuration(sleep.stages.deepMin, lang)} ({sleep.stages.deepPct}%)
                </span>
              </div>
              <div className="sleep-stage-item">
                <span className="sleep-stage-dot rem" />
                <span className="sleep-stage-name">{t('REM')}</span>
                <span className="sleep-stage-val tnum">
                  {formatSleepDuration(sleep.stages.remMin, lang)} ({sleep.stages.remPct}%)
                </span>
              </div>
              <div className="sleep-stage-item">
                <span className="sleep-stage-dot light" />
                <span className="sleep-stage-name">{t('Light')}</span>
                <span className="sleep-stage-val tnum">
                  {formatSleepDuration(sleep.stages.lightMin, lang)} ({sleep.stages.lightPct}%)
                </span>
              </div>
            </div>
          ) : (
            <div className="sleep-stage-empty">{t('No stage breakdown available yet.')}</div>
          )}
        </div>

        <div className="sleep-bio-grid">
          <div className="sleep-bio-card" data-bio-metric="hrv">
            <div className="sleep-bio-label">{t('Nightly HRV')}</div>
            <div className="sleep-bio-value tnum">
              {hrvSummary.value != null ? (
                <>
                  {fmtNum(hrvSummary.value)} <span className="sleep-bio-unit">ms</span>
                </>
              ) : (
                <span className="sleep-bio-empty-val">– ms</span>
              )}
            </div>
            <div className={`sleep-bio-delta ${hrvMeta.tone} tnum`}>{hrvMeta.text}</div>
            {hrvMeta.baselineText && <div className="sleep-bio-base tnum">{hrvMeta.baselineText}</div>}
          </div>

          <div className="sleep-bio-card" data-bio-metric="rhr">
            <div className="sleep-bio-label">{t('Resting HR')}</div>
            <div className="sleep-bio-value tnum">
              {rhrSummary.value != null ? (
                <>
                  {fmtNum(rhrSummary.value)} <span className="sleep-bio-unit">bpm</span>
                </>
              ) : (
                <span className="sleep-bio-empty-val">– bpm</span>
              )}
            </div>
            <div className={`sleep-bio-delta ${rhrMeta.tone} tnum`}>{rhrMeta.text}</div>
            {rhrMeta.baselineText && <div className="sleep-bio-base tnum">{rhrMeta.baselineText}</div>}
          </div>
        </div>

        <div className="lrow" style={{ background: 'var(--surface-2)', borderRadius: 'var(--r)', paddingInline: 12 }}>
          <div className="lrow-m">
            <div className="lrow-t">{t('Daily Activity')}</div>
            <div className="lrow-s tnum">
              {stepsSummary.neatKcal != null ? `+${fmtNum(stepsSummary.neatKcal)} kcal NEAT` : t('No steps logged')}
              {dayRecord.bio?.activeMin != null ? ` · ${fmtNum(dayRecord.bio.activeMin)} ${t('min active')}` : ''}
              {dayRecord.bio?.energy != null ? ` · ${t('Energy')} ${dayRecord.bio.energy}/5` : ''}
            </div>
          </div>
          <div className="lrow-v tnum">
            {stepsSummary.count != null ? `${fmtNum(stepsSummary.count)} ${t('steps')}` : '–'}
          </div>
        </div>
      </section>

      {/* Manual / Wearable Biometric Logging Form */}
      <form className="card" data-health-form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}>
        <div className="card-head">
          <div className="card-head-main">
            <Icon name="moon" size={18} />
            <div className="card-head-t">
              <div className="card-head-title">{t('Log sleep & biometrics')}</div>
              <div className="card-head-sub">{t('Leave sleep score or stage minutes empty to estimate from duration and quality.')}</div>
            </div>
          </div>
        </div>

        <div className="sleep-form-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
          <label className="sleep-form-field">
            <span>{t('Sleep score')} (0–100)</span>
            <input
              type="number"
              step="1"
              min="0"
              max="100"
              inputMode="numeric"
              className="field inp"
              style={fieldStyle}
              placeholder={sleep.score != null ? String(sleep.score) : '85'}
              data-health-input="sleepScore"
              value={sleepScore}
              onChange={e => setSleepScore(e.target.value)}
            />
          </label>

          <label className="sleep-form-field">
            <span>{t('Sleep (hours)')}</span>
            <input
              type="number"
              step="0.1"
              min="0"
              max="24"
              inputMode="decimal"
              className="field inp"
              style={fieldStyle}
              placeholder="7.5"
              data-health-input="sleepHours"
              value={sleepHours}
              onChange={e => setSleepHours(e.target.value)}
            />
          </label>

          <label className="sleep-form-field">
            <span>{t('Nightly HRV')} (ms)</span>
            <input
              type="number"
              step="1"
              min="5"
              max="300"
              inputMode="numeric"
              className="field inp"
              style={fieldStyle}
              placeholder="64"
              data-health-input="hrv"
              value={hrv}
              onChange={e => setHrv(e.target.value)}
            />
          </label>

          <label className="sleep-form-field">
            <span>{t('Resting HR')} (bpm)</span>
            <input
              type="number"
              step="1"
              min="25"
              max="220"
              inputMode="numeric"
              className="field inp"
              style={fieldStyle}
              placeholder="54"
              data-health-input="restingHr"
              value={restingHr}
              onChange={e => setRestingHr(e.target.value)}
            />
          </label>
        </div>

        <div className="sleep-form-field">
          <span>{t('Quick sleep duration')}</span>
          <div className="sleep-qual-chips" style={{ flexWrap: 'wrap' }}>
            {[6, 7, 7.5, 8].map(h => (
              <button
                key={h}
                type="button"
                className={'chip' + (Number(sleepHours) === h ? ' on' : '')}
                onClick={() => setSleepHours(String(h))}
              >
                {`${h}h`}
              </button>
            ))}
          </div>
        </div>

        <div className="sleep-form-qual">
          <span>{t('Sleep quality')}</span>
          <div className="sleep-qual-chips">
            {[1, 2, 3, 4, 5].map(n => (
              <button
                key={n}
                type="button"
                data-health-qual={n}
                className={'chip' + (sleepQuality === n ? ' on' : '')}
                onClick={() => setSleepQuality(sleepQuality === n ? 0 : n)}
              >
                {n}/5
              </button>
            ))}
          </div>
        </div>

        <div className="sleep-form-field">
          <span>{t('Sleep stages (min)')}</span>
          <div className="sleep-form-grid">
            <label className="sleep-form-field">
              <span>{t('Deep')}</span>
              <input
                type="number"
                step="1"
                min="0"
                max="720"
                inputMode="numeric"
                className="field inp"
                style={fieldStyle}
                placeholder="95"
                aria-label={t('Deep sleep (min)')}
                data-health-input="deepMin"
                value={deepMin}
                onChange={e => setDeepMin(e.target.value)}
              />
            </label>
            <label className="sleep-form-field">
              <span>{t('REM')}</span>
              <input
                type="number"
                step="1"
                min="0"
                max="720"
                inputMode="numeric"
                className="field inp"
                style={fieldStyle}
                placeholder="105"
                aria-label={t('REM sleep (min)')}
                data-health-input="remMin"
                value={remMin}
                onChange={e => setRemMin(e.target.value)}
              />
            </label>
            <label className="sleep-form-field">
              <span>{t('Light')}</span>
              <input
                type="number"
                step="1"
                min="0"
                max="960"
                inputMode="numeric"
                className="field inp"
                style={fieldStyle}
                placeholder="240"
                aria-label={t('Light sleep (min)')}
                data-health-input="lightMin"
                value={lightMin}
                onChange={e => setLightMin(e.target.value)}
              />
            </label>
          </div>
        </div>

        <div className="sleep-form-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
          <label className="sleep-form-field">
            <span>{t('Steps')}</span>
            <input
              type="number"
              step="100"
              min="0"
              max="200000"
              inputMode="numeric"
              className="field inp"
              style={fieldStyle}
              placeholder="8000"
              data-health-input="steps"
              value={steps}
              onChange={e => setSteps(e.target.value)}
            />
          </label>
          <label className="sleep-form-field">
            <span>{t('Active min')}</span>
            <input
              type="number"
              step="5"
              min="0"
              max="1440"
              inputMode="numeric"
              className="field inp"
              style={fieldStyle}
              placeholder="45"
              data-health-input="activeMin"
              value={activeMin}
              onChange={e => setActiveMin(e.target.value)}
            />
          </label>
        </div>

        <div className="sleep-form-qual">
          <span>{t('Energy')}</span>
          <div className="sleep-qual-chips">
            {[1, 2, 3, 4, 5].map(n => (
              <button
                key={n}
                type="button"
                data-health-energy={n}
                className={'chip' + (energy === n ? ' on' : '')}
                onClick={() => setEnergy(energy === n ? 0 : n)}
              >
                {n}/5
              </button>
            ))}
          </div>
        </div>

        <label className="sleep-form-field">
          <span>{t('Notes')}</span>
          <textarea
            className="field inp area"
            style={fieldStyle}
            placeholder={t('Sleep quality, soreness, wearable notes...')}
            data-health-input="notes"
            value={notes}
            onChange={e => setNotes(e.target.value)}
          />
        </label>

        <div className="sleep-form-actions" style={{ justifyContent: 'space-between' }}>
          <Button type="button" variant="ghost" size="sm" data-health-clear onClick={handleClearDay}>
            {t('Clear')}
          </Button>
          <Button type="submit" variant="primary" size="sm" data-health-save>
            {t('Save')}
          </Button>
        </div>
      </form>

      {/* Recent 7 days selector */}
      <section className="card" data-health-recent style={{ marginTop: 12, padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '12px 14px 6px', fontWeight: 600, fontSize: 'var(--fs-subhead)' }}>
          {t('Recent 7 days')}
        </div>
        {recentDays.map(({ iso, summary, raw }) => {
          const dur = formatSleepDuration(summary.sleep.minutes, lang)
          const parts = [
            dur,
            summary.hrv.value != null ? `${fmtNum(summary.hrv.value)} ms` : null,
            summary.restingHr.value != null ? `${fmtNum(summary.restingHr.value)} bpm` : null,
            raw?.steps != null ? `${fmtNum(raw.steps)} ${t('steps')}` : null,
          ].filter(Boolean)
          return (
            <button
              key={iso}
              type="button"
              className="lrow tap"
              data-health-recent-day={iso}
              style={{
                width: '100%',
                border: 0,
                background: iso === activeDate ? 'var(--surface-2)' : 'transparent',
                textAlign: 'start',
                cursor: 'pointer',
              }}
              onClick={() => setSelectedDate(iso)}
            >
              <div className="lrow-m">
                <div className="lrow-t">{relativeDayLabel(iso, todayKey)}</div>
                <div className="lrow-s tnum">{parts.length ? parts.join(' · ') : t('No biometrics logged')}</div>
              </div>
              <div className="lrow-v tnum">
                {summary.sleep.score != null ? `${fmtNum(summary.sleep.score)}/100` : '–'}
              </div>
              <Icon name="chevronRight" size={14} className="lrow-c" />
            </button>
          )
        })}
      </section>
    </div>
  )
}
