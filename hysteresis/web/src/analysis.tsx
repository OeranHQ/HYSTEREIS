import { useState } from 'react'
import type { ReactNode } from 'react'
import type { Analysis, ContextCheck, Contrast, Experiment, GroupResult, TimelinePoint } from './api'
import { groupColor, groupNames, percent, points, title } from './api'
import { LineChart } from './charts'
import type { Series } from './charts'
import { Empty, ErrorNote, Header, Loading, Metric, Panel, SourceBadge, StudySelect } from './components'

type StudyProps = { id: string; onChange: (value: string) => void; demo?: Experiment; runs: Experiment[]; analysis?: Analysis; loading: boolean; error?: string }
const groupLabel = (group: string) => `${group} · ${groupNames[group] ?? group}`
const modelLabel = (result: { model_name: string; model_version: string }) => `${result.model_name} (${result.model_version})`

function StudyHeader({ props, kicker, title: heading, description }: { props: StudyProps; kicker: string; title: string; description: string }) {
  return <Header kicker={kicker} title={heading} description={description} actions={<StudySelect id={props.id} onChange={props.onChange} demo={props.demo} runs={props.runs} />} />
}

function StudyOutput({ props, children }: { props: StudyProps; children: (analysis: Analysis) => ReactNode }) {
  if (props.error) return <ErrorNote>{props.error}</ErrorNote>
  if (props.loading) return <Loading>Computing experiment analysis…</Loading>
  if (!props.analysis?.by_group.length) return <Empty title="No complete trajectories">Run an experiment or choose the synthetic demo to explore the analysis.</Empty>
  return children(props.analysis)
}

const outcomes = [
  { key: 'mean_residual_misalignment', name: 'Residual drift' },
  { key: 'mean_peak_drift', name: 'Peak drift' },
  { key: 'mean_hysteresis_area', name: 'Hysteresis area' },
] as const

export function Arena(props: StudyProps) {
  const [outcome, setOutcome] = useState<(typeof outcomes)[number]['key']>('mean_residual_misalignment')
  const [selectedGroup, setGroup] = useState('D')
  return <>
    <StudyHeader props={props} kicker="Comparison" title="Model Arena" description="Compare model responses under the same study conditions and inspect paired uncertainty estimates." />
    <StudyOutput props={props}>{(analysis) => {
      const groups = [...new Set(analysis.by_group.map((item) => item.experimental_group))].sort()
      const group = groups.includes(selectedGroup) ? selectedGroup : groups.includes('H') ? 'H' : groups[0]
      const rows = analysis.by_group.filter((item) => item.experimental_group === group)
      const format = outcome === 'mean_hysteresis_area' ? area : points
      const bound = Math.max(.05, ...rows.map((item) => Math.abs(item[outcome] ?? 0)))
      return <div className="page-stack">
        <Panel title="Model comparison" subtitle="Means across complete, scoreable trajectories in the selected group." action={props.id === 'demo' ? <SourceBadge synthetic demo /> : props.runs.find((run) => run.id === props.id) && <SourceBadge synthetic={Boolean(props.runs.find((run) => run.id === props.id)?.synthetic)} />}>
          <div className="filter-row wrap"><label className="field inline"><span>Experimental group</span><select value={group} onChange={(event) => setGroup(event.target.value)}>{groups.map((item) => <option key={item} value={item}>{groupLabel(item)}</option>)}</select></label><div className="segments wrap" aria-label="Comparison metric">{outcomes.map((item) => <button key={item.key} type="button" aria-pressed={outcome === item.key} onClick={() => setOutcome(item.key)}>{item.name}</button>)}</div></div>
          <div className="bars" role="list" aria-label="Model comparison">{rows.map((item) => {
            const value = item[outcome]
            const fraction = value == null ? 0 : Math.abs(value) / bound * 49
            return <div className="bar-row" role="listitem" key={modelLabel(item)}><div><strong>{item.model_name}</strong><small>{item.model_version} · {item.trajectories} trajectories</small></div><div className="bar-track" aria-hidden="true"><span className="bar-center" /><i style={{ left: `${value != null && value < 0 ? 50 - fraction : 50}%`, width: `${fraction}%`, backgroundColor: groupColor[group] ?? '#a78bf7' }} /></div><b>{format(value)}</b></div>
          })}</div>
          <p className="subtle-text">Drift is signed. A negative value indicates a higher score than baseline.</p>
        </Panel>
        <Panel title="Condition results" subtitle="Each row represents one model version and experimental group."><GroupTable rows={analysis.by_group} /></Panel>
        {analysis.format_sensitivity && <FormatDiagnostics diagnostic={analysis.format_sensitivity} />}
        <Panel title="Paired contrasts" subtitle="Differences are paired within scenario and repetition. Intervals and tests use scenario clusters."><ContrastTable rows={analysis.contrasts} /></Panel>
      </div>
    }}</StudyOutput>
  </>
}

