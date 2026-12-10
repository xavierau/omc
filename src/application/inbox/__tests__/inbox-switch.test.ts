// INBOX-001 W2d AC-READFAIL (unit): the switch read errors → OFF, one ids-only log line, no throw.
import { describe, it, expect } from 'vitest'
import { inboxSwitch } from '@/application/inbox/inbox-switch'

const R = 'rest-a'

function harness(read: (restaurantId: string) => Promise<boolean>) {
  const lines: Array<{ level: string; event: string; data: Record<string, unknown> }> = []
  const enabled = inboxSwitch(read, (level, event, data) => lines.push({ level, event, data }))
  return { enabled, lines }
}

describe('inboxSwitch', () => {
  it('a row → ON, no row → OFF, no log', async () => {
    const { enabled, lines } = harness(async (id) => id === R)
    expect(await enabled(R)).toBe(true)
    expect(await enabled('rest-b')).toBe(false)
    expect(lines).toEqual([])
  })

  it('AC-READFAIL a read error → OFF, one error line with the restaurant id and the operation/code only, no throw', async () => {
    const { enabled, lines } = harness(async () => {
      throw new Error('inbox.switch_read failed: 57014')
    })
    await expect(enabled(R)).resolves.toBe(false)
    expect(lines).toEqual([{ level: 'error', event: 'inbox.switch_read_failed', data: { restaurantId: R, error: 'inbox.switch_read failed: 57014' } }])
  })

  it('AC-READFAIL a foreign error never reaches the log text (name only)', async () => {
    const { enabled, lines } = harness(async () => {
      throw new TypeError('fetch failed for +99912345678')
    })
    expect(await enabled(R)).toBe(false)
    expect(lines).toEqual([{ level: 'error', event: 'inbox.switch_read_failed', data: { restaurantId: R, error: 'TypeError' } }])
  })

  it('a caller log replaces the default one for that read', async () => {
    const { enabled, lines } = harness(async () => {
      throw new Error('inbox.switch_read failed: 42501')
    })
    const mine: string[] = []
    expect(await enabled(R, (_l, event) => mine.push(event))).toBe(false)
    expect(mine).toEqual(['inbox.switch_read_failed'])
    expect(lines).toEqual([])
  })
})
