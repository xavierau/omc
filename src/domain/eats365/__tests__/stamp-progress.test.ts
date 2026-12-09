// EATS-004 threat R5: the till gets the campaign name and the counts, in the API's
// extra_information item shape, and nothing else.
import { describe, it, expect } from 'vitest'
import { toStampProgressInformation } from '../stamp-progress'

describe('toStampProgressInformation (R5)', () => {
  const item = toStampProgressInformation({ campaignName: 'Coffee card', stampsCount: 3, stampsRequired: 8 })

  it('value carries count/required and the campaign name', () => {
    expect(item.value).toBe('3/8 — Coffee card')
  })

  it('has exactly the API item keys: title (localized) and value', () => {
    expect(Object.keys(item).sort()).toEqual(['title', 'value'])
    expect(Object.keys(item.title).sort()).toEqual(['default', 'en', 'sc', 'tc'])
    expect(item.title).toEqual({ default: 'Stamps', en: 'Stamps', tc: '印花', sc: '印花' })
  })
})
