import { useMemo, useState } from 'react'
import { baseLang, getLang, t } from '../lib/i18n.js'
import {
  AI_PROVIDERS,
  analyzeHealthWithAi,
  buildHealthAiContext,
  clearNutritionAiConfig,
  fetchAiModels,
  hasConfiguredByok,
  loadNutritionAiConfig,
  providerMeta,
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

const MCP_TOOLS = [
  'get_health_overview',
  'get_nutrition_day',
  'get_nutrition_summary',
  'list_workouts',
  'get_workout',
  'get_bodyweight',
  'muscle_balance',
  'estimate_1rm',
]

export default function NutritionAiSheet({ activeDate, close }) {
  const S = useStore(s => s.S)
  const lang = baseLang(getLang()) === 'tr' ? 'tr' : 'en'

  const [tab, setTab] = useState('api')
  const [savedCfg, setSavedCfg] = useState(() => loadNutritionAiConfig())
  const [draft, setDraft] = useState(() => loadNutritionAiConfig())
  const [showKey, setShowKey] = useState(false)
  const [configOpen, setConfigOpen] = useState(() => !hasConfiguredByok(loadNutritionAiConfig()))
  const [modelsList, setModelsList] = useState([])
  const [loadingModels, setLoadingModels] = useState(false)
  const [modelsErr, setModelsErr] = useState('')

  const [question, setQuestion] = useState('')
  const [analyzing, setAnalyzing] = useState(false)
  const [result, setResult] = useState(null)
  const [analyzeErr, setAnalyzeErr] = useState('')
  const [copiedResult, setCopiedResult] = useState(false)
  const [copiedMcp, setCopiedMcp] = useState(false)

  const context = useMemo(() => buildHealthAiContext(S, activeDate), [S, activeDate])
  const meta = providerMeta(draft.provider)
  const isConfigured = hasConfiguredByok(savedCfg)

  const coverageChips = [
    { key: 'training', label: t('Training'), on: context.coverage.training },
    { key: 'nutrition', label: t('Nutrition'), on: context.coverage.nutrition },
    { key: 'weight', label: t('Weight & Goal'), on: context.coverage.weight },
    { key: 'bodyFat', label: t('Body fat'), on: context.coverage.bodyFat },
    { key: 'sleep', label: t('Sleep'), on: context.coverage.sleep },
    { key: 'activity', label: t('Daily activity'), on: context.coverage.activity },
  ]

  const quickPrompts = [
    {
      id: 'holistic',
      label: t('Full health & performance review'),
      prompt:
        lang === 'tr'
          ? 'Antrenman, beslenme, kilo & hedef kilo, yağ oranı, uyku ve günlük aktivite verilerimi bütüncül olarak analiz et. Güçlü yanları, riskleri ve öncelikli aksiyonları yaz.'
          : 'Analyze my training, nutrition, weight vs target, body fat %, sleep, and daily activity holistically. Summarize strengths, bottlenecks, and priority actions.',
    },
    {
      id: 'today',
      label: t('Review today'),
      prompt:
        lang === 'tr'
          ? 'Bugünkü kalori, makro, su, uyku, adım ve aktivite verilerimi hedeflerime göre yorumla.'
          : "Evaluate today's calories, macros, water, sleep, steps, and activity against my targets.",
    },
    {
      id: 'body',
      label: t('Weight, body fat & goal alignment'),
      prompt:
        lang === 'tr'
          ? 'Güncel kilom, hedef kilom, yağ oranım ve vücut ölçülerimle mevcut kalori/protein alımımın ne kadar uyumlu olduğunu değerlendir.'
          : 'Assess how well my current calorie and protein intake align with my bodyweight trend, target weight, body fat %, and measurements.',
    },
    {
      id: 'recovery',
      label: t('Sleep, recovery & training load'),
      prompt:
        lang === 'tr'
          ? 'Uyku sürem, enerji seviyem, günlük notlarım ve son antrenman hacmimi birlikte değerlendir; toparlanma ve yüklenme dengemi yorumla.'
          : 'Correlate my sleep duration, energy level, daily notes, and recent workout volume to evaluate recovery vs training load.',
    },
    {
      id: 'micros',
      label: t('Missing macros & micronutrient ideas'),
      prompt:
        lang === 'tr'
          ? 'Bugünkü eksik makrolarımı kapatmak ve yediğim besin çeşitliliğine göre mikro besin (lif, vitamin, mineral) dengemi iyileştirmek için pratik öğün önerileri ver.'
          : 'Suggest practical foods to close my remaining macros today and improve micronutrient diversity based on my logged meals.',
    },
  ]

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
    setResult(r)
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
          { value: 'api', label: t('API Key') },
          { value: 'mcp', label: t('MCP') },
        ]}
      />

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
        </div>
      )}
    </div>
  )
}
