// EATS-001 r7: a stored E.164 phone shown as '+<country calling code> <national
// significant number>' ('+85290000000' -> '+852 90000000'), the form the Eats365
// test center enters and compares. Display only; lookups and storage stay E.164.

import { parsePhoneNumberFromString } from 'libphonenumber-js/max'

/** The stored value unchanged when libphonenumber cannot parse it (e.g. a legacy row without '+'). */
export function formatCountryCodeSpaced(stored: string): string {
  const phone = parsePhoneNumberFromString(stored)
  return phone ? `+${phone.countryCallingCode} ${phone.nationalNumber}` : stored
}
