import type { ReactNode } from 'react'
import type { LimitsAccount, LimitsSnapshot, LimitsTile, LimitsTileType } from '@shared/types'
import { currentLimit, elapsedFraction, formatDuration, formatTokens, modelName, planName } from '@shared/limits'
import { useStore } from '@/store'
import { levelColor } from '@/lib/stats'
import { ago, LIMIT_METRICS, money, useNow } from '@/lib/limits'
import { Icon } from './Icon'

/** Plan limits of the user's agent accounts, above the git panel. */
export function LimitsPanel() {
  const cfg = useStore((s) => s.settings.limitsWidget)
  const limits = useStore((s) => s.limits)
  const now = useNow(30_000)
  if (!cfg?.show || !cfg.accounts.length) return null
  const refreshing = cfg.accounts.some((a) => limits[a.id]?.refreshing)
  const toggle = (): void => void useStore.getState().updateSettings({ limitsWidget: { ...cfg, collapsed: !cfg.collapsed } })

  return (
    <div className={`limits-panel ${cfg.collapsed ? 'collapsed' : ''}`}>
      <div className="limits-head">
        <button className="limits-title" onClick={toggle} title={cfg.collapsed ? 'Show tiles' : 'Show one line per account'}>
          <Icon name={cfg.collapsed ? 'chevron-right' : 'chevron-down'} size={11} /> Usage
        </button>
        <span className="grow" />
        <button className={`icon-btn ${refreshing ? 'spinning' : ''}`} title="Refresh now" onClick={() => void window.orbit.limits.refresh()}>
          <Icon name="refresh" size={12} />
        </button>
        <button className="icon-btn" title="Customize usage" onClick={() => useStore.getState().set({ limitsEditor: true })}>
          <Icon name="settings" size={12} />
        </button>
      </div>
      {cfg.accounts.map((a) =>
        cfg.collapsed ? (
          <CompactRow key={a.id} account={a} snap={limits[a.id]} now={now} />
        ) : (
          <AccountGroup key={a.id} account={a} tiles={cfg.tiles.filter((t) => t.account === a.id)} snap={limits[a.id]} now={now} />
        )
      )}
    </div>
  )
}

function ledState(snap?: LimitsSnapshot): string {
  if (!snap?.updatedAt) return snap?.error ? 'down' : ''
  return snap.error ? 'warn' : 'up'
}

function AccountHeader({ account, snap, now }: { account: LimitsAccount; snap?: LimitsSnapshot; now: number }) {
  const seen = snap?.provider === 'codex' ? snap.asOf : snap?.updatedAt
  const when = snap?.refreshing ? 'updating…' : seen ? ago(seen, now) : ''
  return (
    <div className="limits-acct-row" title={snap?.error}>
      <span className={`stats-led ${ledState(snap)}`} />
      <span className="limits-acct-name">{account.label}</span>
      {snap?.plan && <span className="limits-plan">{planName(snap.plan)}</span>}
      <span className="grow" />
      <button
        className="limits-ago"
        title={`Refresh ${account.label}${seen ? ` · read ${new Date(seen).toLocaleTimeString()}` : ''}`}
        onClick={() => void window.orbit.limits.refresh(account.id)}
      >
        {when}
      </button>
    </div>
  )
}

export function AccountGroup({ account, tiles, snap, now }: { account: LimitsAccount; tiles: LimitsTile[]; snap?: LimitsSnapshot; now: number }) {
  if (!tiles.length) return null
  return (
    <div className="limits-account">
      <AccountHeader account={account} snap={snap} now={now} />
      {snap?.error && <div className={`limits-error ${snap.updatedAt ? 'stale' : ''}`} title={snap.error}>{snap.error}</div>}
      <div className="stat-grid">
        {tiles.map((t) => (
          <LimitsTileView key={t.id} tile={t} snap={snap} now={now} />
        ))}
      </div>
    </div>
  )
}

