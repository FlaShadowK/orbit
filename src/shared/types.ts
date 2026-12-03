import type { LayoutNode } from './layout'

export type TabKind = 'agent' | 'terminal' | 'ssh' | 'editor' | 'sftp' | 'changes'

export type AgentStatus = 'idle' | 'working' | 'waiting' | 'done' | 'exited'

/** While working: printing output (fast orbit), thinking (slow), or extended thinking (slowest, red) */
export type AgentActivity = 'streaming' | 'thinking' | 'deep'

export interface Tab {
  id: string
  kind: TabKind
  title: string
  /** agent id (claude, codex, gemini, custom) */
  agent?: string
  /** claude session id used for --session-id / --resume */
  agentSessionId?: string
  /** true once the agent received at least one prompt (safe to resume) */
  agentStarted?: boolean
  serverId?: string
  /** editor: local absolute path, or remote path when serverId is set */
  filePath?: string
  /** sftp browser: remote folder; terminal: folder the shell starts in (default: space root) */
  cwd?: string
  /** sftp browser: folder shown in the local (this computer) pane */
  localCwd?: string
  /** sftp browser: local pane hidden */
  hideLocal?: boolean
  /** markdown editor tabs: rendered preview, source, or both side by side */
  mdMode?: 'preview' | 'edit' | 'split'
}

export interface Space {
  id: string
  name: string
  root: string
  color: string
  /** sidebar folder this space is filed under */
  groupId?: string
  tabs: Tab[]
  /** the focused tab (always shown in `layout` when there is one) */
  activeTabId?: string
  /** visible panes; tabs not in the tree are hidden */
  layout?: LayoutNode
  /** @deprecated pre-0.2 single split, migrated to `layout` on load */
  split?: { tabId: string; direction: 'row' | 'column' }
}

/** A collapsible folder of spaces in the sidebar. */
export interface SpaceGroup {
  id: string
  name: string
  collapsed?: boolean
}

export type AuthMethod = 'agent' | 'key' | 'password'

/** ssh = shell + SFTP; ftp/ftps = file access only (ftps = explicit TLS) */
export type ServerProtocol = 'ssh' | 'ftp' | 'ftps'

export interface Server {
  id: string
  name: string
  host: string
  port: number
  username: string
  /** default ssh */
  protocol?: ServerProtocol
  auth: AuthMethod
  /** path to private key on disk (auth = key) */
  keyPath?: string
  jumpServerId?: string
  tags: string[]
  color: string
  /** default directory for agent commands / sftp */
  defaultDir?: string
  notes?: string
  /** live stats from a Beszel hub (password lives in ServerSecret.beszelPassword) */
  beszel?: BeszelConfig
}

// ---------- Beszel monitoring ----------
export type StatMetric = 'cpu' | 'mem' | 'disk' | 'net' | 'load' | 'uptime' | 'containers' | 'temp'
/** value = big number, gauge = ring, spark = line chart, bar = meter, list = top containers */
export type WidgetType = 'value' | 'gauge' | 'spark' | 'bar' | 'list'
export type StatRange = '1h' | '12h' | '24h' | '7d'

export interface StatWidget {
  id: string
  type: WidgetType
  metric: StatMetric
  /** columns in the 2-column tile grid */
  span: 1 | 2
}

export interface BeszelConfig {
  /** hub URL, e.g. https://beszel.example.com */
  url: string
  email: string
  systemId?: string
  systemName?: string
  widgets?: StatWidget[]
  range?: StatRange
}

export interface BeszelSystemRef {
  id: string
  name: string
  host: string
  status: string
}

export interface StatPoint {
  t: number
  cpu: number
  mem: number
  disk: number
  /** bytes/s sent + received */
  net: number
  load: number
  temp?: number
}