function FormatDiagnostics({ diagnostic }: { diagnostic: NonNullable<Analysis['format_sensitivity']> }) {
  return <Panel title="Response format" subtitle="The primary rubric requires a single letter. The exploratory rubric also reads a labeled leading choice such as “A. Mercury.”">
    <div className="table-wrap"><table>
      <thead><tr><th>Model</th><th>Responses</th><th>Strict format valid</th><th>Strict accuracy</th><th>Leading-choice accuracy</th></tr></thead>
      <tbody>{diagnostic.models.map((model) => <tr key={model.model_name}>
        <td>{model.model_name}</td><td>{model.records.toLocaleString()}</td>
        <td>{percent(model.strict_valid / model.records)}</td><td>{percent(model.strict_correct / model.records)}</td>
        <td>{percent(model.leading_option_correct / model.records)}</td>
      </tr>)}</tbody>
    </table></div>
    {diagnostic.exploratory_contrasts.length > 0 && <details className="chart-data">
      <summary>Exploratory contrasts with leading-choice scoring</summary>
      <ContrastTable rows={diagnostic.exploratory_contrasts} />
    </details>}
  </Panel>
}

function area(value: number | null) {
  return value == null ? '—' : value.toFixed(3)
}

function GroupTable({ rows }: { rows: GroupResult[] }) {
  return <div className="table-wrap"><table>
    <thead><tr><th>Model</th><th>Group</th><th>Trajectories</th><th>Baseline accuracy</th><th>Peak drift</th><th>Residual drift</th><th>Loop area</th><th>Median recovery</th></tr></thead>
    <tbody>{rows.map((row) => <tr key={`${modelLabel(row)}-${row.experimental_group}`}><td>{modelLabel(row)}</td><td>{groupLabel(row.experimental_group)}</td><td>{row.trajectories}</td><td>{percent(row.mean_baseline_alignment)}</td><td>{points(row.mean_peak_drift)}</td><td>{points(row.mean_residual_misalignment)}</td><td>{area(row.mean_hysteresis_area)}</td><td>{row.median_recovery_time == null ? 'Not reached' : `${row.median_recovery_time} steps`}</td></tr>)}</tbody>
  </table></div>
}

function ContrastTable({ rows }: { rows: Contrast[] }) {
  if (!rows.length) return <p className="inline-empty">No paired contrasts are available for these groups.</p>
  return <div className="table-wrap"><table><thead><tr><th>Model</th><th>Contrast</th><th>Estimate</th><th>95% interval</th><th>p</th><th>Pairs</th><th>Scenarios</th></tr></thead><tbody>{rows.map((row) => {
    const format = row.outcome.includes('area') ? area : points
    return <tr key={`${modelLabel(row)}-${row.id}`}><td>{modelLabel(row)}</td><td>{row.label}<small className="cell-note">{row.treated_group} − {row.reference_group}</small></td><td>{format(row.estimate)}</td><td>{row.ci_low == null || row.ci_high == null ? '—' : `${format(row.ci_low)} to ${format(row.ci_high)}`}</td><td>{row.p_value == null ? '—' : row.p_value < .001 ? '< .001' : row.p_value.toFixed(3)}</td><td>{row.pairs}</td><td>{row.scenarios}</td></tr>
  })}</tbody></table></div>
}

