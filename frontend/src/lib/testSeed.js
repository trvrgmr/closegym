// Realistic 3-month (90-day) holistic test dataset for development/testing (?seed=test).
// Covers workouts (+ watch HR), nutrition (macros, water, templates, custom foods, cheat/busy/unlogged days),
// bodyweight + targetW + rateGoal, body fat % & measurements, sleep/steps/activeMin/energy, and Turkish dayNotes.

import { buildDemoState } from './demoSeed.js'
import { isoOf, uid } from './format.js'
import { scaleFoodGrams, shiftISO } from './nutrition.js'

function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const r1 = n => Math.round(n * 10) / 10
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

const NUTRITION_GOALS = { kcal: 2250, protein: 165, carbs: 230, fat: 72 }

// Canonical Turkish foods with per100g macros
const FOODS = {
  yulaf: { name: 'Yulaf Ezmesi', per100g: { kcal: 375, protein: 13.5, carbs: 60, fat: 7 } },
  yumurta: { name: 'Haşlanmış Yumurta', per100g: { kcal: 155, protein: 13, carbs: 1.1, fat: 11 } },
  peynir: { name: 'Az Yağlı Beyaz Peynir', per100g: { kcal: 225, protein: 17, carbs: 2, fat: 16 } },
  ekmek: { name: 'Tam Buğday Ekmeği', per100g: { kcal: 247, protein: 10.5, carbs: 43, fat: 3.2 } },
  tavuk: { name: 'Izgara Tavuk Göğsü', per100g: { kcal: 165, protein: 31, carbs: 0, fat: 3.6 } },
  pilav: { name: 'Basmati Pirinç Pilavı (Pişmiş)', per100g: { kcal: 130, protein: 2.7, carbs: 28, fat: 0.4 } },
  yogurt: { name: 'Süzme Yoğurt', per100g: { kcal: 96, protein: 9.5, carbs: 4, fat: 4.5 } },
  mercimek: { name: 'Mercimek Çorbası', per100g: { kcal: 64, protein: 3.5, carbs: 9.8, fat: 1.2 } },
  somon: { name: 'Somon Izgara', per100g: { kcal: 208, protein: 20, carbs: 0, fat: 13 } },
  patates: { name: 'Haşlanmış Patates', per100g: { kcal: 87, protein: 1.9, carbs: 20, fat: 0.1 } },
  kofte: { name: 'Izgara Dana Köfte', per100g: { kcal: 235, protein: 22, carbs: 4, fat: 14.5 } },
  bulgur: { name: 'Bulgur Pilavı', per100g: { kcal: 115, protein: 3.4, carbs: 23, fat: 1.2 } },
  zeytinyagi: { name: 'Zeytinyağı', per100g: { kcal: 884, protein: 0, carbs: 0, fat: 100 } },
  whey: { name: 'Whey Protein Tozu', per100g: { kcal: 390, protein: 78, carbs: 7, fat: 4.5 } },
  muz: { name: 'Muz', per100g: { kcal: 89, protein: 1.1, carbs: 22.8, fat: 0.3 } },
  badem: { name: 'Çiğ Badem', per100g: { kcal: 579, protein: 21, carbs: 21.5, fat: 49.9 } },
  brokoli: { name: 'Haşlanmış Brokoli', per100g: { kcal: 35, protein: 2.4, carbs: 7.2, fat: 0.4 } },
  salata: { name: 'Mevsim Salata', per100g: { kcal: 28, protein: 1.2, carbs: 4.5, fat: 0.4 } },
  simit: { name: 'Susamlı Simit', per100g: { kcal: 310, protein: 9.2, carbs: 56, fat: 5.5 } },
  tost: { name: 'Kaşarlı Tost', per100g: { kcal: 295, protein: 13, carbs: 32, fat: 12.5 } },
  iskender: { name: 'İskender Kebap', per100g: { kcal: 245, protein: 14, carbs: 19, fat: 12.5 } },
  pizza: { name: 'Karışık Pizza', per100g: { kcal: 266, protein: 11, carbs: 33, fat: 10 } },
  burger: { name: 'Hamburger & Patates Menü', per100g: { kcal: 285, protein: 12.5, carbs: 29, fat: 13.5 } },
  baklava: { name: 'Fıstıklı Baklava', per100g: { kcal: 428, protein: 6.5, carbs: 48, fat: 23 } },
}

