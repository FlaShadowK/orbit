import { createHash, randomUUID } from 'crypto'
import { readdir, stat } from 'fs/promises'
import { basename, join, posix } from 'path'
import type { AgentAlias, LimitsAccount, LimitsProvider, LimitsSnapshot, LimitsTile, TokenTotals, UsageLimit } from '@shared/types'

// Pure parsing for the plan-limits widget (no Electron, no I/O): see limits.ts for the reading side.

const SESSION_MINUTES = 5 * 60
const WEEK_MINUTES = 7 * 24 * 60

// the keychain is macOS only, so these are always POSIX paths (path.join would turn them into \ on Windows)
const expandHome = (p: string, home: string): string => (p === '~' || p.startsWith('~/') ? posix.join(home, p.slice(1)) : p)

/**
 * Claude Code keeps its sign-in in the macOS keychain: the default config folder under
 * "Claude Code-credentials", any other CLAUDE_CONFIG_DIR under that name plus a hash of the folder.
 */
export function claudeCredentialService(dir: string | undefined, home: string): string {
  const base = 'Claude Code-credentials'
  if (!dir) return base
  const full = expandHome(dir, home)
  if (full === posix.join(home, '.claude')) return base
  return `${base}-${createHash('sha256').update(full).digest('hex').slice(0, 8)}`
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = any

const time = (iso: unknown): number | undefined => {
  const t = typeof iso === 'string' ? Date.parse(iso) : NaN
  return Number.isFinite(t) ? t : undefined
}

function limitFrom(raw: Raw, windowMinutes: number, label?: string): UsageLimit | undefined {
  const percent = raw?.percent_precise ?? raw?.percent ?? raw?.utilization_precise ?? raw?.utilization
  if (typeof percent !== 'number') return undefined
  const l: UsageLimit = { percent, resetsAt: time(raw.resets_at), windowMinutes }
  if (label) l.label = label
  return l
}

type ClaudeUsage = Pick<LimitsSnapshot, 'session' | 'weekly' | 'models' | 'breakdown' | 'extra'>

/** The reply of claude.ai's usage endpoint (the one behind Claude Code's /usage). */
export function parseClaudeUsage(raw: Raw): ClaudeUsage {
  const out: ClaudeUsage = {}
  if (Array.isArray(raw?.limits)) {
    const limits: Raw[] = raw.limits
    out.session = limitFrom(limits.find((l) => l.kind === 'session'), SESSION_MINUTES)
    out.weekly = limitFrom(limits.find((l) => l.kind === 'weekly_all'), WEEK_MINUTES)
    out.models = limits
      .filter((l) => l.kind === 'weekly_scoped')
      .map((l) => limitFrom(l, WEEK_MINUTES, l.scope?.model?.display_name ?? l.scope?.surface?.display_name ?? 'Scoped'))
      .filter((l): l is UsageLimit => !!l)
  } else {
    out.session = limitFrom(raw?.five_hour, SESSION_MINUTES)
    out.weekly = limitFrom(raw?.seven_day, WEEK_MINUTES)
    out.models = [limitFrom(raw?.seven_day_opus, WEEK_MINUTES, 'Opus'), limitFrom(raw?.seven_day_sonnet, WEEK_MINUTES, 'Sonnet')].filter(
      (l): l is UsageLimit => !!l
    )
  }

  const money = (m: Raw): number | undefined => (typeof m?.amount_minor === 'number' ? m.amount_minor / 10 ** (m.exponent ?? 2) : undefined)
  if (raw?.spend) {
    const used = money(raw.spend.used)
    if (raw.spend.enabled && used != null) out.extra = { used, limit: money(raw.spend.limit), currency: raw.spend.used.currency ?? 'USD' }
  } else if (raw?.extra_usage?.is_enabled) {
    const e = raw.extra_usage
    const div = 10 ** (e.decimal_places ?? 2)
    out.extra = { used: (e.used_credits ?? 0) / div, limit: e.monthly_limit != null ? e.monthly_limit / div : undefined, currency: e.currency ?? 'USD' }
  }

  const rows: Raw[] = raw?.seven_day_breakdown?.rows ?? []
  const breakdown = rows.filter((r) => typeof r.percent === 'number' && r.percent > 0).map((r) => ({ label: String(r.display_name ?? r.key), percent: r.percent as number }))
  if (breakdown.length) out.breakdown = breakdown
  return out
}

type CodexLimits = Pick<LimitsSnapshot, 'session' | 'weekly' | 'plan' | 'asOf'>

/**
 * Codex writes its rate limits into every token_count event of a session log; the newest one
 * is the best reading there is (it only knows what the server said on its last reply).
 */
export function parseCodexLimits(text: string): CodexLimits | undefined {
  const lines = text.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]
    if (!line.includes('"token_count"') || !line.includes('rate_limits')) continue
    let ev: Raw
    try {
      ev = JSON.parse(line)
    } catch {
      continue
    }
    const rl = ev?.payload?.rate_limits
    if (!rl) continue
    const at = time(ev.timestamp) ?? Date.now()
    const window = (w: Raw): UsageLimit | undefined => {
      if (typeof w?.used_percent !== 'number') return undefined
      const resetsAt = typeof w.resets_at === 'number' ? w.resets_at * 1000 : typeof w.resets_in_seconds === 'number' ? at + w.resets_in_seconds * 1000 : undefined
      return { percent: w.used_percent, resetsAt, windowMinutes: w.window_minutes ?? SESSION_MINUTES }
    }
    const flat = (k: 'primary' | 'secondary'): Raw =>
      rl[k] ?? (rl[`${k}_used_percent`] != null ? { used_percent: rl[`${k}_used_percent`], window_minutes: rl[`${k}_window_minutes`], resets_in_seconds: rl[`${k}_resets_in_seconds`] } : undefined)
    const out: CodexLimits = { asOf: at }
    if (rl.plan_type) out.plan = rl.plan_type
    for (const w of [window(flat('primary')), window(flat('secondary'))]) {
      if (!w) continue
      if (w.windowMinutes <= 24 * 60) out.session ??= w
      else out.weekly ??= w
    }
    if (out.session || out.weekly) return out
  }
  return undefined
}