function CompactRow({ account, snap, now }: { account: LimitsAccount; snap?: LimitsSnapshot; now: number }) {
  const chips = [LIMIT_METRICS.session, LIMIT_METRICS.weekly].map((def) => {
    const l = snap && def.limit!(snap)
    if (!l) return null
    const pct = currentLimit(l, now).percent
    return (
      <span key={def.short} className="limits-chip" style={{ color: levelColor(pct, 'var(--fg-2)') }}>
        <i>{def.short}</i> {Math.round(pct)}%
      </span>
    )
  })
  return (
    <div className="limits-compact" title={snap?.error}>
      <span className={`stats-led ${ledState(snap)}`} />
      <span className="limits-acct-name">{account.label}</span>
      <span className="grow" />
      {chips}
    </div>
  )
}

/** One tile: a metric of an account's snapshot in the tile's chosen form. */
export function LimitsTileView({ tile, snap, now }: { tile: LimitsTile; snap?: LimitsSnapshot; now: number }) {
  const def = LIMIT_METRICS[tile.metric]
  const type = def.types.includes(tile.type) ? tile.type : def.types[0]
  let body: ReactNode
  if (def.limit) {
    const l = snap && def.limit(snap)
    if (!l) body = <Meter type={type} short={def.short} color={def.color} detail={snap?.updatedAt ? 'Not on this plan' : 'No data yet'} span={tile.span} />
    else {
      const cur = currentLimit(l, now)
      const pace = elapsedFraction(cur, now)
      const detail = cur.reset ? 'Reset since last read' : cur.resetsAt ? `Resets in ${formatDuration(cur.resetsAt - now)}` : ''
      const title = [
        `${def.label}: ${cur.percent.toFixed(1)}% used`,
        cur.resetsAt && `Resets ${new Date(cur.resetsAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`,
        pace != null && `${Math.round(pace * 100)}% of the window has passed (the tick on the bar)`
      ]
        .filter(Boolean)
        .join('\n')
      body = <Meter type={type} short={def.short} color={def.color} pct={cur.percent} value={`${Math.round(cur.percent)}%`} detail={detail} pace={pace} title={title} span={tile.span} />
    }
  } else if (tile.metric === 'extra') {
    const x = snap?.extra
    const pct = x?.limit ? (x.used / x.limit) * 100 : undefined
    body = x ? (
      <Meter type={type} short={def.short} color={def.color} pct={pct} value={money(x.used, x.currency)} detail={x.limit != null ? `of ${money(x.limit, x.currency)} this month` : 'No monthly cap'} span={tile.span} />
    ) : (
      <Meter type={type} short={def.short} color={def.color} detail={snap?.updatedAt ? 'Off for this account' : 'No data yet'} span={tile.span} />
    )
  } else if (tile.metric === 'tokensToday') {
    const t = snap?.tokensToday
    const total = t ? t.input + t.output + t.cacheRead + t.cacheWrite : 0
    if (type === 'list') {
      const rows = t ? Object.entries(t.byModel).sort((a, b) => b[1] - a[1]) : []
      body = (
        <ListBody
          label={def.short}
          summary={t ? formatTokens(total) : '…'}
          empty={t ? 'Nothing yet today' : 'Counting…'}
          rows={rows.map(([m, n]) => ({ label: modelName(m), pct: total ? (n / total) * 100 : 0, value: formatTokens(n), title: `${m}: ${n.toLocaleString()} tokens` }))}
        />
      )
    } else {
      body = (
        <Meter
          type="value"
          short={def.short}
          color={def.color}
          value={t ? formatTokens(total) : '…'}
          detail={t ? `out ${formatTokens(t.output)} · cache ${formatTokens(t.cacheRead)}` : 'Counting…'}
          title={t ? `Input ${t.input.toLocaleString()}\nOutput ${t.output.toLocaleString()}\nCache read ${t.cacheRead.toLocaleString()}\nCache write ${t.cacheWrite.toLocaleString()}` : undefined}
          span={tile.span}
        />
      )
    }
  } else if (tile.metric === 'models') {
    const models = snap?.models ?? []
    body = (
      <ListBody
        label={def.short}
        empty={snap?.updatedAt ? 'No per-model limits on this plan' : 'No data yet'}
        rows={models.map((l) => {
          const cur = currentLimit(l, now)
          return { label: l.label ?? '', pct: cur.percent, value: `${Math.round(cur.percent)}%`, title: cur.resetsAt ? `Resets in ${formatDuration(cur.resetsAt - now)}` : undefined, level: true }
        })}
      />
    )
  } else {
    const rows = snap?.breakdown ?? []
    body = (
      <ListBody
        label={def.short}
        empty={snap?.updatedAt ? 'Not reported for this account' : 'No data yet'}
        rows={rows.map((r) => ({ label: r.label, pct: r.percent, value: `${r.percent}%`, title: `${r.label}: ${r.percent}% of this week's usage` }))}
      />
    )
  }
  return (
    <div className={`stat-tile t-${type}`} style={{ gridColumn: `span ${tile.span}`, ['--metric' as string]: def.color }}>
      {body}
    </div>
  )
}

