import { useEffect, useMemo, useRef, useState } from 'react'
import { fmtNum } from '../lib/format.js'
import { getLang, t } from '../lib/i18n.js'
import { FOOD_CATEGORIES, foldTurkish, searchBuiltinFoods } from '../lib/foods-catalogue.js'
import {
  MEAL_TYPES,
  addMealEntry,
  cleanKcal,
  cleanMacro,
  dayTotals,
  entryTotalGrams,
  foodFrequencyMap,
  formatEntryServing,
  frequentFoodsForMeal,
  kcalFromMacros,
  mealTemplatesOf,
  nutritionDay,
  nutritionGoalsOf,
  parseGramsFromServing,
  per100gOfFood,
  recentFoodsFromLogs,
  removeMealEntry,
  removeMealTemplate,
  restoreMealEntry,
  scaleFoodGrams,
  smartGramPresets,
  sortedCustomFoods,
  updateMealEntry,
  upsertCustomFood,
  logMealTemplate,
} from '../lib/nutrition.js'
import {
  cacheFoodItem,
  findCustomFoodByBarcode,
  lookupBarcode,
  normalizeBarcode,
  searchExternalFoods,
} from '../lib/food-lookup.js'
import { parseMealText } from '../lib/nutrition-text-parser.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import CameraScan from './CameraScan.jsx'
import Icon from './Icon.jsx'
import { Button, NumberField, Row, SearchField, Segmented, Switch, TextField } from './ui.jsx'

export function mealLabelOf(key) {
  if (key === 'breakfast') return t('Breakfast')
  if (key === 'lunch') return t('Lunch')
  if (key === 'dinner') return t('Dinner')
  return t('Snacks')
}

function mealIconOf(key) {
  if (key === 'breakfast') return 'sunrise'
  if (key === 'lunch') return 'sun'
  if (key === 'dinner') return 'moon'
  return 'nutrition'
}

function mealTintOf(key) {
  if (key === 'breakfast') return 'var(--orange)'
  if (key === 'lunch') return 'var(--blue)'
  if (key === 'dinner') return 'var(--indigo)'
  return 'var(--green)'
}

export function sourceBadgeOf(source) {
  if (source === 'custom') return t('My foods')
  if (source === 'diyetkolik') return t('Diyetkolik')
  if (source === 'usda') return t('USDA')
  if (source === 'builtin') return t('Built-in')
  if (source === 'openfoodfacts') return t('Open Food Facts')
  if (source === 'wger') return 'Wger'
  return null
}

function categoryLabelOf(cat) {
  const labels = {
    all: t('All'),
    meat: t('Meat & Poultry'),
    fish: t('Seafood'),
    dairy: t('Dairy & Eggs'),
    grain: t('Grains & Bread'),
    legume: t('Legumes'),
    vegetable: t('Vegetables'),
    fruit: t('Fruits'),
    nut: t('Nuts & Seeds'),
    oil: t('Oils & Fats'),
    dish: t('Meals & Dishes'),
    supplement: t('Supplements'),
    beverage: t('Beverages'),
    other: t('Other'),
  }
  return labels[cat] || cat
}

function defaultGramsOf(food) {
  if (Number(food?.gramsPerServing) > 0) return Math.round(Number(food.gramsPerServing))
  return parseGramsFromServing(food?.serving, 100)
}

function displayGramsLabel(food) {
  const g = parseGramsFromServing(food?.serving, null)
  if (g != null && g > 0) return `${fmtNum(g)} g`
  if (Number(food?.gramsPerServing) > 0) return `${fmtNum(Math.round(Number(food.gramsPerServing)))} g`
  return food?.serving || ''
}

export function deleteMealEntryWithUndo(dateISO, mealKey, entry) {
  if (!entry?.id) return
  const day = nutritionDay(useStore.getState().S, dateISO)
  const list = day.meals[mealKey] || []
  const idx = list.findIndex(x => x.id === entry.id)
  const snapshot = JSON.parse(JSON.stringify(entry))
  useStore.getState().update(s => {
    removeMealEntry(s, dateISO, mealKey, entry.id)
  })
  useUI.getState().toast(t('Entry deleted'), {
    action: t('Undo'),
    onAction: () => {
      useStore.getState().update(s => {
        restoreMealEntry(s, dateISO, mealKey, snapshot, idx)
      })
    },
  })
}

