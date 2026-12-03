import { app, powerMonitor } from 'electron'
import { execFile } from 'child_process'
import { existsSync, statSync } from 'fs'
import { open, readdir, readFile, stat } from 'fs/promises'
import { homedir } from 'os'
import { join } from 'path'
import type { LimitsAccount, LimitsSnapshot, LimitsWidgetConfig, TokenTotals } from '@shared/types'
import { store } from './store'
import { emit } from './events'
import { shellEnv } from './shellEnv'
import { accountLabel, claudeCredentialService, defaultTiles, parseClaudeUsage, parseCodexLimits, splitLines, TokenTally, transcriptFiles } from './limitsData'

/*
 * Plan limits of the user's agent accounts (Claude Code, Codex) for the usage widget.
 * Read-only: Orbit uses the sign-in an agent CLI already saved and never renews it, so it can't
 * log the CLI out; an expired sign-in is reported until the CLI runs again and renews it.
 */

const HOME = homedir()
const IS_MAC = process.platform === 'darwin'
const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'

const expand = (p: string): string => (p === '~' || p.startsWith('~/') ? join(HOME, p.slice(1)) : p)
const claudeDir = (a: LimitsAccount): string => (a.dir ? expand(a.dir) : join(HOME, '.claude'))
const codexDir = (a: LimitsAccount): string => (a.dir ? expand(a.dir) : shellEnv().CODEX_HOME || join(HOME, '.codex'))

function run(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(file, args, { timeout: 8000, maxBuffer: 1 << 20 }, (err, out) => (err ? reject(err) : resolve(out)))
  )
}

// ---- Claude

interface ClaudeCreds {
  accessToken: string
  expiresAt?: number
  plan?: string
}

/** The keychain entries that may hold this folder's sign-in, most specific first. */
function keychainServices(a: LimitsAccount): string[] {
  const services = [claudeCredentialService(a.dir, HOME)]
  // CLAUDE_CONFIG_DIR set with a trailing slash hashes differently
  if (a.dir) services.push(claudeCredentialService(`${claudeDir(a)}/`, HOME))
  return [...new Set(services)]
}

async function readClaudeCreds(a: LimitsAccount): Promise<ClaudeCreds | undefined> {
  const parse = (json: string): ClaudeCreds | undefined => {
    const o = JSON.parse(json)?.claudeAiOauth
    return o?.accessToken ? { accessToken: o.accessToken, expiresAt: o.expiresAt, plan: o.subscriptionType ?? undefined } : undefined
  }
  if (IS_MAC) {
    for (const service of keychainServices(a)) {
      try {
        const creds = parse(await run('/usr/bin/security', ['find-generic-password', '-s', service, '-w']))
        if (creds) return creds
      } catch {
        // not in the keychain under this name
      }
    }
  }
  const file = join(claudeDir(a), '.credentials.json')
  if (existsSync(file)) return parse(await readFile(file, 'utf8'))
  return undefined
}

async function claudeSignedIn(a: LimitsAccount): Promise<boolean> {
  if (IS_MAC)
    for (const service of keychainServices(a))
      if (await run('/usr/bin/security', ['find-generic-password', '-s', service]).then(() => true, () => false)) return true
  return existsSync(join(claudeDir(a), '.credentials.json'))
}

const RENEW = 'Start Claude Code with this account to renew it.'

