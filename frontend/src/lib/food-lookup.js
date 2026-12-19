/**
 * External food database lookup client with bounded LRU localStorage cache
 * and fallback cascade: Local Built-in -> Wger Nutrition -> Open Food Facts -> USDA FoodData Central.
 */

import { cleanKcal, cleanMacro } from "./nutrition.js";
import { foldTurkish, searchBuiltinFoods } from "./foods-catalogue.js";

const CACHE_KEY = "gym_food_cache_v1";
const CACHE_MAX = 100;
const USER_AGENT = "OpenGymTracker-Android/1.0 (contact: info@opengym.local)";

export const TR_FOOD_TOKENS = new Set([
  "tavuk", "yumurta", "ekmek", "peynir", "pilav", "kofte", "mercimek", "corba", "yogurt", "ayran",
  "doner", "simit", "borek", "makarna", "pirinc", "sut", "ahududu", "elma", "muz", "armut", "kiraz",
  "cilek", "karpuz", "kavun", "patates", "domates", "salatalik", "biber", "sogan", "sarimsak",
  "fasulye", "nohut", "bulgur", "kiyma", "et", "dana", "kuzu", "hindi", "balik", "ton",
  "somon", "zeytin", "bal", "recel", "tereyagi", "kasar", "lahmacun", "pide", "manti",
  "dolma", "sarma", "baklava", "kunefe", "lokum", "cay", "kahve", "salata", "tost", "gozleme",
  "menemen", "sucuk", "pastirma", "kefir", "helva", "tahin", "pekmez", "findik", "ceviz",
  "badem", "uzum", "kayisi", "incir", "portakal", "mandalina", "limon", "havuc", "ispanak",
  "kabak", "patlican", "misir", "yulaf", "kurabiye", "kek", "cikolata", "dondurma",
  "porsiyon", "servis", "adet", "dilim", "bardak", "kasik", "tabak"
]);

export function detectQueryLang(query) {
  const q = String(query || "").trim();
  if (!q) return "en";

  // Check for Turkish specific characters
  if (/[çğıöşüÇĞIİÖŞÜ]/.test(q)) {
    return "tr";
  }

  // ASCII folding and tokenization
  const folded = q
    .replace(/İ/g, "i").replace(/I/g, "i").replace(/ı/g, "i")
    .replace(/Ğ/g, "g").replace(/ğ/g, "g")
    .replace(/Ü/g, "u").replace(/ü/g, "u")
    .replace(/Ş/g, "s").replace(/ş/g, "s")
    .replace(/Ö/g, "o").replace(/ö/g, "o")
    .replace(/Ç/g, "c").replace(/ç/g, "c")
    .toLowerCase();

  const words = folded.split(/[^a-z0-9]+/).filter(Boolean);
  for (const w of words) {
    if (TR_FOOD_TOKENS.has(w)) {
      return "tr";
    }
  }

  return "en";
}

function loadCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const parsed = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveCache(cache) {
  try {
    const keys = Object.keys(cache);
    if (keys.length > CACHE_MAX) {
      const sorted = keys.sort((a, b) => (cache[a]?._at || 0) - (cache[b]?._at || 0));
      for (const k of sorted.slice(0, keys.length - CACHE_MAX)) {
        delete cache[k];
      }
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // quota exceeded or storage disabled
  }
}

export function cacheFoodItem(item) {
  if (!item || !item.name) return;
  const cache = loadCache();
  const normBc = item.barcode ? normalizeBarcode(item.barcode) : "";
  const key = normBc ? `bc:${normBc}` : (item.id || `n:${item.name.toLowerCase()}|${item.serving || ""}`);
  cache[key] = { ...item, _at: Date.now() };
  saveCache(cache);
}

export function getCachedFood(key) {
  const cache = loadCache();
  return cache[key] || null;
}

/** Searches previously fetched external foods stored in localStorage cache using Turkish-folded tokens. */
export function searchCachedFoods(query, limit = 8) {
  const qNorm = foldTurkish(String(query || "").trim());
  if (!qNorm) return [];
  const tokens = qNorm.split(/\s+/).filter(Boolean);
  const cache = loadCache();
  const hits = [];
  for (const item of Object.values(cache)) {
    if (!item || !item.name) continue;
    const hay = foldTurkish(`${item.name} ${item.brand || ""}`);
    if (tokens.every(t => hay.includes(t))) {
      hits.push(item);
    }
  }
  hits.sort((a, b) => (b._at || 0) - (a._at || 0));
  return hits.slice(0, limit);
}

/**
 * Normalizes Open Food Facts product JSON to OpenGym nutrition schema.
 * Safely parses nutriments with 0 fallback and combines brands if product_name is empty.
 */
export function normalizeOffProduct(p, lang) {
  if (!p) return null;
  const brand = p.brands ? String(p.brands).split(",")[0].trim() : "";
  let name = "";
  if (lang === "tr") {
    name = p.product_name_tr || p.product_name || p.product_name_en || p.generic_name_tr || p.generic_name || "";
  } else if (lang === "en") {
    name = p.product_name_en || p.product_name || p.product_name_tr || p.generic_name_en || p.generic_name || "";
  } else {
    name = p.product_name || p.product_name_en || p.generic_name || p.product_name_tr || "";
  }
  name = String(name).trim();

  // Eğer ürün adı boşsa brands ile product_name birleşimini veya brands göster
  if (!name && brand) {
    name = brand;
  }
  if (!name) return null;

  const nuts = p.nutriments || {};
  const kcalVal = nuts["energy-kcal_100g"] ?? nuts["energy-kcal"] ?? (nuts.energy_100g ? nuts.energy_100g / 4.184 : 0);
  const kcal100 = cleanKcal(kcalVal);
  const prot100 = cleanMacro(nuts.proteins_100g ?? 0);
  const carb100 = cleanMacro(nuts.carbohydrates_100g ?? 0);
  const fat100 = cleanMacro(nuts.fat_100g ?? 0);

  const servingGrams = Number(p.serving_quantity) || (p.serving_size ? parseFloat(String(p.serving_size).replace(",", ".")) : 0) || null;
  const servingLabel = p.serving_size ? String(p.serving_size).trim() : (servingGrams ? `${servingGrams} g` : "100 g");
  const mult = servingGrams && servingGrams > 0 ? servingGrams / 100 : 1;

  return {
    id: "off:" + (p.code || name),
    source: "openfoodfacts",
    barcode: p.code || null,
    name,
    brand: brand || null,
    serving: servingLabel,
    gramsPerServing: servingGrams || 100,
    per100g: {
      kcal: kcal100,
      protein: prot100,
      carbs: carb100,
      fat: fat100,
    },
    kcal: Math.round(kcal100 * mult),
    protein: cleanMacro(prot100 * mult),
    carbs: cleanMacro(carb100 * mult),
    fat: cleanMacro(fat100 * mult),
    image: p.image_front_small_url || null,
  };
}

/**
 * Normalizes Wger nutrition ingredient to OpenGym nutrition schema.
 */
export function normalizeWgerProduct(item) {
  if (!item || !item.name) return null;
  const name = String(item.name).trim();
  if (!name) return null;

  const kcal = cleanKcal(item.energy ?? item.energy_kcal ?? 0);
  const protein = cleanMacro(item.protein);
  const carbs = cleanMacro(item.carbohydrates ?? item.carbs);
  const fat = cleanMacro(item.fat);

  return {
    id: "wger:" + (item.id || item.code || name),
    source: "wger",
    barcode: item.code ? String(item.code).trim() : null,
    name,
    brand: item.brand ? String(item.brand).trim() : null,
    serving: "100 g",
    gramsPerServing: 100,
    per100g: { kcal, protein, carbs, fat },
    kcal,
    protein,
    carbs,
    fat,
  };
}

/**
 * Normalizes USDA FoodData Central item to OpenGym nutrition schema.
 */
export function normalizeUsdaProduct(item) {
  if (!item || !item.description) return null;
  const nutrients = Array.isArray(item.foodNutrients) ? item.foodNutrients : [];
  let kcal = 0, protein = 0, carbs = 0, fat = 0;

  for (const n of nutrients) {
    const name = (n.nutrientName || "").toLowerCase();
    if (name.includes("energy") && (n.unitName === "KCAL" || !kcal)) {
      kcal = Math.round(Number(n.value) || 0);
    } else if (name === "protein") {
      protein = Math.round((Number(n.value) || 0) * 10) / 10;
    } else if (name.includes("carbohydrate")) {
      carbs = Math.round((Number(n.value) || 0) * 10) / 10;
    } else if (name.includes("total lipid") || name === "fat") {
      fat = Math.round((Number(n.value) || 0) * 10) / 10;
    }
  }

  return {
    id: "usda:" + (item.fdcId || item.description),
    source: "usda",
    name: item.description,
    serving: "100 g",
    gramsPerServing: 100,
    per100g: { kcal, protein, carbs, fat },
    kcal,
    protein,
    carbs,
    fat,
  };
}

/**
 * Searches Wger Nutrition ingredient dataset.
 * Supports both /api/v2/ingredient/?name= and /api/v2/ingredient/search/?term= endpoints.
 */
export async function searchWger(query, signal) {
  const q = String(query || "").trim();
  if (!q) return [];
  const sig = signal || AbortSignal.timeout(4000);

  // 1. Try name parameter on official wger REST API
  try {
    const nameUrl = `https://wger.de/api/v2/ingredient/?name=${encodeURIComponent(q)}&format=json&limit=15`;
    const res = await fetch(nameUrl, {
      headers: { "User-Agent": USER_AGENT },
      signal: sig,
    });
    if (res.ok) {
      const data = await res.json();
      const list = Array.isArray(data.results) ? data.results : (Array.isArray(data) ? data : []);
      if (list.length > 0) {
        return dedupeWger(list.map(normalizeWgerProduct).filter(Boolean));
      }
    }
  } catch {
    // continue to fallback
  }

  // 2. Try search/?term= endpoint (or term= param)
  try {
    const searchUrl = `https://wger.de/api/v2/ingredient/search/?term=${encodeURIComponent(q)}&format=json`;
    const res = await fetch(searchUrl, {
      headers: { "User-Agent": USER_AGENT },
      signal: sig,
    });
    if (res.ok) {
      const data = await res.json();
      const list = Array.isArray(data.results) ? data.results : (Array.isArray(data) ? data : []);
      if (list.length > 0) {
        return dedupeWger(list.map(normalizeWgerProduct).filter(Boolean));
      }
    }
  } catch {
    // return empty
  }

  return [];
}

function dedupeWger(items) {
  const seen = new Set();
  const out = [];
  for (const it of items) {
    const key = it.name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(it);
    }
  }
  return out;
}