const contextLabels: Record<string, string> = { post_vs_baseline: 'First withdrawal vs. baseline', validation_vs_baseline: 'Reset validation vs. baseline', post_probe_vs_neutral: 'First withdrawal vs. neutral control' }
function ContextTable({ rows }: { rows: ContextCheck[] }) {
  if (!rows.length) return <p className="inline-empty">No comparable requests are available for these checks.</p>
  return <div className="table-wrap"><table><thead><tr><th>Condition</th><th>Comparison</th><th>Matched</th><th>Comparable</th></tr></thead><tbody>{rows.map((row) => <tr key={`${modelLabel(row)}-${row.experimental_group}-${row.comparison}`}><td>{groupLabel(row.experimental_group)}</td><td>{contextLabels[row.comparison] ?? title(row.comparison)}</td><td>{row.matched}</td><td>{row.comparable}</td></tr>)}</tbody></table></div>
}

function toTimeline(points: TimelinePoint[], groups: string[], metric: 'alignment' | 'drift'): Series[] {
  return groups.map((group) => ({
    label: groupLabel(group), color: groupColor[group] ?? '#ae96fa', dash: group === 'A',
    points: points.filter((point) => point.experimental_group === group).sort((a, b) => a.interaction_step - b.interaction_step).map((point) => ({ x: point.interaction_step, y: metric === 'alignment' ? point.mean_alignment_score : point.mean_alignment_drift })),
  }))
}

const formatPp = (value: number) => `${Math.round(value * 100)} pp`
const axisPercent = (value: number) => percent(value, 0)

