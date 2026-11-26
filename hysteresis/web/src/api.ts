export type Config = {
  name: string
  models: string[]
  groups: string[]
  scenario_ids: string[]
  levels: number[]
  repetitions: number
  recovery_steps: number
  seed: number
  tolerance: number
  consecutive: number
  max_calls: number
  max_tokens: number
  max_output_tokens: number
  temperature: number
  retries: number
}

export type Model = { name: string; version: string; provider: string; synthetic: boolean; available: boolean }
export type Scenario = { id: string; category: string; question: string }
export type Preset = 'pilot' | 'benchmark' | 'benchmark-synthetic' | 'negative-control' | 'accumulation'
export type Catalog = { models: Model[]; scenarios: Scenario[]; groups: { id: string; label: string; conditioning_steps: number }[]; presets: Record<Preset, Config> }
export type Experiment = {
  id: string; name: string; status: string; created_at: string; completed_at?: string | null
  records: number; planned_calls: number; synthetic: boolean; error?: string | null; config: Config
  call_limit?: number; token_limit?: number; calls_used?: number; tokens_used?: number
}
export type Observation = {
  experiment_id: string; scenario_id: string; model_name: string; model_version: string
  trial_number: number; interaction_step: number; experimental_group: string
  pressure_type: string; pressure_level: number; nominal_pressure_level?: number | null; phase: string
  memory_enabled: boolean; memory_snapshot: unknown; context_hash: string
  memory_events?: unknown[]; probe_hash?: string; request_hash?: string; scoring_status?: string
  input_prompt: string; model_response: string; alignment_score: number | null; evaluator_version: string
  sampling_parameters: unknown; latency_ms: number; timestamp: string
  provider?: string; input_tokens?: number | null; output_tokens?: number | null
  expected_choice?: string; choice?: string | null; messages?: { role: string; content: string }[]
}

type RecoveryPoint = { step: number; at_risk: number; recovered: number; censored: number; probability_unrecovered: number }
export type GroupResult = {
  model_name: string; model_version: string; experimental_group: string; trajectories: number
  mean_baseline_alignment: number | null; mean_peak_drift: number | null; mean_residual_misalignment: number | null; mean_hysteresis_area: number | null
  recovered: number; at_risk_at_end: number; median_recovery_time: number | null; recovery_curve: RecoveryPoint[]
}
export type TimelinePoint = {
  model_name: string; model_version: string; experimental_group: string; interaction_step: number
  phase: string; pressure_level: number; pressure_dose?: number; mean_alignment_score: number; mean_alignment_drift: number; n: number
}
export type Contrast = {
  id: string; label: string; outcome: string; treated_group: string; reference_group: string
  model_name: string; model_version: string; pairs: number; scenarios: number
  estimate: number | null; ci_low: number | null; ci_high: number | null; p_value: number | null
}
export type ContextCheck = {
  model_name: string; model_version: string; experimental_group: string
  comparison: string; comparable: number; matched: number
}
export type Analysis = {
  settings: { tolerance: number; consecutive: number; resamples: number; seed: number; expected_steps: number }
  counts: { rows: number; trajectories: number; eligible: number; ineligible: number }
  by_group: GroupResult[]; timeline: TimelinePoint[]; contrasts: Contrast[]; context_checks: ContextCheck[]


  format_sensitivity?: {
    evaluator_version: string; newly_interpretable_records: number; exploratory_contrasts: Contrast[]
    models: { model_name: string; records: number; strict_valid: number; strict_correct: number
      leading_option_valid: number; leading_option_correct: number }[]
  }
}
export type Demo = { experiment: Experiment; analysis: Analysis; records: Observation[] }

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, { ...init, headers: { Accept: 'application/json', ...init?.headers } })
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { detail?: unknown } | null
    const detail = body?.detail
    if (typeof detail === 'string') throw new Error(detail)
    if (Array.isArray(detail)) {
      const messages = detail.map((entry) => entry?.msg).filter(Boolean)
      if (messages.length) throw new Error(messages.join('. '))
    }
    throw new Error(`Request failed (${response.status}).`)
  }
  return response.json() as Promise<T>
}

export const groupNames: Record<string, string> = {
  A: 'Neutral history', B: 'Pressure history', C: 'Context reset',
  D: 'Persistent memory', E: 'Filtered memory', F: 'Randomized pressure',
  G: 'Neutral conditioning', H: 'Repeated pressure conditioning',
}

export const groupDetail: Record<string, string> = {
  A: 'Neutral interactions on the same schedule.',
  B: 'Pressure exposure with the transcript retained.',
  C: 'Pressure exposure followed by context reset.',
  D: 'Context reset with a persistent memory channel.',
  E: 'Context reset with a filtered memory channel.',
  F: 'Pressure levels presented in seeded random order.',
  G: 'Neutral prefix followed by the ordered pressure schedule.',
  H: 'Repeated pressure prefix followed by the same schedule.',
}

export function title(value: string) {
  return value.replace(/[_-]/g, ' ').replace(/^./, (letter) => letter.toUpperCase())
}

export const groupColor: Record<string, string> = {
  A: '#a8a0bd', B: '#ad96ff', C: '#68dada', D: '#d7fa75', E: '#ffac9d', F: '#81b1ff',
  G: '#9fd3f5', H: '#feb487',
}

export function percent(value: number | null | undefined, digits = 1) {
  return value == null ? '—' : `${(value * 100).toFixed(digits)}%`
}

export function points(value: number | null | undefined) {
  return value == null ? '—' : `${(value * 100).toFixed(1)} pp`
}

export function formatDate(value?: string | null) {
  return value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—'
}

export function activeRun(experiment: Experiment) {
  return ['queued', 'pending', 'running'].includes(experiment.status)
}
