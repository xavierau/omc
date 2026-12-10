import { describe, expect, it } from 'vitest'
import { replyWindow, windowAllowsFreeText } from '../reply-window'
import { fillTemplate, placeholderNames, validateVariables } from '../template-variables'
import { quickRepliesFor } from '../quick-replies'

// INBOX-001: helpers ported for W2 (reply window, template variables, quick replies).
describe('replyWindow', () => {
  const now = new Date('2026-12-09T12:00:00.000Z')

  it('closed with no inbound, open early, closing in the last 4 h, closed after 24 h', () => {
    expect(replyWindow(null, now).state).toBe('closed')
    expect(replyWindow('2026-12-09T11:00:00.000Z', now).state).toBe('open')
    expect(replyWindow('2026-12-08T14:00:00.000Z', now)).toMatchObject({ state: 'closing', remainingMinutes: 120 })
    expect(replyWindow('2026-12-08T11:59:00.000Z', now).state).toBe('closed')
  })

  it('free text only while not closed', () => {
    expect(windowAllowsFreeText(replyWindow('2026-12-08T14:00:00.000Z', now))).toBe(true)
    expect(windowAllowsFreeText(replyWindow(null, now))).toBe(false)
  })
})

describe('template variables (NAMED)', () => {
  const body = 'Hi {{name}}, your code is {{code}}. Bye {{name}}.'

  it('lists distinct names in order of first use', () => {
    expect(placeholderNames(body)).toEqual(['name', 'code'])
    expect(placeholderNames('Order {{1}} at {{2}}')).toEqual(['1', '2'])
  })

  it('accepts exactly the named values; refuses extra, missing and malformed ones', () => {
    expect(validateVariables({ name: 'Ada', code: 'X1' }, body)).toBeNull()
    expect(validateVariables({ name: 'Ada' }, body)).toBe('template_variables_count')
    expect(validateVariables({ name: 'Ada', code: 'X', extra: 'y' }, body)).toBe('template_variables_count')
    expect(validateVariables({ name: ' ', code: 'X' }, body)).toBe('template_variable_empty')
    expect(validateVariables({ name: 'A\nB', code: 'X' }, body)).toBe('template_variable_whitespace')
    expect(validateVariables({ name: 'A     B', code: 'X' }, body)).toBe('template_variable_spaces')
    expect(validateVariables({ name: 'x'.repeat(1025), code: 'X' }, body)).toBe('template_variable_too_long')
  })

  it('fills every occurrence and leaves an unknown placeholder as written', () => {
    expect(fillTemplate(body, { name: 'Ada', code: 'X1' })).toBe('Hi Ada, your code is X1. Bye Ada.')
    expect(fillTemplate('Hi {{who}}', {})).toBe('Hi {{who}}')
  })
})

describe('quickRepliesFor', () => {
  it('en for en, zh-HK otherwise', () => {
    expect(quickRepliesFor('en')[0]).toMatch(/restaurant team/)
    expect(quickRepliesFor('zh-HK')).toEqual(quickRepliesFor('fr'))
  })
})