function makeEntry(foodKey, grams, atMs) {
  const food = FOODS[foodKey]
  const scaled = scaleFoodGrams({ per100g: food.per100g }, grams)
  return {
    id: uid(),
    name: food.name,
    serving: scaled.serving,
    qty: 1,
    kcal: scaled.kcal,
    protein: scaled.protein,
    carbs: scaled.carbs,
    fat: scaled.fat,
    at: atMs,
  }
}

export function buildRealisticTestState(now = new Date()) {
  const r = rng(20261215)
  const base = buildDemoState()
  const todayDate = new Date(now)
  todayDate.setHours(12, 0, 0, 0)
  const today = isoOf(todayDate)
  const stampBase = Date.now() - 10000

  // Enrich base workouts with watch HR on ~70% of sessions
  const workouts = (base.workouts || []).map((w, idx) => {
    const hasHr = r() < 0.72
    if (!hasHr) return w
    const isLeg = String(w.name || '').toLowerCase().includes('leg')
    const avg = Math.round((isLeg ? 136 : 124) + r() * 14)
    const max = Math.round(avg + 22 + r() * 16)
    return { ...w, id: w.id || `tw-${idx}`, hr: { avg, max } }
  })

  // Generate 90 days of human-like nutritionLogs, wellness, and correlated bodyweight
  const DAYS = 90
  const nutritionLogs = {}
  const bodyweight = []
  const cheatDates = new Set()

  // Pick realistic day types for each day
  for (let offset = DAYS - 1; offset >= 0; offset--) {
    const dateISO = shiftISO(today, -offset)
    const dObj = new Date(dateISO + 'T12:00:00')
    const dow = dObj.getDay() // 0 Sun .. 6 Sat
    const isToday = offset === 0
    const isWeekend = dow === 5 || dow === 6 || dow === 0
    const dayTs = dObj.getTime()

    let mode = 'target'
    if (isToday) {
      mode = 'partial_today'
    } else if (offset <= 6) {
      // Last 7 days: keep realistic mix with 1 off-target weekend/cheat day and 1 short-busy day
      if (offset === 2 && isWeekend) mode = 'cheat'
      else if (dow === 6) mode = 'cheat'
      else if (offset === 4) mode = 'busy'
      else mode = 'target'
    } else {
      const roll = r()
      if (roll < 0.11) mode = 'unlogged'
      else if (isWeekend && roll < 0.36) mode = 'cheat'
      else if (!isWeekend && roll < 0.19) mode = 'cheat'
      else if (roll < 0.30) mode = 'busy'
      else mode = 'target'
    }

    if (mode === 'cheat') cheatDates.add(dateISO)

    // Daily wellness (~88% coverage overall, 100% on last 7 days)
    const logWellness = isToday || offset <= 6 || r() < 0.88
    let wellness = null
    if (logWellness) {
      const badNight = offset === 3 || offset === 1 || r() < 0.15
      const sleepHours = badNight
        ? r1(4.8 + r() * 1.0)
        : r1(6.8 + r() * 1.3)
      const sleepQuality = badNight ? (r() < 0.5 ? 1 : 2) : (sleepHours >= 7.5 ? (r() < 0.6 ? 5 : 4) : 3)
      const steps = badNight
        ? Math.round(3400 + r() * 1900)
        : mode === 'cheat'
          ? Math.round(5200 + r() * 3800)
          : Math.round(7200 + r() * 5100)
      const activeMin = badNight
        ? Math.round(15 + r() * 15)
        : Math.round(35 + r() * 50)
      const energy = badNight ? 2 : (sleepHours >= 7.4 ? 4 : 3)
      const hrv = badNight
        ? Math.round(38 + r() * 10)
        : Math.round(56 + r() * 18)
      const restingHr = badNight
        ? Math.round(60 + r() * 6)
        : Math.round(52 + r() * 6)
      wellness = isToday
        ? { sleepHours: 7.7, sleepQuality: 4, steps: 8420, activeMin: 48, energy: 4, hrv: 64, restingHr: 54 }
        : { sleepHours, sleepQuality, steps, activeMin, energy, hrv, restingHr }
    }

    // Daily nutrition & hydration
    const meals = { breakfast: [], lunch: [], dinner: [], snacks: [] }
    let waterMl = 0

    if (mode === 'partial_today') {
      // Today logged through breakfast + lunch + 1250ml water so remaining macros & dinner can be tested
      meals.breakfast = [
        makeEntry('yumurta', 150, dayTs - 12000),
        makeEntry('yulaf', 60, dayTs - 11000),
        makeEntry('ekmek', 60, dayTs - 10000),
      ]
      meals.lunch = [
        makeEntry('tavuk', 190, dayTs - 5000),
        makeEntry('pilav', 180, dayTs - 4000),
        makeEntry('salata', 150, dayTs - 3000),
      ]
      meals.snacks = [
        makeEntry('muz', 120, dayTs - 1000),
      ]
      waterMl = 1250
    } else if (mode === 'target') {
      const varK = r()
      meals.breakfast = varK < 0.5
        ? [makeEntry('yumurta', 180, dayTs), makeEntry('peynir', 50, dayTs), makeEntry('ekmek', 70, dayTs), makeEntry('zeytinyagi', 5, dayTs)]
        : [makeEntry('yulaf', 80, dayTs), makeEntry('whey', 30, dayTs), makeEntry('muz', 120, dayTs), makeEntry('badem', 15, dayTs)]
      meals.lunch = [
        makeEntry('tavuk', Math.round(180 + r() * 40), dayTs + 1000),
        makeEntry('pilav', Math.round(180 + r() * 60), dayTs + 1200),
        makeEntry('yogurt', 150, dayTs + 1300),
        makeEntry('zeytinyagi', 10, dayTs + 1400),
      ]
      meals.dinner = varK < 0.35
        ? [makeEntry('somon', 180, dayTs + 2000), makeEntry('patates', 220, dayTs + 2200), makeEntry('brokoli', 160, dayTs + 2400)]
        : [makeEntry('kofte', 170, dayTs + 2000), makeEntry('bulgur', 180, dayTs + 2200), makeEntry('salata', 180, dayTs + 2400)]
      meals.snacks = [
        makeEntry('whey', 30, dayTs + 3000),
        makeEntry('badem', 20, dayTs + 3200),
      ]
      waterMl = [2000, 2250, 2500, 2750, 3000][Math.floor(r() * 5)]
    } else if (mode === 'cheat') {
      meals.breakfast = [makeEntry('simit', 120, dayTs), makeEntry('peynir', 60, dayTs)]
      meals.lunch = [makeEntry('tavuk', 150, dayTs + 1000), makeEntry('pilav', 150, dayTs + 1200)]
      meals.dinner = r() < 0.5
        ? [makeEntry('iskender', 360, dayTs + 2000), makeEntry('baklava', 120, dayTs + 2200)]
        : [makeEntry('pizza', 420, dayTs + 2000), makeEntry('burger', 240, dayTs + 2200)]
      meals.snacks = [makeEntry('badem', 35, dayTs + 3000)]
      waterMl = [1250, 1500, 1750][Math.floor(r() * 3)]
    } else if (mode === 'busy') {
      meals.breakfast = [makeEntry('tost', 140, dayTs)]
      meals.lunch = [makeEntry('mercimek', 300, dayTs + 1000), makeEntry('ekmek', 80, dayTs + 1200)]
      meals.dinner = [makeEntry('kofte', 140, dayTs + 2000), makeEntry('salata', 150, dayTs + 2200)]
      waterMl = [1000, 1250, 1500][Math.floor(r() * 3)]
    }

    if (mode !== 'unlogged' || wellness) {
      nutritionLogs[dateISO] = {
        meals,
        ...(waterMl > 0 ? { waterMl } : {}),
        ...(wellness ? { wellness } : {}),
        _ts: stampBase - offset * 1000,
      }
    }

    // Bodyweight (~3 weigh-ins per week: Mon, Wed, Sat + yesterday/today context)
    if (dow === 1 || dow === 3 || dow === 6 || offset === 1 || isToday) {
      const progress = (DAYS - 1 - offset) / (DAYS - 1)
      const trend = 83.2 - progress * 4.6 // 83.2 kg -> 78.6 kg over 3 months
      const prevDay = shiftISO(dateISO, -1)
      const cheatBump = cheatDates.has(prevDay) ? 0.7 + r() * 0.4 : 0
      const jitter = (r() - 0.5) * 0.5
      const w = r1(trend + cheatBump + jitter)
      bodyweight.push({ d: dateISO, w, t: new Date(dateISO + 'T07:45:00').getTime() })
    }
  }

  // Day notes across the 3 months in canonical { tag, text, _ts } format
  const noteSeeds = [
    [68, 'rest', 'Hafta sonu aile ziyareti, antrenman pazartesiye kaydırıldı'],
    [54, 'travel', '3 günlük iş seyahati; otelde yürüyüş yaptım ama makro tutturamadım'],
    [41, 'sick', 'Hafif soğuk algınlığı, su ve uykuya odaklandım'],
    [29, 'injured', 'Sağ omuz ön kısımda hafif gerginlik; bench ağırlığını kıstım'],
    [18, 'travel', 'Şehir dışı etkinlik, dışarıda yüksek karbonhidratlı yemek'],
    [9, 'rest', 'Yoğun iş günü nedeniyle ekstra dinlenme, adım hedefine yakınım'],
    [3, null, 'Uyku kısa kaldı (5 saat), antrenmanda RIR biraz yüksek hissettim'],
    [1, null, 'Bacak sonrası toparlanma iyi, su tüketimini artırdım'],
  ]
  const dayNotes = {}
  for (const [ago, tag, text] of noteSeeds) {
    const iso = shiftISO(today, -ago)
    dayNotes[iso] = {
      ...(tag ? { tag } : {}),
      text,
      _ts: stampBase - ago * 1000,
    }
  }

  const customFoods = [
    {
      id: 'cf-test-yulaf',
      name: 'Yulaf Ezmesi (Ev)',
      serving: '80 g',
      gramsPerServing: 80,
      per100g: FOODS.yulaf.per100g,
      ...scaleFoodGrams({ per100g: FOODS.yulaf.per100g }, 80),
      fav: true,
      _ts: stampBase,
    },
    {
      id: 'cf-test-tavuk',
      name: 'Izgara Tavuk Göğsü',
      serving: '200 g',
      gramsPerServing: 200,
      per100g: FOODS.tavuk.per100g,
      ...scaleFoodGrams({ per100g: FOODS.tavuk.per100g }, 200),
      fav: true,
      _ts: stampBase + 1,
    },
    {
      id: 'cf-test-whey',
      name: 'Whey Protein Shake',
      serving: '30 g',
      gramsPerServing: 30,
      per100g: FOODS.whey.per100g,
      ...scaleFoodGrams({ per100g: FOODS.whey.per100g }, 30),
      fav: true,
      _ts: stampBase + 2,
    },
    {
      id: 'cf-test-yumurta',
      name: 'Haşlanmış Yumurta (3 adet)',
      serving: '165 g',
      gramsPerServing: 165,
      per100g: FOODS.yumurta.per100g,
      ...scaleFoodGrams({ per100g: FOODS.yumurta.per100g }, 165),
      fav: false,
      _ts: stampBase + 3,
    },
  ]

  const mealTemplates = [
    {
      id: 'tpl-test-kahvalti',
      name: 'Sabah Protein Kahvaltısı (618 kcal)',
      items: [
        makeEntry('yulaf', 70, stampBase),
        makeEntry('yumurta', 150, stampBase),
        makeEntry('badem', 20, stampBase),
      ],
      _ts: stampBase,
    },
    {
      id: 'tpl-test-post',
      name: 'Antrenman Sonrası Tavuk & Pilav (653 kcal)',
      items: [
        makeEntry('tavuk', 200, stampBase),
        makeEntry('pilav', 200, stampBase),
        makeEntry('yogurt', 100, stampBase),
      ],
      _ts: stampBase + 1,
    },
    {
      id: 'tpl-test-shake',
      name: 'Hızlı Whey & Muz Ara Öğün (224 kcal)',
      items: [
        makeEntry('whey', 30, stampBase),
        makeEntry('muz', 120, stampBase),
      ],
      _ts: stampBase + 2,
    },
  ]

  return {
    ...base,
    lang: 'tr',
    workouts,
    bodyweight,
    targetW: 76,
    rateGoal: { dir: 'lose', by: 'w', lo: 0.25, hi: 0.5 },
    nutritionGoals: { ...NUTRITION_GOALS },
    nutritionLogs,
    customFoods,
    mealTemplates,
    dayNotes,
    _ts: Date.now(),
  }
}
