import { describe, expect, it } from 'vitest'
import { buildInboundContent, MAX_INBOUND_TEXT_CODE_POINTS } from '../inbound-content'
import { inboundSentAt } from '../inbound-timestamp'
import { toContactName, toInboxPhone } from '../inbox-phone'
import { describeButtons, describeCta, describeImage, describeList, describeTemplate, describeText } from '../describe-outbound'

// INBOX-001 AC-R4 (unit parts): stored content, timestamp clamp, phone/name normalisation; R9 mirrored text.
describe('buildInboundContent', () => {
  it('text → its body', () => {
    expect(buildInboundContent({ type: 'text', text: { body: 'hi there' } })).toEqual({ type: 'text', text: 'hi there', media: null })
  })

  it('button and list replies → the visible title, not the id', () => {
    const button = { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'REWARD_1', title: 'Free coffee' } } }
    const listReply = { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'row-2', title: 'Sunday 7pm' } } }
    expect(buildInboundContent(button).text).toBe('Free coffee')
    expect(buildInboundContent(listReply).text).toBe('Sunday 7pm')
  })

  it('a template quick reply → button.text', () => {
    expect(buildInboundContent({ type: 'button', button: { payload: 'YES', text: 'Yes please' } }).text).toBe('Yes please')
  })

  it('other types → a "[<type> message]" placeholder, never a URL or caption', () => {
    const image = buildInboundContent({ type: 'image', image: { id: 'm1', link: 'https://x.invalid/a.jpg', caption: 'receipt' } })
    // INBOX-003: the caption travels in `media` (stored as the encrypted body); the URL never does.
    expect(image).toEqual({ type: 'image', text: '[image message]', media: { kind: 'image', providerMediaId: 'm1', declaredMime: null, caption: 'receipt', voice: false } })
    expect(buildInboundContent({ type: 'location', location: { latitude: 22.3 } }).text).toBe('[location message]')
    expect(buildInboundContent({ type: 'interactive', interactive: { type: 'nfm_reply' } }).text).toBe('[interactive message]')
  })

  it('a missing type is inferred from the payload; an odd type becomes unknown', () => {
    expect(buildInboundContent({ text: { body: 'flat' } })).toEqual({ type: 'text', text: 'flat', media: null })
    expect(buildInboundContent({}).type).toBe('unknown')
    expect(buildInboundContent({ type: 'Weird Type!' }).text).toBe('[unknown message]')
  })

  it('caps the text at 16,384 code points', () => {
    const long = buildInboundContent({ type: 'text', text: { body: '字'.repeat(MAX_INBOUND_TEXT_CODE_POINTS + 10) } })
    expect(Array.from(long.text)).toHaveLength(MAX_INBOUND_TEXT_CODE_POINTS)
  })
})

describe('inboundSentAt', () => {
  const now = new Date('2026-12-09T08:00:00.000Z')

  it('reads Meta seconds and ISO strings', () => {
    expect(inboundSentAt('1765267200', now)).toBe('2025-12-09T08:00:00.000Z')
    expect(inboundSentAt('2026-12-09T07:59:00.000Z', now)).toBe('2026-12-09T07:59:00.000Z')
  })

  it('clamps a future time, and an unreadable or missing one, to now', () => {
    expect(inboundSentAt(String(Math.floor(now.getTime() / 1000) + 3600), now)).toBe(now.toISOString())
    expect(inboundSentAt('not a time', now)).toBe(now.toISOString())
    expect(inboundSentAt(null, now)).toBe(now.toISOString())
  })
})

describe('toInboxPhone / toContactName', () => {
  it('normalises to E.164 with 8–15 digits, else null', () => {
    expect(toInboxPhone('85291234567')).toBe('+85291234567')
    expect(toInboxPhone('+852 9123-4567')).toBe('+85291234567')
    expect(toInboxPhone('+852abc91234567')).toBeNull()
    expect(toInboxPhone('1234')).toBeNull()
    expect(toInboxPhone(undefined)).toBeNull()
  })

  it('cleans a profile name and caps it at 128 code points', () => {
    expect(toContactName('  Ada\u0000 Lovelace ')).toBe('Ada  Lovelace')
    expect(Array.from(toContactName('名'.repeat(300)) ?? '')).toHaveLength(128)
    expect(toContactName('   ')).toBeNull()
    expect(toContactName(42)).toBeNull()
  })
})

describe('describe-outbound (R9)', () => {
  it('shows what the diner saw, without CTA links', () => {
    expect(describeText('hello')).toEqual({ messageType: 'text', text: 'hello', templateName: null })
    expect(describeImage('Your card').text).toBe('[image] Your card')
    expect(describeImage(undefined).text).toBe('[image]')
    expect(describeButtons('Pick one', [{ title: 'A' }, { title: 'B' }]).text).toBe('Pick one\n[A]\n[B]')
    expect(describeList('Menu', [{ rows: [{ title: 'Points' }] }, { rows: [{ title: 'Rewards' }] }]).text).toBe('Menu\n[Points]\n[Rewards]')
    const cta = describeCta('Book here', 'Book now')
    expect(cta.text).toBe('Book here\n[Book now]')
    expect(describeTemplate('welcome_v2')).toEqual({ messageType: 'template', text: null, templateName: 'welcome_v2' })
  })
})
