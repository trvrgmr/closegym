import { useRef, useState } from 'react'
import { DAYS, fmtDate, fmtNum, todayISO } from '../lib/format.js'
import { t, dateLocale } from '../lib/i18n.js'
import {
  MEAL_TYPES,
  addWater,
  copyDayEntries,
  copyMealEntries,
  dayTotals,
  entryTotalGrams,
  formatEntryServing,
  hasLoggedMeals,
  loggedDatesOf,
  mealTotals,
  nutritionDay,
  nutritionGoalsOf,
  nutritionHistoryWindow,
  removeMealEntry,
  setDayWellness,
  shiftISO,
  upsertMealTemplate,
  waterOfDay,
  wellnessOfDay,
} from '../lib/nutrition.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import Icon from '../components/Icon.jsx'
import CardHead from '../components/CardHead.jsx'
import DateField from '../components/DateField.jsx'
import SwipeRow from '../components/SwipeRow.jsx'
import NutritionAiSheet from '../components/NutritionAiSheet.jsx'
import NutritionFoodSheet, { deleteMealEntryWithUndo } from '../components/NutritionFoodSheet.jsx'
import NutritionCustomFoodsSheet from '../components/NutritionCustomFoodsSheet.jsx'
import NutritionGoalsSheet from '../components/NutritionGoalsSheet.jsx'
import NutritionHistorySheet from '../components/NutritionHistorySheet.jsx'
import { Button } from '../components/ui.jsx'

const pctWidth = (val, goal) => {
  if (!(goal > 0)) return '0%'
  return (Math.max(0, Math.min(1, val / goal)) * 100).toFixed(1).replace(/\.0$/, '') + '%'
}

const RING_R = 46
const RING_C = 2 * Math.PI * RING_R
const WATER_TARGET_ML = 2500

function entrySubLine(it) {
  const macroLine = t('P {0}g · C {1}g · F {2}g', fmtNum(it.protein), fmtNum(it.carbs), fmtNum(it.fat))
  const g = entryTotalGrams(it)
  if (g != null && g > 0) return `${fmtNum(g)} g · ${macroLine}`
  const cleanServing = formatEntryServing(it)
  if (cleanServing) return `${cleanServing} · ${macroLine}`
  return macroLine
}

function relativeDayWord(iso, todayKey) {
  if (iso === todayKey) return t('Today')
  if (iso === shiftISO(todayKey, -1)) return t('Yesterday')
  if (iso === shiftISO(todayKey, 1)) return t('Tomorrow')
  return null
}

