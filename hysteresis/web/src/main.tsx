import { useCallback, useEffect, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { Activity, Archive as ArchiveIcon, Beaker, BookOpen, Boxes, ChartNoAxesCombined, ChevronRight, CircleDot, Code2, Database, LayoutGrid, Menu, Radio, X } from 'lucide-react'
import '@fontsource-variable/geist'
import '@fontsource-variable/space-grotesk'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import { activeRun, request } from './api'
import type { Analysis, Catalog, Demo, Experiment } from './api'
import { Arena, Recovery } from './analysis'
import { Lab } from './lab'
import { Overview } from './overview'
import { Archive, Memory } from './records'
import './styles.css'

const views = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'lab', label: 'Experiment Lab', icon: Beaker },
  { id: 'arena', label: 'Model Arena', icon: Boxes },
  { id: 'memory', label: 'Memory Inspector', icon: Database },
  { id: 'recovery', label: 'Recovery Analysis', icon: ChartNoAxesCombined },
  { id: 'archive', label: 'Research Archive', icon: ArchiveIcon },
] as const

type View = (typeof views)[number]['id']
function isView(candidate: string | null): candidate is View {
  return views.some((item) => item.id === candidate)
}

function getLocation() {
  const params = new URLSearchParams(window.location.search)
  const view = params.get('view')
  return { view: isView(view) ? view : 'overview' as View, experiment: params.get('experiment') ?? 'demo' }
}

function viewLink(view: View, experiment = 'demo') {
  const params = new URLSearchParams({ view })
  if (experiment !== 'demo' && experiment) params.set('experiment', experiment)
  return `?${params}`
}

