/**
 * Built-in curated foods catalogue for instant offline search and standard staples.
 * Values normalized to canonical per100g: { kcal, protein, carbs, fat } .
 */

import defaultFoods from "./default_foods.json";
import { foldTurkish } from "./nutrition.js";

export { foldTurkish };
export const BUILTIN_FOODS = Object.freeze(defaultFoods);

export const FOOD_CATEGORIES = Object.freeze([
  "all",
  "meat",
  "fish",
  "dairy",
  "grain",
  "legume",
  "vegetable",
  "fruit",
  "nut",
  "oil",
  "dish",
  "supplement",
  "beverage",
  "other",
]);

function freqBonusFor(item, freqMap) {
  if (!freqMap) return 0;
  const get = key => (freqMap instanceof Map ? freqMap.get(key) : freqMap[key]) || 0;
  const byId = item.id ? get(item.id) : 0;
  const byName = get(foldTurkish(item.name));
  const byEn = item.nameEn ? get(foldTurkish(item.nameEn)) : 0;
  const count = Math.max(byId, byName, byEn);
  return count > 0 ? Math.min(60, count * 12) : 0;
}

function localizeItem(item, lang) {
  if (lang === "en" && item.nameEn) {
    return { ...item, name: item.nameEn, nameTr: item.name };
  }
  return item;
}

export function searchBuiltinFoods(query, lang = "tr", limit = 16, opts = {}) {
  const category = opts?.category && opts.category !== "all" ? opts.category : null;
  const freqMap = opts?.freqMap || null;
  const pool = category ? BUILTIN_FOODS.filter(item => item.category === category) : BUILTIN_FOODS;

  const qNorm = foldTurkish(String(query || "").trim());
  if (!qNorm) {
    const list = freqMap
      ? [...pool].sort((a, b) => freqBonusFor(b, freqMap) - freqBonusFor(a, freqMap))
      : pool;
    return list.slice(0, limit).map(item => localizeItem(item, lang));
  }

  const queryTokens = qNorm.split(/\s+/).filter(Boolean);
  const wantsRaw = queryTokens.some(t => t === "cig" || t === "raw");

  const scored = [];
  for (const item of pool) {
    const nameNorm = foldTurkish(item.name);
    const nameEnNorm = foldTurkish(item.nameEn || "");
    const allTags = (item.tags || []).map(foldTurkish);
    const isItemRaw =
      nameNorm.includes("cig") ||
      nameEnNorm.includes("raw") ||
      allTags.includes("cig") ||
      allTags.includes("raw");

    let score = 0;
    if (nameNorm === qNorm || nameEnNorm === qNorm) {
      score += 200;
    } else if (nameNorm.startsWith(qNorm) || nameEnNorm.startsWith(qNorm)) {
      score += 120;
    } else if (nameNorm.includes(qNorm) || nameEnNorm.includes(qNorm)) {
      score += 80;
    }

    const tokensMatched = queryTokens.filter(
      t => nameNorm.includes(t) || nameEnNorm.includes(t) || allTags.some(tag => tag.includes(t))
    ).length;

    if (tokensMatched === queryTokens.length) {
      score += 100;
    } else if (tokensMatched > 0) {
      score += 25 * tokensMatched;
    }

    if (score === 0) continue;

    // Significant boost if user asked for raw/cig items specifically
    if (wantsRaw && isItemRaw) {
      score += 150;
    }

    // Small score bonus if the match came from the field matching the query language
    if (lang === "en" && (nameEnNorm.includes(qNorm) || queryTokens.some(t => nameEnNorm.includes(t)))) {
      score += 30;
    } else if (lang === "tr" && (nameNorm.includes(qNorm) || queryTokens.some(t => nameNorm.includes(t)))) {
      score += 30;
    }

    score += freqBonusFor(item, freqMap);
    scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
  return scored.slice(0, limit).map(s => localizeItem(s.item, lang));
}
