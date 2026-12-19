import { useMemo, useState } from 'react'
import { fmtDate, fmtNum, isoOf, todayISO } from '../lib/format.js'
import { baseLang, getLang, t } from '../lib/i18n.js'
import { MOBILE, shareExport } from '../lib/mobile.js'
import { setNutritionGoals } from '../lib/nutrition.js'
import {
  AI_PROVIDERS,
  AI_QUICK_PROMPTS,
  GEMINI_GEM_SYSTEM_PROMPT_EN,
  GEMINI_GEM_SYSTEM_PROMPT_TR,
  analyzeHealthWithAi,
  buildGeminiMarkdownReport,
  buildHealthAiContext,
  clearAiHistory,
  clearNutritionAiConfig,
  deleteAiHistoryEntry,
  fetchAiModels,
  hasConfiguredByok,
  loadAiHistory,
  loadNutritionAiConfig,
  providerMeta,
  saveAiHistoryEntry,
  saveNutritionAiConfig,
} from '../lib/nutrition-ai.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import Icon from './Icon.jsx'
import { Button, Segmented, TextField } from './ui.jsx'

const MCP_CONFIG_SNIPPET = `{
  "mcpServers": {
    "opengym": {
      "command": "node",
      "args": ["/path/to/openGym/mcp/src/index.js"],
      "env": {
        "OPENGYM_DATA": "/path/to/openGym/data"
      }
    }
  }
}`

const GEMINI_APP_URL = 'https://gemini.google.com/app'

const GEMINI_CLI_CONFIG_SNIPPET = `{
  "mcpServers": {
    "opengym": {
      "command": "node",
      "args": ["/path/to/openGym/mcp/src/index.js"],
      "env": {
        "OPENGYM_DATA": "/path/to/openGym/data",
        "OPENGYM_URL": "https://your-opengym.example",
        "OPENGYM_TOKEN": "<paired-token>"
      }
    }
  }
}`

const MCP_TOOLS = [
  'get_health_overview',
  'get_nutrition_day',
  'get_nutrition_summary',
  'list_workouts',
  'get_workout',
  'get_bodyweight',
  'muscle_balance',
  'estimate_1rm',
  'log_workout',
  'log_nutrition',
  'log_bodyweight',
  'log_wellness',
]

