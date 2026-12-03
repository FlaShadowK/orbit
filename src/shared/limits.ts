import type { UsageLimit } from './types'

/**
 * A limit as it stands now: a reading taken before its window started over says nothing about
 * the new window, which begins empty.
 */
export function currentLimit(l: UsageLimit, now = Date.now()): UsageLimit & { reset: boolean } {
  if (l.resetsAt != null && l.resetsAt <= now) return { percent: 0, resetsAt: undefined, windowMinutes: l.windowMinutes, reset: true }
  return { ...l, reset: false }
}

/** How far into its window we are (0–1): spending faster than this runs out before the reset. */
export function elapsedFraction(l: UsageLimit, now = Date.now()): number | undefined {
  if (l.resetsAt == null) return undefined
  const span = l.windowMinutes * 60_000
  return Math.max(0, Math.min(1, 1 - (l.resetsAt - now) / span))
}

export function formatDuration(ms: number): string {
  const m = Math.floor(ms / 60_000)
  if (m < 1) return '<1m'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ${m % 60}m`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.round(n))
  const [div, unit] = n >= 1e9 ? [1e9, 'B'] : n >= 1e6 ? [1e6, 'M'] : [1e3, 'K']
  const v = n / div
  return `${v >= 100 ? v.toFixed(0) : unit === 'B' ? v.toFixed(2) : v.toFixed(1)}${unit}`
}

/** claude-opus-5-5 → Opus 5.5 (other ids stay as they are) */
export function modelName(id: string): string {
  const m = /^claude-([a-z]+)-(\d+(?:-\d+)*?)(?:-\d{8})?$/.exec(id)
  if (!m) return id
  return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2].replace(/-/g, '.')}`
}

export function planName(plan: string | undefined): string | undefined {
  return plan ? plan[0].toUpperCase() + plan.slice(1) : undefined
}
