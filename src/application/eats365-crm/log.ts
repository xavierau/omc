// EATS-001 R2: one log line per POS call. Never the key or the Authorization
// header; phones only as their last 4 digits.

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  return `***${digits.slice(-4)}`
}

export function logEats365(route: string, fields: Record<string, string | number | null>): void {
  const parts = Object.entries(fields).map(([k, v]) => `${k}=${v ?? '-'}`)
  console.info(`[eats365] ${route} ${parts.join(' ')}`)
}