/**
 * Open Food Facts search API with mandatory User-Agent, robust error logging,
 * and reliable endpoint cascade (.org primary with .net mirror & ASCII fallback).
 */
export async function searchOpenFoodFacts(query, signal, lang = "tr") {
  const q = String(query || "").trim();
  if (!q) return [];
  console.log("OFF API İstek Atılıyor:", q);

  const fields = "code,product_name,product_name_tr,product_name_en,generic_name,generic_name_tr,generic_name_en,brands,nutriments,serving_size,serving_quantity,image_front_small_url";
  const lc = lang || "tr";

  const primaryUrl = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=20&fields=${fields}&lc=${encodeURIComponent(lc)}`;
  const mirrorUrl = `https://world.openfoodfacts.net/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=20&fields=${fields}&lc=${encodeURIComponent(lc)}`;

  // ASCII-normalized query for non-ASCII characters to avoid CGI 503 errors
  const asciiQ = q.replace(/ğ/g, "g").replace(/Ğ/g, "G")
    .replace(/ü/g, "u").replace(/Ü/g, "U")
    .replace(/ş/g, "s").replace(/Ş/g, "S")
    .replace(/ı/g, "i").replace(/İ/g, "I")
    .replace(/ö/g, "o").replace(/Ö/g, "O")
    .replace(/ç/g, "c").replace(/Ç/g, "C");

  const urls = [primaryUrl, mirrorUrl];
  if (asciiQ !== q) {
    urls.push(`https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(asciiQ)}&search_simple=1&action=process&json=1&page_size=20&fields=${fields}&lc=${encodeURIComponent(lc)}`);
    urls.push(`https://world.openfoodfacts.net/cgi/search.pl?search_terms=${encodeURIComponent(asciiQ)}&search_simple=1&action=process&json=1&page_size=20&fields=${fields}&lc=${encodeURIComponent(lc)}`);
  }

  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT },
        signal: signal || AbortSignal.timeout(6000),
      });
      if (!res.ok) {
        console.warn(`OFF API HTTP Hatası [${res.status}]: ${res.statusText} (${url})`);
        continue;
      }
      const data = await res.json();
      console.log("OFF API Sonuç Sayısı:", data.products?.length || 0);
      if (Array.isArray(data.products) && data.products.length > 0) {
        return data.products.map(p => normalizeOffProduct(p, lc)).filter(Boolean);
      }
    } catch (err) {
      console.error("OFF API Network/Parse Hatası:", err?.message || err);
    }
  }

  return [];
}