export default function NutritionAiSheet({ activeDate, close }) {
  const S = useStore(s => s.S)
  const lang = baseLang(getLang()) === 'tr' ? 'tr' : 'en'

  const [savedCfg, setSavedCfg] = useState(() => loadNutritionAiConfig())
  const [tab, setTab] = useState(() => (hasConfiguredByok(loadNutritionAiConfig()) ? 'api' : 'gemini'))
  const [draft, setDraft] = useState(() => loadNutritionAiConfig())
  const [showKey, setShowKey] = useState(false)
  const [configOpen, setConfigOpen] = useState(() => !hasConfiguredByok(loadNutritionAiConfig()))
  const [modelsList, setModelsList] = useState([])
  const [loadingModels, setLoadingModels] = useState(false)
  const [modelsErr, setModelsErr] = useState('')

  const [question, setQuestion] = useState('')
  const [selectedPreset, setSelectedPreset] = useState(AI_QUICK_PROMPTS[0].id)
  const [includeSystemPrompt, setIncludeSystemPrompt] = useState(true)
  const [gemSetupOpen, setGemSetupOpen] = useState(false)
  const [copiedGemini, setCopiedGemini] = useState(false)
  const [copiedGem, setCopiedGem] = useState(false)
  const [copiedGeminiCli, setCopiedGeminiCli] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [result, setResult] = useState(null)
  const [analyzeErr, setAnalyzeErr] = useState('')
  const [copiedResult, setCopiedResult] = useState(false)
  const [copiedMcp, setCopiedMcp] = useState(false)
  const [history, setHistory] = useState(() => loadAiHistory())
  const [historyOpen, setHistoryOpen] = useState(false)
  const [goalsApplied, setGoalsApplied] = useState(false)

  const context = useMemo(() => buildHealthAiContext(S, activeDate), [S, activeDate])
  const meta = providerMeta(draft.provider)
  const isConfigured = hasConfiguredByok(savedCfg)

  const coverageChips = [
    { key: 'training', label: t('Training'), on: context.coverage.training },
    { key: 'effort', label: t('Effort'), on: context.coverage.effortLogged },
    { key: 'nutrition', label: t('Nutrition'), on: context.coverage.nutrition },
    { key: 'weight', label: t('Weight & Goal'), on: context.coverage.weight },
    { key: 'bodyFat', label: t('Body fat'), on: context.coverage.bodyFat },
    { key: 'sleep', label: t('Sleep'), on: context.coverage.sleep },
    { key: 'hrv', label: t('HRV'), on: context.coverage.hrv },
    { key: 'restingHr', label: t('Resting HR'), on: context.coverage.restingHr },
    { key: 'activity', label: t('Daily activity'), on: context.coverage.activity },
  ]

  const quickPrompts = AI_QUICK_PROMPTS.map(p => ({
    id: p.id,
    label: p.label[lang] || p.label.en,
    prompt: p.prompt[lang] || p.prompt.en,
  }))
  const activePresetPrompt = quickPrompts.find(p => p.id === selectedPreset)?.prompt || quickPrompts[0].prompt
  const gemPromptText = lang === 'tr' ? GEMINI_GEM_SYSTEM_PROMPT_TR : GEMINI_GEM_SYSTEM_PROMPT_EN

  const selectProvider = id => {
    const nextMeta = providerMeta(id)
    setDraft(d => ({
      ...d,
      provider: nextMeta.id,
      model: nextMeta.defaultModel,
      baseUrl: nextMeta.needsBaseUrl ? d.baseUrl || nextMeta.defaultBaseUrl || '' : '',
    }))
    setModelsList([])
    setModelsErr('')
  }

  const onSaveConfig = () => {
    const saved = saveNutritionAiConfig(draft)
    setSavedCfg(saved)
    setDraft(saved)
    if (hasConfiguredByok(saved)) setConfigOpen(false)
    useUI.getState().toast(t('AI settings saved'))
  }

  const onClearConfig = () => {
    const empty = clearNutritionAiConfig()
    setSavedCfg(empty)
    setDraft(empty)
    setModelsList([])
    setConfigOpen(true)
    useUI.getState().toast(t('AI settings cleared'))
  }

  const onFetchModels = async () => {
    setLoadingModels(true)
    setModelsErr('')
    const r = await fetchAiModels({
      provider: draft.provider,
      apiKey: draft.apiKey,
      baseUrl: draft.baseUrl,
    })
    setLoadingModels(false)
    if (!r.ok) {
      setModelsErr(r.error || t('Could not fetch models'))
      return
    }
    setModelsList(r.models)
    if (r.models.length > 0 && !r.models.includes(draft.model)) {
      setDraft(d => ({ ...d, model: r.models[0] }))
    }
  }

  const runAnalysis = async promptText => {
    const q = String(promptText ?? question).trim()
    if (!q) return
    setQuestion(q)
    setAnalyzing(true)
    setAnalyzeErr('')

    // Prefer saved BYOK; if user typed an unsaved draft key, use it seamlessly too
    const activeCfg = hasConfiguredByok(draft) ? draft : savedCfg
    if (hasConfiguredByok(draft) && JSON.stringify(draft) !== JSON.stringify(savedCfg)) {
      const saved = saveNutritionAiConfig(draft)
      setSavedCfg(saved)
    }

    const r = await analyzeHealthWithAi({
      S,
      activeDate,
      question: q,
      lang,
      config: activeCfg,
    })
    setAnalyzing(false)
    if (!r.ok) {
      setAnalyzeErr(r.error || t('AI analysis failed'))
      if (!hasConfiguredByok(activeCfg)) setConfigOpen(true)
      return
    }
    const entry = {
      id: `ai_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      at: Date.now(),
      question: q,
      summary: r.summary,
      analysis: r.analysis,
      sections: r.sections,
      tips: r.tips,
      recommendedGoals: r.recommendedGoals || null,
      provider: r.provider,
      model: r.model,
    }
    const nextHistory = saveAiHistoryEntry(entry)
    setHistory(nextHistory)
    setResult(nextHistory.find(item => item.id === entry.id) || entry)
    setGoalsApplied(false)
  }

  const selectHistoryEntry = entry => {
    setResult(entry)
    setAnalyzeErr('')
    setGoalsApplied(false)
  }

  const onDeleteHistory = (e, id) => {
    e.stopPropagation()
    const next = deleteAiHistoryEntry(id)
    setHistory(next)
    if (result?.id === id) {
      setResult(null)
      setGoalsApplied(false)
    }
    if (!next.length) setHistoryOpen(false)
  }

  const onClearHistory = () => {
    setHistory(clearAiHistory())
    setHistoryOpen(false)
  }

  const applyRecommendedGoals = rg => {
    if (!rg) return
    useStore.getState().update(d => {
      setNutritionGoals(d, {
        kcal: rg.kcal,
        protein: rg.protein,
        carbs: rg.carbs,
        fat: rg.fat,
      })
    })
    setGoalsApplied(true)
    useUI.getState().toast(t('Nutrition goals updated'))
  }

  const formatEntryDate = at => {
    try {
      const d = new Date(at)
      if (Number.isNaN(d.getTime())) return ''
      return fmtDate(isoOf(d), false, true)
    } catch {
      return ''
    }
  }

  const copyResultText = async () => {
    if (!result) return
    const parts = [
      result.summary,
      result.analysis,
      ...(result.sections || []).map(s => `${s.title}: ${s.insight}`),
      ...(result.tips || []).map(tip => `- ${tip}`),
    ].filter(Boolean)
    try {
      await navigator.clipboard?.writeText(parts.join('\n\n'))
      setCopiedResult(true)
      setTimeout(() => setCopiedResult(false), 1800)
    } catch { /* ignore */ }
  }

  const copyMcpSnippet = async () => {
    try {
      await navigator.clipboard?.writeText(MCP_CONFIG_SNIPPET)
      setCopiedMcp(true)
      setTimeout(() => setCopiedMcp(false), 1800)
    } catch { /* ignore */ }
  }

  const copyGeminiCliSnippet = async () => {
    try {
      await navigator.clipboard?.writeText(GEMINI_CLI_CONFIG_SNIPPET)
      setCopiedGeminiCli(true)
      setTimeout(() => setCopiedGeminiCli(false), 1800)
    } catch { /* ignore */ }
  }

  const buildReport = () => buildGeminiMarkdownReport(S, activeDate || todayISO(), {
    lang,
    question: question.trim() || activePresetPrompt,
    includeSystemPrompt,
  })

  const onCopyForGemini = async () => {
    const md = buildReport()
    try {
      await navigator.clipboard?.writeText(md)
      setCopiedGemini(true)
      useUI.getState().toast(t('Copied for Gemini'))
      setTimeout(() => setCopiedGemini(false), 2000)
    } catch {
      useUI.getState().toast(t('Could not copy report'))
    }
  }

  const onExportGeminiFile = async () => {
    const md = buildReport()
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(activeDate || '')) ? activeDate : todayISO()
    const name = `opengym-gemini-report-${d}.md`
    if (MOBILE) {
      try {
        await shareExport(md, name)
        useUI.getState().toast(t('Report ready to share'))
      } catch { /* share dismissed */ }
      return
    }
    try {
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      useUI.getState().toast(t('Report downloaded'))
    } catch {
      useUI.getState().toast(t('Could not export report'))
    }
  }

  const onCopyGemPrompt = async () => {
    try {
      await navigator.clipboard?.writeText(gemPromptText)
      setCopiedGem(true)
      useUI.getState().toast(t('Gem instructions copied'))
      setTimeout(() => setCopiedGem(false), 2000)
    } catch { /* ignore */ }
  }

  return (
    <div className="nutr-sheet nutr-ai-sheet" data-ai-sheet>
      <div className="nutr-sheet-top">
        <div className="row" style={{ gap: 8 }}>
          <Icon name="sparkles" />
          <h3>{t('AI Health Analysis')}</h3>
        </div>
        {close && (
          <button type="button" className="iconbtn" onClick={close} aria-label={t('Close')}>
            <Icon name="xmark" />
          </button>
        )}
      </div>

      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'gemini', label: t('Gemini App') },
          { value: 'api', label: t('API Key') },
          { value: 'mcp', label: t('MCP') },
        ]}
      />

      {tab === 'gemini' && (
        <div className="nutr-ai-body" data-gemini-tab>
          <div className="nutr-ai-coverage" aria-label={t('Included health data')}>
            {coverageChips.map(c => (
              <span key={c.key} className={'nutr-ai-cov-chip' + (c.on ? ' on' : '')}>
                {c.on && <Icon name="check" size={12} />}
                <span>{c.label}</span>
              </span>
            ))}
          </div>

          <div className="card nutr-ai-mcp-card">
            <div className="row" style={{ gap: 8 }}>
              <Icon name="sparkles" size={15} />
              <b>{t('Analyze with your Gemini subscription')}</b>
            </div>
            <p className="small dim" style={{ margin: 0 }}>
              {t('Exports your maximalist training, volume, RIR, nutrition, body-comp, and Garmin biometric report as Markdown to paste or share straight into Gemini App or Google Drive.')}
            </p>

            <div className="nutr-ai-field-wrap" style={{ marginTop: 8 }}>
              <div className="lbl2">{t('Analysis focus')}</div>
              <div className="nutr-preset-chips">
                {quickPrompts.map(qp => (
                  <button
                    key={qp.id}
                    type="button"
                    className={'nutr-chip' + (selectedPreset === qp.id ? ' on' : '')}
                    onClick={() => {
                      setSelectedPreset(qp.id)
                      setQuestion(qp.prompt)
                    }}
                  >
                    {qp.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="nutr-ai-field-wrap" style={{ marginTop: 6 }}>
              <label className="lbl2" htmlFor="gemini-custom-q">{t('Custom question (optional)')}</label>
              <TextField
                id="gemini-custom-q"
                placeholder={activePresetPrompt}
                value={question}
                onChange={e => setQuestion(e.target.value)}
              />
            </div>

            <label className="row" style={{ gap: 8, cursor: 'pointer', marginTop: 6 }}>
              <input
                type="checkbox"
                checked={includeSystemPrompt}
                onChange={e => setIncludeSystemPrompt(e.target.checked)}
                data-gemini-include-prompt
              />
              <span className="small">
                {t('Include system prompt (turn off when pasting into a saved Gem)')}
              </span>
            </label>

            <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
              <Button variant="primary" type="button" onClick={onCopyForGemini} data-gemini-copy>
                <Icon name={copiedGemini ? 'check' : 'copy'} size={14} />
                <span>{copiedGemini ? t('Copied') : t('Copy for Gemini')}</span>
              </Button>
              <Button variant="tinted" type="button" onClick={onExportGeminiFile} data-gemini-download>
                <Icon name={MOBILE ? 'share' : 'download'} size={14} />
                <span>{MOBILE ? t('Share .md') : t('Download .md')}</span>
              </Button>
              <a
                href={GEMINI_APP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="btn ghost sm"
                style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Icon name="arrowUp" size={13} />
                <span>{t('Open Gemini')}</span>
              </a>
            </div>
          </div>

          <div className="card nutr-ai-mcp-card">
            <div className="row between" style={{ gap: 8 }}>
              <div className="row" style={{ gap: 7 }}>
                <Icon name="note" size={15} />
                <b>{t('Gemini Gem Setup')}</b>
              </div>
              <Button size="sm" variant="ghost" type="button" onClick={() => setGemSetupOpen(v => !v)} data-gemini-gem-toggle>
                {gemSetupOpen ? t('Hide') : t('Show')}
              </Button>
            </div>
            <div className="small dim">
              {t('Create one permanent Gem in Gemini with these instructions, then paste or upload only the data report each week.')}
            </div>
            {gemSetupOpen && (
              <>
                <pre className="nutr-ai-code" style={{ maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap' }}>
                  {gemPromptText}
                </pre>
                <div className="row" style={{ gap: 8 }}>
                  <Button size="sm" variant="tinted" type="button" onClick={onCopyGemPrompt} data-gemini-gem-copy>
                    <Icon name={copiedGem ? 'check' : 'copy'} size={13} />
                    <span>{copiedGem ? t('Copied') : t('Copy Gem instructions')}</span>
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'api' && (
        <div className="nutr-ai-body">
          <div className="nutr-ai-coverage" aria-label={t('Included health data')}>
            {coverageChips.map(c => (
              <span key={c.key} className={'nutr-ai-cov-chip' + (c.on ? ' on' : '')}>
                {c.on && <Icon name="check" size={12} />}
                <span>{c.label}</span>
              </span>
            ))}
          </div>

          <div className="card nutr-ai-cfg">
            <div className="row between" style={{ gap: 8 }}>
              <div className="row" style={{ gap: 7, minWidth: 0 }}>
                <Icon name="key" size={15} />
                <span className="nutr-ai-cfg-title">
                  {isConfigured ? `${providerMeta(savedCfg.provider).label} · ${savedCfg.model}` : t('Connect AI Provider')}
                </span>
              </div>
              <Button
                size="sm"
                variant="ghost"
                type="button"
                onClick={() => setConfigOpen(v => !v)}
              >
                {configOpen ? t('Hide') : t('Change API Key')}
              </Button>
            </div>

            {configOpen && (
              <div className="nutr-ai-cfg-form">
                <div className="nutr-ai-providers" role="radiogroup" aria-label={t('AI Provider')}>
                  {AI_PROVIDERS.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      className={'nutr-chip' + (draft.provider === p.id ? ' on' : '')}
                      onClick={() => selectProvider(p.id)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="small dim">{meta.hint}</div>

                <div className="nutr-ai-field-wrap">
                  <label className="lbl2" htmlFor="nutr-ai-key">{t('API Key')}</label>
                  <div className="nutr-ai-key-row">
                    <TextField
                      id="nutr-ai-key"
                      type={showKey ? 'text' : 'password'}
                      placeholder={meta.keyPlaceholder}
                      value={draft.apiKey}
                      onChange={e => setDraft(d => ({ ...d, apiKey: e.target.value }))}
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      className="iconbtn nutr-ai-eye"
                      onClick={() => setShowKey(v => !v)}
                      aria-label={showKey ? t('Hide API key') : t('Show API key')}
                    >
                      <Icon name={showKey ? 'lock' : 'key'} size={15} />
                    </button>
                  </div>
                </div>

                {meta.needsBaseUrl && (
                  <div className="nutr-ai-field-wrap">
                    <label className="lbl2" htmlFor="nutr-ai-base">{t('Base URL')}</label>
                    <TextField
                      id="nutr-ai-base"
                      placeholder="https://openrouter.ai/api/v1"
                      value={draft.baseUrl}
                      onChange={e => setDraft(d => ({ ...d, baseUrl: e.target.value }))}
                    />
                  </div>
                )}

                <div className="nutr-ai-model-row">
                  <div className="nutr-ai-field-wrap" style={{ flex: 1, minWidth: 0 }}>
                    <label className="lbl2" htmlFor="nutr-ai-model">{t('Model')}</label>
                    <TextField
                      id="nutr-ai-model"
                      placeholder={meta.defaultModel}
                      value={draft.model}
                      onChange={e => setDraft(d => ({ ...d, model: e.target.value }))}
                    />
                  </div>
                  <Button
                    size="sm"
                    variant="tinted"
                    type="button"
                    disabled={loadingModels || (meta.keyRequired && !draft.apiKey.trim())}
                    onClick={onFetchModels}
                  >
                    {loadingModels ? t('Loading...') : t('Fetch models')}
                  </Button>
                </div>

                {modelsErr && <div className="small" style={{ color: 'var(--red)' }}>{modelsErr}</div>}

                {modelsList.length > 0 && (
                  <select
                    className="nutr-ai-model-select"
                    aria-label={t('Choose model')}
                    value={draft.model}
                    onChange={e => setDraft(d => ({ ...d, model: e.target.value }))}
                  >
                    {modelsList.map(m => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                )}

                <div className="row between" style={{ gap: 8, marginTop: 4 }}>
                  <div className="row" style={{ gap: 6 }}>
                    <Button size="sm" variant="primary" type="button" onClick={onSaveConfig}>
                      {t('Save')}
                    </Button>
                    {isConfigured && (
                      <Button size="sm" variant="ghost" type="button" onClick={onClearConfig}>
                        {t('Clear')}
                      </Button>
                    )}
                  </div>
                </div>
                <div className="small dim">
                  {t("API key stays only in this browser's localStorage and is never stored on the server.")}
                </div>
              </div>
            )}
          </div>

          <div className="nutr-ai-prompts">
            <div className="lbl2">{t('Quick health questions')}</div>
            <div className="nutr-preset-chips">
              {quickPrompts.map(qp => (
                <button
                  key={qp.id}
                  type="button"
                  className="nutr-chip"
                  disabled={analyzing}
                  onClick={() => runAnalysis(qp.prompt)}
                >
                  {qp.label}
                </button>
              ))}
            </div>
          </div>

          <div className="nutr-ai-ask">
            <textarea
              className="nutr-ai-textarea"
              placeholder={t('Ask anything about your training, macros, body fat, sleep, or recovery...')}
              value={question}
              onChange={e => setQuestion(e.target.value)}
            />
            <Button
              variant="primary"
              type="button"
              disabled={analyzing || !question.trim()}
              onClick={() => runAnalysis(question)}
            >
              <Icon name="sparkles" />
              <span>{analyzing ? t('Analyzing...') : t('Analyze')}</span>
            </Button>
          </div>

          {analyzeErr && (
            <div className="nutr-ai-err" role="alert">
              <Icon name="warning" size={16} />
              <span>{analyzeErr}</span>
            </div>
          )}

          {history.length > 0 && (
            <div className="nutr-ai-history-wrap">
              <div className="row between" style={{ gap: 8 }}>
                <button
                  type="button"
                  className={'nutr-chip' + (historyOpen ? ' on' : '')}
                  data-ai-history-toggle
                  aria-expanded={historyOpen}
                  onClick={() => setHistoryOpen(v => !v)}
                >
                  <Icon name="history" size={13} />
                  <span>{t('History')} ({history.length})</span>
                </button>
                {historyOpen && (
                  <button
                    type="button"
                    className="nutr-chip"
                    data-ai-history-clear
                    onClick={onClearHistory}
                  >
                    {t('Clear history')}
                  </button>
                )}
              </div>

              {historyOpen && (
                <div
                  className="card"
                  data-ai-history
                  style={{ marginTop: 8, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}
                >
                  {history.map(item => {
                    const active = result?.id === item.id
                    return (
                      <div
                        key={item.id}
                        className="row between"
                        data-ai-history-row={item.id}
                        style={{
                          gap: 8,
                          padding: '8px 10px',
                          borderRadius: 10,
                          background: active ? 'var(--acc-soft)' : 'var(--surface-2)',
                        }}
                      >
                        <button
                          type="button"
                          data-ai-history-item={item.id}
                          aria-current={active ? 'true' : undefined}
                          onClick={() => selectHistoryEntry(item)}
                          style={{
                            flex: 1,
                            minWidth: 0,
                            textAlign: 'start',
                            background: 'none',
                            border: 0,
                            padding: 0,
                            color: 'inherit',
                            cursor: 'pointer',
                          }}
                        >
                          <div className="small dim" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <span>{formatEntryDate(item.at)}</span>
                            {item.provider && <span>· {item.provider}</span>}
                          </div>
                          <div
                            style={{
                              fontSize: 'var(--fs-footnote)',
                              fontWeight: active ? 700 : 600,
                              color: active ? 'var(--acc-ink)' : 'var(--label)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.summary || item.question}
                          </div>
                        </button>
                        <button
                          type="button"
                          className="iconbtn"
                          data-ai-history-delete={item.id}
                          aria-label={t('Delete analysis')}
                          onClick={e => onDeleteHistory(e, item.id)}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {result && (
            <div className="card nutr-ai-result" data-ai-result>
              <div className="row between" style={{ gap: 8 }}>
                <span className="tag" style={{ color: 'var(--acc-ink)', background: 'var(--acc-soft)' }}>
                  {result.provider} · {result.model || 'default'}
                </span>
                <button type="button" className="nutr-chip" onClick={copyResultText}>
                  <Icon name={copiedResult ? 'check' : 'copy'} size={13} />
                  <span>{copiedResult ? t('Copied') : t('Copy')}</span>
                </button>
              </div>

              {result.summary && <div className="nutr-ai-res-sum">{result.summary}</div>}
              {result.analysis && <div className="nutr-ai-res-body">{result.analysis}</div>}

              {result.recommendedGoals && (
                <div
                  className="nutr-ai-sec-card"
                  data-ai-recommended-goals
                  style={{ border: 'var(--hair) solid var(--acc)', gap: 8 }}
                >
                  <div className="row between" style={{ gap: 8 }}>
                    <span className="nutr-ai-sec-t">{t('Suggested nutrition goals')}</span>
                    <span className="small dim">{fmtNum(result.recommendedGoals.kcal)} kcal</span>
                  </div>
                  <div className="row" style={{ gap: 10, flexWrap: 'wrap', fontSize: 'var(--fs-footnote)' }}>
                    <span><b>{t('Calories')}:</b> {fmtNum(result.recommendedGoals.kcal)} kcal</span>
                    <span><b>{t('Protein')}:</b> {fmtNum(result.recommendedGoals.protein)} g</span>
                    <span><b>{t('Carbs')}:</b> {fmtNum(result.recommendedGoals.carbs)} g</span>
                    <span><b>{t('Fat')}:</b> {fmtNum(result.recommendedGoals.fat)} g</span>
                  </div>
                  {result.recommendedGoals.reason && (
                    <div className="small dim">{result.recommendedGoals.reason}</div>
                  )}
                  <div>
                    <Button
                      size="sm"
                      variant="primary"
                      type="button"
                      data-ai-apply-goals
                      onClick={() => applyRecommendedGoals(result.recommendedGoals)}
                    >
                      <Icon name={goalsApplied ? 'check' : 'target'} size={14} />
                      <span>{goalsApplied ? t('Applied') : t('Apply to nutrition goals')}</span>
                    </Button>
                  </div>
                </div>
              )}

              {Array.isArray(result.sections) && result.sections.length > 0 && (
                <div className="nutr-ai-sections">
                  {result.sections.map((sec, idx) => (
                    <div key={idx} className="nutr-ai-sec-card">
                      <div className="nutr-ai-sec-t">{sec.title}</div>
                      <div className="nutr-ai-sec-v">{sec.insight}</div>
                    </div>
                  ))}
                </div>
              )}

              {Array.isArray(result.tips) && result.tips.length > 0 && (
                <div className="nutr-ai-tips">
                  <div className="lbl2">{t('Actionable recommendations')}</div>
                  <ul>
                    {result.tips.map((tip, i) => (
                      <li key={i}>
                        <Icon name="lightbulb" size={14} />
                        <span>{tip}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'mcp' && (
        <div className="nutr-ai-body" data-mcp-tab>
          <div className="card nutr-ai-mcp-card">
            <div className="row" style={{ gap: 8 }}>
              <Icon name="plug" />
              <b>{t('Zero extra API cost with MCP')}</b>
            </div>
            <p className="small dim" style={{ margin: 0 }}>
              {t('Connect openGym directly to Claude Desktop, Cursor, or any MCP-compatible AI app using your existing subscription. The AI can read all your workouts, nutrition logs, bodyweight, body fat, sleep, and activity live.')}
            </p>
            <div className="lbl2" style={{ marginTop: 6 }}>{t('Available MCP tools')}</div>
            <div className="nutr-preset-chips">
              {MCP_TOOLS.map(name => (
                <code key={name} className="nutr-ai-tool-pill">{name}</code>
              ))}
            </div>
          </div>

          <div className="card nutr-ai-mcp-card">
            <div className="row between" style={{ gap: 8 }}>
              <span className="lbl2" style={{ margin: 0 }}>claude_desktop_config.json</span>
              <Button size="sm" variant="tinted" type="button" onClick={copyMcpSnippet}>
                <Icon name={copiedMcp ? 'check' : 'copy'} size={13} />
                <span>{copiedMcp ? t('Copied') : t('Copy config')}</span>
              </Button>
            </div>
            <pre className="nutr-ai-code">{MCP_CONFIG_SNIPPET}</pre>
            <div className="small dim">
              {t('Run `npm install` once inside the `mcp/` folder, replace paths with your openGym directory, and restart Claude Desktop or Cursor.')}
            </div>
          </div>

          <div className="card nutr-ai-mcp-card">
            <div className="row between" style={{ gap: 8 }}>
              <span className="lbl2" style={{ margin: 0 }}>Gemini CLI (~/.gemini/settings.json)</span>
              <Button size="sm" variant="tinted" type="button" onClick={copyGeminiCliSnippet}>
                <Icon name={copiedGeminiCli ? 'check' : 'copy'} size={13} />
                <span>{copiedGeminiCli ? t('Copied') : t('Copy config')}</span>
              </Button>
            </div>
            <pre className="nutr-ai-code">{GEMINI_CLI_CONFIG_SNIPPET}</pre>
            <div className="small dim">
              {t('Use Google’s Gemini CLI with your Google account for live MCP reads and writes from the terminal.')}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
