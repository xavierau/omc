import type { ZodError } from 'zod'

// EATS-001 r6: the shape of a body that failed the route schema, for one log
// line, so a POS body that differs from ours can be diagnosed (the Eats365 test
// center got 400 on /member/query). Only key names, JSON types and zod issue
// codes; never a value (R2), except identifier_type, an enum-like token.

const MAX_TOKEN = 32
const MAX_KEYS = 20
const UNSAFE = /[^A-Za-z0-9_.-]/g

export type InvalidShape = { issues: string; types: string; identifier_type: string | null }

export function describeInvalidBody(json: unknown, error: ZodError): InvalidShape {
  return {
    issues: capped(error.issues.map((i) => `${i.path.map((p) => token(String(p))).join('.') || '(body)'}:${i.code}`)),
    types: typesOf(json),
    identifier_type: identifierType(json),
  }
}

/** The media type of a Content-Type header, without parameters, as a log-safe token. */
export function mediaType(header: string | null): string | null {
  const type = header?.split(';')[0].trim()
  return type ? type.slice(0, 64).replace(/[^A-Za-z0-9_.+/-]/g, '?') : null
}

function typesOf(json: unknown): string {
  if (!isObject(json)) return `(body):${jsonType(json)}`
  return capped(Object.keys(json).sort().map((k) => `${token(k)}:${jsonType(json[k])}`))
}

function identifierType(json: unknown): string | null {
  const value = isObject(json) ? json.identifier_type : undefined
  return typeof value === 'string' && value.length <= MAX_TOKEN ? token(value) : null
}

function jsonType(value: unknown): string {
  if (value === null) return 'null'
  return Array.isArray(value) ? 'array' : typeof value
}

function isObject(value: unknown): value is Record<string, unknown> {
  return jsonType(value) === 'object'
}

function token(text: string): string {
  return text.slice(0, MAX_TOKEN).replace(UNSAFE, '?')
}

function capped(items: string[]): string {
  const shown = items.slice(0, MAX_KEYS).join(',')
  return items.length > MAX_KEYS ? `${shown},+${items.length - MAX_KEYS}` : shown || '-'
}
