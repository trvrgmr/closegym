/**
 * Natural-language meal parser (AI Coach endpoint with smart offline Turkish/English fallback).
 * Always resolves natural quantities (adet, dilim, yemek kaşığı, porsiyon, yarım, etc.) to grams.
 */

import { uid } from "./format.js";
import { foldTurkish, searchBuiltinFoods } from "./foods-catalogue.js";
import { parseGramsFromServing, per100gOfFood, scaleFoodGrams } from "./nutrition.js";
import { hasConfiguredByok, loadNutritionAiConfig } from "./nutrition-ai.js";

const NUMBER_WORDS = {
  "bir bucuk": 1.5,
  "one and a half": 1.5,
  yarim: 0.5,
  half: 0.5,
  ceyrek: 0.25,
  quarter: 0.25,
  bir: 1,
  tek: 1,
  one: 1,
  a: 1,
  an: 1,
  iki: 2,
  two: 2,
  uc: 3,
  three: 3,
  dort: 4,
  four: 4,
  bes: 5,
  five: 5,
  alti: 6,
  six: 6,
  yedi: 7,
  seven: 7,
  sekiz: 8,
  eight: 8,
  dokuz: 9,
  nine: 9,
  on: 10,
  ten: 10,
};

const UNIT_PATTERN =
  "(?:g|gr|gram|grams|ml|yemek\\s+kasigi|tatli\\s+kasigi|cay\\s+kasigi|su\\s+bardagi|yk|tk|ck|tbsp|tablespoons?|tsp|teaspoons?|cups?|bardak|kase|tabak|bowls?|olcek|scoops?|avuc|handfuls?|dilim|slices?|adet|tane|porsiyon|pieces?|pcs|servings?)";

const STOP_MODIFIERS = new Set([
  "haslanmis",
  "izgara",
  "firin",
  "pismis",
  "taze",
  "sade",
  "sekersiz",
  "yagsiz",
  "az",
  "yagli",
  "tam",
  "kucuk",
  "orta",
  "buyuk",
  "boiled",
  "grilled",
  "baked",
  "cooked",
  "fresh",
  "plain",
  "large",
  "medium",
  "small",
]);

function splitMealSegments(text) {
  const raw = String(text || "").trim();
  if (!raw) return [];
  return raw
    .split(/[\n,;+]+|\s+(?:ve|and|ile)\s+/i)
    .map(s => s.trim())
    .filter(Boolean);
}

function unitToGrams(unitNorm, qty, matched) {
  const defG =
    (Number(matched?.gramsPerServing) > 0 && Number(matched.gramsPerServing)) ||
    parseGramsFromServing(matched?.serving, 100);

  if (!unitNorm) {
    return Math.round(defG * qty);
  }
  if (/^(?:g|gr|gram|grams|ml)$/.test(unitNorm)) {
    return Math.round(qty);
  }
  if (/^(?:yemek\s+kasigi|yk|tbsp|tablespoons?)$/.test(unitNorm)) {
    return Math.round(15 * qty);
  }
  if (/^(?:tatli\s+kasigi|tk)$/.test(unitNorm)) {
    return Math.round(10 * qty);
  }
  if (/^(?:cay\s+kasigi|ck|tsp|teaspoons?)$/.test(unitNorm)) {
    return Math.round(5 * qty);
  }
  if (/^(?:su\s+bardagi|bardak|cups?)$/.test(unitNorm)) {
    return Math.round(200 * qty);
  }
  if (/^(?:kase|tabak|bowls?)$/.test(unitNorm)) {
    return Math.round(200 * qty);
  }
  if (/^(?:olcek|scoops?)$/.test(unitNorm)) {
    const scoopG = defG > 0 && defG <= 60 ? defG : 30;
    return Math.round(scoopG * qty);
  }
  if (/^(?:avuc|handfuls?)$/.test(unitNorm)) {
    return Math.round(30 * qty);
  }
  if (/^(?:dilim|slices?)$/.test(unitNorm)) {
    const sliceG = defG > 0 && defG <= 60 ? defG : 30;
    return Math.round(sliceG * qty);
  }
  // adet / tane / porsiyon / piece / serving
  return Math.round(defG * qty);
}

function extractQtyUnitAndPhrase(segment) {
  const folded = foldTurkish(segment).replace(/\s+/g, " ").trim();
  let qty = null;
  let unit = "";
  let phrase = folded;

  // 1. Check word numbers at start ("yarim porsiyon pilav", "iki haslanmis yumurta", "bir bucuk yemek kasigi bal")
  const wordKeys = Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length);
  for (const w of wordKeys) {
    const re = new RegExp(`^${w}\\s+(?:(${UNIT_PATTERN})\\s+)?(.+)$`, "i");
    const m = folded.match(re);
    if (m) {
      qty = NUMBER_WORDS[w];
      unit = (m[1] || "").trim();
      phrase = m[2].trim();
      return { qty, unit, phrase };
    }
  }

  // 2. Numeric quantity at start ("200g tavuk", "2 adet yumurta", "0.5 porsiyon pirinc", "1,5 olcek whey")
  const leadNumRe = new RegExp(`^(\\d+(?:[.,]\\d+)?)\\s*(?:(${UNIT_PATTERN})\\b\\s*)?(.+)$`, "i");
  const leadM = folded.match(leadNumRe);
  if (leadM) {
    const n = Number(leadM[1].replace(",", "."));
    if (Number.isFinite(n) && n > 0) {
      qty = n;
      unit = (leadM[2] || "").trim();
      phrase = leadM[3].trim();
      return { qty, unit, phrase };
    }
  }

  // 3. Numeric quantity at end ("tavuk gogsu 200g", "pilav 150 gr", "yumurta 2 adet")
  const trailNumRe = new RegExp(`^(.+?)\\s+(\\d+(?:[.,]\\d+)?)\\s*(${UNIT_PATTERN})?$`, "i");
  const trailM = folded.match(trailNumRe);
  if (trailM) {
    const n = Number(trailM[2].replace(",", "."));
    if (Number.isFinite(n) && n > 0) {
      qty = n;
      unit = (trailM[3] || "").trim();
      phrase = trailM[1].trim();
      return { qty, unit, phrase };
    }
  }

  return { qty: 1, unit: "", phrase };
}