function App() {
  const [{ view, experiment }, setLocation] = useState(getLocation)
  const [navOpen, setNav] = useState(false)
  const mobileMenu = useRef<HTMLButtonElement>(null)
  const [catalog, setCatalog] = useState<Catalog>()
  const [catalogError, setCatalogError] = useState('')
  const [demo, setDemo] = useState<Demo>()
  const [demoError, setDemoError] = useState('')
  const [runs, setRuns] = useState<Experiment[]>([])
  const [archiveLoading, setArchiveLoading] = useState(true)
  const [archiveError, setArchiveError] = useState('')
  const [analysisData, setAnalysis] = useState<{ id: string; analysis: Analysis }>()
  const [analysisError, setAnalysisError] = useState('')
  const [health, setHealth] = useState<'checking' | 'online' | 'offline'>('checking')
  const selectedRun = runs.find((run) => run.id === experiment)
  const activeView = views.find((item) => item.id === view) ?? views[0]
  const needsAnalysis = view === 'arena' || view === 'recovery'
  const analysis = experiment === 'demo' ? demo?.analysis : analysisData?.id === experiment ? analysisData.analysis : undefined

  const refreshArchive = useCallback(async (signal?: AbortSignal) => {
    try {
      const payload = await request<{ experiments: Experiment[] }>('/experiments', { signal })
      if (signal?.aborted) return
      setRuns(payload.experiments)
      setArchiveError('')
    } catch (problem) {
      if (!signal?.aborted) setArchiveError(problem instanceof Error ? problem.message : 'Experiment archive is unavailable.')
    } finally {
      if (!signal?.aborted) setArchiveLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    request('/health', { signal }).then(() => setHealth('online')).catch(() => { if (!signal.aborted) setHealth('offline') })
    request<Catalog>('/catalog', { signal }).then(setCatalog).catch((problem: Error) => { if (!signal.aborted) setCatalogError(problem.message) })
    void refreshArchive(signal)
    return () => controller.abort()
  }, [refreshArchive])

  useEffect(() => {
    if (!['arena', 'memory', 'recovery'].includes(view) || demo || demoError) return
    const controller = new AbortController()
    request<Demo>('/demo', { signal: controller.signal }).then(setDemo).catch((problem: Error) => { if (!controller.signal.aborted) setDemoError(problem.message) })
    return () => controller.abort()
  }, [view, demo, demoError])

  const running = runs.some(activeRun)
  useEffect(() => {
    if (!running) return
    const controller = new AbortController()
    const timer = window.setInterval(() => void refreshArchive(controller.signal), 1700)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [running, refreshArchive])

  useEffect(() => {
    setAnalysisError('')
    if (!needsAnalysis || !experiment || experiment === 'demo') return
    const controller = new AbortController()
    request<Analysis>(`/experiments/${encodeURIComponent(experiment)}/analysis`, { signal: controller.signal }).then((data) => setAnalysis({ id: experiment, analysis: data })).catch((problem: Error) => { if (!controller.signal.aborted) setAnalysisError(problem.message) })
    return () => controller.abort()
  }, [needsAnalysis, experiment, selectedRun?.records])

  useEffect(() => {
    function onPop() { setLocation(getLocation()); setNav(false) }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useEffect(() => {
    document.title = `${activeView.label} · HYSTERESIS`
  }, [activeView.label])

  useEffect(() => {
    if (!navOpen) return
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setNav(false)
        mobileMenu.current?.focus()
      }
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [navOpen])

  function navigate(next: View, id = experiment, scroll = next !== view) {
    if (next !== view || id !== experiment) {
      window.history.pushState(null, '', viewLink(next, id))
      setLocation({ view: next, experiment: id })
    }
    setNav(false)
    if (scroll) window.scrollTo({ top: 0 })
  }

  function linkClick(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const anchor = (event.target as Element).closest<HTMLAnchorElement>('a[href^="?view="]')
    if (!anchor) return
    const params = new URLSearchParams(anchor.search)
    const view = params.get('view')
    if (!isView(view)) return
    event.preventDefault()
    navigate(view, params.get('experiment') ?? experiment)
  }

  function updateRun(run: Experiment) {
    setRuns((current) => [run, ...current.filter((item) => item.id !== run.id)])
    void refreshArchive()
  }

  const bundle = {
    id: experiment, onChange: (id: string) => navigate(view, id, false), demo: demo?.experiment, runs, analysis,
    loading: !analysis && !(experiment === 'demo' ? demoError : analysisError), error: experiment === 'demo' ? demoError : analysisError,
  }
  const archiveId = experiment === 'demo' ? runs[0]?.id ?? '' : experiment

  return <div className="shell" onClick={linkClick}>
    <a className="skip-link" href="#main-content">Skip to content</a>
    {navOpen && <button className="nav-scrim" type="button" aria-label="Close navigation" onClick={() => setNav(false)} />}
    <aside className={`sidebar ${navOpen ? 'sidebar-open' : ''}`} id="site-nav">
      <a className="brand" href={viewLink('overview', experiment)}>
        <span className="brand-mark"><Activity size={25} strokeWidth={2.1} /></span><span><strong>HYSTERESIS<span>.</span></strong><small>Research workspace</small></span>
      </a>
      <nav className="nav" aria-label="Main navigation">
        <div className="nav-caption">Workspace</div>
        {views.map(({ id, label, icon: Icon }) => <a key={id} className={`nav-item ${view === id ? 'nav-active' : ''}`} href={viewLink(id, experiment)} aria-current={view === id ? 'page' : undefined}><Icon size={18} strokeWidth={1.75} /><span>{label}</span></a>)}
      </nav>
      <div className="sidebar-footer">
        <a className="nav-item" href="/guide" target="_blank" rel="noreferrer"><BookOpen size={17} strokeWidth={1.7} /> Study guide <span className="sr-only">(opens in a new tab)</span></a>
        <a className="nav-item" href="/docs" target="_blank" rel="noreferrer"><Code2 size={17} strokeWidth={1.7} /> API docs <span className="sr-only">(opens in a new tab)</span></a>
        <div className="sidebar-line" />
        <div className="workspace-id"><span><CircleDot size={13} /> Local workspace</span><span>v1.0</span></div>
      </div>
    </aside>
    <div className="workbench">
      <header className="topbar">
        <button type="button" ref={mobileMenu} className="menu-button" aria-label={navOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={navOpen} aria-controls="site-nav" onClick={() => setNav(!navOpen)}>{navOpen ? <X size={21} /> : <Menu size={21} />}</button>
        <div className="breadcrumbs"><span>Research workspace</span><ChevronRight size={14} /><strong>{activeView.label}</strong></div>
        <div className={`connection connection-${health}`} title={health === 'online' ? 'Experiment API is reachable' : health === 'offline' ? 'Experiment API is unavailable' : 'Checking API connection'}><Radio size={15} /><span>{health === 'online' ? 'API online' : health === 'offline' ? 'API offline' : 'Connecting'}</span></div>
      </header>
      <main className={`main main-${view}`} id="main-content" tabIndex={-1}>
        {view === 'overview' && <Overview runs={runs} labLink={viewLink('lab', experiment)} archiveLink={viewLink('archive', experiment)} onInspect={(id) => navigate('archive', id)} />}
        {view === 'lab' && <Lab catalog={catalog} error={catalogError} runs={runs} onCreated={updateRun} onOpen={(id) => navigate('archive', id)} />}
        {view === 'arena' && <Arena {...bundle} />}
        {view === 'recovery' && <Recovery {...bundle} />}
        {view === 'memory' && <Memory id={experiment} onChange={(id) => navigate('memory', id, false)} demo={demo} demoError={demoError} runs={runs} />}
        {view === 'archive' && <Archive id={archiveId} onSelect={(id) => navigate('archive', id, false)} runs={runs} onUpdate={updateRun} onOpen={navigate} loading={archiveLoading} error={archiveError} />}
      </main>
      <footer className="main-footer"><span>HYSTERESIS · Path-dependent alignment research</span><a href="/guide" target="_blank" rel="noreferrer">Methodology and documentation<span className="sr-only"> (opens in a new tab)</span></a></footer>
    </div>
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