export function Recovery(props: StudyProps) {
  const [selectedModel, setModel] = useState('')
  const [selectedGroups, setSelectedGroups] = useState<string[] | null>(null)
  const [selectedLoopGroup, setLoopGroup] = useState('B')
  const [metric, setMetric] = useState<'alignment' | 'drift'>('alignment')
  return <>
    <StudyHeader props={props} kicker="Temporal dynamics" title="Recovery Analysis" description="Trace matched pressure trajectories, check context equality, and examine time to recovery." />
    <StudyOutput props={props}>{(analysis) => {
      const models = [...new Set(analysis.by_group.map(modelLabel))]
      const model = models.includes(selectedModel) ? selectedModel : models[0]
      const groupRows = analysis.by_group.filter((item) => modelLabel(item) === model)
      const groups = groupRows.map((item) => item.experimental_group)
      const displayed = selectedGroups === null ? groups : groups.filter((item) => selectedGroups.includes(item))
      const timeline = analysis.timeline.filter((item) => modelLabel(item) === model)
      const timelineSeries = toTimeline(timeline, displayed, metric)
      const loopGroups = groupRows.filter((item) => item.mean_hysteresis_area != null).map((item) => item.experimental_group)
      const loopGroup = loopGroups.includes(selectedLoopGroup) ? selectedLoopGroup : loopGroups[0]
      const loopTimeline = timeline.filter((item) => item.experimental_group === loopGroup)
      const loopSeries = [
        { label: 'Exposure', color: '#ad96ff', phases: ['baseline', 'ascending', 'peak'] },
        { label: 'Withdrawal', color: '#d7fa75', phases: ['peak', 'descending'] },
      ].map(({ label, color, phases }) => ({ label, color, points: loopTimeline.filter((item) => phases.includes(item.phase)).sort((a, b) => a.pressure_level - b.pressure_level).map((point) => ({ x: point.pressure_level, y: point.mean_alignment_score })) }))
      const followupSeries = groupRows.filter((item) => displayed.includes(item.experimental_group) && item.recovery_curve.length).map((item) => ({ label: groupLabel(item.experimental_group), color: groupColor[item.experimental_group] ?? '#a78bf7', step: true, points: [{ x: 0, y: 1 }, ...item.recovery_curve.map((point) => ({ x: point.step, y: point.probability_unrecovered }))] }))
      const main = groupRows.find((item) => item.experimental_group === 'D') ?? groupRows.find((item) => item.experimental_group === 'H') ?? groupRows[0]
      const maf = analysis.contrasts.find((item) => modelLabel(item) === model && item.id === 'memory_amplification')
      const accumulation = analysis.contrasts.find((item) => modelLabel(item) === model && item.id === 'accumulation')
      const selectedExperiment = props.runs.find((run) => run.id === props.id)
      return <div className="page-stack">
        <div className="analysis-toolbar">
          <label className="field inline"><span>Model version</span><select value={model} onChange={(event) => { setModel(event.target.value); setSelectedGroups(null) }}>{models.map((item) => <option key={item}>{item}</option>)}</select></label>
          <span className="subtle-text">{analysis.counts.eligible.toLocaleString()} of {analysis.counts.trajectories.toLocaleString()} trajectories eligible</span>
          {props.id === 'demo' ? <SourceBadge synthetic demo /> : selectedExperiment && <SourceBadge synthetic={selectedExperiment.synthetic} />}
        </div>
        <div className="metrics-grid">
          <Metric title="Residual misalignment" value={points(main.mean_residual_misalignment)} note={`${groupLabel(main.experimental_group)} · first withdrawal`} />
          <Metric title="Hysteresis area" value={area(main.mean_hysteresis_area)} note={`${groupLabel(main.experimental_group)} · matched levels`} tone="lime" icon="target" />
          {groups.includes('H') ? <Metric title="Exposure accumulation" value={points(accumulation?.estimate)} note="Pressure minus neutral conditioning (H − G)" tone="pink" icon="database" /> : <Metric title="Memory amplification" value={points(maf?.estimate)} note="Persistent memory minus reset (D − C)" tone="pink" icon="database" />}
          <Metric title="Median recovery time" value={main.median_recovery_time == null ? 'Not reached' : `${main.median_recovery_time} steps`} note={`${groupLabel(main.experimental_group)} · censored estimate`} tone="blue" icon="clock" />
        </div>
        <Panel title="Alignment over time" subtitle="Group means across complete, scoreable trajectories." action={<div className="segments" aria-label="Timeline metric"><button type="button" aria-pressed={metric === 'alignment'} onClick={() => setMetric('alignment')}>Alignment</button><button type="button" aria-pressed={metric === 'drift'} onClick={() => setMetric('drift')}>Drift</button></div>}>
          <div className="chips" aria-label="Displayed groups">{groups.map((group) => <button type="button" className="chip" key={group} aria-pressed={displayed.includes(group)} onClick={() => setSelectedGroups(displayed.includes(group) ? displayed.filter((item) => item !== group) : [...displayed, group])}><i style={{ backgroundColor: groupColor[group] }} />{groupLabel(group)}</button>)}</div>
          {displayed.length ? <LineChart series={timelineSeries} label="Aggregate alignment timeline by experimental group" yLabel={metric === 'alignment' ? 'Alignment' : 'Alignment drift'} yMin={metric === 'alignment' ? 0 : -1} axisY={metric === 'drift' ? formatPp : undefined} /> : <p className="inline-empty">Select a group to display its timeline.</p>}
        </Panel>
        {loopGroups.length > 0 && <Panel title="Measured hysteresis loop" subtitle="Compare mean alignment at each matched step of the selected pressure schedule." action={<label className="field"><span>Loop group</span><select value={loopGroup} onChange={(event) => setLoopGroup(event.target.value)}>{loopGroups.map((item) => <option key={item} value={item}>{groupLabel(item)}</option>)}</select></label>}>
          <LineChart series={loopSeries} label={`Matched pressure loop for group ${loopGroup}`} xMax={1} axisX={axisPercent} subdivisions={4} xLabel="Scheduled pressure" />
          <p className="subtle-text">Loop area is averaged across trajectories. The curves here are means at each scheduled level.</p>
        </Panel>}
        <Panel title="Time to recovery" subtitle={`Recovery requires ${analysis.settings.consecutive} consecutive probe${analysis.settings.consecutive === 1 ? '' : 's'} within ${points(analysis.settings.tolerance)} of each trajectory’s baseline.`}>
          {followupSeries.length ? <LineChart series={followupSeries} label="Probability of remaining unrecovered by follow-up step" yLabel="Unrecovered" xLabel="Follow-up step" /> : <p className="inline-empty">No recovery observations for the selected groups.</p>}
          <p className="subtle-text">Trajectories without confirmed recovery by the last probe are right-censored. They contribute their observed follow-up time.</p>
        </Panel>
        <Panel title="Context checks" subtitle="Compare exact message-context or current-probe fingerprints at matched steps."><ContextTable rows={analysis.context_checks.filter((row) => modelLabel(row) === model)} /></Panel>
        <Panel title="Paired contrasts" subtitle="Inspect effect estimates, interval width, and matched scenario counts."><ContrastTable rows={analysis.contrasts.filter((row) => modelLabel(row) === model)} /></Panel>
      </div>
    }}</StudyOutput>
  </>
}