export default function NutritionFoodSheet({ dateISO, initialMeal = 'breakfast', entry = null, close }) {
  const S = useStore(s => s.S)
  const uiLang = getLang() === 'tr' ? 'tr' : 'en'

  const savedFoods = sortedCustomFoods(S)
  const savedKeys = new Set(savedFoods.map(f => `id:${f.id}`))
  const savedNames = new Set(savedFoods.map(f => `${foldTurkish(f.name)}|${foldTurkish(f.serving)}`))
  const recentFoods = recentFoodsFromLogs(S, 15).filter(r => {
    if (r.foodId && savedKeys.has(`id:${r.foodId}`)) return false
    return !savedNames.has(`${foldTurkish(r.name)}|${foldTurkish(r.serving)}`)
  })
  const freqMap = useMemo(() => foodFrequencyMap(S), [S.nutritionLogs])
  const templates = mealTemplatesOf(S)
  const dayTotalsNow = useMemo(() => dayTotals(nutritionDay(S, dateISO)), [S.nutritionLogs, dateISO])
  const goals = nutritionGoalsOf(S)

  const [meal, setMeal] = useState(MEAL_TYPES.includes(initialMeal) ? initialMeal : 'breakfast')
  const [mealMenuOpen, setMealMenuOpen] = useState(false)
  const mealPickerRef = useRef(null)

  // Modes: 'library' | 'ai' | 'templates' | 'quick_macros' | 'quick' (create custom food) | 'edit'
  const [mode, setMode] = useState(() => (entry ? 'edit' : 'library'))
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [scanning, setScanning] = useState(false)
  const [manualBarcode, setManualBarcode] = useState('')
  const [barcodeNotFound, setBarcodeNotFound] = useState(null)
  const [externalHits, setExternalHits] = useState([])
  const [searching, setSearching] = useState(false)

  // Multi-add session tray
  const [sessionAdded, setSessionAdded] = useState([])

  // Selected food item for gram-only scaling preview
  const [picked, setPicked] = useState(null)
  const [gramsText, setGramsText] = useState('100')

  // AI natural-language parser state
  const [aiText, setAiText] = useState('')
  const [aiParsing, setAiParsing] = useState(false)
  const [aiSource, setAiSource] = useState(null)
  const [aiItems, setAiItems] = useState([])

  // Quick macro entry & Custom food creation / Edit entry state
  const initGrams = entry ? entryTotalGrams(entry) : null
  const base100Ref = useRef(
    entry
      ? per100gOfFood({
          ...entry,
          gramsPerServing: initGrams || 100,
        })
      : { kcal: 0, protein: 0, carbs: 0, fat: 0 }
  )
  const [editGramsText, setEditGramsText] = useState(initGrams ? String(initGrams) : '')
  const [name, setName] = useState(entry?.name || '')
  const [serving, setServing] = useState(entry ? (formatEntryServing(entry) || entry.serving || '') : '100 g')
  const [barcode, setBarcode] = useState(entry?.barcode || '')
  const [kcal, setKcal] = useState(entry?.kcal ?? 0)
  const [protein, setProtein] = useState(entry?.protein ?? 0)
  const [carbs, setCarbs] = useState(entry?.carbs ?? 0)
  const [fat, setFat] = useState(entry?.fat ?? 0)
  const [saveCustom, setSaveCustom] = useState(false)

  useEffect(() => {
    if (!mealMenuOpen) return
    const onPointerDown = e => {
      if (mealPickerRef.current && !mealPickerRef.current.contains(e.target)) {
        setMealMenuOpen(false)
      }
    }
    const onKeyDown = e => {
      if (e.key === 'Escape') setMealMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [mealMenuOpen])

  const setupPick = food => {
    if (!food) {
      setPicked(null)
      return
    }
    setPicked(food)
    setGramsText(String(defaultGramsOf(food)))
  }

  // Progressive debounced search across Built-in, Cache, Diyetkolik, OFF, Wger, USDA
  useEffect(() => {
    const q = query.trim()
    if (!q || q.length < 2) {
      setExternalHits([])
      setSearching(false)
      setSourceFilter('all')
      return
    }
    setSearching(true)
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const hits = await searchExternalFoods(q, 'auto', ctrl.signal, {
          freqMap,
          onProgress: partial => {
            if (!ctrl.signal.aborted) setExternalHits(partial)
          },
        })
        if (!ctrl.signal.aborted) setExternalHits(hits)
      } catch {
        // aborted or network failure
      } finally {
        if (!ctrl.signal.aborted) setSearching(false)
      }
    }, 150)

    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [query, freqMap])

  const availableSources = useMemo(() => {
    const s = new Set()
    for (const h of externalHits) {
      if (h.source) s.add(h.source)
    }
    return ['all', ...s]
  }, [externalHits])

  // ---- Edit existing meal entry (gram-only) ----
  if (entry) {
    const autoKcal = kcalFromMacros(protein, carbs, fat)
    const canSaveEdit =
      Boolean(name.trim()) ||
      cleanKcal(kcal) > 0 ||
      cleanMacro(protein) > 0 ||
      cleanMacro(carbs) > 0 ||
      cleanMacro(fat) > 0

    const parsedEditGrams = parseFloat(String(editGramsText).replace(',', '.'))
    const validEditGrams = !Number.isNaN(parsedEditGrams) && parsedEditGrams > 0 ? Math.round(parsedEditGrams) : 0

    const editPresets = (() => {
      const base = [50, 100, 150, 200]
      if (initGrams && initGrams >= 10) {
        const half = Math.round(initGrams / 2)
        if (half >= 5 && !base.includes(half)) {
          return [...base, half].sort((a, b) => a - b)
        }
      }
      return base
    })()

    const applyEditGrams = nextGrams => {
      const g = Math.max(1, Math.min(5000, Math.round(Number(nextGrams) || 0)))
      setEditGramsText(String(g))
      const scaled = scaleFoodGrams({ per100g: base100Ref.current }, g)
      setServing(scaled.serving)
      setKcal(scaled.kcal)
      setProtein(scaled.protein)
      setCarbs(scaled.carbs)
      setFat(scaled.fat)
    }

    const onEditGramsInput = val => {
      setEditGramsText(val)
      const n = parseFloat(String(val).replace(',', '.'))
      if (!Number.isNaN(n) && n > 0) {
        const g = Math.max(1, Math.min(5000, Math.round(n)))
        const scaled = scaleFoodGrams({ per100g: base100Ref.current }, g)
        setServing(scaled.serving)
        setKcal(scaled.kcal)
        setProtein(scaled.protein)
        setCarbs(scaled.carbs)
        setFat(scaled.fat)
      }
    }

    const onManualField = (field, val, cleaner) => {
      const clean = cleaner(val ?? 0)
      const refG = validEditGrams > 0 ? validEditGrams : (initGrams || 100)
      const ratio = 100 / refG
      base100Ref.current[field] = clean * ratio
      if (field === 'kcal') setKcal(clean)
      else if (field === 'protein') setProtein(clean)
      else if (field === 'carbs') setCarbs(clean)
      else if (field === 'fat') setFat(clean)
    }

    const commitEdit = () => {
      if (!canSaveEdit) return
      const finalServing = validEditGrams > 0 ? `${validEditGrams} g` : serving.trim()
      useStore.getState().update(s => {
        updateMealEntry(s, dateISO, initialMeal, entry.id, {
          meal,
          name: name.trim(),
          serving: finalServing,
          qty: 1,
          kcal: cleanKcal(kcal),
          protein: cleanMacro(protein),
          carbs: cleanMacro(carbs),
          fat: cleanMacro(fat),
        })
      })
      useUI.getState().toast(t('Entry updated'))
      close?.()
    }

    const handleDelete = () => {
      deleteMealEntryWithUndo(dateISO, initialMeal, entry)
      close?.()
    }

    return (
      <div className="nutr-sheet">
        <h3>{t('Edit entry')}</h3>

        <label className="sect-t">{t('Meal')}</label>
        <Segmented
          value={meal}
          onChange={setMeal}
          options={MEAL_TYPES.map(m => ({ value: m, label: mealLabelOf(m) }))}
        />

        <label className="sect-t nutr-mt">{t('Grams (g)')}</label>
        <div className="nutr-gram-row">
          <button
            type="button"
            className="nutr-nudge-btn"
            aria-label={t('Decrease grams')}
            onClick={() => applyEditGrams((validEditGrams || initGrams || 100) - 10)}
          >
            −10
          </button>
          <div className="nutr-gram-input-wrap">
            <input
              type="text"
              inputMode="decimal"
              pattern="[0-9]*[.,]?[0-9]*"
              aria-label={t('Grams')}
              className="inp nutr-qty-input"
              value={editGramsText}
              onChange={e => onEditGramsInput(e.target.value)}
              placeholder="100"
            />
            <span className="nutr-gram-unit">g</span>
          </div>
          <button
            type="button"
            className="nutr-nudge-btn"
            aria-label={t('Increase grams')}
            onClick={() => applyEditGrams((validEditGrams || initGrams || 100) + 10)}
          >
            +10
          </button>
        </div>

        <div className="nutr-mult-chips" style={{ marginTop: 8 }}>
          {editPresets.map(g => (
            <button
              key={g}
              type="button"
              className={'nutr-chip' + (validEditGrams === g ? ' on' : '')}
              aria-pressed={validEditGrams === g}
              onClick={() => applyEditGrams(g)}
            >
              {g} g
            </button>
          ))}
        </div>

        <label className="sect-t nutr-mt">{t('Food name')}</label>
        <TextField
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder={t('e.g. Chicken breast, Oats')}
          aria-label={t('Food name')}
        />

        <div className="nutr-form-grid nutr-mt">
          <div className="nutr-num-cell">
            <label className="nutr-num-lbl">{t('Calories')} (kcal)</label>
            <NumberField value={kcal} decimal={false} onChange={v => onManualField('kcal', v, cleanKcal)} aria-label={t('Calories')} />
          </div>
          <div className="nutr-num-cell">
            <label className="nutr-num-lbl">{t('Protein')} (g)</label>
            <NumberField value={protein} decimal onChange={v => onManualField('protein', v, cleanMacro)} aria-label={t('Protein')} />
          </div>
          <div className="nutr-num-cell">
            <label className="nutr-num-lbl">{t('Carbs')} (g)</label>
            <NumberField value={carbs} decimal onChange={v => onManualField('carbs', v, cleanMacro)} aria-label={t('Carbs')} />
          </div>
          <div className="nutr-num-cell">
            <label className="nutr-num-lbl">{t('Fat')} (g)</label>
            <NumberField value={fat} decimal onChange={v => onManualField('fat', v, cleanMacro)} aria-label={t('Fat')} />
          </div>
        </div>

        {autoKcal > 0 && cleanKcal(kcal) !== autoKcal && (
          <button type="button" className="nutr-auto-kcal" onClick={() => onManualField('kcal', autoKcal, cleanKcal)}>
            <Icon name="calculator" />
            <span>{t('From macros ({0} kcal)', fmtNum(autoKcal))}</span>
          </button>
        )}

        <div className="nutr-sheet-actions">
          <Button variant="primary" type="button" onClick={commitEdit} disabled={!canSaveEdit}>
            {t('Save changes')}
          </Button>
          <Button variant="danger" icon="trash" type="button" onClick={handleDelete}>
            {t('Delete entry')}
          </Button>
        </div>
      </div>
    )
  }

  const openCustomFoodForm = ({ prefillBarcode = '', prefillName = '' } = {}) => {
    const cleanBc = normalizeBarcode(prefillBarcode)
    setName(prefillName)
    setServing('100 g')
    setBarcode(cleanBc)
    setKcal(0)
    setProtein(0)
    setCarbs(0)
    setFat(0)
    setSaveCustom(Boolean(cleanBc))
    setBarcodeNotFound(null)
    setMode('quick')
  }

  // ---- Barcode scanner + Manual barcode lookup ----
  if (scanning) {
    const handleBarcodeFound = async ({ value }) => {
      const code = normalizeBarcode(value)
      if (!code) return
      setScanning(false)
      setManualBarcode('')
      setBarcodeNotFound(null)
      const instantCustom = findCustomFoodByBarcode(code, savedFoods)
      if (!instantCustom) {
        useUI.getState().toast(t('Scanning barcode...'))
      }
      const match = await lookupBarcode(code, savedFoods, undefined, uiLang)
      if (match) {
        setupPick(match)
        setMode('library')
      } else {
        setBarcodeNotFound(code)
        setMode('library')
        useUI.getState().toast(t('Barcode not found'))
      }
    }

    return (
      <div className="nutr-sheet">
        <CameraScan
          onFound={handleBarcodeFound}
          onCancel={() => setScanning(false)}
        />
        <div className="nutr-manual-bc">
          <TextField
            value={manualBarcode}
            onChange={e => setManualBarcode(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && manualBarcode.trim()) {
                e.preventDefault()
                handleBarcodeFound({ value: manualBarcode })
              }
            }}
            inputMode="numeric"
            placeholder={t('Or enter barcode number')}
            aria-label={t('Barcode number')}
          />
          <Button
            variant="tinted"
            type="button"
            disabled={!manualBarcode.trim()}
            onClick={() => handleBarcodeFound({ value: manualBarcode })}
          >
            {t('Lookup')}
          </Button>
        </div>
      </div>
    )
  }

  // ---- Log item helper (always clean gram serving) ----
  const logFoodWithGrams = (food, scaled, keepOpen = false) => {
    const g = scaled.grams
    useStore.getState().update(s => {
      addMealEntry(s, dateISO, meal, {
        name: food.name,
        serving: `${g} g`,
        qty: 1,
        kcal: scaled.kcal,
        protein: scaled.protein,
        carbs: scaled.carbs,
        fat: scaled.fat,
        ...(food.id ? { foodId: food.id } : {}),
      })
    })
    if (food.source !== 'custom') cacheFoodItem(food)
    useUI.getState().toast(t('Added to {0}', mealLabelOf(meal)))
    if (keepOpen) {
      setSessionAdded(prev => [...prev, { name: food.name, kcal: scaled.kcal }])
      setPicked(null)
    } else {
      close?.()
    }
  }

  const logQuickRow = food => {
    const scaled = scaleFoodGrams(food, defaultGramsOf(food))
    logFoodWithGrams(food, scaled, sessionAdded.length > 0)
  }

  const parsedGrams = parseFloat(String(gramsText).replace(',', '.'))
  const isValidGrams = !Number.isNaN(parsedGrams) && parsedGrams > 0
  const scaledPicked = picked && isValidGrams ? scaleFoodGrams(picked, parsedGrams) : null

  const pinToCustomFoods = food => {
    const defG = defaultGramsOf(food)
    const p100 = per100gOfFood(food)
    const scaledDef = scaleFoodGrams(food, defG)
    useStore.getState().update(s => {
      const targetServing = `${defG} g`
      const existing = (Array.isArray(s.customFoods) ? s.customFoods : []).find(
        f => f && (
          (food.barcode && f.barcode === food.barcode) ||
          (foldTurkish(f.name) === foldTurkish(food.name) && foldTurkish(f.serving) === foldTurkish(targetServing))
        )
      )
      upsertCustomFood(s, {
        ...(existing?.id ? { id: existing.id } : {}),
        name: food.name,
        serving: targetServing,
        ...(food.barcode ? { barcode: food.barcode } : {}),
        ...(food.brand ? { brand: food.brand } : {}),
        gramsPerServing: defG,
        per100g: p100,
        kcal: scaledDef.kcal,
        protein: scaledDef.protein,
        carbs: scaledDef.carbs,
        fat: scaledDef.fat,
        fav: true,
      })
    })
    useUI.getState().toast(t('Copied to my foods'))
  }

  // ---- Commit custom food or quick macros ----
  const autoKcal = kcalFromMacros(protein, carbs, fat)
  const canQuickAdd =
    Boolean(name.trim()) ||
    cleanKcal(kcal) > 0 ||
    cleanMacro(protein) > 0 ||
    cleanMacro(carbs) > 0 ||
    cleanMacro(fat) > 0

  const commitQuickAdd = (isQuickMacroOnly = false, alsoLog = true) => {
    if (!canQuickAdd) return
    const trimmedName = name.trim() || (isQuickMacroOnly ? t('Quick entry') : '')
    if (!alsoLog && !trimmedName) return
    const parsedG = parseGramsFromServing(serving, null)
    const finalServing = isQuickMacroOnly ? '' : (parsedG ? `${parsedG} g` : serving.trim())
    const cleanC = cleanKcal(kcal)
    const cleanP = cleanMacro(protein)
    const cleanCb = cleanMacro(carbs)
    const cleanF = cleanMacro(fat)
    const cleanBc = normalizeBarcode(barcode)

    useStore.getState().update(s => {
      let savedId = null
      if (!isQuickMacroOnly && (saveCustom || !alsoLog) && trimmedName) {
        const gBase = parsedG || 100
        const saved = upsertCustomFood(s, {
          name: trimmedName,
          serving: finalServing || '100 g',
          gramsPerServing: gBase,
          per100g: per100gOfFood({
            kcal: cleanC,
            protein: cleanP,
            carbs: cleanCb,
            fat: cleanF,
            gramsPerServing: gBase,
          }),
          ...(cleanBc ? { barcode: cleanBc } : {}),
          kcal: cleanC,
          protein: cleanP,
          carbs: cleanCb,
          fat: cleanF,
        })
        savedId = saved?.id || null
      }
      if (alsoLog) {
        addMealEntry(s, dateISO, meal, {
          name: trimmedName,
          serving: finalServing,
          qty: 1,
          kcal: cleanC,
          protein: cleanP,
          carbs: cleanCb,
          fat: cleanF,
          ...(savedId ? { foodId: savedId } : {}),
        })
      }
    })
    if (alsoLog) {
      useUI.getState().toast(t('Added to {0}', mealLabelOf(meal)))
      close?.()
    } else {
      useUI.getState().toast(t('Food saved'))
      setBarcode('')
      setQuery('')
      setMode('library')
    }
  }

  // ---- AI Text-to-food handlers ----
  const handleAnalyzeText = async (overrideText = null) => {
    const srcText = (overrideText != null ? overrideText : aiText).trim()
    if (!srcText || aiParsing) return
    setAiParsing(true)
    try {
      const res = await parseMealText(srcText, { customFoods: savedFoods, lang: uiLang })
      setAiSource(res.source)
      setAiItems(res.items.map(it => ({ ...it, checked: true })))
    } finally {
      setAiParsing(false)
    }
  }

  const updateAiItemGrams = (id, rawVal) => {
    const n = parseFloat(String(rawVal).replace(',', '.'))
    setAiItems(prev => prev.map(it => {
      if (it.id !== id) return it
      if (Number.isNaN(n) || n <= 0) {
        return { ...it, gramsText: rawVal }
      }
      const scaled = scaleFoodGrams({ per100g: it.per100g }, n)
      return {
        ...it,
        gramsText: rawVal,
        grams: scaled.grams,
        serving: scaled.serving,
        kcal: scaled.kcal,
        protein: scaled.protein,
        carbs: scaled.carbs,
        fat: scaled.fat,
      }
    }))
  }

  const toggleAiItem = id => {
    setAiItems(prev => prev.map(it => (it.id === id ? { ...it, checked: !it.checked } : it)))
  }

  const commitAiItems = () => {
    const chosen = aiItems.filter(it => it.checked && (it.name || it.kcal > 0))
    if (!chosen.length) return
    useStore.getState().update(s => {
      chosen.forEach((it, idx) => {
        addMealEntry(s, dateISO, meal, {
          name: it.name,
          serving: `${it.grams} g`,
          qty: 1,
          kcal: it.kcal,
          protein: it.protein,
          carbs: it.carbs,
          fat: it.fat,
          ...(it.foodId ? { foodId: it.foodId } : {}),
        }, Date.now() + idx)
      })
    })
    useUI.getState().toast(t('Added {0} items to {1}', fmtNum(chosen.length), mealLabelOf(meal)))
    close?.()
  }

  // ---- Template actions ----
  const handleLogTemplate = tpl => {
    let added = []
    useStore.getState().update(s => {
      added = logMealTemplate(s, dateISO, meal, tpl)
    })
    if (!added.length) return
    const ids = added.map(e => e.id)
    useUI.getState().toast(t('Added to {0}', mealLabelOf(meal)), {
      action: t('Undo'),
      onAction: () => {
        useStore.getState().update(s => {
          for (const id of ids) removeMealEntry(s, dateISO, meal, id)
        })
      },
    })
    close?.()
  }

  const handleDeleteTemplate = tplId => {
    useStore.getState().update(s => {
      removeMealTemplate(s, tplId)
    })
    useUI.getState().toast(t('Template deleted'))
  }

  // ---- Filtering for Library mode ----
  const qNorm = foldTurkish(query.trim())
  const qBc = normalizeBarcode(query)
  const matchSaved = f => {
    if (!qNorm) return true
    if (foldTurkish(f.name).includes(qNorm) || foldTurkish(f.serving).includes(qNorm)) return true
    if (f.brand && foldTurkish(f.brand).includes(qNorm)) return true
    if (qBc && f.barcode && normalizeBarcode(f.barcode).includes(qBc)) return true
    return false
  }
  const filteredSaved = savedFoods.filter(matchSaved)
  const favoriteFoods = filteredSaved.filter(f => f.fav)
  const otherSavedFoods = filteredSaved.filter(f => !f.fav)
  const filteredRecent = recentFoods.filter(matchSaved)
  const shownTopKeys = new Set([
    ...favoriteFoods.map(f => (f.id ? `id:${f.id}` : `n:${foldTurkish(f.name)}`)),
    ...filteredRecent.map(f => (f.foodId ? `id:${f.foodId}` : `n:${foldTurkish(f.name)}`)),
  ])
  const mealFrequents = !qNorm && category === 'all'
    ? frequentFoodsForMeal(S, meal, 6).filter(f => {
        const key = f.foodId || f.id ? `id:${f.foodId || f.id}` : `n:${foldTurkish(f.name)}`
        return !shownTopKeys.has(key) && !shownTopKeys.has(`n:${foldTurkish(f.name)}`)
      })
    : []
  const categoryItems = !qNorm && category !== 'all'
    ? searchBuiltinFoods('', uiLang, 24, { category, freqMap }).map(h => ({
        ...h,
        source: 'builtin',
        ...scaleFoodGrams(h, defaultGramsOf(h)),
      }))
    : []

  const visibleExternalHits = sourceFilter === 'all'
    ? externalHits
    : externalHits.filter(h => h.source === sourceFilter)

  const renderFoodCandidate = (food, key, sourceTag = null) => {
    const isSelected = picked && ((food.id && picked.id === food.id) || (!food.id && picked.name === food.name && picked.serving === food.serving))
    const macroLine = t('P {0}g · C {1}g · F {2}g', fmtNum(food.protein), fmtNum(food.carbs), fmtNum(food.fat))
    const gramLbl = displayGramsLabel(food)
    const subParts = [gramLbl, t('{0} kcal', fmtNum(food.kcal)), macroLine].filter(Boolean)
    const sub = subParts.join(' · ')
    const badge = sourceBadgeOf(food.source || sourceTag)

    return (
      <div key={key} className={'nutr-food-row' + (isSelected ? ' sel' : '')}>
        {food.image && (
          <img src={food.image} alt="" className="nutr-food-thumb" loading="lazy" />
        )}
        <button
          type="button"
          className="nutr-food-main"
          onClick={() => setupPick(food)}
        >
          <span className="nutr-item-t">
            {food.fav && <Icon name="starFill" className="nutr-inline-star" />}
            <span>{food.name}</span>
            {badge && <span className="nutr-source-badge">{badge}</span>}
          </span>
          {food.brand && <span className="nutr-food-brand">{food.brand}</span>}
          <span className="nutr-item-s">{sub}</span>
        </button>
        <button
          type="button"
          className="iconbtn nutr-quick-plus"
          aria-label={t('Add {0}', food.name)}
          onClick={() => logQuickRow(food)}
        >
          <Icon name="plus" />
        </button>
      </div>
    )
  }

  const sessionTotalKcal = sessionAdded.reduce((s, x) => s + (x.kcal || 0), 0)
  const stepNudge = picked && defaultGramsOf(picked) <= 25 ? 5 : 10
  const previewPicked = picked ? (scaledPicked || scaleFoodGrams(picked, defaultGramsOf(picked))) : null
  const afterAddKcal = previewPicked ? dayTotalsNow.kcal + previewPicked.kcal : dayTotalsNow.kcal
  const afterAddOver = goals.kcal > 0 && afterAddKcal > goals.kcal

  const aiChecked = aiItems.filter(it => it.checked)
  const aiTotalKcal = aiChecked.reduce((s, it) => s + (it.kcal || 0), 0)

  return (
    <div className="nutr-sheet">
      <div className="nutr-sheet-top">
        <div className="nutr-meal-picker" ref={mealPickerRef}>
          <button
            type="button"
            className="nutr-meal-trigger"
            aria-haspopup="listbox"
            aria-expanded={mealMenuOpen}
            aria-label={t('Meal')}
            onClick={() => setMealMenuOpen(o => !o)}
          >
            <h3>{t('Add to {0}', mealLabelOf(meal))}</h3>
            <Icon name="chevronDown" className={'nutr-meal-chev' + (mealMenuOpen ? ' open' : '')} />
          </button>
          {mealMenuOpen && (
            <div className="nutr-meal-menu" role="listbox" aria-label={t('Meal')}>
              {MEAL_TYPES.map(m => (
                <button
                  key={m}
                  type="button"
                  role="option"
                  aria-selected={m === meal}
                  className={'nutr-meal-opt' + (m === meal ? ' on' : '')}
                  data-meal-option={m}
                  onClick={() => {
                    setMeal(m)
                    setMealMenuOpen(false)
                  }}
                >
                  <span className="nutr-meal-opt-ic" style={{ color: mealTintOf(m) }}>
                    <Icon name={mealIconOf(m)} />
                  </span>
                  <span className="nutr-meal-opt-lbl">{mealLabelOf(m)}</span>
                  {m === meal && <Icon name="check" className="nutr-meal-chk" />}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="row gap-2">
          {mode !== 'quick' ? (
            <Button
              size="sm"
              variant="tinted"
              type="button"
              onClick={() => openCustomFoodForm({ prefillBarcode: '', prefillName: query.trim() })}
              aria-label={t('Create custom food')}
            >
              <Icon name="plus" />
              <span>{t('Custom food')}</span>
            </Button>
          ) : (
            <Button size="sm" variant="ghost" type="button" onClick={() => setMode('library')}>
              {t('Back')}
            </Button>
          )}
        </div>
      </div>

      {mode !== 'quick' && (
        <div className="nutr-mode-tabs" role="tablist" aria-label={t('Entry mode')}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'library'}
            className={'nutr-mode-tab' + (mode === 'library' ? ' on' : '')}
            data-mode-tab="library"
            onClick={() => setMode('library')}
          >
            <Icon name="magnifier" />
            <span>{t('Search')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'ai'}
            className={'nutr-mode-tab' + (mode === 'ai' ? ' on' : '')}
            data-mode-tab="ai"
            onClick={() => setMode('ai')}
          >
            <Icon name="sparkles" />
            <span>{t('AI Text')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'templates'}
            className={'nutr-mode-tab' + (mode === 'templates' ? ' on' : '')}
            data-mode-tab="templates"
            onClick={() => setMode('templates')}
          >
            <Icon name="clipboard" />
            <span>{t('Templates')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'quick_macros'}
            className={'nutr-mode-tab' + (mode === 'quick_macros' ? ' on' : '')}
            data-mode-tab="quick_macros"
            onClick={() => {
              setName('')
              setServing('')
              setKcal(0)
              setProtein(0)
              setCarbs(0)
              setFat(0)
              setMode('quick_macros')
            }}
          >
            <Icon name="bolt" />
            <span>{t('Quick')}</span>
          </button>
        </div>
      )}

      {sessionAdded.length > 0 && (
        <div className="nutr-multi-bar" data-multi-bar>
          <span>
            <b>{t('{0} added', fmtNum(sessionAdded.length))}</b> · {t('{0} kcal', fmtNum(sessionTotalKcal))}
          </span>
          <Button size="xs" variant="primary" type="button" onClick={close}>
            {t('Done')}
          </Button>
        </div>
      )}

      {mode === 'library' && (
        <div className="nutr-mt">
          <div className="nutr-search-row">
            <SearchField
              value={query}
              onChange={e => setQuery(e.target.value)}
              onClear={() => setQuery('')}
              placeholder={t('Search foods & dishes')}
              aria-label={t('Search foods & dishes')}
            />
            <button
              type="button"
              className="iconbtn nutr-scan-btn"
              aria-label={t('Scan barcode')}
              onClick={() => setScanning(true)}
            >
              <Icon name="qr" />
            </button>
          </div>

          {!query.trim() && (
            <div className="nutr-cat-strip" role="group" aria-label={t('Categories')}>
              {FOOD_CATEGORIES.map(cat => (
                <button
                  key={cat}
                  type="button"
                  className={'nutr-cat-chip' + (category === cat ? ' on' : '')}
                  aria-pressed={category === cat}
                  onClick={() => setCategory(cat)}
                >
                  {categoryLabelOf(cat)}
                </button>
              ))}
            </div>
          )}

          {query.trim() && availableSources.length > 2 && (
            <div className="nutr-cat-strip" role="group" aria-label={t('Sources')}>
              {availableSources.map(src => (
                <button
                  key={src}
                  type="button"
                  className={'nutr-cat-chip' + (sourceFilter === src ? ' on' : '')}
                  aria-pressed={sourceFilter === src}
                  onClick={() => setSourceFilter(src)}
                >
                  {src === 'all' ? t('All') : (sourceBadgeOf(src) || src)}
                </button>
              ))}
            </div>
          )}

          {barcodeNotFound && (
            <div className="nutr-pick-panel" data-barcode-not-found role="status">
              <div className="nutr-pick-hd">
                <div className="nutr-pick-title">
                  <div className="nutr-item-t">
                    <b>{t('Barcode not found')}</b>
                    <span className="nutr-source-badge">{barcodeNotFound}</span>
                  </div>
                  <div className="nutr-item-s">
                    {t('No product matched this barcode. Save it to your foods for instant offline scans.')}
                  </div>
                </div>
                <button
                  type="button"
                  className="iconbtn"
                  onClick={() => setBarcodeNotFound(null)}
                  aria-label={t('Dismiss')}
                >
                  <Icon name="xmark" />
                </button>
              </div>
              <div className="row gap-2">
                <Button
                  variant="primary"
                  icon="plus"
                  type="button"
                  data-save-barcode-food
                  onClick={() => openCustomFoodForm({ prefillBarcode: barcodeNotFound, prefillName: query.trim() })}
                  style={{ flex: 1 }}
                >
                  {t('Save custom food with this barcode')}
                </Button>
                <Button
                  variant="tinted"
                  icon="qr"
                  type="button"
                  onClick={() => {
                    setBarcodeNotFound(null)
                    setScanning(true)
                  }}
                >
                  {t('Scan again')}
                </Button>
              </div>
            </div>
          )}

          {picked && previewPicked && (
            <div className="nutr-pick-panel" data-pick-panel>
              <div className="nutr-pick-hd">
                <div className="nutr-pick-title">
                  <div className="nutr-item-t">
                    <b>{picked.name}</b>
                    {sourceBadgeOf(picked.source) && (
                      <span className="nutr-source-badge">{sourceBadgeOf(picked.source)}</span>
                    )}
                  </div>
                  {picked.brand && <div className="nutr-food-brand">{picked.brand}</div>}
                </div>
                <button type="button" className="iconbtn" onClick={() => setPicked(null)} aria-label={t('Clear')}>
                  <Icon name="xmark" />
                </button>
              </div>

              <div className="nutr-gram-row">
                <button
                  type="button"
                  className="nutr-nudge-btn"
                  aria-label={t('Decrease grams')}
                  onClick={() => {
                    const cur = isValidGrams ? parsedGrams : defaultGramsOf(picked)
                    setGramsText(String(Math.max(1, Math.round(cur - stepNudge))))
                  }}
                >
                  −{stepNudge}
                </button>
                <div className="nutr-gram-input-wrap">
                  <input
                    type="text"
                    inputMode="decimal"
                    pattern="[0-9]*[.,]?[0-9]*"
                    aria-label={t('Grams')}
                    className="inp nutr-qty-input"
                    value={gramsText}
                    onChange={e => setGramsText(e.target.value)}
                    placeholder="0"
                  />
                  <span className="nutr-gram-unit">g</span>
                </div>
                <button
                  type="button"
                  className="nutr-nudge-btn"
                  aria-label={t('Increase grams')}
                  onClick={() => {
                    const cur = isValidGrams ? parsedGrams : defaultGramsOf(picked)
                    setGramsText(String(Math.min(5000, Math.round(cur + stepNudge))))
                  }}
                >
                  +{stepNudge}
                </button>
              </div>

              <div className="nutr-mult-chips">
                {smartGramPresets(picked).map(g => (
                  <button
                    key={g}
                    type="button"
                    className={'nutr-chip' + (parsedGrams === g ? ' on' : '')}
                    aria-pressed={parsedGrams === g}
                    onClick={() => setGramsText(String(g))}
                  >
                    {g} g
                  </button>
                ))}
              </div>

              <div className="nutr-pick-preview">
                <b>{t('{0} kcal', fmtNum(previewPicked.kcal))}</b>
                <span>· {t('P {0}g · C {1}g · F {2}g', fmtNum(previewPicked.protein), fmtNum(previewPicked.carbs), fmtNum(previewPicked.fat))}</span>
              </div>

              <div className={'nutr-impact' + (afterAddOver ? ' over' : '')}>
                {t('After adding: {0} / {1} kcal', fmtNum(afterAddKcal), fmtNum(goals.kcal))}
              </div>

              <div className="row gap-2">
                <Button
                  variant="primary"
                  type="button"
                  disabled={!isValidGrams}
                  onClick={() => isValidGrams && logFoodWithGrams(picked, scaledPicked, false)}
                  style={{ flex: 1 }}
                >
                  {t('Add to {0}', mealLabelOf(meal))}
                </Button>
                <Button
                  variant="tinted"
                  type="button"
                  disabled={!isValidGrams}
                  onClick={() => isValidGrams && logFoodWithGrams(picked, scaledPicked, true)}
                >
                  {t('+ Add & more')}
                </Button>
                {picked.source && picked.source !== 'custom' && (
                  <Button
                    variant="tinted"
                    type="button"
                    onClick={() => pinToCustomFoods(picked)}
                    aria-label={t('Save copy to my foods')}
                  >
                    <Icon name="star" />
                  </Button>
                )}
              </div>
            </div>
          )}

          {searching && (
            <div className="muted small" style={{ margin: '10px 0' }}>
              {t('Searching foods...')}
            </div>
          )}

          <div className="nutr-library">
            {categoryItems.length > 0 && (
              <div>
                <div className="sect-t">{categoryLabelOf(category)}</div>
                <div className="nutr-food-list">
                  {categoryItems.map(f => renderFoodCandidate(f, `cat:${f.id}`))}
                </div>
              </div>
            )}

            {favoriteFoods.length > 0 && category === 'all' && (
              <div data-section="favorites">
                <div className="sect-t">{t('Favourites')}</div>
                <div className="nutr-food-list">
                  {favoriteFoods.map(f => renderFoodCandidate(f, `fav:${f.id}`))}
                </div>
              </div>
            )}

            {!qNorm && filteredRecent.length > 0 && category === 'all' && (
              <div data-section="recent" className={favoriteFoods.length > 0 ? 'nutr-mt' : ''}>
                <div className="sect-t">{t('Recent')}</div>
                <div className="nutr-food-list">
                  {filteredRecent.map((f, i) => renderFoodCandidate(f, `r:${f.foodId || f.name}:${i}`))}
                </div>
              </div>
            )}

            {mealFrequents.length > 0 && (
              <div
                data-section="frequent"
                className={favoriteFoods.length > 0 || filteredRecent.length > 0 ? 'nutr-mt' : ''}
              >
                <div className="sect-t">{t('Frequent in {0}', mealLabelOf(meal))}</div>
                <div className="nutr-food-list">
                  {mealFrequents.map((f, i) => renderFoodCandidate(f, `mf:${f.id || f.name}:${i}`))}
                </div>
              </div>
            )}

            {otherSavedFoods.length > 0 && category === 'all' && (
              <div
                data-section="saved"
                className={favoriteFoods.length > 0 || (!qNorm && filteredRecent.length > 0) || mealFrequents.length > 0 ? 'nutr-mt' : ''}
              >
                <div className="sect-t">{t('Saved foods')}</div>
                <div className="nutr-food-list">
                  {otherSavedFoods.map(f => renderFoodCandidate(f, `s:${f.id}`))}
                </div>
              </div>
            )}

            {qNorm && filteredRecent.length > 0 && category === 'all' && (
              <div
                data-section="recent"
                className={favoriteFoods.length > 0 || otherSavedFoods.length > 0 ? 'nutr-mt' : ''}
              >
                <div className="sect-t">{t('Recent')}</div>
                <div className="nutr-food-list">
                  {filteredRecent.map((f, i) => renderFoodCandidate(f, `r:${f.foodId || f.name}:${i}`))}
                </div>
              </div>
            )}

            {visibleExternalHits.length > 0 && (
              <div
                data-section="results"
                className={favoriteFoods.length > 0 || otherSavedFoods.length > 0 || filteredRecent.length > 0 ? 'nutr-mt' : ''}
              >
                <div className="sect-t">{t('Search results')}</div>
                <div className="nutr-food-list">
                  {visibleExternalHits.map(f => renderFoodCandidate(f, f.id || f.name))}
                </div>
              </div>
            )}

            {query.trim() && visibleExternalHits.length === 0 && filteredSaved.length === 0 && filteredRecent.length === 0 && !searching && (
              <div className="nutr-sheet-empty">
                <div className="nutr-sheet-empty-t">{t('No matching foods')}</div>
                <div className="muted small" style={{ margin: '4px 0 12px' }}>
                  {t('Can’t find what you’re looking for?')}
                </div>
                <Button
                  variant="tinted"
                  icon="plus"
                  type="button"
                  onClick={() => openCustomFoodForm({ prefillBarcode: '', prefillName: query.trim() })}
                >
                  {t('Create custom food')}
                </Button>
              </div>
            )}

            {!picked && (
              <div className="nutr-foot-create">
                <Button
                  variant="plain"
                  className="dim small"
                  type="button"
                  onClick={() => openCustomFoodForm({ prefillBarcode: '', prefillName: query.trim() })}
                >
                  <Icon name="plus" />
                  <span>{t('Create custom food')}</span>
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {mode === 'ai' && (
        <div className="nutr-mt nutr-ai-box" data-ai-mode>
          <label className="sect-t">{t('Describe your meal')}</label>
          <textarea
            className="inp nutr-ai-textarea"
            rows={3}
            value={aiText}
            onChange={e => setAiText(e.target.value)}
            placeholder={t('e.g. 200g chicken breast, 150g rice, 1 tbsp olive oil')}
            aria-label={t('Describe your meal')}
          />
          <div className="nutr-cat-strip" style={{ marginTop: 8 }}>
            {[
              t('200g chicken breast, 150g rice, 1 tbsp olive oil'),
              t('2 boiled eggs, 2 slices bread, 50g white cheese'),
            ].map(sample => (
              <button
                key={sample}
                type="button"
                className="nutr-cat-chip"
                onClick={() => setAiText(sample)}
              >
                {sample}
              </button>
            ))}
          </div>

          <Button
            variant="primary"
            icon="sparkles"
            type="button"
            disabled={!aiText.trim() || aiParsing}
            onClick={() => handleAnalyzeText()}
            style={{ width: '100%', marginTop: 10 }}
          >
            {aiParsing ? t('Analyzing...') : t('Analyze meal')}
          </Button>

          {aiItems.length > 0 && (
            <div className="nutr-mt">
              <div className="nutr-ai-hdr">
                <span className="sect-t" style={{ margin: 0 }}>{t('Detected foods')}</span>
                <span className="nutr-source-badge">
                  {aiSource === 'ai' ? t('AI Coach') : t('Smart parser')}
                </span>
              </div>
              <div className="nutr-food-list" style={{ marginTop: 8 }}>
                {aiItems.map(it => (
                  <div key={it.id} className="nutr-ai-card" data-ai-item>
                    <input
                      type="checkbox"
                      checked={it.checked}
                      onChange={() => toggleAiItem(it.id)}
                      aria-label={it.name}
                      className="nutr-ai-chk"
                    />
                    <div className="nutr-ai-info">
                      <div className="nutr-item-t">{it.name}</div>
                      <div className="nutr-item-s">
                        {t('{0} kcal', fmtNum(it.kcal))} · {t('P {0}g · C {1}g · F {2}g', fmtNum(it.protein), fmtNum(it.carbs), fmtNum(it.fat))}
                      </div>
                    </div>
                    <div className="nutr-ai-gram">
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={t('Grams')}
                        className="inp nutr-ai-gram-inp"
                        value={it.gramsText ?? String(it.grams)}
                        onChange={e => updateAiItemGrams(it.id, e.target.value)}
                      />
                      <span>g</span>
                    </div>
                  </div>
                ))}
              </div>
              <div className="nutr-sheet-actions">
                <Button
                  variant="primary"
                  type="button"
                  disabled={!aiChecked.length}
                  onClick={commitAiItems}
                >
                  {t('Add {0} items ({1} kcal)', fmtNum(aiChecked.length), fmtNum(aiTotalKcal))}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {mode === 'templates' && (
        <div className="nutr-mt" data-templates-mode>
          {templates.length === 0 ? (
            <div className="nutr-sheet-empty">
              <div className="nutr-sheet-empty-t">{t('No saved meal templates')}</div>
              <div className="muted small">
                {t('Save any meal from the Nutrition screen to reuse it with one tap.')}
              </div>
            </div>
          ) : (
            <div className="nutr-food-list">
              {templates.map(tpl => {
                const totKcal = tpl.items.reduce((s, it) => s + (it.kcal || 0), 0)
                const totP = Math.round(tpl.items.reduce((s, it) => s + (it.protein || 0), 0) * 10) / 10
                const totC = Math.round(tpl.items.reduce((s, it) => s + (it.carbs || 0), 0) * 10) / 10
                const totF = Math.round(tpl.items.reduce((s, it) => s + (it.fat || 0), 0) * 10) / 10
                const preview = tpl.items.map(it => `${it.grams || 100} g ${it.name}`).join(', ')
                return (
                  <div key={tpl.id} className="nutr-food-row nutr-tpl-row" data-template-id={tpl.id}>
                    <div className="nutr-food-main" style={{ cursor: 'default' }}>
                      <span className="nutr-item-t">{tpl.name}</span>
                      <span className="nutr-item-s">
                        {t('{0} kcal', fmtNum(totKcal))} · {t('P {0}g · C {1}g · F {2}g', fmtNum(totP), fmtNum(totC), fmtNum(totF))}
                      </span>
                      <span className="nutr-food-brand">{preview}</span>
                    </div>
                    <button
                      type="button"
                      className="iconbtn"
                      aria-label={t('Delete template')}
                      onClick={() => handleDeleteTemplate(tpl.id)}
                    >
                      <Icon name="trash" />
                    </button>
                    <button
                      type="button"
                      className="iconbtn nutr-quick-plus"
                      aria-label={t('Add {0}', tpl.name)}
                      onClick={() => handleLogTemplate(tpl)}
                    >
                      <Icon name="plus" />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {mode === 'quick_macros' && (
        <div className="nutr-mt" data-quick-macros-mode>
          <label className="sect-t">{t('Label (optional)')}</label>
          <TextField
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder={t('e.g. Restaurant lunch, Post-workout')}
            aria-label={t('Label (optional)')}
          />

          <div className="nutr-form-grid nutr-mt">
            <div className="nutr-num-cell">
              <label className="nutr-num-lbl">{t('Calories')} (kcal)</label>
              <NumberField value={kcal} decimal={false} onChange={v => setKcal(v ?? 0)} aria-label={t('Calories')} />
            </div>
            <div className="nutr-num-cell">
              <label className="nutr-num-lbl">{t('Protein')} (g)</label>
              <NumberField value={protein} decimal onChange={v => setProtein(v ?? 0)} aria-label={t('Protein')} />
            </div>
            <div className="nutr-num-cell">
              <label className="nutr-num-lbl">{t('Carbs')} (g)</label>
              <NumberField value={carbs} decimal onChange={v => setCarbs(v ?? 0)} aria-label={t('Carbs')} />
            </div>
            <div className="nutr-num-cell">
              <label className="nutr-num-lbl">{t('Fat')} (g)</label>
              <NumberField value={fat} decimal onChange={v => setFat(v ?? 0)} aria-label={t('Fat')} />
            </div>
          </div>

          {autoKcal > 0 && cleanKcal(kcal) !== autoKcal && (
            <button type="button" className="nutr-auto-kcal" onClick={() => setKcal(autoKcal)}>
              <Icon name="calculator" />
              <span>{t('From macros ({0} kcal)', fmtNum(autoKcal))}</span>
            </button>
          )}

          <div className="nutr-sheet-actions">
            <Button variant="primary" type="button" onClick={() => commitQuickAdd(true)} disabled={!canQuickAdd}>
              {t('Add to {0}', mealLabelOf(meal))}
            </Button>
          </div>
        </div>
      )}

      {mode === 'quick' && (
        /* ---- Manual Custom Food Creation Form ---- */
        <div className="nutr-mt">
          <label className="sect-t">{t('Food name')}</label>
          <TextField
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder={t('e.g. Chicken breast, Oats')}
            aria-label={t('Food name')}
          />

          <label className="sect-t nutr-mt">{t('Serving size')}</label>
          <TextField
            value={serving}
            onChange={e => setServing(e.target.value)}
            placeholder={t('e.g. 100 g')}
            aria-label={t('Serving size')}
          />

          <label className="sect-t nutr-mt">{t('Barcode (optional)')}</label>
          <TextField
            value={barcode}
            onChange={e => setBarcode(e.target.value)}
            inputMode="numeric"
            placeholder={t('e.g. 8690000000000')}
            aria-label={t('Barcode (optional)')}
          />

          <div className="nutr-form-grid nutr-mt">
            <div className="nutr-num-cell">
              <label className="nutr-num-lbl">{t('Calories')} (kcal)</label>
              <NumberField value={kcal} decimal={false} onChange={v => setKcal(v ?? 0)} aria-label={t('Calories')} />
            </div>
            <div className="nutr-num-cell">
              <label className="nutr-num-lbl">{t('Protein')} (g)</label>
              <NumberField value={protein} decimal onChange={v => setProtein(v ?? 0)} aria-label={t('Protein')} />
            </div>
            <div className="nutr-num-cell">
              <label className="nutr-num-lbl">{t('Carbs')} (g)</label>
              <NumberField value={carbs} decimal onChange={v => setCarbs(v ?? 0)} aria-label={t('Carbs')} />
            </div>
            <div className="nutr-num-cell">
              <label className="nutr-num-lbl">{t('Fat')} (g)</label>
              <NumberField value={fat} decimal onChange={v => setFat(v ?? 0)} aria-label={t('Fat')} />
            </div>
          </div>

          {autoKcal > 0 && cleanKcal(kcal) !== autoKcal && (
            <button type="button" className="nutr-auto-kcal" onClick={() => setKcal(autoKcal)}>
              <Icon name="calculator" />
              <span>{t('From macros ({0} kcal)', fmtNum(autoKcal))}</span>
            </button>
          )}

          <div className="sect-b nutr-mt">
            <Row icon="star" iconTint="var(--gold)" title={t('Save to my foods')}>
              <Switch
                checked={saveCustom && Boolean(name.trim())}
                onChange={setSaveCustom}
                disabled={!name.trim()}
                aria-label={t('Save to my foods')}
              />
            </Row>
          </div>

          <div className="nutr-sheet-actions">
            <Button variant="primary" type="button" onClick={() => commitQuickAdd(false, true)} disabled={!canQuickAdd}>
              {t('Add to {0}', mealLabelOf(meal))}
            </Button>
            {saveCustom && Boolean(name.trim()) && (
              <Button variant="tinted" type="button" onClick={() => commitQuickAdd(false, false)}>
                {t('Save food only')}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
