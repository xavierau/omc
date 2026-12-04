// In-memory stand-in for the service-role Supabase client used by the
// dashboard route tests. Every `.eq` filter is applied for real, so a query
// that forgets a tenant filter matches (and updates) another tenant's row,
// exactly as PostgREST would.

export type Row = Record<string, unknown>
type Result = { data: unknown; count?: number; error: { message: string } | null }

function query(rows: Row[]) {
  const filters: Array<(row: Row) => boolean> = []
  let patch: Row | null = null
  const matched = () => rows.filter((row) => filters.every((keep) => keep(row)))
  const run = () => {
    const found = matched()
    if (patch) found.forEach((row) => Object.assign(row, patch))
    return found
  }
  const chain = {
    select: () => chain,
    update: (values: Row) => {
      patch = values
      return chain
    },
    eq: (column: string, value: unknown) => {
      filters.push((row) => row[column] === value)
      return chain
    },
    single: async (): Promise<Result> => {
      const found = run()
      return found.length === 1
        ? { data: found[0], error: null }
        : { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned' } }
    },
    maybeSingle: async (): Promise<Result> => {
      const found = run()
      return found.length > 1
        ? { data: null, error: { message: 'multiple rows returned' } }
        : { data: found[0] ?? null, error: null }
    },
    then: (resolve: (result: Result) => unknown) => {
      const found = run()
      return Promise.resolve({ data: found, count: found.length, error: null }).then(resolve)
    },
  }
  return chain
}

export function inMemorySupabase(tables: Record<string, Row[]>) {
  return { from: (name: string) => query(tables[name] ?? (tables[name] = [])) }
}
