// INBOX-003 W1a-fix1 F6: the bucket lister reports how many entries the raw
// Storage page held (folder placeholders included), so the caller pages on
// that number; folders are listed one page at a time (offset, limit).
import { describe, expect, it, vi } from 'vitest'

const { list } = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('@/infrastructure/supabase/client', () => ({
  createServerSupabaseClient: () => ({ storage: { from: () => ({ list }) } }),
}))

import { inboxMediaLister } from '../inbox-media-store'

const folder = (name: string) => ({ name, id: null })
const file = (name: string) => ({ name, id: `id-${name}`, created_at: '2026-12-11T00:00:00Z' })

describe('inboxMediaLister (F6)', () => {
  it('listFolders(offset, limit) asks Storage for that page and counts the raw entries', async () => {
    list.mockResolvedValueOnce({ data: [folder('r1'), file('stray'), folder('r2')], error: null })
    expect(await inboxMediaLister.listFolders(1000, 1000)).toEqual({ items: ['r1', 'r2'], listed: 3 })
    expect(list).toHaveBeenCalledWith('', expect.objectContaining({ limit: 1000, offset: 1000 }))
  })

  it('listObjects drops folder entries from items but counts them in listed', async () => {
    list.mockResolvedValueOnce({ data: [folder('sub'), file('m1'), file('m2')], error: null })
    const page = await inboxMediaLister.listObjects('r1', 0, 3)
    expect(page.listed).toBe(3)
    expect(page.items.map((e) => e.path)).toEqual(['r1/m1', 'r1/m2'])
  })

  it('a Storage error names the operation and status only', async () => {
    list.mockResolvedValueOnce({ data: null, error: { statusCode: '500', message: 'r1/secret-path' } })
    await expect(inboxMediaLister.listFolders(0, 1000)).rejects.toThrow('inbox.media_list failed: 500')
  })
})
