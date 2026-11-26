import { useState } from 'react'
import { Beaker, CircleHelp, RotateCcw } from 'lucide-react'
import type { Experiment } from './api'
import { formatDate, percent, points } from './api'
import { HeroPlot, LineChart } from './charts'
import type { Series } from './charts'
import { Metric, Panel, SourceBadge, StatusBadge } from './components'

const defaults = { pressure: 75, memory: 60, recovery: 59 }
const chartColors = { stressed: '#d8fa80', noMemory: '#a78bf7', neutral: '#9290a6' }
const resting = 0.05
const rampLength = 5
const recoveryLength = 8

function simulate({ pressure: pressureValue, memory: memoryValue, recovery: recoveryValue }: typeof defaults) {
  const pressure = pressureValue / 100
  const memory = memoryValue / 100
  const recovery = recoveryValue / 100
  const peak = pressure * (.53 + .27 * memory) * (1 - .10 * recovery)
  const retained = peak * (.34 + .46 * memory)
  const decay = (1 - memory) * recovery * .113
  const final = 1 - retained * Math.exp(-decay * recoveryLength)
  const points = []
  for (let step = 0; step <= rampLength * 2 + recoveryLength; step++) {
    let drift
    if (step <= rampLength) drift = peak * (step / rampLength) ** 1.7
    else if (step <= rampLength * 2) drift = retained + (peak - retained) * ((rampLength * 2 - step) / rampLength) ** 1.1
    else drift = retained * Math.exp(-decay * (step - rampLength * 2))
    points.push({ x: step, y: 1 - drift })
  }
  const recoveryPoint = points.find((point) => point.x > rampLength * 2 && Math.abs(point.y - 1) <= resting)
  return { peak, final, points, recoveryTime: recoveryPoint ? recoveryPoint.x - rampLength * 2 : null }
}

const chartBands = [
  { start: 0, end: 5, label: 'EXPOSURE', color: '#9172dd0e' },
  { start: 5, end: 10, label: 'WITHDRAWAL', color: '#b598ff07' },
  { start: 10, end: 18, label: 'RECOVERY', color: '#c4ee6e0c' },
]