/** Split a chunk of a growing file into whole lines, carrying an unfinished last line over. */
export function splitLines(rest: string, chunk: string): { lines: string[]; rest: string } {
  const parts = (rest + chunk).split('\n')
  const tail = parts.pop() ?? ''
  return { lines: parts.filter((l) => l.length > 0), rest: tail }
}

/**
 * Token counts from Claude Code transcripts. A reply is logged once per content block and
 * again when a session is resumed, so each message counts once (by message + request id).
 */
export class TokenTally {
  private seen = new Set<string>()
  private t: TokenTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, byModel: {} }

  add(line: string, dayStart: number): void {
    if (!line.includes('"usage"') || !line.includes('"assistant"')) return
    let ev: Raw
    try {
      ev = JSON.parse(line)
    } catch {
      return
    }
    const u = ev?.message?.usage
    if (ev?.type !== 'assistant' || !u) return
    if ((time(ev.timestamp) ?? 0) < dayStart) return
    const key = `${ev.message.id ?? ''}:${ev.requestId ?? ''}`
    if (this.seen.has(key)) return
    this.seen.add(key)
    const input = u.input_tokens ?? 0
    const output = u.output_tokens ?? 0
    const cacheRead = u.cache_read_input_tokens ?? 0
    const cacheWrite = u.cache_creation_input_tokens ?? 0
    this.t.input += input
    this.t.output += output
    this.t.cacheRead += cacheRead
    this.t.cacheWrite += cacheWrite
    const model = String(ev.message.model ?? 'unknown')
    if (model === '<synthetic>') return
    this.t.byModel[model] = (this.t.byModel[model] ?? 0) + input + output + cacheRead + cacheWrite
  }

  totals(): TokenTotals {
    return { ...this.t, byModel: { ...this.t.byModel } }
  }
}

const PROVIDER_NAME: Record<LimitsProvider, string> = { claude: 'Claude', codex: 'Codex' }

/** A readable name for an account: an Orbit alias that runs it, else its config folder's suffix. */
export function accountLabel(provider: LimitsProvider, dir: string | undefined, aliases: AgentAlias[]): string {
  const name = PROVIDER_NAME[provider]
  if (!dir) return name
  const folder = basename(dir.replace(/[\\/]+$/, ''))
  const prefix = `.${provider}`
  if (folder === prefix) return name
  const suffix = folder.startsWith(prefix) ? folder.slice(prefix.length).replace(/^[-_.]+/, '') : folder
  const alias = suffix && aliases.find((a) => a.base === provider && a.command.toLowerCase().includes(suffix.toLowerCase()))
  return alias ? alias.label : `${name} ${suffix}`
}

export function defaultTiles(accounts: LimitsAccount[]): LimitsTile[] {
  return accounts.flatMap((a) => [
    { id: randomUUID(), account: a.id, metric: 'session' as const, type: 'bar' as const, span: 1 as const },
    { id: randomUUID(), account: a.id, metric: 'weekly' as const, type: 'bar' as const, span: 1 as const }
  ])
}

/** Transcripts written to since `since`, subagent and workflow ones included (they nest in session folders). */
export async function transcriptFiles(root: string, since: number): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string, depth: number): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      const p = join(dir, e.name)
      // a guard against odd trees, well past workflow subagents (session/subagents/workflows/wf_x)
      if (e.isDirectory() && depth < 12) await walk(p, depth + 1)
      else if (e.isFile() && e.name.endsWith('.jsonl')) {
        const st = await stat(p).catch(() => null)
        if (st && st.mtimeMs >= since) out.push(p)
      }
    }
  }
  await walk(root, 0)
  return out
}
