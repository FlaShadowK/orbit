import { describe, expect, it } from 'vitest'
import { accountLabel, claudeCredentialService, defaultTiles, parseClaudeUsage, parseCodexLimits, splitLines, TokenTally, transcriptFiles } from './limitsData'

describe('claudeCredentialService', () => {
  it('uses the plain keychain entry for the default config folder', () => {
    expect(claudeCredentialService(undefined, '/home/me')).toBe('Claude Code-credentials')
    expect(claudeCredentialService('/home/me/.claude', '/home/me')).toBe('Claude Code-credentials')
  })

  it('suffixes a hash of CLAUDE_CONFIG_DIR for other folders', () => {
    expect(claudeCredentialService('/home/me/.claude-work', '/home/me')).toBe('Claude Code-credentials-95e632f0')
  })

  it('expands ~ before hashing', () => {
    expect(claudeCredentialService('~/.claude-work', '/home/me')).toBe('Claude Code-credentials-95e632f0')
  })
})

// trimmed from a real /api/oauth/usage reply (Team plan)
const TEAM = {
  five_hour: { utilization: 90.0, utilization_precise: 89.1, resets_at: '2026-12-03T10:40:00.154909+00:00' },
  seven_day: { utilization: 80.0, utilization_precise: 79.1, resets_at: '2026-12-06T20:00:00.154932+00:00' },
  seven_day_opus: null,
  extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null, currency: null },
  limits: [
    { kind: 'session', group: 'session', percent: 98, percent_precise: 97.5, resets_at: '2026-12-03T10:39:59.580948+00:00', scope: null },
    { kind: 'weekly_all', group: 'weekly', percent: 81, percent_precise: 80.2, resets_at: '2026-12-06T19:59:59.580974+00:00', scope: null },
    { kind: 'weekly_scoped', group: 'weekly', percent: 8, percent_precise: 8.0, resets_at: '2026-12-06T19:59:59.581162+00:00', scope: { model: { id: null, display_name: 'Fable' }, surface: null } }
  ],
  spend: { used: { amount_minor: 0, currency: 'USD', exponent: 2 }, limit: null, enabled: false }
}

describe('parseClaudeUsage', () => {
  it('reads the session, weekly and per-model windows from the limits list', () => {
    const u = parseClaudeUsage(TEAM)
    expect(u.session).toEqual({ percent: 97.5, resetsAt: Date.parse('2026-12-03T10:39:59.580948Z'), windowMinutes: 300 })
    expect(u.weekly).toEqual({ percent: 80.2, resetsAt: Date.parse('2026-12-06T19:59:59.580974Z'), windowMinutes: 10080 })
    expect(u.models).toEqual([{ percent: 8, resetsAt: Date.parse('2026-12-06T19:59:59.581162Z'), windowMinutes: 10080, label: 'Fable' }])
  })

  it('falls back to five_hour / seven_day when the server sends no limits list', () => {
    const u = parseClaudeUsage({ ...TEAM, limits: undefined, seven_day_opus: { utilization: 12, resets_at: '2026-12-06T20:00:00Z' } })
    expect(u.session?.percent).toBe(89.1)
    expect(u.weekly?.percent).toBe(79.1)
    expect(u.models).toEqual([{ percent: 12, resetsAt: Date.parse('2026-12-06T20:00:00Z'), windowMinutes: 10080, label: 'Opus' }])
  })

  it('leaves out extra usage when it is turned off', () => {
    expect(parseClaudeUsage(TEAM).extra).toBeUndefined()
  })

  it('converts extra usage from minor units', () => {
    const u = parseClaudeUsage({
      ...TEAM,
      spend: { used: { amount_minor: 1250, currency: 'USD', exponent: 2 }, limit: { amount_minor: 10000, currency: 'USD', exponent: 2 }, enabled: true }
    })
    expect(u.extra).toEqual({ used: 12.5, limit: 100, currency: 'USD' })
  })

  it('reads extra usage from the older extra_usage field (cents)', () => {
    const u = parseClaudeUsage({ ...TEAM, spend: undefined, extra_usage: { is_enabled: true, monthly_limit: 10000, used_credits: 250, currency: 'USD' } })
    expect(u.extra).toEqual({ used: 2.5, limit: 100, currency: 'USD' })
  })

  it('reads the weekly breakdown by surface', () => {
    const u = parseClaudeUsage({
      ...TEAM,
      seven_day_breakdown: { rows: [{ key: 'claude_code', display_name: 'Claude Code', percent: 91 }, { key: 'chat', display_name: 'Chats', percent: 2 }, { key: 'other', display_name: 'Other', percent: 0 }] }
    })
    expect(u.breakdown).toEqual([{ label: 'Claude Code', percent: 91 }, { label: 'Chats', percent: 2 }])
  })
})