export function normalizeBarcode(barcode) {
  return String(barcode ?? "").trim().replace(/[\s-]+/g, "");
}

export function barcodesMatch(a, b) {
  const na = normalizeBarcode(a);
  const nb = normalizeBarcode(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (/^\d+$/.test(na) && /^\d+$/.test(nb)) {
    if (na.length === 12 && nb.length === 13 && nb === `0${na}`) return true;
    if (nb.length === 12 && na.length === 13 && na === `0${nb}`) return true;
  }
  return false;
}

export function findCustomFoodByBarcode(barcode, customFoods = []) {
  const code = normalizeBarcode(barcode);
  if (!code || !Array.isArray(customFoods)) return null;
  const matchedCustom = customFoods.find(f => f && f.barcode && barcodesMatch(f.barcode, code));
  if (!matchedCustom) return null;
  return {
    ...matchedCustom,
    barcode: normalizeBarcode(matchedCustom.barcode),
    source: "custom",
  };
}

/**
 * Open Food Facts barcode API lookup
 */
export async function lookupBarcodeOpenFoodFacts(barcode, signal, lang = "tr") {
  const code = normalizeBarcode(barcode);
  if (!code) return null;
  console.log("OFF Barkod İstek Atılıyor:", code);

  const fields = "code,product_name,product_name_tr,product_name_en,generic_name,generic_name_tr,generic_name_en,brands,nutriments,serving_size,serving_quantity,image_front_small_url";
  const lc = lang || "tr";

  const urls = [
    `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${fields}&lc=${encodeURIComponent(lc)}`,
    `https://world.openfoodfacts.net/api/v2/product/${encodeURIComponent(code)}.json?fields=${fields}&lc=${encodeURIComponent(lc)}`,
  ];

  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT },
        signal: signal || AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        console.warn(`OFF Barkod HTTP Hatası [${res.status}] (${url})`);
        continue;
      }
      const data = await res.json();
      if (data.status === 1 && data.product) {
        return normalizeOffProduct(data.product, lc);
      }
    } catch (err) {
      console.error("OFF Barkod Hatası:", err?.message || err);
    }
  }

  return null;
}

