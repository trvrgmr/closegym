// The words of Settings → Modules (lib/modules.js), each written inside t() so that
// scripts/check-source-strings.mjs finds them: a key handed over in a variable is invisible to it
// and would quietly stay English. modules.js keeps the same English, which the settings search
// matches on; modules-copy.test.js holds the two together.
import { t } from './i18n.js'

export const moduleCopy = () => ({
  effort: [t('Effort'), t('Rate each set in RIR or RPE, and see in Stats how hard you really push.')],
  plates: [t('Plates and warm-ups'), t('The plates to load under every set, and warm-ups that build themselves.')],
  strength: [t('Strength levels'), t('Beginner to Elite for your main lifts, measured against your body weight.')],
  watch: [t('Watch'), t('Log sets from your wrist on an Apple Watch, Wear OS or Zepp watch.')],
  body: [t('Body'), t('Weigh-ins, measurements and your weight goal.')],
  health: [t('Health'), t('Apple Health or Health Connect, heart rate and recovery tips.')],
  nutrition: [t('Nutrition'), t('Calorie and macro tracking, daily food logs and diet consistency.')],
  integrations: [t('Integrations'), t('Webhooks for Home Assistant and friends, and the MCP server.')],
})

export const groupCopy = () => ({
  training: t('Training'),
  body: t('Body and health'),
  extras: t('Extras'),
})

export const presetCopy = () => ({
  training: [t('Just training'), t('Log, plan, progress. Nothing else on the screen.')],
  body: [t('Training and body'), t('Plus weigh-ins, measurements and your health apps.')],
  all: [t('Everything'), t('Nutrition, integrations and all tools.')],
})