function CopyFromDateSheet({ S, targetDate, onCopyDate, close }) {
  const dates = loggedDatesOf(S).filter(d => d !== targetDate).slice(0, 30)
  return (
    <div className="nutr-sheet" data-copy-date-sheet>
      <div className="nutr-sheet-top">
        <h3>{t('Copy from date')}</h3>
        <button type="button" className="iconbtn" onClick={close} aria-label={t('Close')}>
          <Icon name="xmark" />
        </button>
      </div>
      {dates.length === 0 ? (
        <div className="nutr-sheet-empty">
          <div className="muted small">{t('No other logged days yet')}</div>
        </div>
      ) : (
        <div className="nutr-food-list">
          {dates.map(d => {
            const tot = dayTotals(nutritionDay(S, d))
            return (
              <button
                key={d}
                type="button"
                className="nutr-hist-item"
                data-copy-source-date={d}
                onClick={() => {
                  onCopyDate(d)
                  close?.()
                }}
              >
                <div className="nutr-hist-item-hd">
                  <span className="nutr-hist-item-date">{fmtDate(d, true)}</span>
                  <span className="nutr-hist-item-cals">{t('{0} kcal', fmtNum(tot.kcal))}</span>
                </div>
                <div className="nutr-hist-item-sub">
                  <span>{t('P {0}g · C {1}g · F {2}g', fmtNum(tot.protein), fmtNum(tot.carbs), fmtNum(tot.fat))}</span>
                </div>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function Nutrition() {
  const S = useStore(s => s.S)
  const todayKey = todayISO()
  const [selectedDate, setSelectedDate] = useState(todayKey)
  const touchStartRef = useRef(null)

  const activeDate = selectedDate || todayKey
  const activeDateObj = new Date(activeDate + 'T12:00:00')
  const relWord = relativeDayWord(activeDate, todayKey)
  const withYear = activeDate.slice(0, 4) !== todayKey.slice(0, 4)
  const formattedSubDate = activeDateObj.toLocaleDateString(dateLocale(), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(withYear ? { year: 'numeric' } : {}),
  })

  const goals = nutritionGoalsOf(S)
  const day = nutritionDay(S, activeDate)
  const totals = dayTotals(day)
  const waterMl = waterOfDay(S, activeDate)
  const wellness = wellnessOfDay(S, activeDate)
  const [wellnessOpen, setWellnessOpen] = useState(false)

  const prevDate = shiftISO(activeDate, -1)
  const prevDay = nutritionDay(S, prevDate)
  const prevTotals = dayTotals(prevDay)
  const prevIsYesterday = activeDate === todayKey
  const yesterdayKey = shiftISO(todayKey, -1)
  const yesterdayDay = nutritionDay(S, yesterdayKey)
  const yesterdayTotals = dayTotals(yesterdayDay)
  const canCopyYesterday = hasLoggedMeals(yesterdayDay) && activeDate !== yesterdayKey

  const diff = goals.kcal - totals.kcal
  const isOver = diff < 0
  const remaining = Math.max(0, diff)
  const overKcal = isOver ? Math.abs(diff) : 0
  const calRatio = goals.kcal > 0 ? Math.max(0, Math.min(1, totals.kcal / goals.kcal)) : 0
  const dashOffset = RING_C * (1 - calRatio)

  // Keep the 7-day strip anchored on today when browsing the last 7 days so columns stay put;
  // shift the window when inspecting older history or future dates.
  const minRecent = shiftISO(todayKey, -6)
  const histEnd = activeDate < minRecent || activeDate > todayKey ? activeDate : todayKey
  const historyDays = nutritionHistoryWindow(S, histEnd, 7)
  const loggedHist = historyDays.filter(d => d.logged)
  const avgKcal = loggedHist.length > 0
    ? Math.round(loggedHist.reduce((sum, d) => sum + d.kcal, 0) / loggedHist.length)
    : 0
  const histScaleMax = Math.max(goals.kcal * 1.15, ...historyDays.map(d => d.kcal), 1)
  const goalLinePct = goals.kcal > 0
    ? Math.min(100, Math.round((goals.kcal / histScaleMax) * 1000) / 10)
    : 0

  const macros = [
    { key: 'protein', label: t('Protein'), val: totals.protein, goal: goals.protein },
    { key: 'carbs', label: t('Carbs'), val: totals.carbs, goal: goals.carbs },
    { key: 'fat', label: t('Fat'), val: totals.fat, goal: goals.fat },
  ]

  const meals = [
    { key: 'breakfast', label: t('Breakfast'), icon: 'sunrise', tint: 'var(--orange)', items: day.meals.breakfast },
    { key: 'lunch', label: t('Lunch'), icon: 'sun', tint: 'var(--blue)', items: day.meals.lunch },
    { key: 'dinner', label: t('Dinner'), icon: 'moon', tint: 'var(--indigo)', items: day.meals.dinner },
    { key: 'snacks', label: t('Snacks'), icon: 'nutrition', tint: 'var(--green)', items: day.meals.snacks },
  ]

  const openAddFood = mealKey => {
    useUI.getState().openSheet(close => (
      <NutritionFoodSheet dateISO={activeDate} initialMeal={mealKey} close={close} />
    ))
  }

  const openEditEntry = (mealKey, entry) => {
    useUI.getState().openSheet(close => (
      <NutritionFoodSheet dateISO={activeDate} initialMeal={mealKey} entry={entry} close={close} />
    ))
  }

  const openCustomFoods = () => {
    useUI.getState().openSheet(close => <NutritionCustomFoodsSheet close={close} />)
  }

  const openHistory = () => {
    useUI.getState().openSheet(close => (
      <NutritionHistorySheet close={close} onSelectDate={setSelectedDate} />
    ))
  }

  const openGoals = () => {
    useUI.getState().openSheet(close => <NutritionGoalsSheet close={close} />)
  }

  const openAiHealth = () => {
    useUI.getState().openSheet(close => <NutritionAiSheet activeDate={activeDate} close={close} />)
  }

  const handleCopyMeal = (mealKey, fromISO = prevDate) => {
    const targetDate = activeDate
    const isFromYesterday = fromISO === yesterdayKey
    let added = []
    useStore.getState().update(s => {
      added = copyMealEntries(s, fromISO, targetDate, mealKey)
    })
    if (!added.length) return
    const ids = added.map(e => e.id)
    useUI.getState().toast(isFromYesterday ? t('Copied from yesterday') : t('Copied from previous day'), {
      action: t('Undo'),
      onAction: () => {
        useStore.getState().update(s => {
          for (const id of ids) removeMealEntry(s, targetDate, mealKey, id)
        })
      },
    })
  }

  const copyFromSpecificDate = (fromISO, labelText = null) => {
    const targetDate = activeDate
    let copied = { count: 0, entriesByMeal: {} }
    useStore.getState().update(s => {
      copied = copyDayEntries(s, fromISO, targetDate)
    })
    if (!copied.count) return
    useUI.getState().toast(labelText || t('Copied from {0}', fmtDate(fromISO, true)), {
      action: t('Undo'),
      onAction: () => {
        useStore.getState().update(s => {
          for (const m of MEAL_TYPES) {
            for (const item of copied.entriesByMeal[m] || []) {
              removeMealEntry(s, targetDate, m, item.id)
            }
          }
        })
      },
    })
  }

  const handleCopyDay = () => {
    copyFromSpecificDate(prevDate, prevIsYesterday ? t('Copied from yesterday') : t('Copied from previous day'))
  }

  const handleCopyYesterday = () => {
    if (!canCopyYesterday) return
    copyFromSpecificDate(yesterdayKey, t('Copied from yesterday'))
  }

  const openCopyDatePicker = () => {
    useUI.getState().openSheet(close => (
      <CopyFromDateSheet
        S={S}
        targetDate={activeDate}
        onCopyDate={d => copyFromSpecificDate(d)}
        close={close}
      />
    ))
  }

  const handleSaveTemplate = (mealObj, mealKcal) => {
    if (!mealObj.items.length) return
    useStore.getState().update(s => {
      upsertMealTemplate(s, {
        name: `${mealObj.label} (${fmtNum(mealKcal)} kcal)`,
        items: mealObj.items,
      })
    })
    useUI.getState().toast(t('Saved as template'))
  }

  const adjustWater = delta => {
    useStore.getState().update(s => {
      addWater(s, activeDate, delta)
    })
  }

  const updateWellness = patch => {
    useStore.getState().update(s => {
      setDayWellness(s, activeDate, patch)
    })
  }

  const onSummaryTouchStart = e => {
    const touch = e.touches?.[0]
    if (!touch) return
    touchStartRef.current = { x: touch.clientX, y: touch.clientY }
  }

  const onSummaryTouchEnd = e => {
    const start = touchStartRef.current
    const touch = e.changedTouches?.[0]
    touchStartRef.current = null
    if (!start || !touch) return
    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      setSelectedDate(d => shiftISO(d || todayKey, dx < 0 ? 1 : -1))
    }
  }

  const showCopyDay = !hasLoggedMeals(day) && hasLoggedMeals(prevDay)
  const otherLoggedDates = loggedDatesOf(S).filter(d => d !== activeDate)

  return (
    <div className="narrow">
      <div className="hdr">
        <div>
          <h1>{t('Nutrition')}</h1>
          <div className="sub">{relWord ? `${relWord} · ${formattedSubDate}` : formattedSubDate}</div>
        </div>
        <div className="hdr-actions">
          <Button size="sm" variant="tinted" type="button" onClick={openAiHealth} aria-label={t('AI Health Analysis')} data-open-ai>
            <Icon name="sparkles" />
            <span>{t('AI')}</span>
          </Button>
          <Button size="sm" variant="tinted" type="button" onClick={openCustomFoods} aria-label={t('My foods')}>
            <Icon name="utensils" />
            <span>{t('My foods')}</span>
          </Button>
          <Button size="sm" variant="tinted" type="button" onClick={openGoals} aria-label={t('Daily goal')}>
            <Icon name="target" />
            <span>{t('Goal')}</span>
          </Button>
        </div>
      </div>

      <div className="nutr-datebar">
        <button
          type="button"
          className="iconbtn"
          aria-label={t('Previous day')}
          onClick={() => setSelectedDate(d => shiftISO(d || todayKey, -1))}
        >
          <Icon name="chevronLeft" />
        </button>
        <div className="nutr-datebar-mid">
          <DateField
            value={activeDate}
            onChange={setSelectedDate}
            label={t('Date')}
            className="nutr-datef"
          />
          {activeDate !== todayKey && (
            <Button
              size="xs"
              variant="tinted"
              type="button"
              className="nutr-today-btn"
              onClick={() => setSelectedDate(todayKey)}
            >
              {t('Today')}
            </Button>
          )}
        </div>
        <button
          type="button"
          className="iconbtn"
          aria-label={t('Next day')}
          onClick={() => setSelectedDate(d => shiftISO(d || todayKey, 1))}
        >
          <Icon name="chevronRight" />
        </button>
      </div>

      {canCopyYesterday && (
        <div className="row gap-2" style={{ justifyContent: 'center', marginBottom: 12 }}>
          <button
            type="button"
            className="nutr-copy-btn"
            data-copy-yesterday
            onClick={handleCopyYesterday}
          >
            <Icon name="copy" />
            <span>{t('Copy yesterday')}</span>
            <span className="muted">· {t('{0} kcal', fmtNum(yesterdayTotals.kcal))}</span>
          </button>
        </div>
      )}

      <div
        className="card nutr-summary"
        onTouchStart={onSummaryTouchStart}
        onTouchEnd={onSummaryTouchEnd}
      >
        <div
          className="nutr-cal-top"
          role="button"
          tabIndex={0}
          onClick={openHistory}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              openHistory()
            }
          }}
          aria-label={t('View 7-day history')}
        >
          <div className="nutr-ring-box" role="img" aria-label={t('{0} of {1} kcal', fmtNum(totals.kcal), fmtNum(goals.kcal))}>
            <svg className="nutr-ring-svg" viewBox="0 0 112 112" aria-hidden="true">
              <circle className="nutr-ring-track" cx="56" cy="56" r={RING_R} />
              <circle
                className={'nutr-ring-arc' + (isOver ? ' over' : '')}
                cx="56"
                cy="56"
                r={RING_R}
                strokeDasharray={RING_C.toFixed(2)}
                strokeDashoffset={dashOffset.toFixed(2)}
              />
            </svg>
            <div className="nutr-ring-inner" aria-hidden="true">
              <span className={'nutr-ring-num' + (isOver ? ' over' : '')}>
                {isOver ? `+${fmtNum(overKcal)}` : fmtNum(remaining)}
              </span>
              <span className="nutr-ring-lbl">{isOver ? t('kcal over') : t('kcal left')}</span>
            </div>
          </div>

          <div className="nutr-cal-stats">
            <div className="nutr-stat">
              <span className="nutr-stat-l">{t('Eaten')}</span>
              <span className="nutr-stat-v">{t('{0} kcal', fmtNum(totals.kcal))}</span>
            </div>
            <button
              type="button"
              className="nutr-stat tap"
              onClick={e => {
                e.stopPropagation()
                openGoals()
              }}
            >
              <span className="nutr-stat-l">{t('Daily goal')}</span>
              <span className="nutr-stat-v nutr-goal-link">
                <span>{t('{0} kcal', fmtNum(goals.kcal))}</span>
                <Icon name="pencil" />
              </span>
            </button>
            <div className="nutr-stat">
              <span className="nutr-stat-l">{isOver ? t('Over target') : t('Remaining')}</span>
              <span className={'nutr-stat-v ' + (isOver ? 'over' : 'acc')}>
                {isOver ? `+${t('{0} kcal', fmtNum(overKcal))}` : t('{0} kcal', fmtNum(remaining))}
              </span>
            </div>
          </div>
        </div>

        <div className="nutr-macros">
          {macros.map(m => {
            const mOver = m.goal > 0 && m.val > m.goal
            const mDiff = Math.round(Math.abs(m.goal - m.val) * 10) / 10
            return (
              <div key={m.key} className="nutr-macro" role="group" aria-label={m.label}>
                <div className="nutr-macro-hd">
                  <span className="nutr-macro-n">
                    <span className={'nutr-mdot ' + m.key} aria-hidden="true" />
                    <span>{m.label}</span>
                  </span>
                  <span className="nutr-macro-v">
                    <b>{fmtNum(m.val)}</b> / {t('{0} g', fmtNum(m.goal))}
                    <span className={'nutr-macro-rem' + (mOver ? ' over' : '')}>
                      {mOver ? ` (+${fmtNum(mDiff)}g)` : ` · ${t('{0}g left', fmtNum(mDiff))}`}
                    </span>
                  </span>
                </div>
                <div className="nutr-mbar-t" aria-hidden="true">
                  <div
                    className={'nutr-mbar-f ' + m.key + (mOver ? ' over' : '')}
                    style={{ width: pctWidth(m.val, m.goal) }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <div className="card nutr-water-card" data-water-card>
        <div className="nutr-water-hd">
          <div className="nutr-water-title">
            <span className="nutr-water-dot" aria-hidden="true" />
            <span>{t('Water')}</span>
            <span className="nutr-water-val">
              {fmtNum(waterMl)} ml <span className="muted">/ {(WATER_TARGET_ML / 1000).toFixed(1)} L</span>
            </span>
          </div>
          <div className="nutr-water-btns">
            <button
              type="button"
              className="nutr-chip"
              aria-label={t('Remove 250 ml water')}
              disabled={waterMl <= 0}
              onClick={() => adjustWater(-250)}
            >
              −250
            </button>
            <button
              type="button"
              className="nutr-chip on"
              aria-label={t('Add 250 ml water')}
              onClick={() => adjustWater(250)}
            >
              +250 ml
            </button>
            <button
              type="button"
              className="nutr-chip"
              aria-label={t('Add 500 ml water')}
              onClick={() => adjustWater(500)}
            >
              +500 ml
            </button>
          </div>
        </div>
        <div className="nutr-mbar-t" aria-hidden="true">
          <div className="nutr-water-fill" style={{ width: pctWidth(waterMl, WATER_TARGET_ML) }} />
        </div>
      </div>

      <div className="card nutr-wellness-card" data-wellness-card>
        <div className="nutr-wellness-hd">
          <div className="nutr-wellness-title">
            <Icon name="heart" size={16} />
            <span>{t('Sleep & Activity')}</span>
          </div>
          <button
            type="button"
            className="nutr-chip"
            data-wellness-toggle
            onClick={() => setWellnessOpen(v => !v)}
          >
            <Icon name={wellnessOpen ? 'check' : 'pencil'} size={13} />
            <span>{wellnessOpen ? t('Done') : t('Edit')}</span>
          </button>
        </div>

        <div className="nutr-wellness-pills">
          <span className={'nutr-wellness-pill' + (wellness.sleepHours != null ? ' on' : '')}>
            <Icon name="moon" size={13} />
            <span>{wellness.sleepHours != null ? `${fmtNum(wellness.sleepHours)} ${t('h sleep')}` : t('No sleep')}</span>
          </span>
          <span className={'nutr-wellness-pill' + (wellness.steps != null ? ' on' : '')}>
            <Icon name="figureRun" size={13} />
            <span>{wellness.steps != null ? `${fmtNum(wellness.steps)} ${t('steps')}` : t('No steps')}</span>
          </span>
          {wellness.activeMin != null && (
            <span className="nutr-wellness-pill on">
              <Icon name="clock" size={13} />
              <span>{`${fmtNum(wellness.activeMin)} ${t('min active')}`}</span>
            </span>
          )}
          {wellness.energy != null && (
            <span className="nutr-wellness-pill on">
              <Icon name="bolt" size={13} />
              <span>{`${t('Energy')} ${wellness.energy}/5`}</span>
            </span>
          )}
        </div>

        {wellnessOpen && (
          <div className="nutr-wellness-form" data-wellness-form>
            <div className="nutr-wellness-grid">
              <label className="nutr-wfield">
                <span className="lbl2">{t('Sleep (hours)')}</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="24"
                  className="field"
                  placeholder="7.5"
                  aria-label={t('Sleep (hours)')}
                  value={wellness.sleepHours ?? ''}
                  onChange={e => updateWellness({ sleepHours: e.target.value })}
                />
              </label>
              <label className="nutr-wfield">
                <span className="lbl2">{t('Steps')}</span>
                <input
                  type="number"
                  step="500"
                  min="0"
                  max="200000"
                  className="field"
                  placeholder="8000"
                  aria-label={t('Steps')}
                  value={wellness.steps ?? ''}
                  onChange={e => updateWellness({ steps: e.target.value })}
                />
              </label>
              <label className="nutr-wfield">
                <span className="lbl2">{t('Active min')}</span>
                <input
                  type="number"
                  step="5"
                  min="0"
                  max="1440"
                  className="field"
                  placeholder="45"
                  aria-label={t('Active min')}
                  value={wellness.activeMin ?? ''}
                  onChange={e => updateWellness({ activeMin: e.target.value })}
                />
              </label>
            </div>

            <div className="nutr-wellness-quick">
              {[6, 7, 7.5, 8].map(h => (
                <button
                  key={h}
                  type="button"
                  className={'nutr-chip' + (wellness.sleepHours === h ? ' on' : '')}
                  onClick={() => updateWellness({ sleepHours: h })}
                >
                  {`${h}s`}
                </button>
              ))}
              <button
                type="button"
                className="nutr-chip"
                onClick={() => updateWellness({ steps: (wellness.steps || 0) + 2500 })}
              >
                +2.500 {t('steps')}
              </button>
            </div>

            <div className="nutr-wellness-energy">
              <span className="lbl2" style={{ margin: 0 }}>{t('Energy')}</span>
              <div className="nutr-wellness-quick">
                {[1, 2, 3, 4, 5].map(n => (
                  <button
                    key={n}
                    type="button"
                    className={'nutr-chip' + (wellness.energy === n ? ' on' : '')}
                    onClick={() => updateWellness({ energy: wellness.energy === n ? 0 : n })}
                  >
                    {n}/5
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="nutr-sec-row">
        <h4 className="sec">{t('Meals')}</h4>
        <div className="row gap-2">
          {showCopyDay && (
            <button
              type="button"
              className="nutr-copy-btn day"
              data-copy-day
              onClick={handleCopyDay}
            >
              <Icon name="copy" />
              <span>
                {prevIsYesterday
                  ? t('Copy day from yesterday ({0} kcal)', fmtNum(prevTotals.kcal))
                  : t('Copy day from previous day ({0} kcal)', fmtNum(prevTotals.kcal))}
              </span>
            </button>
          )}
          {otherLoggedDates.length > 0 && (
            <button
              type="button"
              className="nutr-copy-btn"
              data-copy-any-date
              onClick={openCopyDatePicker}
            >
              <Icon name="calendar" />
              <span>{t('Copy from date')}</span>
            </button>
          )}
        </div>
      </div>

      {meals.map(meal => {
        const mTot = mealTotals(meal.items)
        const mealKcal = mTot.kcal
        const mealSub = meal.items.length > 0
          ? `${t('{0} kcal', fmtNum(mealKcal))} · ${t('P {0}g · C {1}g · F {2}g', fmtNum(mTot.protein), fmtNum(mTot.carbs), fmtNum(mTot.fat))}`
          : t('{0} kcal', fmtNum(mealKcal))
        const prevMealItems = prevDay.meals[meal.key]
        const prevMealKcal = mealTotals(prevMealItems).kcal
        const ydayMealItems = yesterdayDay.meals[meal.key]
        const ydayMealKcal = mealTotals(ydayMealItems).kcal
        const fallbackYesterdayMeal = prevMealItems.length === 0 && canCopyYesterday && ydayMealItems.length > 0
        const mealCopyFrom = prevMealItems.length > 0 ? prevDate : (fallbackYesterdayMeal ? yesterdayKey : null)
        const mealCopyKcal = prevMealItems.length > 0 ? prevMealKcal : ydayMealKcal
        const mealCopyIsYesterday = mealCopyFrom === yesterdayKey
        return (
          <div key={meal.key} className="card nutr-meal" data-meal={meal.key}>
            <CardHead
              icon={meal.icon}
              tint={meal.tint}
              title={meal.label}
              sub={mealSub}
              action={
                <>
                  {meal.items.length > 0 && canCopyYesterday && ydayMealItems.length > 0 && (
                    <button
                      type="button"
                      className="iconbtn"
                      data-copy-yesterday-meal={meal.key}
                      aria-label={t('Copy from yesterday')}
                      onClick={() => handleCopyMeal(meal.key, yesterdayKey)}
                    >
                      <Icon name="copy" />
                    </button>
                  )}
                  {meal.items.length > 0 && (
                    <button
                      type="button"
                      className="iconbtn"
                      aria-label={t('Save {0} as template', meal.label)}
                      onClick={() => handleSaveTemplate(meal, mealKcal)}
                    >
                      <Icon name="clipboard" />
                    </button>
                  )}
                  <button
                    type="button"
                    className="iconbtn"
                    aria-label={t('Add to {0}', meal.label)}
                    onClick={() => openAddFood(meal.key)}
                  >
                    <Icon name="plus" />
                  </button>
                </>
              }
            />
            {meal.items.length > 0 ? (
              <div className="nutr-items">
                {meal.items.map(it => (
                  <SwipeRow
                    key={it.id}
                    className="nutr-swrow"
                    onDelete={() => deleteMealEntryWithUndo(activeDate, meal.key, it)}
                    deleteLabel={t('Delete')}
                  >
                    <button
                      type="button"
                      className="nutr-item tap"
                      data-entry-id={it.id}
                      onClick={() => openEditEntry(meal.key, it)}
                    >
                      <div className="nutr-item-m">
                        <div className="nutr-item-t">{it.name || t('Quick entry')}</div>
                        <div className="nutr-item-s">{entrySubLine(it)}</div>
                      </div>
                      <div className="nutr-item-k">{t('{0} kcal', fmtNum(it.kcal))}</div>
                    </button>
                  </SwipeRow>
                ))}
              </div>
            ) : (
              <div className="nutr-empty">
                <span className="nutr-empty-txt">{t('No food logged yet')}</span>
                {mealCopyFrom && (
                  <button
                    type="button"
                    className="nutr-copy-btn"
                    data-copy-meal={meal.key}
                    onClick={() => handleCopyMeal(meal.key, mealCopyFrom)}
                  >
                    <Icon name="copy" />
                    <span>
                      {mealCopyIsYesterday ? t('Copy from yesterday') : t('Copy from previous day')}
                      {' · '}
                      {t('{0} kcal', fmtNum(mealCopyKcal))}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        )
      })}

      <div className="card nutr-history" data-nutrition-history>
        <CardHead
          icon="chart"
          tint="var(--acc)"
          title={t('Last 7 days')}
          sub={loggedHist.length > 0 ? t('{0} kcal avg', fmtNum(avgKcal)) : t('Goal {0} kcal', fmtNum(goals.kcal))}
          action={
            <button
              type="button"
              className="iconbtn"
              data-open-history
              aria-label={t('History')}
              onClick={openHistory}
            >
              <Icon name="chevronRight" />
            </button>
          }
        />
        <div className="nutr-hist-grid" role="group" aria-label={t('Last 7 days')}>
          {historyDays.map(d => {
            const dow = new Date(d.date + 'T12:00:00').getDay()
            const dayNum = Number(d.date.slice(8, 10))
            const isSel = d.date === activeDate
            const isToday = d.date === todayKey
            const fillPct = d.kcal > 0 ? Math.min(100, Math.max(6, Math.round((d.kcal / histScaleMax) * 1000) / 10)) : 0
            return (
              <button
                key={d.date}
                type="button"
                className={
                  'nutr-hday' +
                  (isSel ? ' sel' : '') +
                  (isToday ? ' today' : '') +
                  (d.over ? ' over' : '') +
                  (d.logged ? ' has' : '')
                }
                data-hist-date={d.date}
                aria-pressed={isSel}
                aria-label={`${fmtDate(d.date, true)}: ${t('{0} of {1} kcal', fmtNum(d.kcal), fmtNum(d.goalKcal))}`}
                onClick={() => setSelectedDate(d.date)}
              >
                <span className="nutr-hval" aria-hidden="true">
                  {d.logged ? fmtNum(d.kcal) : '·'}
                </span>
                <span className="nutr-hbar-t" aria-hidden="true">
                  {goalLinePct > 0 && <span className="nutr-hbar-goal" style={{ bottom: `${goalLinePct}%` }} />}
                  {fillPct > 0 && <span className="nutr-hbar-f" style={{ height: `${fillPct}%` }} />}
                </span>
                <span className="nutr-hdow" aria-hidden="true">{t(DAYS[dow])}</span>
                <span className="nutr-hnum" aria-hidden="true">{dayNum}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