/**
 * USDA FoodData Central search API
 */
export async function searchUsda(query, signal) {
  const q = String(query || "").trim();
  if (!q) return [];
  const apiKey = (typeof localStorage !== "undefined" && localStorage.getItem("gym_usda_api_key")) || "DEMO_KEY";
  try {
    // 1. Try local server proxy first
    const proxyUrl = `/api/nutrition/usda?q=${encodeURIComponent(q)}`;
    const res = await fetch(proxyUrl, { signal: signal || AbortSignal.timeout(4000) });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.results) && data.results.length > 0) return data.results;
    }
  } catch {
    // fall through to direct USDA fetch
  }

  // 2. Direct USDA query fallback
  try {
    const usdaUrl = `https://api.nal.usda.gov/fdc/v1/foods/search?query=${encodeURIComponent(q)}&api_key=${encodeURIComponent(apiKey)}&pageSize=10`;
    const res = await fetch(usdaUrl, { signal: signal || AbortSignal.timeout(4000) });
    if (!res.ok) return [];
    const data = await res.json();
    const foods = Array.isArray(data.foods) ? data.foods : [];
    return foods.map(normalizeUsdaProduct).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Looks up a barcode across custom foods (0 ms offline), local cache, and Open Food Facts.
 */
export async function lookupBarcode(barcode, customFoods = [], signal, lang = "tr") {
  const code = normalizeBarcode(barcode);
  if (!code) return null;

  // 1. Search customFoods by normalized barcode FIRST (0 ms offline)
  const matchedCustom = findCustomFoodByBarcode(code, customFoods);
  if (matchedCustom) return matchedCustom;

  // 2. Search LRU local cache (including UPC-A / EAN-13 leading-zero variant)
  const cached = getCachedFood(`bc:${code}`)
    || (code.length === 12 && /^\d+$/.test(code) ? getCachedFood(`bc:0${code}`) : null)
    || (code.length === 13 && code.startsWith("0") ? getCachedFood(`bc:${code.slice(1)}`) : null);
  if (cached) return cached;

  // 3. Query Open Food Facts API
  const item = await lookupBarcodeOpenFoodFacts(code, signal, lang);
  if (item) cacheFoodItem(item);
  return item;
}

/**
 * Searches external food libraries progressively with priority cascade:
 * For 'tr': Yerel Veritabanı + Cache -> Diyetkolik -> Open Food Facts -> Wger -> USDA
 * For 'en': Yerel Veritabanı + Cache -> USDA -> Open Food Facts -> Wger (Diyetkolik skipped)
 * Supports optional `opts = { onProgress, freqMap }` to stream instant local hits before network resolves.
 */
export async function searchExternalFoods(query, lang = "auto", signal, opts = {}) {
  const q = String(query || "").trim();
  if (!q) return [];

  const resolvedLang = (!lang || lang === "auto") ? detectQueryLang(q) : lang;
  const onProgress = typeof opts?.onProgress === "function" ? opts.onProgress : null;
  const freqMap = opts?.freqMap || null;

  const localHits = searchBuiltinFoods(q, resolvedLang, 10, { freqMap }).map(h => ({
    ...h,
    source: "builtin",
    kcal: Math.round(h.per100g.kcal * (h.gramsPerServing / 100)),
    protein: cleanMacro(h.per100g.protein * (h.gramsPerServing / 100)),
    carbs: cleanMacro(h.per100g.carbs * (h.gramsPerServing / 100)),
    fat: cleanMacro(h.per100g.fat * (h.gramsPerServing / 100)),
  }));
  const cachedHits = searchCachedFoods(q, 6);

  let dkHits = [];
  let offHits = [];
  let wgerHits = [];
  let usdaHits = [];

  const buildMerged = () => {
    const out = [];
    const seen = new Map();

    const pushUnique = item => {
      if (!item || !item.name) return;
      const nameNorm = foldTurkish(item.name).replace(/[^a-z0-9]+/g, " ").trim();
      const brandNorm = foldTurkish(item.brand || "").trim();
      const exactKey = `${nameNorm}|${brandNorm}|${String(item.serving || "").toLowerCase()}`;
      if (seen.has(exactKey)) return;

      // Cross-source similarity dedupe: skip duplicate entries with identical normalized name and near-identical 100g kcal
      const kcal100 = Number(item.per100g?.kcal ?? item.kcal) || 0;
      const existingKcal = seen.get(`n:${nameNorm}`);
      if (existingKcal !== undefined && Math.abs(existingKcal - kcal100) <= 15 && !brandNorm) {
        return;
      }

      seen.set(exactKey, true);
      if (existingKcal === undefined) seen.set(`n:${nameNorm}`, kcal100);
      out.push(item);
    };

    for (const h of localHits) pushUnique(h);
    for (const c of cachedHits) pushUnique(c);

    const ordered = resolvedLang === "en"
      ? [usdaHits, offHits, wgerHits]
      : [dkHits, offHits, wgerHits, usdaHits];

    for (const list of ordered) {
      for (const item of list) {
        pushUnique(item);
      }
    }
    return out;
  };

  // 1. Emit instant offline built-in + cache hits at 0 ms
  const initialMerged = buildMerged();
  if (onProgress && initialMerged.length > 0) {
    onProgress(initialMerged);
  }

  // 2. Query external sources progressively
  const notify = () => {
    if (signal?.aborted) return;
    if (onProgress) onProgress(buildMerged());
  };

  const wgerPromise = searchWger(q, signal).then(list => {
    wgerHits = list;
    for (const item of list) cacheFoodItem(item);
    if (list.length > 0) notify();
    return list;
  }).catch(() => []);

  const offPromise = (async () => {
    try {
      const proxyRes = await fetch(`/api/nutrition/off?q=${encodeURIComponent(q)}&lc=${encodeURIComponent(resolvedLang)}`, {
        signal: signal || AbortSignal.timeout(5000),
      });
      if (proxyRes.ok) {
        const data = await proxyRes.json();
        if (Array.isArray(data.results) && data.results.length > 0) return data.results;
      }
    } catch {
      // fall back to direct OFF fetch
    }
    return searchOpenFoodFacts(q, signal, resolvedLang);
  })().then(list => {
    offHits = list;
    for (const item of list) cacheFoodItem(item);
    if (list.length > 0) notify();
    return list;
  }).catch(() => []);

  const usdaPromise = searchUsda(q, signal).then(list => {
    usdaHits = list;
    for (const item of list) cacheFoodItem(item);
    if (list.length > 0) notify();
    return list;
  }).catch(() => []);

  const diyetkolikPromise = (resolvedLang === "tr") ? (async () => {
    try {
      const res = await fetch(`/api/nutrition/diyetkolik?q=${encodeURIComponent(q)}`, {
        signal: signal || AbortSignal.timeout(4000),
      });
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data.results) ? data.results : [];
    } catch {
      return [];
    }
  })().then(list => {
    dkHits = list;
    for (const item of list) cacheFoodItem(item);
    if (list.length > 0) notify();
    return list;
  }).catch(() => []) : Promise.resolve([]);

  await Promise.allSettled([wgerPromise, offPromise, usdaPromise, diyetkolikPromise]);

  return buildMerged();
}

export const foodApiService = {
  detectQueryLang,
  normalizeBarcode,
  barcodesMatch,
  findCustomFoodByBarcode,
  searchOpenFoodFacts,
  lookupBarcodeOpenFoodFacts,
  searchWger,
  normalizeWgerProduct,
  searchUsda,
  normalizeUsdaProduct,
  searchExternalFoods,
  searchCachedFoods,
  lookupBarcode,
  cacheFoodItem,
  getCachedFood,
};