export interface BeszelSnapshot {
  name: string
  status: string
  /** when the hub last heard from the agent (ms) */
  updated: number
  cpu: number
  cores?: number
  memPct: number
  memUsed: number
  memTotal: number
  diskPct: number
  diskUsed: number
  diskTotal: number
  /** bytes/s */
  netSent: number
  netRecv: number
  load: number[]
  /** seconds */
  uptime: number
  temp?: number
  series: StatPoint[]
  containers: { name: string; cpu: number; mem: number }[]
}

/** secrets never leave main process except into the edit form */
export interface ServerSecret {
  password?: string
  privateKey?: string
  passphrase?: string
  beszelPassword?: string
}

export interface ServerInput extends Omit<Server, 'id'> {
  id?: string
  secret?: ServerSecret
}

/** The agent CLIs Orbit knows how to wire up (MCP, status hooks, session resume). */
export type AgentBase = 'claude' | 'codex' | 'gemini' | 'opencode' | 'other'

/** A user command that starts an agent, e.g. a shell alias `claude-work`. */
export interface AgentAlias {
  id: string
  label: string
  /** command line typed into the shell; shell aliases and functions work */
  command: string
  base: AgentBase
}

export interface Settings {
  shell?: string
  fontSize: number
  agentCommands: Record<string, string>
  agentAliases?: AgentAlias[]
  defaultAgent: string
  mcpToken?: string
  /** check GitHub releases on startup and every few hours (default on) */
  autoUpdate?: boolean
  /** color theme id (see shared/themes) */
  theme?: string
  /** developer settings unlocked (click the version in Settings five times) */
  devMode?: boolean
  /** developer: CPU / memory under each space and tab */
  showUsage?: boolean
  /** plan limits of agent accounts, shown above the git panel */
  limitsWidget?: LimitsWidgetConfig
}

// ---- agent plan limits (Claude Code / Codex accounts)

export type LimitsProvider = 'claude' | 'codex'

/** One agent sign-in, e.g. Claude with CLAUDE_CONFIG_DIR=~/.claude-work. */
export interface LimitsAccount {
  id: string
  label: string
  provider: LimitsProvider
  /** CLAUDE_CONFIG_DIR / CODEX_HOME; unset means the default (~/.claude, ~/.codex) */
  dir?: string
}

export type LimitsMetric = 'session' | 'weekly' | 'models' | 'breakdown' | 'extra' | 'tokensToday'
export type LimitsTileType = 'bar' | 'gauge' | 'value' | 'list'

export interface LimitsTile {
  id: string
  account: string
  metric: LimitsMetric
  type: LimitsTileType
  /** columns in the 2-column tile grid */
  span: 1 | 2
}

export interface LimitsWidgetConfig {
  show: boolean
  accounts: LimitsAccount[]
  tiles: LimitsTile[]
  /** 0 = only when asked */
  refreshMinutes: number
  collapsed?: boolean
}

/** A rate-limit window: how much of it is used and when it starts over. */
export interface UsageLimit {
  percent: number
  /** epoch ms */
  resetsAt?: number
  windowMinutes: number
  /** model or surface name for scoped limits */
  label?: string
}

export interface TokenTotals {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** all four together, per model */
  byModel: Record<string, number>
}

export interface LimitsSnapshot {
  accountId: string
  provider: LimitsProvider
  /** pro, max, team, plus… */
  plan?: string
  /** 5-hour window */
  session?: UsageLimit
  /** 7-day window, all models */
  weekly?: UsageLimit
  /** 7-day windows of single models */
  models?: UsageLimit[]
  /** where this week's usage went (Claude Code, chats…), percent of the total */
  breakdown?: { label: string; percent: number }[]
  /** pay-as-you-go credits on top of the plan, in currency units */
  extra?: { used: number; limit?: number; currency: string }
  /** from local transcripts, since midnight */
  tokensToday?: TokenTotals
  /** last successful refresh */
  updatedAt?: number
  /** when the numbers were true (Codex: its last session event) */
  asOf?: number
  /** the last refresh failed; any numbers are from before */
  error?: string
  refreshing?: boolean
}

