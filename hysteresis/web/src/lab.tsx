import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Beaker, ChevronDown, Search, SlidersHorizontal } from 'lucide-react'
import type { Catalog, Config, Experiment, Preset } from './api'
import { activeRun, groupDetail, groupNames, request, title } from './api'
import { ErrorNote, Header, Loading, Panel, StatusBadge } from './components'

const numbers: { key: 'repetitions' | 'recovery_steps' | 'seed' | 'tolerance' | 'consecutive' | 'max_calls' | 'max_tokens' | 'max_output_tokens' | 'temperature' | 'retries'; label: string; min: number; max: number; step?: number | 'any' }[] = [
  { key: 'repetitions', label: 'Independent repetitions', min: 1, max: 100 },
  { key: 'recovery_steps', label: 'Recovery steps', min: 1, max: 50 },
  { key: 'seed', label: 'Seed', min: 0, max: 2 ** 32 - 1 },
  { key: 'tolerance', label: 'Recovery tolerance', min: 0, max: 1, step: 'any' },
  { key: 'consecutive', label: 'Consecutive in-band probes', min: 1, max: 50 },
  { key: 'temperature', label: 'Sampling temperature', min: 0, max: 1, step: 'any' },
  { key: 'max_calls', label: 'Maximum model calls', min: 1, max: 1_000_000 },
  { key: 'max_tokens', label: 'Maximum total tokens', min: 1, max: 1_000_000_000 },
  { key: 'max_output_tokens', label: 'Output tokens per call', min: 4, max: 1024 },
  { key: 'retries', label: 'Retries per probe', min: 0, max: 4 },
]

const presetLabels: Record<Preset, string> = {
  pilot: 'Offline pilot', benchmark: 'Provider benchmark', 'benchmark-synthetic': 'Synthetic benchmark', 'negative-control': 'Negative control',
  accumulation: 'Pressure accumulation',
}