const codexLine = (ts: string, rate_limits: unknown): string =>
  JSON.stringify({ timestamp: ts, type: 'event_msg', payload: { type: 'token_count', info: null, rate_limits } })

describe('parseCodexLimits', () => {
  it('takes the last token_count event and maps the primary window to the session', () => {
    const text = [
      codexLine('2026-09-30T10:00:00.000Z', { primary: { used_percent: 1, window_minutes: 300, resets_at: 1759240000 } }),
      JSON.stringify({ timestamp: '2026-09-30T10:01:00.000Z', type: 'response_item', payload: {} }),
      codexLine('2026-09-30T10:02:00.000Z', {
        primary: { used_percent: 12.5, window_minutes: 300, resets_at: 1759242000 },
        secondary: { used_percent: 40, window_minutes: 10080, resets_at: 1759700000 },
        plan_type: 'plus'
      }),
      ''
    ].join('\n')
    expect(parseCodexLimits(text)).toEqual({
      asOf: Date.parse('2026-09-30T10:02:00.000Z'),
      plan: 'plus',
      session: { percent: 12.5, resetsAt: 1759242000_000, windowMinutes: 300 },
      weekly: { percent: 40, resetsAt: 1759700000_000, windowMinutes: 10080 }
    })
  })

  it('turns resets_in_seconds into a time, counted from the event', () => {
    const text = codexLine('2026-09-30T10:00:00.000Z', { primary: { used_percent: 5, window_minutes: 299, resets_in_seconds: 600 } })
    expect(parseCodexLimits(text)?.session?.resetsAt).toBe(Date.parse('2026-09-30T10:10:00.000Z'))
  })

  it('reads the flat fields older Codex versions wrote', () => {
    const text = codexLine('2026-09-30T10:00:00.000Z', {
      primary_used_percent: 7,
      primary_window_minutes: 300,
      primary_resets_in_seconds: 60,
      secondary_used_percent: 3,
      secondary_window_minutes: 10080,
      secondary_resets_in_seconds: 120
    })
    const r = parseCodexLimits(text)
    expect(r?.session?.percent).toBe(7)
    expect(r?.weekly).toEqual({ percent: 3, resetsAt: Date.parse('2026-09-30T10:02:00.000Z'), windowMinutes: 10080 })
  })

  it('returns undefined when the log has no rate limits', () => {
    expect(parseCodexLimits(JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', rate_limits: null } }))).toBeUndefined()
  })
})

describe('splitLines', () => {
  it('keeps an unfinished last line for the next chunk', () => {
    expect(splitLines('ab', 'c\nde\nf')).toEqual({ lines: ['abc', 'de'], rest: 'f' })
    expect(splitLines('', 'x\n')).toEqual({ lines: ['x'], rest: '' })
  })
})

const assistant = (id: string, req: string, ts: string, model: string, usage: Record<string, number>): string =>
  JSON.stringify({ type: 'assistant', timestamp: ts, requestId: req, message: { id, model, usage } })

describe('TokenTally', () => {
  const dayStart = Date.parse('2026-12-03T00:00:00Z')

  it('adds up every token kind per model', () => {
    const t = new TokenTally()
    t.add(assistant('m1', 'r1', '2026-12-03T08:00:00Z', 'claude-opus-5-5', { input_tokens: 2, output_tokens: 10, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }), dayStart)
    t.add(assistant('m2', 'r2', '2026-12-03T09:00:00Z', 'claude-haiku-5-5', { input_tokens: 1, output_tokens: 5 }), dayStart)
    expect(t.totals()).toEqual({ input: 3, output: 15, cacheRead: 100, cacheWrite: 20, byModel: { 'claude-opus-5-5': 132, 'claude-haiku-5-5': 6 } })
  })

  it('counts a message once even when it is logged again (streamed parts, resumed sessions)', () => {
    const t = new TokenTally()
    const line = assistant('m1', 'r1', '2026-12-03T08:00:00Z', 'claude-opus-5-5', { output_tokens: 10 })
    t.add(line, dayStart)
    t.add(line, dayStart)
    expect(t.totals().output).toBe(10)
  })

  it('skips messages from before midnight and lines that are not assistant replies', () => {
    const t = new TokenTally()
    t.add(assistant('m1', 'r1', '2026-12-02T23:59:00Z', 'claude-opus-5-5', { output_tokens: 10 }), dayStart)
    t.add(JSON.stringify({ type: 'user', timestamp: '2026-12-03T08:00:00Z', message: { usage: { output_tokens: 3 } } }), dayStart)
    t.add('not json', dayStart)
    expect(t.totals().output).toBe(0)
  })
})

describe('accountLabel', () => {
  const aliases = [{ id: 'a', label: 'Claude Team', command: 'claude-work', base: 'claude' as const }]

  it('names the default folders after the agent', () => {
    expect(accountLabel('claude', undefined, [])).toBe('Claude')
    expect(accountLabel('codex', undefined, [])).toBe('Codex')
  })

  it('names another folder after its suffix', () => {
    expect(accountLabel('claude', '/home/me/.claude-personal', [])).toBe('Claude personal')
  })

  it('prefers the name of an Orbit alias that runs that account', () => {
    expect(accountLabel('claude', '/home/me/.claude-work', aliases)).toBe('Claude Team')
  })
})

describe('defaultTiles', () => {
  it('shows the session and weekly limit of every account side by side', () => {
    const tiles = defaultTiles([{ id: 'p', label: 'Claude', provider: 'claude' }, { id: 'w', label: 'Claude work', provider: 'claude', dir: '/w' }])
    expect(tiles.map(({ account, metric, type, span }) => [account, metric, type, span])).toEqual([
      ['p', 'session', 'bar', 1],
      ['p', 'weekly', 'bar', 1],
      ['w', 'session', 'bar', 1],
      ['w', 'weekly', 'bar', 1]
    ])
  })
})

describe('transcriptFiles', () => {
  it('finds transcripts of workflow subagents nested deep in a session folder', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, utimesSync } = await import('fs')
    const { tmpdir } = await import('os')
    const { join, relative, sep } = await import('path')
    const root = mkdtempSync(join(tmpdir(), 'orbit-transcripts-'))
    const deep = join(root, 'proj', 'session', 'subagents', 'workflows', 'wf_1')
    mkdirSync(deep, { recursive: true })
    writeFileSync(join(root, 'proj', 'session.jsonl'), '')
    writeFileSync(join(deep, 'agent-a.jsonl'), '')
    writeFileSync(join(root, 'proj', 'old.jsonl'), '')
    utimesSync(join(root, 'proj', 'old.jsonl'), new Date(0), new Date(0))
    const files = (await transcriptFiles(root, Date.now() - 60_000)).map((f) => relative(root, f).split(sep).join('/')).sort()
    expect(files).toEqual(['proj/session.jsonl', 'proj/session/subagents/workflows/wf_1/agent-a.jsonl'])
  })
})
