import { useState } from 'react'
import { useStore } from '../store/useStore.js'
import { fmtNum, todayISO } from '../lib/format.js'
import { dateLocale, t } from '../lib/i18n.js'
import { setDayWellness } from '../lib/nutrition.js'
import { biometricSummary, weeklyStepsSummary } from '../lib/home-bento.js'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'

function formatWeekRange(startISO, endISO) {
  const s = new Date(startISO + 'T12:00:00')
  const e = new Date(endISO + 'T12:00:00')
  const loc = dateLocale()
  const sDay = s.getDate()
  const eDay = e.getDate()
  const sMon = s.toLocaleDateString(loc, { month: 'short' })
  const eMon = e.toLocaleDateString(loc, { month: 'short' })
  return sMon === eMon ? `${sDay} – ${eDay} ${eMon}` : `${sDay} ${sMon} – ${eDay} ${eMon}`
}

function compactSteps(n) {
  if (!(n > 0)) return '·'
  if (n >= 1000) return `${(Math.round(n / 100) / 10).toFixed(1).replace(/\.0$/, '')}k`
  return String(n)
}

export default function StepsDetailSheet({ dateISO = todayISO(), onOpenNutrition, close }) {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const [weekOffset, setWeekOffset] = useState(0)
  const [editing, setEditing] = useState(false)

  const todayBio = biometricSummary(S, dateISO)
  const [stepsVal, setStepsVal] = useState(
    todayBio.steps.count != null ? String(todayBio.steps.count) : ''
  )

  const wk = weeklyStepsSummary(S, weekOffset)
  const scaleMax = Math.max(wk.target * 1.15, ...wk.days.map(d => d.steps || 0), 1)
  const targetLinePct = Math.min(100, Math.round((wk.target / scaleMax) * 1000) / 10)
  const weekLabel = weekOffset === 0 ? t('This week') : formatWeekRange(wk.startDate, wk.endDate)

  const deltaTone = wk.deltaFromPrev == null || wk.deltaFromPrev === 0
    ? 'neutral'
    : wk.deltaFromPrev > 0
      ? 'good'
      : 'warn'

  const saveTodaySteps = e => {
    e.preventDefault()
    update(s => {
      setDayWellness(s, dateISO, { steps: stepsVal === '' ? 0 : Number(stepsVal) })
    })
    setEditing(false)
  }

  return (
    <div className="steps-sheet" data-steps-detail-sheet>
      <div className="sleep-sheet-hd">
        <div>
          <div className="sleep-sheet-eyebrow">{t('Daily Steps')}</div>
          <h3 className="sleep-sheet-title">{t('Weekly Steps')}</h3>
        </div>
        <div className="steps-sheet-actions">
          <button
            type="button"
            className="sleep-sheet-edit-btn"
            data-steps-edit-toggle
            onClick={() => setEditing(v => !v)}
          >
            <Icon name={editing ? 'xmark' : 'pencil'} size={13} />
            <span>{editing ? t('Cancel') : t('Edit')}</span>
          </button>
          {onOpenNutrition && (
            <button
              type="button"
              className="sleep-sheet-edit-btn"
              onClick={() => { close(); onOpenNutrition() }}
            >
              <span>{t('Open nutrition')}</span>
              <Icon name="chevronRight" size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Week Navigation */}
      <div className="steps-week-nav">
        <button
          type="button"
          className="steps-week-btn"
          data-steps-prev-week
          aria-label={t('Previous week')}
          onClick={() => setWeekOffset(w => w - 1)}
        >
          <Icon name="chevronLeft" size={16} />
        </button>
        <div className="steps-week-lbl" data-steps-week-label>{weekLabel}</div>
        <button
          type="button"
          className="steps-week-btn"
          data-steps-next-week
          aria-label={t('Next week')}
          disabled={weekOffset >= 0}
          onClick={() => setWeekOffset(w => Math.min(0, w + 1))}
        >
          <Icon name="chevronRight" size={16} />
        </button>
      </div>

      {/* Hero Weekly Average */}
      <div className="steps-sheet-hero">
        <div className="steps-hero-left">
          <div className="steps-hero-lbl">{t('Weekly average')}</div>
          <div className="steps-hero-val tnum">
            {wk.avgSteps != null ? (
              <>
                {fmtNum(wk.avgSteps)} <span className="steps-hero-unit">{t('steps/day')}</span>
              </>
            ) : (
              <span className="sleep-bio-empty-val">– {t('steps/day')}</span>
            )}
          </div>
          <div className={`steps-hero-delta ${deltaTone} tnum`}>
            {wk.deltaFromPrev != null
              ? `${wk.deltaFromPrev > 0 ? '+' : wk.deltaFromPrev < 0 ? '−' : '±'}${fmtNum(Math.abs(wk.deltaFromPrev))} ${t('vs prev week')}`
              : t('{0}/7 days logged', wk.loggedDays)}
          </div>
        </div>
        <div className="steps-hero-right tnum">
          <div>{t('Target: {0}', fmtNum(wk.target))}</div>
          <div>{t('{0}/7 days logged', wk.loggedDays)}</div>
          <div>{t('Total: {0} steps', fmtNum(wk.totalSteps))}</div>
        </div>
      </div>

      {/* 7-Day Bar Chart */}
      <div className="steps-chart-card">
        {wk.loggedDays === 0 && (
          <div className="steps-chart-empty">{t('No steps logged this week')}</div>
        )}
        <div className="steps-bars-grid" role="list" aria-label={t('Weekly Steps')}>
          {wk.days.map(d => {
            const fillPct = d.steps > 0
              ? Math.min(100, Math.max(6, Math.round((d.steps / scaleMax) * 1000) / 10))
              : 0
            return (
              <div
                key={d.iso}
                role="listitem"
                data-steps-day={d.iso}
                className={
                  'steps-bday' +
                  (d.isToday ? ' today' : '') +
                  (d.hitTarget ? ' hit' : '') +
                  (d.isFuture ? ' future' : '')
                }
              >
                <span className="steps-bval tnum">{compactSteps(d.steps)}</span>
                <span className="steps-btrack" aria-hidden="true">
                  {targetLinePct > 0 && (
                    <span className="steps-bgoal" style={{ bottom: `${targetLinePct}%` }} />
                  )}
                  {fillPct > 0 && (
                    <span className="steps-bfill" style={{ height: `${fillPct}%` }} />
                  )}
                </span>
                <span className="steps-bdow">{t(d.dayLabel)}</span>
                <span className="steps-bnum tnum">{d.dayNum}</span>
              </div>
            )
          })}
        </div>
      </div>

      {/* Optional Today Steps Quick Edit */}
      {editing && (
        <form className="sleep-sheet-form" onSubmit={saveTodaySteps}>
          <div className="bento-steps-sheet-row">
            <input
              type="number"
              min="0"
              max="200000"
              step="100"
              inputMode="numeric"
              placeholder={String(wk.target || 10000)}
              value={stepsVal}
              onChange={e => setStepsVal(e.target.value)}
            />
            <div className="bento-steps-quick-chips">
              {[1000, 2500, 5000].map(inc => (
                <button
                  key={inc}
                  type="button"
                  className="chip"
                  onClick={() => setStepsVal(String((Number(stepsVal) || 0) + inc))}
                >
                  +{fmtNum(inc)}
                </button>
              ))}
            </div>
          </div>
          <div className="sleep-form-actions">
            <Button type="submit" variant="primary" size="sm">{t('Save')}</Button>
          </div>
        </form>
      )}

      <div className="sleep-sheet-foot">
        <Button variant="ghost" onClick={close}>{t('Close')}</Button>
      </div>
    </div>
  )
}
