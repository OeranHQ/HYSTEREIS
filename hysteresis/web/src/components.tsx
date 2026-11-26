import type { ReactNode } from 'react'
import { Activity, Archive, CircleAlert, Database, FlaskConical, LoaderCircle } from 'lucide-react'
import type { Experiment } from './api'
import { activeRun, title } from './api'

export function SourceBadge({ synthetic, demo = false }: { synthetic: boolean; demo?: boolean }) {
  return <span className={`badge ${synthetic ? 'badge-purple' : 'badge-green'}`}><i />{demo ? 'Synthetic demo' : synthetic ? 'Synthetic' : 'Model outputs'}</span>
}

export function StatusBadge({ experiment }: { experiment: Experiment }) {
  const { status } = experiment
  const tone = status === 'completed' || status === 'complete' ? 'green' : status === 'failed' ? 'red' : activeRun(experiment) ? 'purple' : ''
  return <span className={`badge ${tone ? `badge-${tone}` : ''}`}><i />{activeRun(experiment) ? title(status) : status === 'complete' ? 'Completed' : title(status)}</span>
}

export function Header({ kicker, title: heading, description, actions }: { kicker: string; title: string; description: string; actions?: ReactNode }) {
  return <div className="page-header"><div><div className="eyebrow"><span className="small-line" />{kicker}</div><h1>{heading}</h1><p>{description}</p></div>{actions && <div className="page-actions">{actions}</div>}</div>
}

export function Panel({ title: heading, subtitle, action, className = '', children }: { title: string; subtitle?: string; action?: ReactNode; className?: string; children: ReactNode }) {
  return <section className={`panel ${className}`}><div className="panel-heading"><div><h2>{heading}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div>{children}</section>
}

export function Metric({ title: heading, value, note, icon = 'pulse', tone = 'purple' }: { title: string; value: string; note: string; icon?: 'pulse' | 'target' | 'database' | 'clock'; tone?: 'purple' | 'lime' | 'blue' | 'pink' }) {
  const Icon = { pulse: Activity, target: FlaskConical, database: Database, clock: Archive }[icon]
  return <article className="metric"><div className="metric-label"><span className={`metric-icon tone-${tone}`}><Icon size={16} strokeWidth={1.8} /></span><span>{heading}</span></div><strong>{value}</strong><p>{note}</p></article>
}

export function Loading({ children = 'Loading workspace…' }: { children?: ReactNode }) {
  return <div className="empty compact" role="status"><LoaderCircle className="spinner" size={19} />{children}</div>
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return <div className="error-note" role="alert"><CircleAlert size={17} />{children}</div>
}

export function Empty({ title: heading, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <div className="empty"><span className="empty-icon"><Archive size={23} strokeWidth={1.5} /></span><h3>{heading}</h3><p>{children}</p>{action}</div>
}

export function StudySelect({ id, onChange, demo, runs }: { id: string; onChange: (value: string) => void; demo?: Experiment; runs: Experiment[] }) {
  const available = runs.filter((run) => run.records > 0 || run.id === id)
  return <label className="study-select"><span>Experiment</span><select value={id} onChange={(event) => onChange(event.target.value)}>
    {!demo && !available.length && <option value="">No experiments available</option>}
    {!demo && id === 'demo' && available.length > 0 && <option value="demo">Select an experiment</option>}
    {demo && <option value="demo">{demo.name} · Synthetic demo</option>}
    {available.map((run) => <option key={run.id} value={run.id}>{run.name} · {title(run.status)}</option>)}
  </select></label>
}