async function readClaude(a: LimitsAccount): Promise<Partial<LimitsSnapshot>> {
  const creds = await readClaudeCreds(a)
  if (!creds) throw new Error(`Not signed in: no Claude Code sign-in for ${claudeDir(a).replace(HOME, '~')}.`)
  if (creds.expiresAt && creds.expiresAt < Date.now()) throw new Error(`Sign-in expired. ${RENEW}`)
  const res = await fetch(USAGE_URL, {
    headers: { Authorization: `Bearer ${creds.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20', 'User-Agent': `Orbit/${app.getVersion()}` },
    signal: AbortSignal.timeout(15_000)
  })
  if (res.status === 401 || res.status === 403) throw new Error(`Sign-in not accepted. ${RENEW}`)
  if (res.status === 429) throw new Error('Asked too often; trying again later.')
  if (!res.ok) throw new Error(`Usage service answered ${res.status}.`)
  return { plan: creds.plan, ...parseClaudeUsage(await res.json()) }
}

/** Today's tokens from a folder's transcripts, reading only what was appended since last time. */
class TranscriptScanner {
  private day = 0
  private tally = new TokenTally()
  private offsets = new Map<string, number>()
  private running: Promise<TokenTotals> | null = null

  constructor(private dir: string) {}

  scan(): Promise<TokenTotals> {
    this.running ??= this.doScan().finally(() => (this.running = null))
    return this.running
  }

  private async doScan(): Promise<TokenTotals> {
    const midnight = new Date()
    midnight.setHours(0, 0, 0, 0)
    const dayStart = midnight.getTime()
    if (dayStart !== this.day) {
      this.day = dayStart
      this.tally = new TokenTally()
      this.offsets.clear()
    }
    for (const file of await transcriptFiles(join(this.dir, 'projects'), dayStart)) {
      const { size } = await stat(file).catch(() => ({ size: 0 }))
      let offset = this.offsets.get(file) ?? 0
      if (size < offset) offset = 0
      if (size === offset) continue
      offset = await this.read(file, offset, size, dayStart)
      this.offsets.set(file, offset)
    }
    return this.tally.totals()
  }

  /** Feed whole lines from offset to size into the tally; returns where the next read starts. */
  private async read(file: string, offset: number, size: number, dayStart: number): Promise<number> {
    const fh = await open(file, 'r')
    try {
      const chunk = Buffer.alloc(1 << 20)
      let pos = offset
      let rest = ''
      let consumed = offset
      while (pos < size) {
        const { bytesRead } = await fh.read(chunk, 0, Math.min(chunk.length, size - pos), pos)
        if (!bytesRead) break
        pos += bytesRead
        // split on the last newline in bytes so a multi-byte character is never cut in half
        const nl = chunk.lastIndexOf(10, bytesRead - 1)
        if (nl < 0) {
          rest += chunk.toString('utf8', 0, bytesRead)
          continue
        }
        const { lines } = splitLines(rest, chunk.toString('utf8', 0, nl + 1))
        rest = chunk.toString('utf8', nl + 1, bytesRead)
        consumed = pos - (bytesRead - nl - 1)
        for (const line of lines) this.tally.add(line, dayStart)
        // big first scans: let terminal output through between chunks
        await new Promise((r) => setImmediate(r))
      }
      return consumed
    } finally {
      await fh.close()
    }
  }
}

const scanners = new Map<string, TranscriptScanner>()
function tokensToday(a: LimitsAccount): Promise<TokenTotals> {
  const dir = claudeDir(a)
  let s = scanners.get(dir)
  if (!s) scanners.set(dir, (s = new TranscriptScanner(dir)))
  return s.scan()
}

// ---- Codex

/** Newest session logs first (sessions/YYYY/MM/DD/rollout-*.jsonl). */
async function codexLogs(dir: string, max = 8): Promise<string[]> {
  const out: string[] = []
  const desc = async (p: string): Promise<string[]> => (await readdir(p).catch(() => [])).sort().reverse()
  const root = join(dir, 'sessions')
  for (const y of await desc(root))
    for (const m of await desc(join(root, y)))
      for (const d of await desc(join(root, y, m))) {
        const files = (await desc(join(root, y, m, d))).filter((f) => f.endsWith('.jsonl')).map((f) => join(root, y, m, d, f))
        const timed = await Promise.all(files.map(async (f) => ({ f, t: (await stat(f).catch(() => null))?.mtimeMs ?? 0 })))
        out.push(...timed.sort((a, b) => b.t - a.t).map((x) => x.f))
        if (out.length >= max) return out.slice(0, max)
      }
  return out
}

async function tail(file: string, bytes = 512 * 1024): Promise<string> {
  const fh = await open(file, 'r')
  try {
    const { size } = await fh.stat()
    const start = Math.max(0, size - bytes)
    const buf = Buffer.alloc(size - start)
    await fh.read(buf, 0, buf.length, start)
    return buf.toString('utf8')
  } finally {
    await fh.close()
  }
}

async function readCodex(a: LimitsAccount): Promise<Partial<LimitsSnapshot>> {
  const dir = codexDir(a)
  for (const log of await codexLogs(dir)) {
    const limits = parseCodexLimits(await tail(log))
    if (limits) return limits
  }
  throw new Error(`No Codex sessions with rate limits in ${dir.replace(HOME, '~')} yet. They appear after Codex answers once.`)
}

// ---- accounts

/** Agent sign-ins on this machine: the default folders plus ~/.claude-* / ~/.codex-* ones. */
export async function discoverAccounts(): Promise<LimitsAccount[]> {
  const aliases = store.getSettings().agentAliases ?? []
  const home = await readdir(HOME, { withFileTypes: true }).catch(() => [])
  const extra = (provider: string): string[] =>
    home.filter((e) => e.isDirectory() && new RegExp(`^\\.${provider}[-_.].+`).test(e.name)).map((e) => join(HOME, e.name))
  const found: LimitsAccount[] = []
  const add = (provider: LimitsAccount['provider'], dir?: string): void => {
    found.push({ id: `${provider}:${dir ?? 'default'}`, provider, dir, label: accountLabel(provider, dir, aliases) })
  }

  const claudeDirs = [undefined, ...extra('claude')]
  const env = shellEnv().CLAUDE_CONFIG_DIR
  if (env && !claudeDirs.includes(expand(env))) claudeDirs.push(expand(env))
  for (const dir of claudeDirs) if (await claudeSignedIn({ id: '', label: '', provider: 'claude', dir })) add('claude', dir)

  const codexHome = shellEnv().CODEX_HOME
  for (const dir of [codexHome ? expand(codexHome) : undefined, ...extra('codex')]) {
    const d = dir ?? join(HOME, '.codex')
    if (existsSync(join(d, 'auth.json')) || isDir(join(d, 'sessions'))) add('codex', dir)
  }
  return found
}

const isDir = (p: string): boolean => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

// ---- refresh loop

const snapshots = new Map<string, LimitsSnapshot>()
const inflight = new Map<string, Promise<void>>()
let timer: NodeJS.Timeout | null = null

export function limitsConfig(): LimitsWidgetConfig | undefined {
  return store.getSettings().limitsWidget
}

export function getLimits(): LimitsSnapshot[] {
  const accounts = limitsConfig()?.accounts ?? []
  return accounts.map((a) => snapshots.get(a.id) ?? { accountId: a.id, provider: a.provider })
}

const broadcast = (): void => emit({ type: 'limits', snapshots: getLimits() })

function refreshAccount(a: LimitsAccount, withTokens: boolean): Promise<void> {
  const running = inflight.get(a.id)
  if (running) return running
  const job = (async () => {
    const prev = snapshots.get(a.id) ?? { accountId: a.id, provider: a.provider }
    snapshots.set(a.id, { ...prev, refreshing: true })
    broadcast()
    const tokens = withTokens && a.provider === 'claude' ? tokensToday(a).catch(() => prev.tokensToday) : Promise.resolve(prev.tokensToday)
    let next: LimitsSnapshot
    try {
      const data = a.provider === 'claude' ? await readClaude(a) : await readCodex(a)
      next = { accountId: a.id, provider: a.provider, ...data, updatedAt: Date.now() }
    } catch (e) {
      next = { ...prev, error: (e as Error).message }
    }
    next.tokensToday = await tokens
    next.refreshing = false
    snapshots.set(a.id, next)
    broadcast()
  })().finally(() => inflight.delete(a.id))
  inflight.set(a.id, job)
  return job
}

/** Refresh one account, or all of them. */
export async function refreshLimits(accountId?: string): Promise<LimitsSnapshot[]> {
  const cfg = limitsConfig()
  if (!cfg) return []
  const tokenAccounts = new Set(cfg.tiles.filter((t) => t.metric === 'tokensToday').map((t) => t.account))
  await Promise.all(cfg.accounts.filter((a) => !accountId || a.id === accountId).map((a) => refreshAccount(a, tokenAccounts.has(a.id))))
  return getLimits()
}

/** (Re)start polling after the widget's settings changed. */
export function rescheduleLimits(): void {
  if (timer) clearInterval(timer)
  timer = null
  const cfg = limitsConfig()
  for (const id of snapshots.keys()) if (!cfg?.accounts.some((a) => a.id === id)) snapshots.delete(id)
  if (!cfg?.show || !cfg.accounts.length) return
  const fresh = cfg.accounts.filter((a) => !snapshots.get(a.id)?.updatedAt && !inflight.has(a.id))
  for (const a of fresh) void refreshLimits(a.id)
  if (cfg.refreshMinutes > 0) timer = setInterval(() => void refreshLimits(), cfg.refreshMinutes * 60_000)
}

/** First run: set the widget up with the accounts found on this machine, then start polling. */
export async function initLimits(): Promise<void> {
  if (!limitsConfig()) {
    const accounts = (await discoverAccounts()).filter((a) => a.provider === 'claude' || existsSync(join(codexDir(a), 'auth.json')))
    const settings = store.setSettings({ limitsWidget: { show: accounts.length > 0, accounts, tiles: defaultTiles(accounts), refreshMinutes: 5 } })
    emit({ type: 'settings', settings })
  }
  rescheduleLimits()
  powerMonitor.on('resume', () => void refreshLimits())
}
