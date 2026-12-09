// In-memory stand-in for the service-role Supabase client used by the
// dashboard route tests. Every `.eq` filter is applied for real, so a query
// that forgets a tenant filter matches (and updates) another tenant's row,
// exactly as PostgREST would.

export type Row = Record<string, unknown>
type DbError = { message: string; code?: string }
type Result = { data: unknown; count?: number; error: DbError | null }
type Options = { uuidColumns?: string[] }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function query(rows: Row[], options: Options) {
  const filters: Array<(row: Row) => boolean> = []
  let patch: Row | null = null
  let insertRow: Row | null = null
  let window: [number, number] | null = null
  let typeError: DbError | null = null
  const matched = () => rows.filter((row) => filters.every((keep) => keep(row)))
  const run = () => {
    if (insertRow) {
      rows.push(insertRow)
      return [insertRow]
    }
    const found = matched()
    if (patch) found.forEach((row) => Object.assign(row, patch))
    return window ? found.slice(window[0], window[1] + 1) : found
  }
  const chain = {
    select: () => chain,
    order: () => chain,
    range: (from: number, to: number) => {
      window = [from, to]
      return chain
    },
    insert: (values: Row) => {
      insertRow = { id: `gen-${rows.length + 1}`, ...values }
      return chain
    },
    update: (values: Row) => {
      patch = values
      return chain
    },
    eq: (column: string, value: unknown) => {
      // PostgREST answers 22P02 when a uuid column is compared to a non-uuid.
      if (options.uuidColumns?.includes(column) && !UUID.test(String(value))) {
        typeError = { code: '22P02', message: 'invalid input syntax for type uuid' }
      }
      filters.push((row) => row[column] === value)
      return chain
    },
    // `.is(column, null)`: a missing column reads as NULL, as in a row without it.
    is: (column: string, value: null) => {
      filters.push((row) => (row[column] ?? null) === value)
      return chain
    },
    single: async (): Promise<Result> => {
      if (typeError) return { data: null, error: typeError }
      const found = run()
      return found.length === 1
        ? { data: found[0], error: null }
        : { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned' } }
    },
    maybeSingle: async (): Promise<Result> => {
      if (typeError) return { data: null, error: typeError }
      const found = run()
      return found.length > 1
        ? { data: null, error: { message: 'multiple rows returned' } }
        : { data: found[0] ?? null, error: null }
    },
    then: (resolve: (result: Result) => unknown) => {
      if (typeError) return Promise.resolve({ data: null, error: typeError }).then(resolve)
      const total = matched().length
      const found = run()
      return Promise.resolve({ data: found, count: insertRow ? 1 : total, error: null }).then(resolve)
    },
  }
  return chain
}

export function inMemorySupabase(tables: Record<string, Row[]>, options: Options = {}) {
  return { from: (name: string) => query(tables[name] ?? (tables[name] = []), options) }
}