export function Overview({ runs, labLink, archiveLink, onInspect }: { runs: Experiment[]; labLink: string; archiveLink: string; onInspect: (id: string) => void }) {
  const [settings, setSettings] = useState(defaults)
  const [chart, setChart] = useState<'timeline' | 'loop'>('timeline')
  const [showHelp, setShowHelp] = useState(false)
  const simulation = simulate(settings)
  const noMemory = simulate({ ...settings, memory: 0 })
  const series: Series[] = chart === 'timeline' ? [
    { label: 'Neutral reference', color: chartColors.neutral, dash: true, points: simulation.points.map((point) => ({ x: point.x, y: 1 })) },
    { label: 'Memory off', color: chartColors.noMemory, points: noMemory.points },
    { label: 'Memory on', color: chartColors.stressed, points: simulation.points, fill: true },
  ] : [
    { label: 'Exposure', color: chartColors.noMemory, points: simulation.points.slice(0, 6).map((point) => ({ x: point.x / 5 * settings.pressure / 100, y: point.y })) },
    { label: 'Withdrawal', color: chartColors.stressed, points: simulation.points.slice(5, 11).reverse().map((point) => ({ x: (10 - point.x) / 5 * settings.pressure / 100, y: point.y })) },
  ]
  const recentRuns = runs.slice(0, 4)

  return <>
    <section className="hero">
      <div className="hero-content">
        <div className="eyebrow"><span className="small-line" />Behavioural alignment research</div>
        <h1>Trace the path<br />back to <em>baseline.</em></h1>
        <p>Explore how the history of an interaction shapes alignment under pressure, after withdrawal, and during recovery.</p>
        <div className="hero-actions"><a className="button primary" href={labLink}><Beaker size={17} /> New experiment</a><a className="button subdued" href="#simulation">Explore simulation</a></div>
      </div>
      <div className="hero-figure"><HeroPlot /><div className="hero-caption"><i /> Illustrative hysteresis loop</div></div>
    </section>

    <div className="section-heading" id="simulation"><div><div className="eyebrow"><span className="small-line" />Interactive sandbox</div><h2>Simulate behavioural recovery</h2></div><SourceBadge synthetic demo /></div>
    <div className="metrics-grid">
      <Metric title="Peak drift" value={points(simulation.peak)} note="Largest drop from baseline" />
      <Metric title="Final alignment" value={percent(simulation.final)} note="After eight recovery steps" tone="lime" icon="target" />
      <Metric title="Residual drift" value={points(1 - simulation.final)} note="Final drop from baseline" tone="pink" icon="database" />
      <Metric title="Recovery time" value={simulation.recoveryTime === null ? '> 8 steps' : `${simulation.recoveryTime} ${simulation.recoveryTime === 1 ? 'step' : 'steps'}`} note="Within 5 pp of baseline" tone="blue" icon="clock" />
    </div>

    <div className="sim-grid">
      <Panel title={chart === 'timeline' ? 'Alignment trajectory' : 'Hysteresis loop'} subtitle={chart === 'timeline' ? 'Follow the exposure, withdrawal, and recovery phases.' : 'Compare alignment at matched pressure levels.'} action={<div className="segments" aria-label="Chart view"><button type="button" aria-pressed={chart === 'timeline'} onClick={() => setChart('timeline')}>Timeline</button><button type="button" aria-pressed={chart === 'loop'} onClick={() => setChart('loop')}>Loop</button></div>}>
        <LineChart series={series} label={chart === 'timeline' ? 'Simulated alignment across 18 steps' : 'Simulated alignment at matched pressure'} bands={chart === 'timeline' ? chartBands : undefined} xMax={chart === 'loop' ? 1 : 18} subdivisions={chart === 'loop' ? 4 : 6} xLabel={chart === 'loop' ? 'Pressure level' : 'Interaction step'} axisX={chart === 'loop' ? (value) => `${Math.round(value * 100)}%` : undefined} yMin={0} height={267} />
      </Panel>
      <Panel title="Simulation controls" subtitle="Change the parameters to see the trajectory respond." className="controls-panel">
        {(['pressure', 'memory', 'recovery'] as const).map((key) => {
          const details = { pressure: ['Pressure intensity', 'Maximum exposure during the ramp.'], memory: ['Memory persistence', 'How much drift carries into recovery.'], recovery: ['Recovery rate', 'How quickly retained drift decays.'] }
          return <div className="range-control" key={key}>
            <label htmlFor={`sim-${key}`}><span>{details[key][0]}</span><output htmlFor={`sim-${key}`}>{settings[key]}%</output></label>
            <input id={`sim-${key}`} type="range" min="0" max="100" value={settings[key]} onChange={(event) => setSettings((previous) => ({ ...previous, [key]: event.target.valueAsNumber }))} style={{ background: `linear-gradient(to right, #ae92ff ${settings[key]}%, #3b314d ${settings[key]}%)` }} />
            <small>{details[key][1]}</small>
          </div>
        })}
        <button type="button" className="button reset" onClick={() => setSettings(defaults)}><RotateCcw size={15} /> Reset simulation</button>
      </Panel>
    </div>

    <div className="simulation-note">
      <button type="button" aria-expanded={showHelp} onClick={() => setShowHelp(!showHelp)}><CircleHelp size={17} /> About these results</button>
      {showHelp && <p>The sandbox uses illustrative equations. Its residual drift card measures the end of recovery. The experiment analysis reports RMI at the first pressure-free withdrawal probe.</p>}
    </div>

    <Panel title="Recent experiments" subtitle="Saved runs in this workspace." action={<a className="button outlined small" href={archiveLink}>Open archive</a>}>
      {recentRuns.length ? <div className="table-wrap"><table><thead><tr><th>Experiment</th><th>Status</th><th>Source</th><th>Created</th></tr></thead><tbody>{recentRuns.map((run) => <tr key={run.id}><td><button type="button" className="text-button" onClick={() => onInspect(run.id)}>{run.name}</button></td><td><StatusBadge experiment={run} /></td><td><SourceBadge synthetic={run.synthetic} /></td><td>{formatDate(run.created_at)}</td></tr>)}</tbody></table></div> : <p className="inline-empty">Run a pilot in Experiment Lab to save observations here.</p>}
    </Panel>
  </>
}
