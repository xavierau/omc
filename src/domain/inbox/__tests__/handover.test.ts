import { describe, expect, it } from 'vitest'
import { decideInboundReply, inboundGateFor, HANDOVER_KEYWORDS, isHandoverKeyword } from '../handover'

// INBOX-001 R6 (unit): the one function that decides silence.
describe('isHandoverKeyword', () => {
  it('matches each keyword as the whole trimmed message, case-insensitive', () => {
    for (const word of HANDOVER_KEYWORDS) {
      expect(isHandoverKeyword(word)).toBe(true)
      expect(isHandoverKeyword(`  ${word.toUpperCase()}\n`)).toBe(true)
    }
  })

  it('does not match a keyword inside a sentence, or non-text', () => {
    expect(isHandoverKeyword('I want a human please')).toBe(false)
    expect(isHandoverKeyword('真人客服')).toBe(false)
    expect(isHandoverKeyword(null)).toBe(false)
    expect(isHandoverKeyword(undefined)).toBe(false)
  })
})

describe('decideInboundReply (O1, F4, O4)', () => {
  it('no handover → the bot replies', () => {
    expect(decideInboundReply({ handoverActive: false, text: 'hello', isStop: false })).toBe('reply')
  })

  it('a failed lookup (null) → the bot replies (O4)', () => {
    expect(decideInboundReply({ handoverActive: null, text: 'hello', isStop: false })).toBe('reply')
  })

  it('handover set → silent for text, non-text and every command', () => {
    for (const text of ['hello', 'JOIN', 'CLAIM_x', null]) {
      expect(decideInboundReply({ handoverActive: true, text, isStop: false })).toBe('silent')
    }
  })

  it('handover set + STOP → record the opt-out only', () => {
    expect(decideInboundReply({ handoverActive: true, text: 'STOP', isStop: true })).toBe('record_stop_only')
  })

  it('a handover keyword starts handover whatever the current state, even when the lookup failed', () => {
    for (const handoverActive of [true, false, null]) {
      expect(decideInboundReply({ handoverActive, text: '人工', isStop: false })).toBe('start_handover')
    }
  })

  it('only "reply" runs the routes; handed over ("silent") runs the state handlers only (W2c F3); keyword and STOP-only run nothing', () => {
    expect(inboundGateFor('reply')).toBe('reply')
    expect(inboundGateFor('silent')).toBe('state_only')
    for (const d of ['start_handover', 'record_stop_only'] as const) expect(inboundGateFor(d)).toBe('none')
  })
})
