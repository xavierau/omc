// INBOX-001 W2c F3: sends made inside a suppression scope are refused before the provider and the
// inbox mirror; sends outside it (another request running at the same time) are untouched.
import { describe, it, expect, vi } from 'vitest'
import type { WhatsAppMessagingPort } from '@/domain/ports/whatsapp-messaging'
import { SUPPRESSED_TITLE, suppressibleMessaging, withBotSendsSuppressed } from '../send-suppression'

function base() {
  const ok = vi.fn(async () => ({ ok: true, kapsoMessageId: 'wamid.x', raw: null }))
  const port = { sendText: ok, sendImage: ok, sendInteractiveButtons: ok, sendInteractiveList: ok, sendCtaUrlButton: ok, sendInteractiveFlow: ok } as unknown as WhatsAppMessagingPort
  return { port, ok }
}

describe('send suppression (F3)', () => {
  it('refuses every send inside the scope, counts them, and never reaches the base port', async () => {
    const { port, ok } = base()
    const p = suppressibleMessaging(port)
    const { result, suppressed } = await withBotSendsSuppressed(async () => {
      const a = await p.sendText('pn', '85291234567', 'hi')
      await p.sendCtaUrlButton('pn', '85291234567', 'b', 'd', 'https://x.test')
      return a
    })
    expect(result).toEqual({ ok: false, kapsoMessageId: null, raw: null, error: { title: SUPPRESSED_TITLE } })
    expect(suppressed).toBe(2)
    expect(ok).not.toHaveBeenCalled()
  })

  it('a concurrent call outside the scope still sends', async () => {
    const { port, ok } = base()
    const p = suppressibleMessaging(port)
    let release: () => void = () => undefined
    const held = new Promise<void>((r) => (release = r))
    const inside = withBotSendsSuppressed(async () => {
      await held
      return p.sendText('pn', '1', 'x')
    })
    const outside = await p.sendText('pn', '2', 'y')
    release()
    expect((await inside).result.ok).toBe(false)
    expect(outside.ok).toBe(true)
    expect(ok).toHaveBeenCalledTimes(1)
  })
})
