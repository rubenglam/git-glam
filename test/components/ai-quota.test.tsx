import { describe, expect, it } from 'vitest'
import { estimateUsage } from '../../src/components/ai-quota.tsx'

describe('quota projection', () => {
  const now = Date.parse('2026-12-02T10:00:00Z')
  it('projects the observed average to the end of the window, including exceeding the limit', () => {
    expect(estimateUsage({ utilization: 0.3, resetsAt: (now + 2.5 * 3600000) / 1000 }, 5, now)).toBe(60)
    expect(estimateUsage({ utilization: 0.6, resetsAt: '2026-12-02T12:30:00Z' }, 5, now)).toBe(120)
  })
  it('does not project missing, expired or very recent windows', () => {
    expect(estimateUsage({ utilization: 0.1 }, 5, now)).toBeNull()
    expect(estimateUsage({ utilization: 0.1, resetsAt: (now - 1000) / 1000 }, 5, now)).toBeNull()
    expect(estimateUsage({ utilization: 0.1, resetsAt: (now + 5 * 3600000 - 1000) / 1000 }, 5, now)).toBeNull()
  })
})
