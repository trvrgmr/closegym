/**
 * Detects the lifter's coaching intent from a chat message.
 *
 * Modes:
 * - 'create_plan' (Mode B: On-Demand Program Builder & Revision)
 *   Explicit requests to build, generate, write, create, or structure a new training plan/split/routine.
 * - 'review_plan'
 *   Explicit requests to review, audit, inspect, update, or modify existing routines or exercises.
 * - 'ask' (Mode A: Data Interpreter & Q&A - Default)
 *   Analytical queries, performance/recovery questions, nutrition checks, fatigue, advice, form, or general Q&A.
 */

function normalizeText(text) {
  if (typeof text !== 'string') return ''
  return text
    .trim()
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
}

// Patterns that indicate an explicit intent to generate/create a new workout routine or plan
const CREATE_PLAN_PATTERNS = [
  // Turkish patterns
  /(?:program|plan|rutin|split|antrenman)\s*(?:yaz|yap|olustur|hazirla|kur|cikar|tasarla|dizayn|oner|tavsiye)/i,
  /(?:bana|yeni|fresh|yep\s*yeni|bastan)\s+(?:bir\s+)?(?:\d+[- ](?:gunluk|gun)\s+)?(?:[\w-]+\s+)*(?:program|plan|rutin|split)(?:\s+(?:yaz|yap|olustur|hazirla|kur|cikar|tasarla|dizayn|oner|tavsiye|ver|istiyorum))?/i,
  /(?:yeni|fresh)\s+(?:bir\s+)?(?:[\w-]+\s+)*(?:program|plan|rutin|split)/i,
  /(?:antrenman\s+)?(?:programi|plani|rutini|spliti)\s*(?:istiyorum|yazar\s*misin|yapar\s*misin|hazirlar\s*misin|olusturur\s*musun|onerir\s*misin)/i,
  /bana\s+(?:bir\s+)?(?:\d+[- ](?:gunluk|gun)\s+)?(?:program|plan|rutin|split)\s*(?:yaz|yap|olustur|hazirla|kur|ver)/i,

  // English patterns
  /\b(?:create|build|make|generate|design|write|give\s*me|setup|set\s*up)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:new\s+|fresh\s+)?(?:\d+[- ]day\s+)?(?:[\w-]+\s+)*(?:program|plan|routine|split)\b/i,
  /\b(?:new|fresh)\s+(?:\d+[- ]day\s+)?(?:[\w-]+\s+)*(?:program|plan|routine|split)\b/i,
  /\b(?:program|plan|routine|split)\s+(?:creation|generation|builder)\b/i,
  /\bwant\s+(?:a\s+)?(?:new\s+|fresh\s+)?(?:\d+[- ]day\s+)?(?:[\w-]+\s+)*(?:program|plan|routine|split)\b/i,
]

// Patterns that indicate an explicit intent to review or adjust existing routines or exercises
const REVIEW_PLAN_PATTERNS = [
  // Turkish patterns
  /(?:rutin|program|plan|antrenman)(?:imi|im|i|u)?\s*(?:gozden\s*gecir|incele|kontrol\s*et|degerlendir|guncelle|revize\s*et|optimize\s*et|modifiye\s*et)/i,
  /(?:hareket|egzersiz)(?:i|leri)?\s*(?:degistir|cikar|guncelle|yenile|swap)/i,
  /(?:programi|plani|rutini)\s*(?:degistir|duzenle|ayarla)/i,

  // English patterns
  /\b(?:review|inspect|check|audit|evaluate|look\s+at|improve|update|modify|tweak|revise)\s+(?:my\s+|the\s+)?(?:current\s+)?(?:routine|plan|program|training|split)\b/i,
  /\b(?:change|swap|replace)\s+(?:this\s+|an\s+|the\s+)?exercise\b/i,
]

export function detectCoachIntent(msg) {
  if (!msg || typeof msg !== 'string') return 'ask'
  const normalized = normalizeText(msg)
  if (!normalized) return 'ask'

  // Explicit program creation always takes precedence for plan building flow
  for (const pattern of CREATE_PLAN_PATTERNS) {
    if (pattern.test(normalized)) {
      return 'create_plan'
    }
  }

  // Explicit review or modification of existing routines
  for (const pattern of REVIEW_PLAN_PATTERNS) {
    if (pattern.test(normalized)) {
      return 'review_plan'
    }
  }

  // Default to Mode A: Data interpretation & Q&A
  return 'ask'
}
