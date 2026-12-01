import { describe, expect, it } from 'vitest'

import { decideNightly, pickBaseline } from '../lib/nightly-gate.mjs'

// The gate in `.github/workflows/lexical-loro-stress.yml` skips the daily stress run when
// main's HEAD is the exact commit an earlier run already passed. The stress suite uses a fixed
// seed and a frozen lockfile, so the same commit gives the same answer. These tests pin the
// decision; the GitHub API calls around it are thin glue.

describe('pickBaseline', () => {
  it('returns null when no run ever passed', () => {
    expect(pickBaseline([])).toBeNull()
  })

  it('picks the most recently created passing run across events', () => {
    expect(
      pickBaseline([
        { head_sha: 'old', created_at: '2026-11-27T09:23:00Z', id: 1 },
        { head_sha: 'new', created_at: '2026-11-29T15:00:00Z', id: 2 },
        { head_sha: 'mid', created_at: '2026-11-28T09:23:00Z', id: 3 },
      ]),
    ).toEqual({ sha: 'new', runId: 2 })
  })
})

describe('decideNightly', () => {
  const baseline = { sha: 'aaa', runId: 7 }

  it('runs when nothing has passed yet', () => {
    expect(decideNightly({ headSha: 'bbb', baseline: null }).run).toBe(true)
  })

  it('skips when main is still the commit that passed', () => {
    const decision = decideNightly({ headSha: 'aaa', baseline })
    expect(decision.run).toBe(false)
    expect(decision.reason).toContain('aaa')
  })

  it('runs when main moved, whatever the change', () => {
    expect(decideNightly({ headSha: 'bbb', baseline }).run).toBe(true)
  })
})
