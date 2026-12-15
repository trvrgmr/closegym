import { useState } from 'react'
import { fmtNum } from '../lib/format.js'
import { t } from '../lib/i18n.js'
import {
  DEFAULT_NUTRITION_GOALS,
  macroBreakdown,
  nutritionGoalsOf,
  setNutritionGoals,
} from '../lib/nutrition.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import Icon from './Icon.jsx'
import { StackBar } from './StatBars.jsx'
import { Button, NumberField, Stepper } from './ui.jsx'

const PHASE_PRESETS = [
  { key: 'cut', label: () => t('Cut'), kcalPerKg: 26 },
  { key: 'maintain', label: () => t('Maintain'), kcalPerKg: 31 },
  { key: 'bulk', label: () => t('Lean bulk'), kcalPerKg: 35 },
]

const PROTEIN_FACTORS = [1.6, 1.8, 2.0, 2.2]

const SPLIT_PRESETS = [
  { key: 'balanced', label: () => t('Balanced (30/40/30)'), p: 0.30, c: 0.40, f: 0.30 },
  { key: 'high_protein', label: () => t('High protein (35/40/25)'), p: 0.35, c: 0.40, f: 0.25 },
  { key: 'low_carb', label: () => t('Low carb (35/20/45)'), p: 0.35, c: 0.20, f: 0.45 },
]

function latestBodyweightKg(S) {
  const list = Array.isArray(S?.bodyweight) ? S.bodyweight : []
  const last = list.length ? list[list.length - 1] : null
  const rawW = Number(last?.w)
  if (!Number.isFinite(rawW) || rawW <= 0) return 75
  const kg = S?.unit === 'lb' ? rawW / 2.20462 : rawW
  return Math.round(kg * 10) / 10
}

