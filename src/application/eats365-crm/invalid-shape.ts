import { ZodObject, type ZodError, type ZodType } from 'zod'

// EATS-001 r6: the shape of a body that failed the route schema, for one log
// line, so a POS body that differs from ours can be diagnosed (the Eats365 test
// center got 400 on /member/query). Only key names, JSON types and zod issue
// codes; never a value (R2). r11 (review S2): identifier_type is logged only as
// one of its enum values, else 'other'; a top-level key the route schema does not
// know is logged as '(other)', so a phone or a name can't reach the log that way.

const MAX_TOKEN = 32
const MAX_KEYS = 20
const UNSAFE = /[^A-Za-z0-9_.-]/g
const IDENTIFIER_TYPES: readonly unknown[] = ['phone_number', 'member_id']
const OTHER_KEY = '(other)'

export type InvalidShape = { issues: string; types: string; identifier_type: string | null }

/** The top-level keys a route schema declares; the only key names the log may show. */
export function knownKeysOf(schema: ZodType): ReadonlySet<string> {
  return new Set(schema instanceof ZodObject ? Object.keys(schema.shape) : [])
}

export function describeInvalidBody(json: unknown, error: ZodError, known: ReadonlySet<string>): InvalidShape {
  return {
    issues: capped(error.issues.map((i) => `${i.path.map((p) => token(String(p))).join('.') || '(body)'}:${i.code}`)),
    types: typesOf(json, known),
    identifier_type: identifierType(json),
  }
}

/** The media type of a Content-Type header, without parameters, as a log-safe token. */
export function mediaType(header: string | null): string | null {
  const type = header?.split(';')[0].trim()
  return type ? type.slice(0, 64).replace(/[^A-Za-z0-9_.+/-]/g, '?') : null
}

function typesOf(json: unknown, known: ReadonlySet<string>): string {
  if (!isObject(json)) return `(body):${jsonType(json)}`
  return capped(Object.keys(json).map((k) => `${known.has(k) ? k : OTHER_KEY}:${jsonType(json[k])}`).sort())
}

/** An enum value as itself; anything else present as 'other' (review S2); absent as null. */
function identifierType(json: unknown): string | null {
  const value = isObject(json) ? json.identifier_type : undefined
  if (value === undefined) return null
  return IDENTIFIER_TYPES.includes(value) ? String(value) : 'other'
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