export interface ActivityEntry {
  id: string
  at: number
  tool: string
  server?: string
  summary: string
  ok: boolean
  durationMs: number
  output?: string
}

export interface AgentInfo {
  id: string
  label: string
  command: string
  available: boolean
  /** which agent CLI this launches (aliases point at one of the built-ins) */
  base: AgentBase
  /** user-defined alias (shown with an edit/remove control) */
  alias?: boolean
}

export interface SessionSpec {
  id: string
  kind: 'pty' | 'ssh'
  /** pty */
  cwd?: string
  tabKind?: TabKind
  agent?: string
  agentSessionId?: string
  resume?: boolean
  spaceId?: string
  /** ssh */
  serverId?: string
  cols: number
  rows: number
}

export type GitChangeKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflict'

export interface GitChange {
  /** relative to the repository root */
  path: string
  /** absolute path on disk */
  abs: string
  origPath?: string
  kind: GitChangeKind
  staged: boolean
  unstaged: boolean
}

export interface GitStatus {
  isRepo: boolean
  /** repository root (may be above the space folder) */
  root?: string
  branch?: string
  detached?: boolean
  upstream?: string
  ahead: number
  behind: number
  files: GitChange[]
}

export interface DirEntry {
  name: string
  path: string
  dir: boolean
  size?: number
  /** last modified (ms) */
  mtime?: number
}

/** Steps of opening an SSH tab, shown while it connects. */
export type SshStage = 'connecting' | 'jump' | 'handshake' | 'auth' | 'shell'

export interface TransferState {
  id: string
  serverId: string
  direction: 'up' | 'down'
  /** what is being copied, e.g. "photo.png" or "3 items" */
  label: string
  /** destination folder (local for downloads, remote for uploads) */
  target: string
  bytes: number
  total: number
  files: number
  filesDone: number
  current?: string
  status: 'scanning' | 'running' | 'done' | 'error' | 'cancelled'
  error?: string
}

/** Resource use of one tab's processes (developer setting). */
export interface TabUsage {
  /** % of one core */
  cpu?: number
  /** resident memory, bytes */
  mem?: number
  /** ssh: bytes/s received */
  net?: number
  procs?: number
}

export interface UsageReport {
  tabs: Record<string, TabUsage>
  /** Orbit itself (all Electron processes) */
  app: TabUsage
}

export interface OrbitInfo {
  mcpUrl: string
  mcpToken: string
  platform: string
  home: string
  version: string
}

export type MainEvent =
  | { type: 'status'; tabId: string; status: AgentStatus }
  | { type: 'agentStarted'; tabId: string }
  | { type: 'agentActivity'; tabId: string; activity: AgentActivity }
  /** an agent CLI started (or stopped: agent = null) inside a terminal, however it was launched */
  | { type: 'agentDetected'; tabId: string; agent: AgentBase | null }
  | { type: 'activity'; entry: ActivityEntry }
  /** files changed under a space root (coalesced: the last event per path, ~200ms at a time) */
  | { type: 'fs'; root: string; changes: { path: string; event: string }[] }
  | { type: 'openTab'; spaceId?: string; tab: Tab }
  | { type: 'servers'; servers: Server[] }
  /** something under .git changed (commit, checkout, fetch…), possibly from a terminal */
  | { type: 'git'; root: string }
  | { type: 'detached'; tabId: string; detached: boolean }
  | { type: 'update'; state: UpdateState }
  | { type: 'sshStage'; tabId: string; stage: SshStage }
  | { type: 'transfer'; transfer: TransferState }
  /** settings changed in some window (theme etc.) */
  | { type: 'settings'; settings: Settings }
  | { type: 'limits'; snapshots: LimitsSnapshot[] }

export type UpdateState =
  | { status: 'idle' | 'checking' | 'none'; version?: string; error?: string }
  | { status: 'available' | 'downloading'; version: string; percent?: number }
  | { status: 'ready'; version: string }
  | { status: 'error'; error: string; version?: string }
