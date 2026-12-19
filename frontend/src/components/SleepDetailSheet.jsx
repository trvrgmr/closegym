import { useState } from 'react'
import { useStore } from '../store/useStore.js'
import { fmtNum, todayISO } from '../lib/format.js'
import { getLang, t } from '../lib/i18n.js'
import { setDayWellness } from '../lib/nutrition.js'
import { biometricsOfDay, biometricSummary, formatSleepDuration } from '../lib/home-bento.js'
import { closeThenNav } from '../lib/nav.js'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'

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

export default function SleepDetailSheet({ dateISO = todayISO(), close }) {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const lang = getLang()
  const rawBio = biometricsOfDay(S, dateISO)
  const bio = biometricSummary(S, dateISO)
  const { sleep, hrv, restingHr } = bio

  const hasLogged = Boolean(
    rawBio && (
      rawBio.sleepHours != null ||
      rawBio.sleepScore != null ||
      rawBio.sleepQuality != null ||
      rawBio.hrv != null ||
      rawBio.restingHr != null ||
      rawBio.sleepDeepMin != null ||
      rawBio.sleepRemMin != null ||
      rawBio.sleepLightMin != null
    )
  )

  const [editing, setEditing] = useState(!hasLogged)
  const [hoursVal, setHoursVal] = useState(rawBio?.sleepHours != null ? String(rawBio.sleepHours) : '')
  const [scoreVal, setScoreVal] = useState(rawBio?.sleepScore != null ? String(rawBio.sleepScore) : '')
  const [qualVal, setQualVal] = useState(rawBio?.sleepQuality ?? 0)
  const [hrvVal, setHrvVal] = useState(rawBio?.hrv != null ? String(rawBio.hrv) : '')
  const [rhrVal, setRhrVal] = useState(rawBio?.restingHr != null ? String(rawBio.restingHr) : '')
  const [deepVal, setDeepVal] = useState(rawBio?.sleepDeepMin != null ? String(rawBio.sleepDeepMin) : '')
  const [remVal, setRemVal] = useState(rawBio?.sleepRemMin != null ? String(rawBio.sleepRemMin) : '')
  const [lightVal, setLightVal] = useState(rawBio?.sleepLightMin != null ? String(rawBio.sleepLightMin) : '')

  const toggleEditing = () => {
    if (!editing) {
      setHoursVal(rawBio?.sleepHours != null ? String(rawBio.sleepHours) : '')
      setScoreVal(rawBio?.sleepScore != null ? String(rawBio.sleepScore) : '')
      setQualVal(rawBio?.sleepQuality ?? 0)
      setHrvVal(rawBio?.hrv != null ? String(rawBio.hrv) : '')
      setRhrVal(rawBio?.restingHr != null ? String(rawBio.restingHr) : '')
      setDeepVal(rawBio?.sleepDeepMin != null ? String(rawBio.sleepDeepMin) : '')
      setRemVal(rawBio?.sleepRemMin != null ? String(rawBio.sleepRemMin) : '')
      setLightVal(rawBio?.sleepLightMin != null ? String(rawBio.sleepLightMin) : '')
    }
    setEditing(v => !v)
  }

  const durationText = formatSleepDuration(sleep.minutes, lang)
  const hrvMeta = formatBaselineDelta(hrv.delta, 'ms', hrv.avg7d, false)
  const rhrMeta = formatBaselineDelta(restingHr.delta, 'bpm', restingHr.avg7d, true)

  const saveBiometrics = e => {
    e.preventDefault()
    update(s => {
      setDayWellness(s, dateISO, {
        sleepHours: clampOptionalNum(hoursVal, 0.5, 24, 1),
        sleepScore: clampOptionalNum(scoreVal, 1, 100),
        sleepQuality: qualVal > 0 ? qualVal : 0,
        hrv: clampOptionalNum(hrvVal, 5, 300),
        restingHr: clampOptionalNum(rhrVal, 25, 220),
        sleepDeepMin: clampOptionalNum(deepVal, 1, 720),
        sleepRemMin: clampOptionalNum(remVal, 1, 720),
        sleepLightMin: clampOptionalNum(lightVal, 1, 960),
      })
    })
    setEditing(false)
  }

  return (
    <div className="sleep-sheet" data-sleep-detail-sheet>
      <div className="sleep-sheet-hd">
        <div>
          <div className="sleep-sheet-eyebrow">{t('Sleep & Nightly Biometrics')}</div>
          <h3 className="sleep-sheet-title">{t('Sleep breakdown')}</h3>
        </div>
        <button
          type="button"
          className="sleep-sheet-edit-btn"
          data-sleep-edit-toggle
          onClick={toggleEditing}
        >
          <Icon name={editing ? 'xmark' : 'pencil'} size={14} />
          <span>{editing ? t('Cancel') : (hasLogged ? t('Edit') : t('Log sleep & biometrics'))}</span>
        </button>
      </div>

      {/* Primary Sleep Score & Duration */}
      <div className="sleep-sheet-hero">
        <div className="sleep-sheet-score-block">
          <span className="sleep-sheet-score-val tnum">
            {sleep.score != null ? fmtNum(sleep.score) : '–'}
          </span>
          <span className="sleep-sheet-score-unit tnum">/100</span>
        </div>
        <div className="sleep-sheet-hero-meta">
          <div className="sleep-sheet-dur tnum">
            {durationText || t('No sleep logged')}
          </div>
          <div className="sleep-sheet-qual">
            {sleep.quality != null
              ? t('Sleep quality {0}/5', sleep.quality)
              : t('Log sleep or sync wearable')}
          </div>
        </div>
      </div>

      {/* Sleep Stages */}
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

      {/* Nightly HRV & Resting Heart Rate vs 7-day rolling baseline */}
      <div className="sleep-bio-grid">
        <div className="sleep-bio-card" data-bio-metric="hrv">
          <div className="sleep-bio-label">{t('Nightly HRV')}</div>
          <div className="sleep-bio-value tnum">
            {hrv.value != null ? (
              <>
                {fmtNum(hrv.value)} <span className="sleep-bio-unit">ms</span>
              </>
            ) : (
              <span className="sleep-bio-empty-val">– ms</span>
            )}
          </div>
          <div className={`sleep-bio-delta ${hrvMeta.tone} tnum`}>{hrvMeta.text}</div>
          {hrvMeta.baselineText && (
            <div className="sleep-bio-base tnum">{hrvMeta.baselineText}</div>
          )}
        </div>

        <div className="sleep-bio-card" data-bio-metric="rhr">
          <div className="sleep-bio-label">{t('Resting HR')}</div>
          <div className="sleep-bio-value tnum">
            {restingHr.value != null ? (
              <>
                {fmtNum(restingHr.value)} <span className="sleep-bio-unit">bpm</span>
              </>
            ) : (
              <span className="sleep-bio-empty-val">– bpm</span>
            )}
          </div>
          <div className={`sleep-bio-delta ${rhrMeta.tone} tnum`}>{rhrMeta.text}</div>
          {rhrMeta.baselineText && (
            <div className="sleep-bio-base tnum">{rhrMeta.baselineText}</div>
          )}
        </div>
      </div>

      {editing && (
        <form className="sleep-sheet-form" data-sleep-edit-form onSubmit={saveBiometrics}>
          <div className="sleep-form-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            <label className="sleep-form-field">
              <span>{t('Sleep (hours)')}</span>
              <input
                type="number"
                step="0.1"
                min="0"
                max="24"
                inputMode="decimal"
                placeholder="7.5"
                data-sleep-input="sleepHours"
                value={hoursVal}
                onChange={e => setHoursVal(e.target.value)}
              />
            </label>
            <label className="sleep-form-field">
              <span>{t('Sleep score')} (0–100)</span>
              <input
                type="number"
                step="1"
                min="0"
                max="100"
                inputMode="numeric"
                placeholder={sleep.score != null ? String(sleep.score) : '85'}
                data-sleep-input="sleepScore"
                value={scoreVal}
                onChange={e => setScoreVal(e.target.value)}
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
                placeholder="64"
                data-sleep-input="hrv"
                value={hrvVal}
                onChange={e => setHrvVal(e.target.value)}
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
                placeholder="54"
                data-sleep-input="restingHr"
                value={rhrVal}
                onChange={e => setRhrVal(e.target.value)}
              />
            </label>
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
                  placeholder="95"
                  aria-label={t('Deep sleep (min)')}
                  data-sleep-input="sleepDeepMin"
                  value={deepVal}
                  onChange={e => setDeepVal(e.target.value)}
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
                  placeholder="105"
                  aria-label={t('REM sleep (min)')}
                  data-sleep-input="sleepRemMin"
                  value={remVal}
                  onChange={e => setRemVal(e.target.value)}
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
                  placeholder="240"
                  aria-label={t('Light sleep (min)')}
                  data-sleep-input="sleepLightMin"
                  value={lightVal}
                  onChange={e => setLightVal(e.target.value)}
                />
              </label>
            </div>
          </div>

          <div className="sleep-form-qual">
            <span>{t('Sleep quality')}</span>
            <div className="sleep-qual-chips">
              {[1, 2, 3, 4, 5].map(n => (
                <button
                  key={n}
                  type="button"
                  data-sleep-qual={n}
                  className={'chip' + (qualVal === n ? ' on' : '')}
                  onClick={() => setQualVal(qualVal === n ? 0 : n)}
                >
                  {n}/5
                </button>
              ))}
            </div>
          </div>
          <div className="sleep-form-actions">
            <Button type="submit" variant="primary" size="sm" data-sleep-save>{t('Save')}</Button>
          </div>
        </form>
      )}

      <div className="sleep-sheet-foot" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Button
          type="button"
          variant="tinted"
          size="sm"
          icon="heart"
          data-sleep-open-health
          onClick={() => closeThenNav(close, '/health')}
        >
          {t('Open Sleep & Activity')}
        </Button>
        <Button type="button" variant="ghost" onClick={close}>{t('Close')}</Button>
      </div>
    </div>
  )
}