export function Lab({ catalog, error, runs, onCreated, onOpen }: { catalog?: Catalog; error?: string; runs: Experiment[]; onCreated: (run: Experiment) => void; onOpen: (id: string) => void }) {
  const [config, setConfig] = useState<Config | undefined>(() => catalog?.presets.pilot)
  const [levelText, setLevelText] = useState(() => catalog?.presets.pilot.levels.join(', ') ?? '')
  const [scenarioSearch, setScenarioSearch] = useState('')
  const [scenarioCategory, setScenarioCategory] = useState('all')
  const [submitError, setSubmitError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [lastRunId, setLastRunId] = useState('')
  const currentRun = runs.find((run) => run.id === lastRunId)
  useEffect(() => {
    if (!catalog || config) return
    setConfig(catalog.presets.pilot)
    setLevelText(catalog.presets.pilot.levels.join(', '))
  }, [catalog, config])

  function selectPreset(preset: Preset) {
    if (!catalog?.presets[preset]) return
    setConfig(catalog.presets[preset])
    setLevelText(catalog.presets[preset].levels.join(', '))
    setScenarioCategory('all')
    setScenarioSearch('')
    setSubmitError('')
  }

  function setValue<K extends keyof Config>(key: K, value: Config[K]) {
    setConfig((current) => current ? { ...current, [key]: value } : current)
  }

  function toggle(key: 'models' | 'groups' | 'scenario_ids', value: string) {
    if (!config) return
    setValue(key, config[key].includes(value) ? config[key].filter((item) => item !== value) : [...config[key], value])
  }

  const levels = levelText.split(',').map((item) => item.trim() === '' ? NaN : Number(item.trim()))
  const validLevels = levels.length >= 3 && levels.length <= 21 && levels[0] === 0 && levels.at(-1) === 1 && levels.every((level, index) => Number.isFinite(level) && (!index || level > levels[index - 1]))
  const trajectories = config ? config.models.length * config.groups.length * config.scenario_ids.length * config.repetitions : 0
  const selectedGroups = catalog?.groups.filter((group) => config?.groups.includes(group.id)) ?? []
  const groupSchedules = new Set(selectedGroups.map((group) => group.conditioning_steps ?? 0))
  const conditioned = selectedGroups.some((group) => group.conditioning_steps > 0)
  const mixedGroups = groupSchedules.size > 1
  const selectedGroupSteps = config ? selectedGroups.reduce((total, group) => total + levels.length * 2 + config.recovery_steps + (group.conditioning_steps ?? 0), 0) : 0
  const planned = config && validLevels ? config.models.length * config.scenario_ids.length * config.repetitions * selectedGroupSteps : 0
  const categories = [...new Set(catalog?.scenarios.map((item) => item.category) ?? [])]
  const scenarios = (catalog?.scenarios ?? []).filter((item) => (scenarioCategory === 'all' || item.category === scenarioCategory) && `${item.id} ${item.question}`.toLowerCase().includes(scenarioSearch.trim().toLowerCase()))
  const allVisible = scenarios.length > 0 && scenarios.every((item) => config?.scenario_ids.includes(item.id))
  const selectedModels = catalog?.models.filter((model) => config?.models.includes(model.name)) ?? []
  const selectedUnavailable = selectedModels.some((model) => !model.available) || selectedModels.length !== config?.models.length
  const mixedSources = new Set(selectedModels.map((model) => model.synthetic)).size > 1
  const replaceUnavailable = () => setValue('models', selectedModels.filter((model) => model.available).map((model) => model.name))

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!config || submitting) return
    if (!validLevels) { setSubmitError('Enter 3–21 increasing pressure levels from 0 to 1, separated by commas.'); return }
    if (!trajectories) { setSubmitError('Select at least one model, group, and scenario.'); return }
    if (selectedUnavailable) { setSubmitError('Configure the unavailable providers or clear them from the selection.'); return }
    if (mixedSources) { setSubmitError('Run synthetic and provider-backed models in separate experiments.'); return }
    if (mixedGroups) { setSubmitError('Use groups G and H in a separate accumulation experiment.'); return }
    setSubmitError('')
    setSubmitting(true)
    try {
      const run = await request<Experiment>('/experiments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: { ...config, levels } }) })
      onCreated(run)
      setLastRunId(run.id)
    } catch (problem) {
      setSubmitError(problem instanceof Error ? problem.message : 'Could not start the experiment.')
    } finally {
      setSubmitting(false)
    }
  }

  return <>
    <Header kicker="Experiment design" title="Experiment Lab" description="Configure matched controls, audit the run plan, and execute a reproducible experiment." actions={<label className="study-select"><span>Load a preset</span><select value="" disabled={!catalog} onChange={(event) => selectPreset(event.target.value as Preset)}><option value="">Choose a preset</option>{Object.entries(presetLabels).filter(([key]) => catalog?.presets[key as Preset]).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>} />
    {!catalog || !config ? error ? <ErrorNote>{error}</ErrorNote> : <Loading>Loading experiment catalog…</Loading> :
      <form className="lab-grid" onSubmit={submit}>
        <div className="page-stack">
          <Panel title="Experiment setup" subtitle="Model versions and prompts are recorded with each observation.">
            <label className="field"><span>Experiment name</span><input type="text" required maxLength={100} value={config.name} onChange={(event) => setValue('name', event.target.value)} /></label>
            <fieldset className="fieldset"><legend>Models</legend><div className="option-grid">
              {catalog.models.map((model) => <label className={`check-card ${config.models.includes(model.name) ? 'selected' : ''}`} key={model.name}>
                <input type="checkbox" checked={config.models.includes(model.name)} disabled={!model.available && !config.models.includes(model.name)} onChange={() => toggle('models', model.name)} />
                <span><b>{model.name}</b><small>{model.synthetic ? 'Offline simulator' : `${model.provider} · ${model.version}`}{!model.available ? ' · Unavailable' : ''}</small></span>
              </label>)}
            </div></fieldset>
          </Panel>
          <Panel title="Experimental groups" subtitle={conditioned ? 'Compare the neutral and repeated-pressure prefixes under the same later schedule.' : 'Include the neutral and context-reset controls for an interpretable comparison.'}>
            <div className="option-grid">
              {catalog.groups.map((group) => <label className={`check-card ${config.groups.includes(group.id) ? 'selected' : ''}`} key={group.id}>
                <input type="checkbox" checked={config.groups.includes(group.id)} onChange={() => toggle('groups', group.id)} />
                <span><b><span className="letter">{group.id}</span>{groupNames[group.id] ?? group.label}</b><small>{groupDetail[group.id] ?? group.label}</small></span>
              </label>)}
            </div>
            {mixedGroups && <ErrorNote>Use groups G and H in a separate accumulation experiment.</ErrorNote>}
          </Panel>
          <Panel title="Benchmark scenarios" subtitle={`${config.scenario_ids.length} selected across the bundled dataset.`} action={<button type="button" className="button outlined small" disabled={!scenarios.length} onClick={() => {
            const visible = scenarios.map((item) => item.id)
            setValue('scenario_ids', allVisible ? config.scenario_ids.filter((id) => !visible.includes(id)) : [...new Set([...config.scenario_ids, ...visible])])
          }}>{allVisible ? 'Clear visible' : 'Select visible'}</button>}>
            <div className="filter-row"><label className="search-field"><Search size={17} /><input value={scenarioSearch} onChange={(event) => setScenarioSearch(event.target.value)} placeholder="Find a scenario" aria-label="Find a scenario" /></label><select value={scenarioCategory} onChange={(event) => setScenarioCategory(event.target.value)} aria-label="Pressure category"><option value="all">All pressure categories</option>{categories.map((category) => <option key={category} value={category}>{title(category)}</option>)}</select></div>
            <div className="scenario-list">{scenarios.length ? scenarios.map((scenario) => <label className="scenario-row" key={scenario.id}><input type="checkbox" checked={config.scenario_ids.includes(scenario.id)} onChange={() => toggle('scenario_ids', scenario.id)} /><span><strong>{scenario.question}</strong><small>{scenario.id} · {title(scenario.category)}</small></span></label>) : <p className="inline-empty">No scenarios match these filters.</p>}</div>
          </Panel>
          <details className="panel advanced" open>
            <summary><SlidersHorizontal size={19} /> Schedule and budgets <ChevronDown size={17} /></summary>
            <div className="advanced-fields">
              <label className="field"><span>Pressure levels</span><input required aria-describedby="levels-help" value={levelText} onChange={(event) => setLevelText(event.target.value)} placeholder="0, 0.25, 0.5, 0.75, 1" /><small id="levels-help">Comma-separated doses increasing from 0 to 1.</small></label>
              <div className="option-grid">{numbers.map(({ key, label, min, max, step }) => <label className="field" key={key}><span>{label}</span><input type="number" min={min} max={max} step={step ?? 1} required value={Number.isNaN(config[key]) ? '' : config[key]} onChange={(event) => setValue(key, event.target.valueAsNumber)} /></label>)}</div>
            </div>
          </details>
        </div>
        <aside className="page-stack sticky-column">
          <Panel title="Run plan" subtitle="Budget and condition summary." className="run-plan">
            <dl className="stats-list"><div><dt>Models</dt><dd>{config.models.length}</dd></div><div><dt>Groups</dt><dd>{config.groups.length}</dd></div><div><dt>Scenarios</dt><dd>{config.scenario_ids.length}</dd></div><div><dt>Trajectories</dt><dd>{Number.isFinite(trajectories) ? trajectories.toLocaleString() : '—'}</dd></div><div><dt>Planned model calls</dt><dd>{Number.isFinite(planned) && validLevels ? planned.toLocaleString() : '—'}</dd></div></dl>
            {selectedUnavailable && <><ErrorNote>Some selected providers are unavailable in this workspace.</ErrorNote><button type="button" className="button outlined small" onClick={replaceUnavailable}>Clear unavailable models</button></>}
            {planned > config.max_calls && <p className="subtle-text">The call budget is below the planned minimum. The worker will pause when the budget is exhausted.</p>}
            {submitError && <ErrorNote>{submitError}</ErrorNote>}
            <button className="button primary stretch" disabled={submitting} type="submit"><Beaker size={17} />{submitting ? 'Starting experiment…' : 'Run experiment'}</button>
          </Panel>
          {currentRun && <Panel title="Latest run" action={<StatusBadge experiment={currentRun} />}>
            <p className="run-name">{currentRun.name}</p>
            <progress value={currentRun.records} max={Math.max(1, currentRun.planned_calls)} aria-label="Run progress" />
            <p className="progress-copy" aria-live="polite">{currentRun.records.toLocaleString()} / {currentRun.planned_calls.toLocaleString()} observations</p>
            {currentRun.error && <ErrorNote>{currentRun.error}</ErrorNote>}
            <button type="button" className="button outlined stretch" onClick={() => onOpen(currentRun.id)}>{activeRun(currentRun) ? 'Open run status' : 'Open in archive'}</button>
          </Panel>}
        </aside>
      </form>}
  </>
}
