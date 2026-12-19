import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { todayISO, fmtNum } from '../lib/format.js'
import { t, dateLocale, getLang } from '../lib/i18n.js'
import { bwSheet, startFlow, starterPlanSheet } from '../sheets.jsx'
import { useConnectionTrouble } from '../components/SyncBanner.jsx'
import { useUI } from '../store/useUI.js'
import { isOn } from '../lib/modules.js'
import { MUSCLE_NAME } from '../lib/muscles.js'
import { suggestMealForTime } from '../lib/nutrition.js'
import {
  activityStreakSummary,
  biometricSummary,
  dailyNutritionSummary,
  formatSleepDuration,
  nextWorkoutSummary,
  weightTrendSummary,
} from '../lib/home-bento.js'
import {
  fetchOpenMeteo,
  loadAutoWeather,
  readCachedWeather,
  requestBrowserPosition,
  saveWeatherLocation,
  searchCities,
  weatherConditionMeta,
} from '../lib/weather.js'
import Icon from '../components/Icon.jsx'
import NutritionAiSheet from '../components/NutritionAiSheet.jsx'
import NutritionFoodSheet from '../components/NutritionFoodSheet.jsx'
import SleepDetailSheet from '../components/SleepDetailSheet.jsx'
import StepsDetailSheet from '../components/StepsDetailSheet.jsx'
import { Button } from '../components/ui.jsx'

