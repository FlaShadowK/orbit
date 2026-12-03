import { useEffect, useState } from 'react'
import type { LimitsAccount, LimitsMetric, LimitsProvider, LimitsTile, LimitsTileType, LimitsWidgetConfig } from '@shared/types'
import { useStore } from '@/store'
import { basename } from '@/lib/util'
import { defaultLimitTiles, LIMIT_METRICS, LIMIT_TYPE_LABEL, metricsFor, newTile, PROVIDER_LABEL, REFRESH_OPTIONS, useNow } from '@/lib/limits'
import { LimitsTileView } from './LimitsWidget'
import { Segmented } from './ServerStats'
import { Icon } from './Icon'

const EMPTY: LimitsWidgetConfig = { show: true, accounts: [], tiles: [], refreshMinutes: 5 }
const home = (): string => useStore.getState().info?.home ?? ''
const shortDir = (a: LimitsAccount): string =>
  a.dir ? a.dir.replace(home(), '~') : a.provider === 'claude' ? '~/.claude' : '~/.codex'

/** Which accounts the usage widget shows, and its tiles: pick metric / display / width, drag to reorder. */
export function LimitsEditor() {
  const open = useStore((s) => s.limitsEditor)
  const saved = useStore((s) => s.settings.limitsWidget)
  const limits = useStore((s) => s.limits)
  const now = useNow(30_000)
  const [draft, setDraft] = useState<LimitsWidgetConfig>(EMPTY)
  const [selected, setSelected] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [found, setFound] = useState<LimitsAccount[]>([])
  const [addTo, setAddTo] = useState<string>('')
  const [otherProvider, setOtherProvider] = useState<LimitsProvider>('claude')

  useEffect(() => {
    if (!open) return
    const cfg = saved ?? EMPTY
    setDraft(cfg)
    setSelected(null)
    setAddTo(cfg.accounts[0]?.id ?? '')
    window.orbit.limits.discover().then(setFound, () => setFound([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  if (!open) return null
  const close = (): void => useStore.getState().set({ limitsEditor: false })
  const sel = draft.tiles.find((t) => t.id === selected)
  const accountOf = (id: string): LimitsAccount | undefined => draft.accounts.find((a) => a.id === id)
  const target = accountOf(addTo) ?? draft.accounts[0]

  const patchTile = (id: string, p: Partial<LimitsTile>): void => setDraft((d) => ({ ...d, tiles: d.tiles.map((t) => (t.id === id ? { ...t, ...p } : t)) }))
  const removeTile = (id: string): void => {
    setDraft((d) => ({ ...d, tiles: d.tiles.filter((t) => t.id !== id) }))
    if (selected === id) setSelected(null)
  }
  const addTile = (metric: LimitsMetric): void => {
    if (!target) return
    const t = newTile(target.id, metric)
    setDraft((d) => ({ ...d, tiles: [...d.tiles, t] }))
    setSelected(t.id)
  }
  const moveBefore = (dragged: string, over: string): void => {
    if (dragged === over) return
    setDraft((d) => {
      const from = d.tiles.findIndex((t) => t.id === dragged)
      const to = d.tiles.findIndex((t) => t.id === over)
      // tiles stay with their account
      if (from < 0 || to < 0 || d.tiles[from].account !== d.tiles[to].account) return d
      const tiles = [...d.tiles]
      const [t] = tiles.splice(from, 1)
      tiles.splice(to, 0, t)
      return { ...d, tiles }
    })
  }

  const addAccount = (a: LimitsAccount): void => {
    if (draft.accounts.some((x) => x.id === a.id)) return
    setDraft((d) => ({ ...d, accounts: [...d.accounts, a], tiles: [...d.tiles, ...defaultLimitTiles([a])] }))
    setAddTo(a.id)
  }
  const addOtherFolder = async (): Promise<void> => {
    const dir = await window.orbit.pickFolder()
    if (!dir) return
    addAccount({ id: `${otherProvider}:${dir}`, provider: otherProvider, dir, label: `${PROVIDER_LABEL[otherProvider].split(' ')[0]} ${basename(dir).replace(/^\.(claude|codex)[-_.]?/, '') || basename(dir)}` })
  }
  const removeAccount = (id: string): void => {
    setDraft((d) => ({ ...d, accounts: d.accounts.filter((a) => a.id !== id), tiles: d.tiles.filter((t) => t.account !== id) }))
    if (sel?.account === id) setSelected(null)
  }
  const renameAccount = (id: string, label: string): void => setDraft((d) => ({ ...d, accounts: d.accounts.map((a) => (a.id === id ? { ...a, label } : a)) }))

  const save = async (): Promise<void> => {
    const accounts = draft.accounts.map((a) => ({ ...a, label: a.label.trim() || PROVIDER_LABEL[a.provider] }))
    await useStore.getState().updateSettings({ limitsWidget: { ...draft, accounts } })
    useStore.getState().notify('Usage widget saved')
    close()
  }

  const notAdded = found.filter((f) => !draft.accounts.some((a) => a.id === f.id))

  return (
    <div className="modal-backdrop" onMouseDown={close}>
      <div className="modal stats-modal limits-modal" onMouseDown={(e) => e.stopPropagation()}>
        <h2>Customize usage</h2>
        <div className="stats-editor">
          <div className="stats-preview-col">
            <div className="editor-label">Layout <span className="muted">· drag tiles to reorder</span></div>
            <div className="stats-preview limits-preview">
              {!draft.accounts.length && <div className="muted small">Add an account on the right to start.</div>}
              {draft.accounts.map((a) => {
                const tiles = draft.tiles.filter((t) => t.account === a.id)
                return (
                  <div key={a.id} className="limits-account">
                    <div className="limits-acct-row">
                      <span className="limits-acct-name">{a.label || PROVIDER_LABEL[a.provider]}</span>
                    </div>
                    {!tiles.length && <div className="tile-detail">No tiles: this account is hidden</div>}
                    <div className="stat-grid">
                      {tiles.map((t) => (
                        <div
                          key={t.id}
                          className={`edit-tile ${selected === t.id ? 'selected' : ''} ${dragId === t.id ? 'dragging' : ''}`}
                          style={{ gridColumn: `span ${t.span}` }}
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.effectAllowed = 'move'
                            setDragId(t.id)
                          }}
                          onDragOver={(e) => {
                            e.preventDefault()
                            if (dragId) moveBefore(dragId, t.id)
                          }}
                          onDragEnd={() => setDragId(null)}
                          onClick={() => {
                            setSelected(t.id)
                            setAddTo(t.account)
                          }}
                        >
                          <LimitsTileView tile={t} snap={limits[a.id]} now={now} />
                          <button className="edit-tile-x" title="Remove tile" onClick={(e) => { e.stopPropagation(); removeTile(t.id) }}>
                            <Icon name="x" size={10} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
            {target && (
              <>
                <div className="editor-label">
                  Add a tile for{' '}
                  <select className="inline-select" value={target.id} onChange={(e) => setAddTo(e.target.value)}>
                    {draft.accounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.label || PROVIDER_LABEL[a.provider]}</option>
                    ))}
                  </select>
                </div>
                <div className="metric-chips">
                  {metricsFor(target.provider).map((m) => (
                    <button key={m} className="metric-chip" style={{ ['--metric' as string]: LIMIT_METRICS[m].color }} onClick={() => addTile(m)}>
                      <Icon name="plus" size={10} /> {LIMIT_METRICS[m].label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          <div className="stats-props">
            <div className="editor-label">Accounts</div>
            {draft.accounts.map((a) => (
              <div key={a.id} className="limits-acct-edit">
                <input value={a.label} placeholder={PROVIDER_LABEL[a.provider]} onChange={(e) => renameAccount(a.id, e.target.value)} />
                <span className="limits-acct-src" title={`${PROVIDER_LABEL[a.provider]} · ${shortDir(a)}`}>
                  {a.provider === 'codex' ? 'Codex · ' : ''}{shortDir(a)}
                </span>
                <button className="icon-btn" title="Remove account" onClick={() => removeAccount(a.id)}>
                  <Icon name="trash" size={12} />
                </button>
              </div>
            ))}
            {notAdded.length > 0 && (
              <div className="metric-chips">
                {notAdded.map((f) => (
                  <button key={f.id} className="metric-chip" title={`${PROVIDER_LABEL[f.provider]} signed in at ${shortDir(f)}`} onClick={() => addAccount(f)}>
                    <Icon name="plus" size={10} /> {f.label} <span className="muted">{shortDir(f)}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="limits-other">
              <select value={otherProvider} onChange={(e) => setOtherProvider(e.target.value as LimitsProvider)}>
                <option value="claude">Claude Code</option>
                <option value="codex">Codex</option>
              </select>
              <button className="btn small-btn" onClick={addOtherFolder} title="An account kept in another config folder (CLAUDE_CONFIG_DIR / CODEX_HOME)">
                <Icon name="folder" size={12} /> Other config folder…
              </button>
            </div>

            <div className="editor-label">Refresh every</div>
            <Segmented
              value={String(draft.refreshMinutes)}
              options={REFRESH_OPTIONS.map((m) => [String(m), m ? `${m}m` : 'Manual'])}
              onChange={(v) => setDraft((d) => ({ ...d, refreshMinutes: Number(v) }))}
            />

            {sel ? (
              <TileProps tile={sel} account={accountOf(sel.account)} accounts={draft.accounts} onPatch={(p) => patchTile(sel.id, p)} onRemove={() => removeTile(sel.id)} />
            ) : (
              <p className="muted small">Select a tile to change what it shows.</p>
            )}
          </div>
        </div>
        <div className="modal-actions">
          <button className="btn" onClick={() => { setDraft((d) => ({ ...d, tiles: defaultLimitTiles(d.accounts) })); setSelected(null) }}>Reset tiles</button>
          <label className="check-row">
            <input type="checkbox" checked={draft.show} onChange={(e) => setDraft((d) => ({ ...d, show: e.target.checked }))} /> Show above the git panel
          </label>
          <span className="grow" />
          <button className="btn" onClick={close}>Cancel</button>
          <button className="btn primary" onClick={save}>Save</button>
        </div>
      </div>
    </div>
  )
}

function TileProps({
  tile, account, accounts, onPatch, onRemove
}: { tile: LimitsTile; account?: LimitsAccount; accounts: LimitsAccount[]; onPatch: (p: Partial<LimitsTile>) => void; onRemove: () => void }) {
  const metrics = metricsFor(account?.provider ?? 'claude')
  const types = LIMIT_METRICS[tile.metric].types
  return (
    <>
      <div className="editor-label">Account</div>
      <select
        value={tile.account}
        onChange={(e) => {
          const next = accounts.find((a) => a.id === e.target.value)
          if (!next) return
          // Codex can't show every Claude metric
          const ok = LIMIT_METRICS[tile.metric].providers.includes(next.provider)
          onPatch({ account: next.id, ...(ok ? {} : { metric: 'session', type: 'bar', span: 1 }) })
        }}
      >
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>{a.label || PROVIDER_LABEL[a.provider]}</option>
        ))}
      </select>
      <div className="editor-label">Metric</div>
      <select
        value={tile.metric}
        onChange={(e) => {
          const metric = e.target.value as LimitsMetric
          const t = LIMIT_METRICS[metric].types
          const type = t.includes(tile.type) ? tile.type : t[0]
          onPatch({ metric, type, span: type === 'list' ? 2 : tile.span })
        }}
      >
        {metrics.map((m) => (
          <option key={m} value={m}>{LIMIT_METRICS[m].label}</option>
        ))}
      </select>
      <div className="editor-label">Show as</div>
      <Segmented<LimitsTileType> value={types.includes(tile.type) ? tile.type : types[0]} options={types.map((t) => [t, LIMIT_TYPE_LABEL[t]])} onChange={(type) => onPatch({ type })} />
      <div className="editor-label">Width</div>
      <Segmented<'1' | '2'> value={String(tile.span) as '1' | '2'} options={[['1', 'Half'], ['2', 'Full']]} onChange={(v) => onPatch({ span: Number(v) as 1 | 2 })} />
      {(tile.metric === 'session' || tile.metric === 'weekly') && tile.type === 'bar' && (
        <p className="muted small">The tick on the bar marks how much of the window has passed: a fill past it runs out before the reset.</p>
      )}
      {tile.metric === 'tokensToday' && <p className="muted small">Counted from this account's local Claude Code transcripts since midnight.</p>}
      <button className="btn danger remove-tile" onClick={onRemove}>
        <Icon name="trash" size={12} /> Remove tile
      </button>
    </>
  )
}
