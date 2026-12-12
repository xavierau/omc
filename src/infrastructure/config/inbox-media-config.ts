/**
 * INBOX-003 configuration.
 *
 * D8 (threat OR-1): INBOX_MEDIA_AI=on|off, default off. Only the exact value
 * "on" turns it on; anything else (unset, "true", "ON ") is off. Off: pilot
 * media is stored and shown and routed on caption / stand-in text only, never
 * sent to a model. W1a only hands the value to the media routing port.
 *
 * INBOX_MEDIA_KAPSO_BASE_URL: a local fake Kapso for the dev run only. It is
 * honoured only for an http(s) URL on 127.0.0.1 / localhost; anything else
 * falls back to Kapso itself, so a stray value in production cannot redirect
 * media downloads.
 */
export const INBOX_MEDIA_AI_ENV = 'INBOX_MEDIA_AI'
export const INBOX_MEDIA_KAPSO_BASE_URL_ENV = 'INBOX_MEDIA_KAPSO_BASE_URL'
export const KAPSO_META_BASE_URL = 'https://api.kapso.ai/meta/whatsapp'

type Env = Record<string, string | undefined>

export function inboxMediaAiEnabled(env: Env = process.env): boolean {
  return env[INBOX_MEDIA_AI_ENV] === 'on'
}

export function inboxMediaKapsoBaseUrl(env: Env = process.env): string {
  const raw = env[INBOX_MEDIA_KAPSO_BASE_URL_ENV]
  if (!raw) return KAPSO_META_BASE_URL
  try {
    const url = new URL(raw)
    const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
    return loopback && (url.protocol === 'http:' || url.protocol === 'https:') ? raw : KAPSO_META_BASE_URL
  } catch {
    return KAPSO_META_BASE_URL
  }
}