function WeatherSheet({ weather, onSelectWeather, close }) {
  const lang = getLang()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const handleSearch = async e => {
    e.preventDefault()
    if (query.trim().length < 2) return
    setBusy(true)
    setErr('')
    try {
      const list = await searchCities(query, lang)
      setResults(list)
    } catch {
      setErr(t('Location unavailable'))
    } finally {
      setBusy(false)
    }
  }

  const pickCity = async item => {
    setBusy(true)
    setErr('')
    try {
      saveWeatherLocation({ lat: item.lat, lon: item.lon, city: item.name })
      const w = await fetchOpenMeteo(item.lat, item.lon, item.name)
      if (w) { onSelectWeather(w); close() }
    } catch {
      setErr(t('Location unavailable'))
    } finally {
      setBusy(false)
    }
  }

  const useGps = async () => {
    setBusy(true)
    setErr('')
    try {
      const pos = await requestBrowserPosition()
      if (!pos) {
        setErr(t('Location unavailable'))
        return
      }
      saveWeatherLocation(pos)
      const w = await fetchOpenMeteo(pos.lat, pos.lon, '')
      if (w) { onSelectWeather(w); close() }
    } finally {
      setBusy(false)
    }
  }

  const meta = weather ? weatherConditionMeta(weather.code, weather.isDay) : null

  return (
    <div className="bento-weather-sheet" data-weather-sheet>
      <div className="sleep-sheet-hd">
        <div>
          <div className="sleep-sheet-eyebrow">{t('Weather')}</div>
          <h3 className="sleep-sheet-title">
            {weather ? `${weather.tempC}°C · ${t(meta.label)}` : t('Tap for weather')}
          </h3>
        </div>
        <Button size="sm" variant="tinted" icon="location" onClick={useGps} disabled={busy}>
          {t('Use current location')}
        </Button>
      </div>

      <form className="bento-weather-search" onSubmit={handleSearch}>
        <input
          type="text"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder={t('Search city...')}
        />
        <Button type="submit" size="sm" variant="primary" disabled={busy || query.trim().length < 2}>
          {t('Search')}
        </Button>
      </form>

      {err && <div className="small muted">{err}</div>}

      {results.length > 0 && (
        <div className="bento-weather-results">
          {results.map((c, idx) => (
            <button
              key={`${c.lat}-${c.lon}-${idx}`}
              type="button"
              className="bento-weather-city-btn"
              onClick={() => pickCity(c)}
            >
              <span>{c.name}</span>
              <span className="muted small">
                {[c.admin1, c.country].filter(Boolean).join(', ')}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="sleep-sheet-foot">
        <Button variant="ghost" onClick={close}>{t('Close')}</Button>
      </div>
    </div>
  )
}

function formatElapsedSession(ago) {
  if (!ago) return t('No sessions yet')
  if (ago.hours < 1) return t('Just now')
  if (ago.hours < 48) return t('{0}h ago', ago.hours)
  return t('{0}d ago', ago.days)
}

export default function Home() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const trouble = useConnectionTrouble()
  const lang = getLang()
  const today = todayISO()
  const nowDate = new Date()
  const nowMs = nowDate.getTime()
  const [weather, setWeather] = useState(() => readCachedWeather(nowMs))

  useEffect(() => {
    let alive = true
    loadAutoWeather().then(w => {
      if (alive && w) setWeather(w)
    }).catch(() => {})
    return () => { alive = false }
  }, [])

  const workout = useMemo(() => nextWorkoutSummary(S, nowMs), [S, today])
  const streak = useMemo(() => activityStreakSummary(S, nowMs), [S, today])
  const nutrition = useMemo(() => dailyNutritionSummary(S, today), [S, today])
  const weight = useMemo(() => weightTrendSummary(S, nowMs), [S, today])
  const bio = useMemo(() => biometricSummary(S, today, nowMs), [S, today])

  const weekdayLabel = nowDate.toLocaleDateString(dateLocale(), { weekday: 'long' })
  const dateShortLabel = nowDate.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long' })
  const weatherMeta = weather ? weatherConditionMeta(weather.code, weather.isDay) : null

  const openWeatherSheet = () => {
    useUI.getState().openSheet(close => (
      <WeatherSheet weather={weather} onSelectWeather={setWeather} close={close} />
    ))
  }

  const statusLabelMap = {
    in_progress: t('In Progress'),
    editing: t('Editing'),
    done: t('Completed'),
    training: t('Training Day'),
    rest: t('Rest Day'),
    empty: t('No Plan'),
  }

  const handleStartWorkout = () => {
    if (S.active) {
      nav('/workout')
      return
    }
    if (workout.todayRoutineIds.length > 0 && workout.status !== 'done') {
      startFlow(workout.todayRoutineIds)
      return
    }
    nav('/workout')
  }

  const openAddFood = e => {
    if (e) e.stopPropagation()
    useUI.getState().openSheet(close => (
      <NutritionFoodSheet dateISO={today} initialMeal={suggestMealForTime()} close={close} />
    ))
  }

  const openSleepDetails = () => {
    useUI.getState().openSheet(close => (
      <SleepDetailSheet dateISO={today} close={close} />
    ))
  }

  const openStepsSheet = () => {
    useUI.getState().openSheet(close => (
      <StepsDetailSheet
        dateISO={today}
        onOpenNutrition={() => nav('/nutrition')}
        close={close}
      />
    ))
  }

  const openHealthAi = () => {
    useUI.getState().openSheet(close => (
      <NutritionAiSheet activeDate={today} close={close} />
    ))
  }

  const muscleNames = workout.muscleSlugs.map(slug => t(MUSCLE_NAME[slug] || slug))
  const ctaLabel = S.active
    ? t('Resume Workout')
    : workout.status === 'done'
      ? t('Choose a different workout')
      : t('Start Workout')

  const sleepDurText = formatSleepDuration(bio.sleep.minutes, lang)

  const rateText = weight.weeklyRate != null
    ? `${weight.weeklyRate > 0 ? '+' : weight.weeklyRate < 0 ? '–' : ''}${fmtNum(Math.abs(weight.weeklyRate))} ${weight.unit}/${t('wk')}`
    : null
  const showNutrition = isOn(S, 'nutrition')
  const showWeight = isOn(S, 'body') && S.showWeightCard !== false

  const sleepCardEl = (
    <button
      type="button"
      className="bento-card bento-sleep-card"
      data-bento-sleep
      onClick={openSleepDetails}
      aria-label={t('Sleep details')}
    >
      <div className="bento-card-hd">
        <span className="bento-card-lbl">{t('Sleep')}</span>
        <Icon name="chevronRight" size={14} className="bento-card-chev" />
      </div>

      <div className="bento-sleep-body">
        <div className="bento-sleep-score tnum">
          <span className="bento-sleep-val">
            {bio.sleep.score != null ? fmtNum(bio.sleep.score) : '–'}
          </span>
          <span className="bento-sleep-denom">/100</span>
        </div>
        <div className="bento-sleep-dur tnum">
          {sleepDurText || t('No sleep logged')}
        </div>
      </div>

      <div className="bento-sleep-stages" aria-hidden="true">
        {bio.sleep.stages ? (
          <>
            <span className="bento-seg deep" style={{ width: `${bio.sleep.stages.deepPct}%` }} />
            <span className="bento-seg rem" style={{ width: `${bio.sleep.stages.remPct}%` }} />
            <span className="bento-seg light" style={{ width: `${bio.sleep.stages.lightPct}%` }} />
          </>
        ) : (
          <span className="bento-seg empty" style={{ width: '100%' }} />
        )}
      </div>
    </button>
  )

  const weightCardEl = showWeight ? (
    <button
      type="button"
      className="bento-card bento-weight-card"
      data-bento-weight
      onClick={() => bwSheet()}
      aria-label={t('Log weight')}
    >
      <div className="bento-card-hd">
        <span className="bento-card-lbl">{t('Weight Trend')}</span>
        <Icon name="chevronRight" size={14} className="bento-card-chev" />
      </div>

      <div className="bento-weight-body">
        <div className="bento-weight-val tnum">
          {weight.latest ? (
            <>
              <span>{fmtNum(weight.latest.w)}</span>
              <span className="bento-weight-unit"> {weight.unit}</span>
            </>
          ) : (
            <span className="bento-weight-empty">– {weight.unit}</span>
          )}
        </div>

        <div className="bento-weight-meta tnum">
          {weight.avg7d != null ? (
            <span>{t('7d avg')} {fmtNum(weight.avg7d)} {weight.unit}</span>
          ) : (
            <span>{t('No weigh-ins')}</span>
          )}
          {rateText && (
            <span className={
              'bento-weight-rate' +
              (weight.weeklyRate < 0 ? ' down' : weight.weeklyRate > 0 ? ' up' : '')
            }>
              {rateText}
            </span>
          )}
        </div>
      </div>
    </button>
  ) : null

  return (
    <div className="bento-home" data-bento-home>
      {/* Top Header: App Name + Settings */}
      <header className="bento-top-hdr">
        <div className="bento-app-title">openGym</div>
        <button
          type="button"
          className="bento-gear-btn"
          data-tour="settings-gear"
          onClick={() => nav('/settings')}
          aria-label={trouble ? `${t('Settings')}, ${t('Connection problem')}` : t('Settings')}
        >
          <Icon name="gear" size={18} />
          {trouble && <span className="tab-dot" aria-hidden="true" />}
        </button>
      </header>

      {/* Single Day & Weather Card */}
      <button
        type="button"
        className="bento-card bento-day-weather-card"
        data-bento-day-weather
        onClick={openWeatherSheet}
      >
        <div className="bento-day-left">
          <div className="bento-day-weekday">{weekdayLabel}</div>
          <div className="bento-day-date">{dateShortLabel}</div>
        </div>
        <div className="bento-weather-right">
          <Icon name={weatherMeta ? weatherMeta.icon : 'cloudSun'} size={18} className="bento-weather-icn" />
          <div className="bento-weather-info">
            {weather ? (
              <>
                <span className="bento-weather-temp tnum">{weather.tempC}°C</span>
                <span className="bento-weather-desc">
                  {t(weatherMeta.label)}{weather.city ? ` · ${weather.city}` : ''}
                </span>
              </>
            ) : (
              <span className="bento-weather-desc">{t('Tap for weather')}</span>
            )}
          </div>
        </div>
      </button>

      {/* Row 1 — Asymmetric Hero Row (~66% + ~33%) */}
      <section className="bento-row bento-row-hero" aria-label={t('Today')}>
        <article className="bento-card bento-hero-workout" data-tour="today">
          <div className="bento-hero-top">
            <span className={`bento-status-badge status-${workout.status}`}>
              <span className="bento-status-dot" aria-hidden="true" />
              <span>{statusLabelMap[workout.status]}</span>
            </span>
            <span className="bento-elapsed tnum">
              {formatElapsedSession(workout.lastSessionAgo)}
            </span>
          </div>

          <div className="bento-hero-body">
            <h1 className="bento-hero-title">
              {workout.title || t('Freestyle Workout')}
            </h1>
            <div className="bento-hero-meta">
              {muscleNames.length > 0 && (
                <span className="bento-hero-muscles">
                  {muscleNames.slice(0, 3).join(' · ')}
                </span>
              )}
              {workout.targetRir && (
                <span className="bento-rir-tag tnum">{workout.targetRir}</span>
              )}
            </div>
            {workout.status === 'rest' && workout.nextWeekday && workout.title && (
              <div className="bento-hero-next">
                {t('Next session: {0}, {1}', t(workout.nextWeekday), workout.title)}
              </div>
            )}
          </div>

          <div className="bento-hero-actions">
            <button
              type="button"
              className="bento-cta-btn"
              onClick={handleStartWorkout}
            >
              <Icon name={S.active ? 'play' : 'dumbbell'} size={16} />
              <span>{ctaLabel}</span>
            </button>
            {!workout.hasRoutines && !S.active && (
              <button
                type="button"
                className="bento-secondary-link"
                onClick={() => starterPlanSheet()}
              >
                <Icon name="clipboard" size={14} />
                <span>{t('Load starter plan')}</span>
              </button>
            )}
          </div>
        </article>

        {/* Right (~33%): Streak Card */}
        <article className="bento-card bento-streak-card" data-bento-streak>
          <div className="bento-streak-num-row">
            <Icon name="flame" size={18} className="bento-streak-flame" />
            <span className="bento-streak-count tnum">{fmtNum(streak.streakDays)}</span>
          </div>
          <div className="bento-streak-sub">{t('day streak')}</div>
          <div className="bento-streak-dots" role="list" aria-label={t('Weekly activity')}>
            {streak.weekDots.map(dot => (
              <span
                key={dot.iso}
                role="listitem"
                title={dot.iso}
                className={
                  'bento-sdot' +
                  (dot.completed ? ' done' : '') +
                  (dot.isToday ? ' today' : '') +
                  (dot.isFuture ? ' future' : '')
                }
              />
            ))}
          </div>
        </article>
      </section>

      {/* Row 2 — Asymmetric Two-Column Middle Block (~58% + ~42%, flush top & bottom edges) */}
      {showNutrition ? (
        <section className="bento-row bento-row-mid">
          {/* Left Column (~58%): Calories & Macros Card */}
          <article
            className="bento-card bento-cal-card"
            data-bento-cal
            onClick={() => nav('/nutrition')}
          >
            <div className="bento-card-hd">
              <span className="bento-card-lbl">{t('Calories & Macros')}</span>
              <button
                type="button"
                className="bento-plus-btn"
                aria-label={t('Quick log food')}
                onClick={openAddFood}
              >
                <Icon name="plus" size={15} />
              </button>
            </div>

            <div className="bento-cal-hero">
              <div className="bento-cal-nums tnum">
                <span className="bento-cal-val">{fmtNum(nutrition.kcal)}</span>
                <span className="bento-cal-target"> / {fmtNum(nutrition.targetKcal)} kcal</span>
              </div>
              <div className="bento-cal-rem tnum">
                {nutrition.overKcal > 0
                  ? t('{0} kcal over', fmtNum(nutrition.overKcal))
                  : t('{0} kcal left', fmtNum(nutrition.remainingKcal))}
              </div>
              <div className="bento-bar-track">
                <div
                  className={'bento-bar-fill cal' + (nutrition.overKcal > 0 ? ' over' : '')}
                  style={{ width: `${nutrition.kcalPct}%` }}
                />
              </div>
            </div>

            <div className="bento-macros-list">
              <div className="bento-macro-row">
                <div className="bento-macro-top">
                  <span className="bento-macro-name">{t('Protein')}</span>
                  <span className="bento-macro-vals tnum">
                    {fmtNum(Math.round(nutrition.protein))}
                    <span className="bento-macro-tgt"> / {fmtNum(nutrition.targetProtein)}g</span>
                  </span>
                </div>
                <div className="bento-bar-track sm">
                  <div className="bento-bar-fill prot" style={{ width: `${nutrition.proteinPct}%` }} />
                </div>
              </div>

              <div className="bento-macro-row">
                <div className="bento-macro-top">
                  <span className="bento-macro-name">{t('Carbs')}</span>
                  <span className="bento-macro-vals tnum">
                    {fmtNum(Math.round(nutrition.carbs))}
                    <span className="bento-macro-tgt"> / {fmtNum(nutrition.targetCarbs)}g</span>
                  </span>
                </div>
                <div className="bento-bar-track sm">
                  <div className="bento-bar-fill carbs" style={{ width: `${nutrition.carbsPct}%` }} />
                </div>
              </div>

              <div className="bento-macro-row">
                <div className="bento-macro-top">
                  <span className="bento-macro-name">{t('Fat')}</span>
                  <span className="bento-macro-vals tnum">
                    {fmtNum(Math.round(nutrition.fat))}
                    <span className="bento-macro-tgt"> / {fmtNum(nutrition.targetFat)}g</span>
                  </span>
                </div>
                <div className="bento-bar-track sm">
                  <div className="bento-bar-fill fat" style={{ width: `${nutrition.fatPct}%` }} />
                </div>
              </div>
            </div>
          </article>

          {/* Right Column (~42%): Sleep + Weight Trend */}
          <div className="bento-mid-right">
            {sleepCardEl}
            {weightCardEl}
          </div>
        </section>
      ) : (
        <section className={'bento-row ' + (weightCardEl ? 'bento-row-mid-pair' : 'bento-row-single')}>
          {sleepCardEl}
          {weightCardEl}
        </section>
      )}

      {/* Row 3 — Full-Width Bottom Row: Daily Steps Card */}
      <section className="bento-row bento-row-bottom">
        <button
          type="button"
          className="bento-card bento-steps-card"
          data-bento-steps
          onClick={openStepsSheet}
          aria-label={t('Daily Steps')}
        >
          <div className="bento-steps-top">
            <div className="bento-steps-left">
              <span className="bento-steps-icon" aria-hidden="true">
                <Icon name="figureRun" size={18} />
              </span>
              <div className="bento-steps-nums tnum">
                <span className="bento-steps-val">
                  {bio.steps.count != null ? fmtNum(bio.steps.count) : '0'}
                </span>
                <span className="bento-steps-tgt"> / {fmtNum(bio.steps.target)}</span>
              </div>
            </div>

            <div className="bento-steps-right tnum">
              <span className="bento-steps-kcal">
                {bio.steps.neatKcal != null ? `+${fmtNum(bio.steps.neatKcal)} kcal` : '0 kcal'}
              </span>
              <span className="bento-steps-pct">{bio.steps.pctRaw}%</span>
            </div>
          </div>

          <div className="bento-bar-track sm">
            <div className="bento-bar-fill steps" style={{ width: `${bio.steps.pct}%` }} />
          </div>
        </button>
      </section>

      {/* Row 4 — Full-Width AI Health Analysis Card */}
      <section className="bento-row bento-row-ai">
        <button
          type="button"
          className="bento-card bento-ai-card"
          data-bento-ai
          onClick={openHealthAi}
        >
          <span className="bento-ai-icon" aria-hidden="true">
            <Icon name="sparkles" size={18} />
          </span>
          <div className="bento-ai-text">
            <div className="bento-ai-title">{t('AI Health Analysis')}</div>
            <div className="bento-ai-sub">{t('Analyze training, macros, sleep & recovery with AI')}</div>
          </div>
          <span className="bento-ai-cta">{t('Analyze')}</span>
          <Icon name="chevronRight" size={14} className="bento-card-chev" />
        </button>
      </section>
    </div>
  )
}
