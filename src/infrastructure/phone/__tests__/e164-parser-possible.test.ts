// EATS-001 r6 bug B: the POS member lookup accepts a possible number in an
// unassigned range; the strict INT-001 parser (frozen suite next door) does not change.
import { describe, expect, it } from 'vitest'
import { parseE164Phone, parsePossibleE164Phone } from '../e164-parser'
import { E164Phone } from '@/domain/value-objects/e164-phone'

const value = (out: unknown) => (out instanceof E164Phone ? out.value : out)

describe('parsePossibleE164Phone', () => {
  it.each(['+85290000000', '+852 90000000', '85290000000', '90000000', '0085290000000'])(
    '%s -> +85290000000', (raw) => {
      expect(value(parsePossibleE164Phone(raw))).toBe('+85290000000')
    }
  )

  it('still parses an assigned number the same way as the strict parser', () => {
    expect(value(parsePossibleE164Phone('+852 9876 5432'))).toBe('+85298765432')
  })

  it.each(['+852 9000', 'abc', '+852 9000​0000', '', '   '])('%j -> invalid', (raw) => {
    expect(parsePossibleE164Phone(raw)).toEqual({ error: 'invalid_e164' })
  })

  it('the strict parser still refuses the unassigned range', () => {
    expect(parseE164Phone('+85290000000')).toEqual({ error: 'invalid_e164' })
  })
})
