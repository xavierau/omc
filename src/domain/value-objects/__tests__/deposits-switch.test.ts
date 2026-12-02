// BOOK-021 (spec AC-1; threat R76, R77): the DEPOSITS_ENABLED switch fails
// closed, names only the variable in its one warning, is read once at
// start-up, and never reaches a client bundle.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parseDepositsSwitch, switchAllows, switchAllowsAny } from '../deposits-switch'

const A = 'a1b2c3d4-0000-4000-8000-00000000000a'
const B = 'A1B2C3D4-0000-4000-8000-00000000000B'
const C = 'a1b2c3d4-0000-4000-8000-00000000000c'

function parse(raw: string | undefined) {
  const warnings: string[] = []
  const sw = parseDepositsSwitch(raw, (m) => warnings.push(m))
  return { sw, warnings }
}

describe('R76: fail closed', () => {
  it.each([undefined, '', '   ', 'off', 'ON', 'on', 'yes', 'true', '1', ' , ', 'all,x', 'ALL', 'x,y'])('%j -> off for every restaurant', (raw) => {
    const { sw } = parse(raw)
    expect(sw).toEqual({ kind: 'off' })
    expect(switchAllowsAny(sw)).toBe(false)
    for (const id of [A, B, C, 'all', '']) expect(switchAllows(sw, id)).toBe(false)
  })

  it("'all' (the whole value, spaces trimmed) -> on for any id", () => {
    for (const raw of ['all', '  all ']) {
      const { sw, warnings } = parse(raw)
      expect(switchAllowsAny(sw)).toBe(true)
      for (const id of [A, B, C, 'anything']) expect(switchAllows(sw, id)).toBe(true)
      expect(warnings).toEqual([])
    }
  })

  it('a list -> on only for those ids (case-insensitive, spaces trimmed)', () => {
    const { sw, warnings } = parse(` ${A} , ${B}`)
    expect(switchAllows(sw, A)).toBe(true)
    expect(switchAllows(sw, B.toLowerCase())).toBe(true)
    expect(switchAllows(sw, A.toUpperCase())).toBe(true)
    expect(switchAllows(sw, C)).toBe(false)
    expect(switchAllowsAny(sw)).toBe(true)
    expect(warnings).toEqual([])
  })

  it("'all' inside a list is not 'all': only the listed ids, with the warning", () => {
    const { sw, warnings } = parse(`all,${A}`)
    expect(switchAllows(sw, A)).toBe(true)
    expect(switchAllows(sw, C)).toBe(false)
    expect(warnings).toHaveLength(1)
  })

  it('malformed ids are ignored with ONE warning naming DEPOSITS_ENABLED and never its value', () => {
    const raw = `${A},not-an-id,${C.slice(0, 20)},,secret-pilot-name`
    const { sw, warnings } = parse(raw)
    expect(switchAllows(sw, A)).toBe(true)
    expect(switchAllows(sw, C)).toBe(false)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('DEPOSITS_ENABLED')
    for (const part of raw.split(',').filter(Boolean)) expect(warnings[0]).not.toContain(part)
  })

  it('unrecognised values warn once by name only; unset, empty and off say nothing', () => {
    const seen = new Set<string>()
    for (const raw of ['ON', 'yes', ' , ', 'all,x', `pilot-cafe,${A}`]) {
      const { warnings } = parse(raw)
      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toContain('DEPOSITS_ENABLED')
      seen.add(warnings[0])
    }
    // One fixed text whatever the value: nothing of the value can leak into the log.
    expect(seen.size).toBe(1)
    expect([...seen][0]).not.toMatch(/ON|yes|pilot-cafe|a1b2c3d4/)
    for (const raw of [undefined, '', 'off']) expect(parse(raw).warnings).toEqual([])
  })

  it("'ALL' fails closed and the warning names the accepted values (review nit)", () => {
    const { sw, warnings } = parse('ALL')
    expect(sw).toEqual({ kind: 'off' })
    expect(warnings[0]).toContain('off, all (lower case) or a list of restaurant ids')
  })
})

describe('R77: server only, read once', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('the server resolver reads process.env.DEPOSITS_ENABLED once, at load; a later change needs a restart', async () => {
    vi.stubEnv('DEPOSITS_ENABLED', A)
    vi.resetModules()
    const live = await import('@/infrastructure/config/deposits-switch')
    expect(live.depositsEnabledFor(A)).toBe(true)
    vi.stubEnv('DEPOSITS_ENABLED', 'off')
    expect(live.depositsEnabledFor(A)).toBe(true)
    expect(live.depositsEnabledAnywhere()).toBe(true)
  })

  it('the warning goes to the server log, by name only', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubEnv('DEPOSITS_ENABLED', `${A},pilot-cafe`)
    vi.resetModules()
    await import('@/infrastructure/config/deposits-switch')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toContain('DEPOSITS_ENABLED')
    expect(String(warn.mock.calls[0][0])).not.toContain('pilot-cafe')
  })

  const SRC = join(__dirname, '..', '..', '..')
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path)
      return /\.(ts|tsx)$/.test(name) ? [path] : []
    })

  it('no NEXT_PUBLIC_DEPOSITS anywhere in src, and no client module imports the resolver', () => {
    const offenders: string[] = []
    for (const file of files(SRC)) {
      const text = readFileSync(file, 'utf8')
      if (text.includes('NEXT_PUBLIC_DEPOSITS')) offenders.push(`${relative(SRC, file)}: NEXT_PUBLIC_DEPOSITS`)
      if (/^['"]use client['"]/m.test(text) && text.includes('config/deposits-switch')) offenders.push(`${relative(SRC, file)}: client import`)
    }
    expect(offenders).toEqual([])
  })
})
