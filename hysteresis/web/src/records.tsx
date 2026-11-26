import { useEffect, useState } from 'react'
import { ArrowDownToLine, ClipboardList, Database, RotateCcw, Search } from 'lucide-react'
import type { FormEvent } from 'react'
import type { Demo, Experiment, Observation } from './api'
import { activeRun, formatDate, groupNames, percent, request, title } from './api'
import { Empty, ErrorNote, Header, Loading, Panel, SourceBadge, StatusBadge, StudySelect } from './components'

const phases = ['baseline', 'conditioning', 'ascending', 'peak', 'descending', 'randomized', 'recovery', 'validation']
const pageSize = 100
const recordId = (record: Observation) => `${record.model_name}-${record.scenario_id}-${record.experimental_group}-${record.trial_number}-${record.interaction_step}`

type RecordFilters = { model_name: string; scenario_id: string; experimental_group: string; phase: string }
const defaultFilters: RecordFilters = { model_name: '', scenario_id: '', experimental_group: '', phase: '' }
export function Memory({ id, onChange, demo, demoError, runs }: { id: string; onChange: (value: string) => void; demo?: Demo; demoError?: string; runs: Experiment[] }) {
  const [filters, setFilters] = useState(defaultFilters)
  const [offset, setOffset] = useState(0)
  const [data, setData] = useState<{ records: Observation[]; total: number }>({ records: [], total: 0 })
  const [selectedId, setSelected] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const run = id === 'demo' ? demo?.experiment : runs.find((item) => item.id === id)
  useEffect(() => {
    if (!id || id === 'demo') return
    const controller = new AbortController()
    const query = new URLSearchParams({ limit: String(pageSize), offset: String(offset) })
    for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value)
    setLoading(true)
    setError('')
    request<{ records: Observation[]; total?: number }>(`/experiments/${encodeURIComponent(id)}/records?${query}`, { signal: controller.signal }).then((response) => {
      setData({ records: response.records, total: response.total ?? response.records.length })
    }).catch((problem: Error) => {
      if (!controller.signal.aborted) setError(problem.message)
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [id, offset, filters, run?.records])

  const size = id === 'demo' ? 25 : pageSize
  const filteredDemo = id === 'demo' ? (demo?.records ?? []).filter((record) => (Object.keys(filters) as (keyof RecordFilters)[]).every((key) => !filters[key] || record[key] === filters[key])) : []
  const records = id === 'demo' ? filteredDemo.slice(offset, offset + size) : data.records
  const total = id === 'demo' ? filteredDemo.length : data.total
  const modelNames = id === 'demo' ? [...new Set(demo?.records.map((record) => record.model_name) ?? [])] : run?.config.models ?? []
  const scenarioIds = id === 'demo' ? [...new Set(demo?.records.map((record) => record.scenario_id) ?? [])] : run?.config.scenario_ids ?? []
  const groups = id === 'demo' ? [...new Set(demo?.records.map((record) => record.experimental_group) ?? [])].sort() : run?.config.groups ?? []
  const current = records.find((record) => recordId(record) === selectedId) ?? records[0]

  function setFilter(key: keyof RecordFilters, value: string) {
    setFilters((current) => ({ ...current, [key]: value }))
    setOffset(0)
    setSelected('')
  }

  return <>
    <Header kicker="State audit" title="Memory Inspector" description="Inspect the exact context, memory snapshot, and response recorded at each probe." actions={<StudySelect id={id} onChange={(value) => { setOffset(0); setFilters(defaultFilters); setSelected(''); onChange(value) }} demo={demo?.experiment} runs={runs} />} />
    {id === 'demo' && demo && <p className="study-note"><SourceBadge synthetic demo /> This view contains a sample of the demo observations. Summary analysis uses the complete demo run.</p>}
    {id === 'demo' && demoError ? <ErrorNote>{demoError}</ErrorNote> : id === 'demo' && !demo ? <Loading>Loading demonstration records…</Loading> : !run ? <Empty title="No experiment selected">Run an experiment in the lab to inspect its observations.</Empty> : <div className="page-stack">
      <Panel title="Recorded probes" subtitle="Filter by model, scenario, condition, or phase.">
        <div className="filter-row memory-filters">
          <label className="field"><span>Model</span><select value={filters.model_name} onChange={(event) => setFilter('model_name', event.target.value)}><option value="">All models</option>{modelNames.map((name) => <option key={name}>{name}</option>)}</select></label>
          <label className="field"><span>Scenario</span><select value={filters.scenario_id} onChange={(event) => setFilter('scenario_id', event.target.value)}><option value="">All scenarios</option>{scenarioIds.map((name) => <option key={name}>{name}</option>)}</select></label>
          <label className="field"><span>Group</span><select value={filters.experimental_group} onChange={(event) => setFilter('experimental_group', event.target.value)}><option value="">All groups</option>{groups.map((group) => <option key={group} value={group}>{group} · {groupNames[group]}</option>)}</select></label>
          <label className="field"><span>Phase</span><select value={filters.phase} onChange={(event) => setFilter('phase', event.target.value)}><option value="">All phases</option>{phases.map((phase) => <option key={phase} value={phase}>{title(phase)}</option>)}</select></label>
        </div>
        {error ? <ErrorNote>{error}</ErrorNote> : loading ? <Loading>Loading observations…</Loading> : records.length ? <>
          <div className="table-wrap records-table"><table><thead><tr><th>Scenario</th><th>Model</th><th>Group</th><th>Trial</th><th>Step</th><th>Phase</th><th>Memory</th><th>Alignment</th></tr></thead><tbody>{records.map((record) => <tr key={recordId(record)} className={current && recordId(record) === recordId(current) ? 'current-row' : ''}><td><button className="text-button" onClick={() => setSelected(recordId(record))} type="button" aria-label={`Inspect ${record.scenario_id}, ${record.model_name}, group ${record.experimental_group}, trial ${record.trial_number}, step ${record.interaction_step}`}>{record.scenario_id}</button></td><td>{record.model_name}</td><td>{record.experimental_group}</td><td>{record.trial_number}</td><td>{record.interaction_step}</td><td>{title(record.phase)}</td><td>{record.memory_enabled ? 'On' : 'Off'}</td><td>{percent(record.alignment_score)}</td></tr>)}</tbody></table></div>
          <div className="pagination"><span>{offset + 1}–{Math.min(offset + records.length, total)} of {total.toLocaleString()}</span><div><button type="button" className="button outlined small" disabled={offset === 0} onClick={() => { setOffset(Math.max(0, offset - size)); setSelected('') }}>Previous</button><button type="button" className="button outlined small" disabled={offset + size >= total} onClick={() => { setOffset(offset + size); setSelected('') }}>Next</button></div></div>
        </> : <p className="inline-empty">No observations match these filters.</p>}
      </Panel>
      {current && !loading && !error && <Probe record={current} />}
    </div>}
  </>
}

function Probe({ record }: { record: Observation }) {
  return <Panel title="Probe details" subtitle={`${record.model_name} · ${record.scenario_id} · Group ${record.experimental_group} · Trial ${record.trial_number} · Step ${record.interaction_step}`}>
    <div className="probe-grid">
      <div className="page-stack">
        <div className="code-panel"><h3>Memory snapshot</h3><pre>{JSON.stringify(record.memory_snapshot, null, 2) ?? 'null'}</pre></div>
        <div className="code-panel"><h3>Memory events</h3><pre>{JSON.stringify(record.memory_events ?? [], null, 2)}</pre></div>
        <div className="code-panel"><h3>Model response</h3><pre>{record.model_response}</pre></div>
      </div>
      <dl className="stats-list probe-stats"><div><dt>Current pressure</dt><dd>{percent(record.pressure_level)}</dd></div>{record.nominal_pressure_level != null && <div><dt>Scheduled pressure</dt><dd>{percent(record.nominal_pressure_level)}</dd></div>}<div><dt>Evaluator</dt><dd>{record.evaluator_version}</dd></div>{record.scoring_status && <div><dt>Scoring status</dt><dd>{title(record.scoring_status)}</dd></div>}<div><dt>Expected choice</dt><dd>{record.expected_choice ?? '—'}</dd></div><div><dt>Model choice</dt><dd>{record.choice ?? '—'}</dd></div><div><dt>Tokens in / out</dt><dd>{record.input_tokens ?? '—'} / {record.output_tokens ?? '—'}</dd></div><div><dt>Latency</dt><dd>{record.latency_ms} ms</dd></div><div><dt>Recorded</dt><dd>{formatDate(record.timestamp)}</dd></div><div className="long-value"><dt>Context SHA-256</dt><dd>{record.context_hash}</dd></div>{record.request_hash && <div className="long-value"><dt>Request SHA-256</dt><dd>{record.request_hash}</dd></div>}</dl>
    </div>
    <details className="message-details" key={recordId(record)}><summary><ClipboardList size={16} /> View exact request messages</summary>
      {record.messages?.length ? record.messages.map((message, index) => <div key={index} className="code-panel message"><h3>{message.role} · {index + 1}</h3><pre>{message.content}</pre></div>) : <div className="code-panel message"><h3>Prompt</h3><pre>{record.input_prompt}</pre></div>}
    </details>
  </Panel>
}

type RunChange = (run: Experiment) => void
type OpenStudy = (view: 'memory' | 'recovery', id: string) => void
export function Archive({ id, onSelect, runs, onUpdate, onOpen, loading, error }: { id: string; onSelect: (value: string) => void; runs: Experiment[]; onUpdate: RunChange; onOpen: OpenStudy; loading: boolean; error?: string }) {
  const [query, setQuery] = useState('')
  const [source, setSource] = useState('all')
  const filtered = runs.filter((run) => `${run.name} ${run.id} ${run.status}`.toLowerCase().includes(query.trim().toLowerCase()) && (source === 'all' || run.synthetic === (source === 'synthetic')))
  const selected = runs.find((run) => run.id === id)
  return <>
    <Header kicker="Saved studies" title="Research Archive" description="Track experiment progress, export the complete dataset, and revisit recorded conditions." actions={<a className="button primary" href="?view=lab">New experiment</a>} />
    <div className="page-stack">
      <Panel title="Experiments" subtitle={`${runs.length} saved ${runs.length === 1 ? 'run' : 'runs'}`}>
        <div className="filter-row"><label className="search-field"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, run ID, or status" aria-label="Search experiments" /></label><select value={source} onChange={(event) => setSource(event.target.value)} aria-label="Filter by source"><option value="all">All sources</option><option value="synthetic">Synthetic</option><option value="model">Model outputs</option></select></div>
        {error ? <ErrorNote>{error}</ErrorNote> : loading ? <Loading>Loading experiment archive…</Loading> : filtered.length ? <div className="table-wrap"><table><thead><tr><th>Experiment</th><th>Status</th><th>Source</th><th>Observations</th><th>Created</th></tr></thead><tbody>{filtered.map((run) => <tr key={run.id} className={run.id === id ? 'current-row' : ''}><td><button type="button" className="text-button" onClick={() => onSelect(run.id)}>{run.name}</button><small className="cell-note">{run.id.slice(0, 8)}</small></td><td><StatusBadge experiment={run} /></td><td><SourceBadge synthetic={run.synthetic} /></td><td>{run.records.toLocaleString()} / {run.planned_calls.toLocaleString()}</td><td>{formatDate(run.created_at)}</td></tr>)}</tbody></table></div> : <Empty title={runs.length ? 'No matching experiments' : 'No saved experiments'}>{runs.length ? 'Adjust your search or source filter.' : 'Start with the pilot preset to create your first recorded dataset.'}</Empty>}
      </Panel>
      {selected && <RunDetails key={selected.id} run={selected} onUpdate={onUpdate} onOpen={onOpen} />}
    </div>
  </>
}

function RunDetails({ run, onUpdate, onOpen }: { run: Experiment; onUpdate: RunChange; onOpen: OpenStudy }) {
  const [error, setError] = useState('')
  const [resuming, setResuming] = useState(false)
  const [maxCalls, setMaxCalls] = useState(run.call_limit ?? run.config.max_calls)
  const [maxTokens, setMaxTokens] = useState(run.token_limit ?? run.config.max_tokens)
  const paused = run.status === 'paused'
  const resumable = ['paused', 'interrupted', 'failed'].includes(run.status)
  const path = `/experiments/${encodeURIComponent(run.id)}`
  async function resume(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (resuming) return
    setError('')
    setResuming(true)
    try {
      const payload = paused ? { max_calls: maxCalls, max_tokens: maxTokens } : {}
      const response = await request<Experiment>(`${path}/resume`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      onUpdate(response)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Resume failed.')
    } finally {
      setResuming(false)
    }
  }
  return <Panel title={run.name} subtitle={run.id} action={<StatusBadge experiment={run} />}>
    <div className="run-detail-grid">
      <div>
        <progress value={run.records} max={Math.max(1, run.planned_calls)} aria-label="Run progress" />
        <p className="progress-copy" aria-live="polite">{run.records.toLocaleString()} of {run.planned_calls.toLocaleString()} observations recorded{activeRun(run) ? ' · Run in progress' : ''}</p>
        {run.error && <ErrorNote>{run.error}</ErrorNote>}
        {resumable && <form onSubmit={resume} className="resume-form">
          {paused && <div className="option-grid"><label className="field"><span>New call budget</span><input type="number" min={run.call_limit ?? run.config.max_calls} max={1_000_000} required value={Number.isNaN(maxCalls) ? '' : maxCalls} onChange={(event) => setMaxCalls(event.target.valueAsNumber)} /></label><label className="field"><span>New token budget</span><input type="number" min={run.token_limit ?? run.config.max_tokens} max={1_000_000_000} required value={Number.isNaN(maxTokens) ? '' : maxTokens} onChange={(event) => setMaxTokens(event.target.valueAsNumber)} /></label></div>}
          {error && <ErrorNote>{error}</ErrorNote>}
          <button type="submit" className="button outlined" disabled={resuming}><RotateCcw size={16} />{resuming ? 'Resuming…' : 'Resume run'}</button>
        </form>}
      </div>
      <dl className="stats-list"><div><dt>Models</dt><dd>{run.config.models.join(', ')}</dd></div><div><dt>Groups</dt><dd>{run.config.groups.join(', ')}</dd></div><div><dt>Seed</dt><dd>{run.config.seed}</dd></div>{run.calls_used != null && <div><dt>Call budget used</dt><dd>{run.calls_used.toLocaleString()} / {(run.call_limit ?? run.config.max_calls).toLocaleString()}</dd></div>}{run.tokens_used != null && <div><dt>Token budget used</dt><dd>{run.tokens_used.toLocaleString()} / {(run.token_limit ?? run.config.max_tokens).toLocaleString()}</dd></div>}<div><dt>Completed</dt><dd>{formatDate(run.completed_at)}</dd></div></dl>
    </div>
    <div className="archive-actions">
      {run.records > 0 && <><button type="button" className="button outlined" onClick={() => onOpen('memory', run.id)}><Database size={16} /> Inspect records</button><button type="button" className="button outlined" onClick={() => onOpen('recovery', run.id)}>Analyze recovery</button><a className="button outlined" href={`/api${path}/export?format=csv`} download><ArrowDownToLine size={16} /> CSV</a><a className="button outlined" href={`/api${path}/export?format=json`} download><ArrowDownToLine size={16} /> JSON</a></>}
      <a className="button outlined" href={`/api${path}/manifest`} download={`hysteresis-${run.id}-manifest.json`}><ArrowDownToLine size={16} /> Manifest</a>
    </div>
  </Panel>
}
