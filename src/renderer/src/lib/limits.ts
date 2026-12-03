import { useEffect, useState } from 'react'
import type { LimitsMetric, LimitsProvider, LimitsSnapshot, LimitsTile, LimitsTileType, UsageLimit } from '@shared/types'
import { uid } from './util'

export interface LimitsMetricDef {
  label: string
  short: string
  color: string
  types: LimitsTileType[]
  providers: LimitsProvider[]
  /** rate-limit window metrics */
  limit?: (s: LimitsSnapshot) => UsageLimit | undefined
}

export const LIMIT_METRICS: Record<LimitsMetric, LimitsMetricDef> = {
  session: { label: 'Session limit (5h)', short: '5h', color: '#8b9cff', types: ['bar', 'gauge', 'value'], providers: ['claude', 'codex'], limit: (s) => s.session },
  weekly: { label: 'Weekly limit', short: 'Week', color: '#4fd1c5', types: ['bar', 'gauge', 'value'], providers: ['claude', 'codex'], limit: (s) => s.weekly },
  models: { label: 'Weekly limit per model', short: 'Models', color: '#c79bff', types: ['list'], providers: ['claude'] },
  breakdown: { label: 'Where this week went', short: 'This week', color: '#f0a35e', types: ['list'], providers: ['claude'] },
  extra: { label: 'Extra usage credits', short: 'Extra', color: '#f5c26b', types: ['bar', 'gauge', 'value'], providers: ['claude'] },
  tokensToday: { label: 'Tokens today', short: 'Tokens today', color: '#6cc6ff', types: ['value', 'list'], providers: ['claude'] }
}

export const LIMIT_TYPE_LABEL: Record<LimitsTileType, string> = { bar: 'Bar', gauge: 'Gauge', value: 'Number', list: 'List' }

export const PROVIDER_LABEL: Record<LimitsProvider, string> = { claude: 'Claude Code', codex: 'Codex' }

/** 0 = manual only */
export const REFRESH_OPTIONS = [0, 1, 2, 5, 15, 30]

export const metricsFor = (provider: LimitsProvider): LimitsMetric[] =>
  (Object.keys(LIMIT_METRICS) as LimitsMetric[]).filter((m) => LIMIT_METRICS[m].providers.includes(provider))

export function newTile(account: string, metric: LimitsMetric): LimitsTile {
  const type = LIMIT_METRICS[metric].types[0]
  return { id: uid(), account, metric, type, span: type === 'list' ? 2 : 1 }
}

export function defaultLimitTiles(accounts: { id: string }[]): LimitsTile[] {
  return accounts.flatMap((a) => [newTile(a.id, 'session'), newTile(a.id, 'weekly')])
}

export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 60) return 'just now'
  if (s < 5400) return `${Math.round(s / 60)}m ago`
  if (s < 172800) return `${Math.round(s / 3600)}h ago`
  return `${Math.round(s / 86400)}d ago`
}

export function money(n: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: n >= 100 ? 0 : 2 }).format(n)
  } catch {
    return `${n.toFixed(2)} ${currency}`
  }
}

/** Re-render every `ms` so countdowns and "2m ago" stay current. */
export function useNow(ms: number): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}
