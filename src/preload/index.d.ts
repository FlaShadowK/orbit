import type {
  ActivityEntry, AgentBase, AgentInfo, AgentStatus, DirEntry, MainEvent, OrbitInfo, Server, ServerInput,
  SessionSpec, Settings, Space, SpaceGroup, UpdateState, GitChange, GitStatus, BeszelSnapshot, BeszelSystemRef, StatRange,
  UsageReport, LimitsAccount, LimitsSnapshot
} from '../shared/types'

export interface TransferRequest {
  serverId: string
  direction: 'up' | 'down'
  sources: { path: string; dir?: boolean; size?: number }[]
  target: string
}

export interface OrbitApi {
  /** theme the window was created with (applied before the first paint) */
  initialTheme?: string
  info(): Promise<OrbitInfo>
  getSpaces(): Promise<{ spaces: Space[]; activeSpaceId?: string; groups?: SpaceGroup[] }>
  setSpaces(spaces: Space[], activeSpaceId?: string, groups?: SpaceGroup[]): Promise<void>
  getSettings(): Promise<Settings>
  setSettings(patch: Partial<Settings>): Promise<Settings>
  pickFolder(): Promise<string | null>
  pickFile(): Promise<string | null>
  reveal(path: string): Promise<void>
  /** open with the system's default app (throws with the OS error) */
  openPath(path: string): Promise<void>
  /** move to the Trash / Recycle Bin */
  trash(path: string): Promise<void>
  openExternal(url: string): Promise<void>

  listAgents(): Promise<AgentInfo[]>
  getStatuses(): Promise<Record<string, AgentStatus>>
  /** the agent CLI running in each terminal, however it was started */
  runningAgents(): Promise<Record<string, AgentBase>>
  setTabTitle(tabId: string, title: string): Promise<void>
  /** plan limits of agent accounts (usage widget) */
  limits: {
    get(): Promise<LimitsSnapshot[]>
    /** one account, or all of them; resolves when done (updates also arrive as events) */
    refresh(accountId?: string): Promise<LimitsSnapshot[]>
    /** agent sign-ins found on this machine */
    discover(): Promise<LimitsAccount[]>
  }

  termStart(spec: SessionSpec): Promise<{ replay?: string; error?: string }>
  termWrite(id: string, data: string): void
  termResize(id: string, cols: number, rows: number): void
  termKill(id: string): Promise<void>
  saveImage(bytes: Uint8Array, mime: string): Promise<string>
  /** foreground process per terminal (null = idle at the prompt) */
  termForeground(ids: string[]): Promise<Record<string, string | null>>
  pathForFile(file: File): string
  onTermData(cb: (id: string, data: string) => void): () => void
  onTermExit(cb: (id: string, code: number | null) => void): () => void

  /** `stats` adds size and modification time */
  fsList(dir: string, stats?: boolean): Promise<DirEntry[]>
  fsRead(path: string): Promise<string>
  /** a local image as a data: URL (null if missing, too big or not an image) */
  fsImage(path: string): Promise<string | null>
  fsWrite(path: string, content: string): Promise<void>
  fsWatch(root: string): Promise<void>
  fsMkdir(path: string): Promise<void>
  fsRename(from: string, to: string): Promise<void>

  listServers(): Promise<Server[]>
  serverSecretFlags(id: string): Promise<{ password: boolean; privateKey: boolean; passphrase: boolean; beszelPassword: boolean }>
  saveServer(input: ServerInput): Promise<Server>
  removeServer(id: string): Promise<void>
  testServer(id: string): Promise<string>
  importSshConfig(): Promise<number>
  /** systems visible to a Beszel account (password optional when already saved for serverId) */
  beszelSystems(serverId: string | undefined, creds: { url: string; email: string; password?: string }): Promise<BeszelSystemRef[]>
  beszelSnapshot(serverId: string, range?: StatRange): Promise<BeszelSnapshot>

  sftpHome(serverId: string): Promise<string>
  sftpList(serverId: string, path: string): Promise<DirEntry[]>
  sftpRead(serverId: string, path: string): Promise<string>
  sftpWrite(serverId: string, path: string, content: string): Promise<void>
  sftpMkdir(serverId: string, path: string): Promise<void>
  sftpRename(serverId: string, from: string, to: string): Promise<void>
  sftpRemove(serverId: string, path: string, dir: boolean): Promise<void>
  /** download to a local cache (for previews); returns the local path */
  remoteCache(serverId: string, path: string, size?: number, mtime?: number): Promise<string>
  /** open a server file with the default app (a local copy) */
  remoteOpenExternal(serverId: string, path: string): Promise<void>
  /** copy files between this computer and a server; progress arrives as `transfer` events */
  startTransfer(req: TransferRequest): Promise<string>
  cancelTransfer(id: string): Promise<void>
  usage(): Promise<UsageReport>

  git: {
    status(cwd: string): Promise<GitStatus>
    branches(cwd: string): Promise<string[]>
    fileVersions(cwd: string, change: GitChange): Promise<{ original: string; modified: string; binary: boolean }>
    commit(cwd: string, message: string, paths: string[]): Promise<string>
    pull(cwd: string): Promise<string>
    push(cwd: string): Promise<string>
    checkout(cwd: string, branch: string, create: boolean): Promise<string>
    init(cwd: string): Promise<string>
    watch(cwd: string): Promise<void>
  }

  /** open a tab in its own window (optionally where it was dropped, in screen coordinates) */
  detachTab(req: { tabId: string; spaceId: string; title: string; at?: { x: number; y: number } }): Promise<void>
  closeDetached(tabId: string): Promise<void>
  focusDetached(tabId: string): Promise<void>

  updateState(): Promise<UpdateState>
  checkForUpdates(): Promise<void>
  installUpdate(): Promise<void>

  getActivity(): Promise<ActivityEntry[]>
  registerMcpGlobal(): Promise<string>

  onEvent(cb: (e: MainEvent) => void): () => void
  onCommand(cb: (cmd: string) => void): () => void
  onFocusTab(cb: (tabId: string) => void): () => void
}

declare global {
  interface Window {
    orbit: OrbitApi
  }
}