function Meter({
  type, short, color, pct, value, detail, pace, title, span
}: { type: LimitsTileType; short: string; color: string; pct?: number; value?: string; detail?: string; pace?: number; title?: string; span: 1 | 2 }) {
  const p = Math.max(0, Math.min(100, pct ?? 0))
  const c = pct != null ? levelColor(p, color) : color
  if (type === 'gauge') {
    const r = 22
    const len = 2 * Math.PI * r * 0.75
    return (
      <div className="gauge-wrap" title={title}>
        <svg viewBox="0 0 56 56" className="gauge">
          <circle cx="28" cy="28" r={r} className="gauge-track" strokeDasharray={`${len} 999`} transform="rotate(135 28 28)" />
          {p > 0 && <circle cx="28" cy="28" r={r} className="gauge-fill" stroke={c} strokeDasharray={`${(len * p) / 100} 999`} transform="rotate(135 28 28)" style={{ filter: `drop-shadow(0 0 3px ${c}66)` }} />}
          <text x="28" y="30" className="gauge-text">{value ?? '—'}</text>
          <text x="28" y="44" className="gauge-sub">{short}</text>
        </svg>
        {(span === 2 || value == null) && detail && <div className="tile-detail gauge-side">{detail}</div>}
      </div>
    )
  }
  if (type === 'value') {
    return (
      <div title={title}>
        <div className="tile-label">{short}</div>
        <div className="tile-value" style={pct != null ? { color: levelColor(p, 'var(--fg)') } : undefined}>{value ?? '—'}</div>
        {detail && <div className="tile-detail">{detail}</div>}
      </div>
    )
  }
  return (
    <div title={title}>
      <div className="tile-row">
        <span className="tile-label">{short}</span>
        <span className="tile-value small" style={pct != null ? { color: c } : undefined}>{value ?? '—'}</span>
      </div>
      <div className="tile-meter limits-meter">
        <i style={{ width: `${p}%`, background: c }} />
        {pace != null && <b style={{ left: `${pace * 100}%` }} />}
      </div>
      {detail && <div className="tile-detail">{detail}</div>}
    </div>
  )
}

function ListBody({ label, summary, rows, empty }: { label: string; summary?: string; empty: string; rows: { label: string; pct: number; value: string; title?: string; level?: boolean }[] }) {
  return (
    <>
      <div className="tile-row">
        <span className="tile-label">{label}</span>
        {summary && <span className="tile-value small">{summary}</span>}
      </div>
      <div className="tile-list">
        {rows.map((r) => (
          <div key={r.label} className="tile-list-row limits-list-row" title={r.title}>
            <span className="tile-list-name">{r.label}</span>
            <span className="tile-list-bar">
              <i style={{ width: `${Math.max(0, Math.min(100, r.pct))}%`, ...(r.level ? { background: levelColor(r.pct, 'var(--metric)') } : {}) }} />
            </span>
            <span className="tile-list-val">{r.value}</span>
          </div>
        ))}
        {!rows.length && <div className="tile-detail">{empty}</div>}
      </div>
    </>
  )
}
