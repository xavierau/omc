// WAQ-019 (#292): the import's opted-out lookup is the migration-117 RPC
// marketing_opted_out_phones (latest marketing consent row per phone is opted_out).
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../client', () => ({ createServerSupabaseClient: vi.fn() }))

import { createServerSupabaseClient } from '../../client'
import { findOptedOutMarketingPhones, OPT_OUT_LOOKUP_CHUNK } from '../marketing-opt-out-lookup'

function clientReturning(results: Array<{ data: unknown; error: unknown }>) {
  const rpc = vi.fn()
  for (const r of results) rpc.mockResolvedValueOnce(r)
  vi.mocked(createServerSupabaseClient).mockReturnValue({ rpc } as unknown as ReturnType<typeof createServerSupabaseClient>)
  return rpc
}

beforeEach(() => vi.clearAllMocks())

describe('findOptedOutMarketingPhones', () => {
  it('calls marketing_opted_out_phones scoped to the restaurant and returns the phones as a Set', async () => {
    const rpc = clientReturning([{ data: ['+85291110001'], error: null }])

    const out = await findOptedOutMarketingPhones('rest-1', ['+85291110001', '+85291110002'])

    expect(rpc).toHaveBeenCalledWith('marketing_opted_out_phones', {
      p_restaurant_id: 'rest-1', p_phones: ['+85291110001', '+85291110002'],
    })
    expect([...out]).toEqual(['+85291110001'])
  })

  it('sends the phones in chunks and unions the answers', async () => {
    const phones = Array.from({ length: OPT_OUT_LOOKUP_CHUNK + 1 }, (_, i) => `+8529${String(i).padStart(7, '0')}`)
    const rpc = clientReturning([{ data: [phones[0]], error: null }, { data: [phones[OPT_OUT_LOOKUP_CHUNK]], error: null }])

    const out = await findOptedOutMarketingPhones('rest-1', phones)

    expect(rpc).toHaveBeenCalledTimes(2)
    expect(rpc.mock.calls[1][1].p_phones).toEqual([phones[OPT_OUT_LOOKUP_CHUNK]])
    expect(out).toEqual(new Set([phones[0], phones[OPT_OUT_LOOKUP_CHUNK]]))
  })

  it('makes no call for no phones', async () => {
    const rpc = clientReturning([])
    expect(await findOptedOutMarketingPhones('rest-1', [])).toEqual(new Set())
    expect(rpc).not.toHaveBeenCalled()
  })

  it('throws on an RPC error (never "nobody opted out")', async () => {
    clientReturning([{ data: null, error: { code: '42883', message: 'function does not exist' } }])
    await expect(findOptedOutMarketingPhones('rest-1', ['+85291110001'])).rejects.toThrow('findOptedOutMarketingPhones: 42883')
  })
})
