/**
 * INBOX-003 D5 (threat R1, R2): GET /api/dashboard/inbox/media/<messageId>[?download=1]
 * The decrypted bytes of one stored photo / voice note, for admin/staff of the
 * restaurant that received it (inboxGet's guard). Foreign or unknown id, or the
 * inbox off → 404; media not stored → 404 { error: media_pending | media_failed |
 * media_purged }. Never a public or signed storage URL. Headers: the stored
 * (sniffed, allow-listed) type, private no-store, nosniff, and a fixed file
 * name: inline, or attachment with ?download=1.
 */
import type { NextRequest } from 'next/server'
import { inboxMediaReadDeps } from '@/application/inbox/inbox-media-read-deps'
import { readInboxMedia } from '@/application/inbox/read-inbox-media'
import { inboxBinaryGet, requireUuid } from '../../inbox-http'

type Params = { params: Promise<{ messageId: string }> }

export async function GET(request: NextRequest, { params }: Params) {
  return inboxBinaryGet('media', async (actor) => {
    const messageId = requireUuid((await params).messageId)
    const media = await readInboxMedia(inboxMediaReadDeps(), actor, messageId)
    const disposition = request.nextUrl.searchParams.get('download') === '1' ? 'attachment' : 'inline'
    return new Response(new Uint8Array(media.bytes), {
      status: 200,
      headers: {
        'Content-Type': media.mime,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `${disposition}; filename="${media.fileName}"`,
      },
    })
  })
}
