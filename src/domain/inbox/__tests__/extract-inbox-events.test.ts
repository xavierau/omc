import { describe, expect, it } from 'vitest'
import received from '@/infrastructure/whatsapp/__tests__/fixtures/kapso-v2-received.json'
import failed131047 from '@/infrastructure/whatsapp/__tests__/fixtures/kapso-v2-failed-131047.json'
import delivered from '@/infrastructure/whatsapp/__tests__/fixtures/kapso-v2-delivered.json'
import { extractInboxEvents } from '../extract-inbox-events'

// INBOX-001 AC-R4 (unit part): every message and status of one POST.
function metaPost() {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'pn-1' },
              contacts: [{ wa_id: '85290000001', profile: { name: 'Ada' } }, { wa_id: '85290000002', profile: { name: 'Bo' } }],
              messages: [
                { id: 'wamid.a', from: '85290000001', timestamp: '1765267200', type: 'text', text: { body: 'one' } },
                { id: 'wamid.b', from: '85290000002', timestamp: '1765267201', type: 'interactive',
                  interactive: { type: 'button_reply', button_reply: { id: 'btn', title: 'Yes' } } },
              ],
            },
          },
        ],
      },
      {
        id: 'waba',
        changes: [{ field: 'messages', value: { statuses: [{ id: 'wamid.out', status: 'read' }, { id: 'wamid.x', status: 'deleted' }] } }],
      },
    ],
  }
}

describe('extractInboxEvents', () => {
  it('Meta envelope: every message across entries, each with its own contact name, plus every status', () => {
    const events = extractInboxEvents(metaPost())
    expect(events.inbound.map((e) => [e.providerMessageId, e.from, e.contactName, e.content.text])).toEqual([
      ['wamid.a', '85290000001', 'Ada', 'one'],
      ['wamid.b', '85290000002', 'Bo', 'Yes'],
    ])
    expect(events.statuses).toEqual([{ providerMessageId: 'wamid.out', status: 'read', error: null }])
  })

  it('Kapso v2 inbound: the message with conversation.contact_name', () => {
    const events = extractInboxEvents(received)
    expect(events.inbound).toHaveLength(1)
    expect(events.inbound[0]).toMatchObject({ providerMessageId: 'wamid.123', contactName: 'John Doe', content: { type: 'text', text: 'Hello' } })
    expect(events.statuses).toEqual([])
  })

  it('Kapso v2 outbound: one status (the current one), never an inbound message', () => {
    expect(extractInboxEvents(failed131047)).toEqual({
      inbound: [],
      statuses: [{ providerMessageId: 'wamid.789', status: 'failed', error: '131047 Re-engagement message' }],
    })
    const d = extractInboxEvents(delivered)
    expect(d.inbound).toEqual([])
    expect(d.statuses.map((s) => s.status)).toEqual(['delivered'])
  })

  it('ignores messages without an id or sender, and non-objects', () => {
    expect(extractInboxEvents({ message: { type: 'text', text: { body: 'x' } } }).inbound).toEqual([])
    expect(extractInboxEvents(null)).toEqual({ inbound: [], statuses: [] })
    expect(extractInboxEvents('x')).toEqual({ inbound: [], statuses: [] })
  })
})
