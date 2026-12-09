import { describe, it, expect } from 'vitest'
import { localSupabaseUrl } from './eats365-crm-setup-guard'

describe('localSupabaseUrl (R12)', () => {
  it.each(['http://127.0.0.1:54321', 'http://localhost:55621', 'http://[::1]:54321'])('%s is local', (u) => {
    expect(localSupabaseUrl(u)).not.toBeNull()
  })

  it.each([
    undefined, '', 'not a url', 'https://abcdefghijklmnop.supabase.co', 'http://127.0.0.1.nip.io:54321',
    'http://localhost.example.com', 'http://user@evil.test#@127.0.0.1',
  ])('%s is refused', (u) => {
    expect(localSupabaseUrl(u)).toBeNull()
  })
})
