import { describe, expect, it } from 'vitest'
import { currentLimit, elapsedFraction, formatDuration, formatTokens, modelName, planName } from './limits'

const now = Date.parse('2026-12-03T10:00:00Z')
const HOUR = 3600_000

describe('currentLimit', () => {
  it('keeps a window that has not reset yet', () => {
    const l = { percent: 80, resetsAt: now + HOUR, windowMinutes: 300 }
    expect(currentLimit(l, now)).toEqual({ ...l, reset: false })
  })

  it('shows an old reading as empty once its window has started over', () => {
    expect(currentLimit({ percent: 80, resetsAt: now - 1, windowMinutes: 300 }, now)).toEqual({ percent: 0, resetsAt: undefined, windowMinutes: 300, reset: true })
  })
})

describe('elapsedFraction', () => {
  it('is how far into its window we are', () => {
    // 5h window ending in 1h: 4 of 5 hours gone
    expect(elapsedFraction({ percent: 0, resetsAt: now + HOUR, windowMinutes: 300 }, now)).toBeCloseTo(0.8)
  })

  it('is undefined without a reset time', () => {
    expect(elapsedFraction({ percent: 0, windowMinutes: 300 }, now)).toBeUndefined()
  })
})

describe('formatDuration', () => {
  it('uses minutes, hours and days', () => {
    expect(formatDuration(42 * 60_000)).toBe('42m')
    expect(formatDuration(3 * HOUR + 5 * 60_000)).toBe('3h 5m')
    expect(formatDuration(2 * 24 * HOUR + 9 * HOUR + 59 * 60_000)).toBe('2d 9h')
    expect(formatDuration(20_000)).toBe('<1m')
  })
})

describe('formatTokens', () => {
  it('abbreviates large counts', () => {
    expect(formatTokens(950)).toBe('950')
    expect(formatTokens(1234)).toBe('1.2K')
    expect(formatTokens(72_345_678)).toBe('72.3M')
    expect(formatTokens(4_583_924_663)).toBe('4.58B')
  })
})

describe('modelName', () => {
  it('turns a model id into a short name', () => {
    expect(modelName('claude-opus-5-5')).toBe('Opus 5.5')
    expect(modelName('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
    expect(modelName('gpt-5-codex')).toBe('gpt-5-codex')
  })
})

describe('planName', () => {
  it('capitalizes plan ids', () => {
    expect(planName('pro')).toBe('Pro')
    expect(planName('max')).toBe('Max')
    expect(planName(undefined)).toBeUndefined()
  })
})