export default function NutritionGoalsSheet({ close }) {
  const S = useStore(s => s.S)
  const initial = nutritionGoalsOf(S)

  const [kcal, setKcal] = useState(initial.kcal)
  const [protein, setProtein] = useState(initial.protein)
  const [carbs, setCarbs] = useState(initial.carbs)
  const [fat, setFat] = useState(initial.fat)
  const [bwKg, setBwKg] = useState(() => latestBodyweightKg(S))
  const [protFactor, setProtFactor] = useState(2.0)

  const bd = macroBreakdown(protein, carbs, fat)
  const cleanTargetKcal = Math.max(1, Math.round(Number(kcal) || DEFAULT_NUTRITION_GOALS.kcal))
  const needsMatch = bd.kcal > 0 && cleanTargetKcal !== bd.kcal

  const resetDefaults = () => {
    setKcal(DEFAULT_NUTRITION_GOALS.kcal)
    setProtein(DEFAULT_NUTRITION_GOALS.protein)
    setCarbs(DEFAULT_NUTRITION_GOALS.carbs)
    setFat(DEFAULT_NUTRITION_GOALS.fat)
  }

  const applyPhasePreset = kcalPerKg => {
    const bw = Math.max(35, Math.min(250, Number(bwKg) || 75))
    const nextKcal = Math.round((bw * kcalPerKg) / 10) * 10
    const nextProt = Math.round(bw * protFactor)
    const nextFat = Math.max(Math.round(bw * 0.7), Math.round((nextKcal * 0.25) / 9))
    const remKcal = Math.max(80, nextKcal - nextProt * 4 - nextFat * 9)
    const nextCarbs = Math.round(remKcal / 4)
    setKcal(nextKcal)
    setProtein(nextProt)
    setFat(nextFat)
    setCarbs(nextCarbs)
  }

  const applySplitPreset = sp => {
    const target = Math.max(500, cleanTargetKcal)
    setProtein(Math.max(10, Math.round((target * sp.p) / 4)))
    setCarbs(Math.max(10, Math.round((target * sp.c) / 4)))
    setFat(Math.max(10, Math.round((target * sp.f) / 9)))
  }

  const commit = () => {
    useStore.getState().update(s => {
      setNutritionGoals(s, {
        kcal: Math.max(1, Math.round(Number(kcal) || DEFAULT_NUTRITION_GOALS.kcal)),
        protein: Math.max(1, Math.round(Number(protein) || DEFAULT_NUTRITION_GOALS.protein)),
        carbs: Math.max(1, Math.round(Number(carbs) || DEFAULT_NUTRITION_GOALS.carbs)),
        fat: Math.max(1, Math.round(Number(fat) || DEFAULT_NUTRITION_GOALS.fat)),
      })
    })
    useUI.getState().toast(t('Daily goal saved'))
    close?.()
  }

  const stackParts = [
    {
      key: 'protein',
      label: t('Protein'),
      n: bd.proteinPct,
      share: bd.shares.protein,
      color: 'var(--green-ink)',
    },
    {
      key: 'carbs',
      label: t('Carbs'),
      n: bd.carbsPct,
      share: bd.shares.carbs,
      color: 'var(--blue)',
    },
    {
      key: 'fat',
      label: t('Fat'),
      n: bd.fatPct,
      share: bd.shares.fat,
      color: 'var(--orange)',
    },
  ]

  return (
    <div className="nutr-sheet" data-goals-sheet>
      <div className="nutr-sheet-top">
        <h3>{t('Daily goals')}</h3>
        <Button size="sm" variant="ghost" className="dim" type="button" onClick={resetDefaults}>
          {t('Reset to defaults')}
        </Button>
      </div>

      <div className="nutr-presets-card" data-goal-presets>
        <div className="nutr-presets-top">
          <span className="sect-t" style={{ margin: 0 }}>{t('Quick presets')}</span>
          <div className="nutr-bw-inline">
            <label className="nutr-num-lbl" htmlFor="nutr-bw-kg">{t('Bodyweight (kg)')}</label>
            <NumberField
              id="nutr-bw-kg"
              value={bwKg}
              decimal
              onChange={v => setBwKg(v ?? 75)}
              aria-label={t('Bodyweight (kg)')}
            />
          </div>
        </div>

        <div className="nutr-preset-chips" role="group" aria-label={t('Goal phase')}>
          {PHASE_PRESETS.map(p => (
            <button
              key={p.key}
              type="button"
              className="nutr-chip"
              data-phase-preset={p.key}
              onClick={() => applyPhasePreset(p.kcalPerKg)}
            >
              {p.label()}
            </button>
          ))}
        </div>

        <div className="nutr-preset-chips" role="group" aria-label={t('Protein target')}>
          {PROTEIN_FACTORS.map(f => (
            <button
              key={f}
              type="button"
              className={'nutr-chip' + (protFactor === f ? ' on' : '')}
              aria-pressed={protFactor === f}
              onClick={() => setProtFactor(f)}
            >
              {fmtNum(f)} g/kg
            </button>
          ))}
        </div>

        <div className="nutr-preset-chips" role="group" aria-label={t('Macro split presets')}>
          {SPLIT_PRESETS.map(sp => (
            <button
              key={sp.key}
              type="button"
              className="nutr-chip"
              data-split-preset={sp.key}
              onClick={() => applySplitPreset(sp)}
            >
              {sp.label()}
            </button>
          ))}
        </div>
      </div>

      <div className="sect-b nutr-goals-list nutr-mt">
        <div className="nutr-goal-row" data-goal-field="kcal">
          <div className="nutr-goal-m">
            <span className="nutr-goal-t">{t('Calories')}</span>
            <span className="nutr-goal-s">{t('Calories from macros: {0} kcal', fmtNum(bd.kcal))}</span>
          </div>
          <Stepper
            value={kcal}
            step={50}
            min={200}
            max={20000}
            decimal={false}
            unit="kcal"
            onChange={v => setKcal(v ?? DEFAULT_NUTRITION_GOALS.kcal)}
          />
        </div>

        <div className="nutr-goal-row" data-goal-field="protein">
          <div className="nutr-goal-m">
            <span className="nutr-goal-t">
              <span className="nutr-mdot protein" aria-hidden="true" />
              <span>{t('Protein')}</span>
            </span>
            <span className="nutr-goal-s">
              {t('{0} kcal', fmtNum(bd.proteinKcal))} · {t('{0}%', fmtNum(bd.proteinPct))}
            </span>
          </div>
          <Stepper
            value={protein}
            step={5}
            min={5}
            max={2000}
            decimal={false}
            unit="g"
            onChange={v => setProtein(v ?? DEFAULT_NUTRITION_GOALS.protein)}
          />
        </div>

        <div className="nutr-goal-row" data-goal-field="carbs">
          <div className="nutr-goal-m">
            <span className="nutr-goal-t">
              <span className="nutr-mdot carbs" aria-hidden="true" />
              <span>{t('Carbs')}</span>
            </span>
            <span className="nutr-goal-s">
              {t('{0} kcal', fmtNum(bd.carbsKcal))} · {t('{0}%', fmtNum(bd.carbsPct))}
            </span>
          </div>
          <Stepper
            value={carbs}
            step={5}
            min={5}
            max={3000}
            decimal={false}
            unit="g"
            onChange={v => setCarbs(v ?? DEFAULT_NUTRITION_GOALS.carbs)}
          />
        </div>

        <div className="nutr-goal-row" data-goal-field="fat">
          <div className="nutr-goal-m">
            <span className="nutr-goal-t">
              <span className="nutr-mdot fat" aria-hidden="true" />
              <span>{t('Fat')}</span>
            </span>
            <span className="nutr-goal-s">
              {t('{0} kcal', fmtNum(bd.fatKcal))} · {t('{0}%', fmtNum(bd.fatPct))}
            </span>
          </div>
          <Stepper
            value={fat}
            step={5}
            min={5}
            max={1000}
            decimal={false}
            unit="g"
            onChange={v => setFat(v ?? DEFAULT_NUTRITION_GOALS.fat)}
          />
        </div>
      </div>

      {needsMatch && (
        <button type="button" className="nutr-auto-kcal" onClick={() => setKcal(bd.kcal)}>
          <Icon name="calculator" />
          <span>{t('Match calories to macros ({0} kcal)', fmtNum(bd.kcal))}</span>
        </button>
      )}

      <div className="nutr-split-card nutr-mt">
        <div className="nutr-split-hd">
          <span className="sect-t" style={{ margin: 0 }}>{t('Macro split')}</span>
          <span className="nutr-split-tot">{t('{0} kcal', fmtNum(bd.kcal))}</span>
        </div>
        <StackBar
          parts={stackParts}
          ariaLabel={t('Macro split')}
          fmtValue={p => t('{0}%', fmtNum(p.n))}
        />
      </div>

      <div className="nutr-sheet-actions">
        <Button variant="primary" type="button" onClick={commit}>
          {t('Save')}
        </Button>
      </div>
    </div>
  )
}
