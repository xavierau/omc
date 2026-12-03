// EATS-001 R12: the Eats365 setup script runs only against a local Supabase.

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/** The URL if it points at this machine, else null (also for unset or unparsable). */
export function localSupabaseUrl(raw: string | undefined): URL | null {
  if (!raw) return null
  try {
    const url = new URL(raw)
    return LOCAL_HOSTS.has(url.hostname) ? url : null
  } catch {
    return null
  }
}