function matchFoodCandidate(phrase, customFoods = [], lang = "tr") {
  const qNorm = foldTurkish(phrase).trim();
  if (!qNorm) return null;

  // 1. Custom foods match first
  if (Array.isArray(customFoods) && customFoods.length > 0) {
    let best = null;
    let bestScore = 0;
    const tokens = qNorm.split(/\s+/).filter(Boolean);
    for (const cf of customFoods) {
      if (!cf || !cf.name) continue;
      const nNorm = foldTurkish(cf.name);
      let s = 0;
      if (nNorm === qNorm) s = 200;
      else if (nNorm.startsWith(qNorm)) s = 130;
      else if (nNorm.includes(qNorm)) s = 90;
      else {
        const hitCount = tokens.filter(t => nNorm.includes(t)).length;
        if (hitCount === tokens.length) s = 80;
        else if (hitCount > 0) s = 25 * hitCount;
      }
      if (s > bestScore) {
        bestScore = s;
        best = cf;
      }
    }
    if (best && bestScore >= 75) {
      return {
        ...best,
        foodId: best.id,
        per100g: per100gOfFood(best),
        gramsPerServing: best.gramsPerServing || parseGramsFromServing(best.serving, 100),
      };
    }
  }

  // 2. Built-in catalogue match
  const hits = searchBuiltinFoods(qNorm, lang, 3);
  if (hits.length > 0) return hits[0];

  // 3. Retry after dropping descriptive cooking/size modifiers
  const reduced = qNorm
    .split(/\s+/)
    .filter(t => t && !STOP_MODIFIERS.has(t))
    .join(" ");
  if (reduced && reduced !== qNorm) {
    const retryHits = searchBuiltinFoods(reduced, lang, 3);
    if (retryHits.length > 0) return retryHits[0];
  }

  return null;
}

/**
 * Offline natural-language parser for Turkish & English meal descriptions.
 * Always produces gram-based items ready for editing and logging.
 */
export function parseMealTextLocal(text, customFoods = [], lang = "tr") {
  const segments = splitMealSegments(text);
  const items = [];

  for (const seg of segments) {
    const { qty, unit, phrase } = extractQtyUnitAndPhrase(seg);
    const cleanPhrase = phrase.trim();
    if (!cleanPhrase) continue;

    const matched = matchFoodCandidate(cleanPhrase, customFoods, lang);
    const grams = Math.max(1, Math.min(5000, unitToGrams(unit, qty, matched)));

    if (matched) {
      const scaled = scaleFoodGrams(matched, grams);
      items.push({
        id: uid(),
        name: matched.name,
        grams: scaled.grams,
        serving: scaled.serving,
        kcal: scaled.kcal,
        protein: scaled.protein,
        carbs: scaled.carbs,
        fat: scaled.fat,
        per100g: scaled.per100g,
        matched: true,
        ...(matched.id ? { foodId: matched.id } : {}),
      });
    } else {
      const title = cleanPhrase.charAt(0).toUpperCase() + cleanPhrase.slice(1);
      items.push({
        id: uid(),
        name: title,
        grams,
        serving: `${grams} g`,
        kcal: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
        per100g: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
        matched: false,
      });
    }
  }

  return items;
}

/**
 * Attempts AI Coach parsing via `/api/nutrition/parse-text`, falling back seamlessly
 * to `parseMealTextLocal` whenever Coach is disabled, offline, or unauthenticated.
 */
export async function parseMealText(text, { customFoods = [], lang = "tr", signal } = {}) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return { source: "local", items: [] };

  try {
    const cfg = loadNutritionAiConfig();
    const byok = hasConfiguredByok(cfg)
      ? { provider: cfg.provider, apiKey: cfg.apiKey, model: cfg.model, baseUrl: cfg.baseUrl }
      : {};
    const res = await fetch("/api/nutrition/parse-text", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: trimmed, lang: lang === "en" ? "en" : "tr", ...byok }),
      signal: signal || AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && Array.isArray(data.items) && data.items.length > 0) {
        const items = data.items
          .map(it => {
            if (!it?.name) return null;
            const scaled = scaleFoodGrams(it, it.grams || 100);
            return {
              id: uid(),
              name: String(it.name).trim(),
              grams: scaled.grams,
              serving: scaled.serving,
              kcal: scaled.kcal,
              protein: scaled.protein,
              carbs: scaled.carbs,
              fat: scaled.fat,
              per100g: scaled.per100g,
              matched: true,
            };
          })
          .filter(Boolean);
        if (items.length > 0) {
          return { source: "ai", items };
        }
      }
    }
  } catch {
    // Fall back to local parser on offline / abort / server unavailability
  }

  return {
    source: "local",
    items: parseMealTextLocal(trimmed, customFoods, lang),
  };
}
