import type { InboxKeyring } from '@/domain/inbox/inbox-keyring'
import { inboxMediaPath, type InboxMediaObjects, type InboxMediaReader } from '@/domain/inbox/inbox-media-ports'
import { InboxRequestError, notFound, requireKeyring, type InboxActor } from './staff-inbox-types'

/**
 * INBOX-003 D5 (threat R1, R2): the bytes of one stored photo / voice note for
 * the signed-in staff member's restaurant. The message is looked up scoped by
 * restaurant in the query; a foreign or unknown id is 404 (never 403). A
 * message whose media is not stored answers 404 with media_pending /
 * media_failed / media_purged, so the UI can show the right state.
 */
export interface InboxMediaReadDeps {
  reader: InboxMediaReader
  objects: InboxMediaObjects
  keyring(): InboxKeyring | null
}

export interface ServedMedia {
  mime: string
  bytes: Buffer
  /** A fixed safe file name (no diner text). */
  fileName: string
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
}

export function mediaFileName(mime: string): string {
  const stem = mime.startsWith('image/') ? 'photo' : 'voice-message'
  return `${stem}.${EXTENSIONS[mime] ?? 'bin'}`
}

const unavailable = (code: string) => new InboxRequestError(404, code)

export async function readInboxMedia(deps: InboxMediaReadDeps, actor: InboxActor, messageId: string): Promise<ServedMedia> {
  const keyring = requireKeyring(deps)
  const media = await deps.reader.findServable(actor.restaurantId, messageId)
  if (!media) throw notFound()
  if (media.status !== 'stored' || !media.mime || !media.keyId) {
    throw unavailable(media.status === 'stored' ? 'media_failed' : `media_${media.status}`)
  }
  const sealed = await deps.objects.get(inboxMediaPath(actor.restaurantId, messageId))
  if (!sealed) throw unavailable('media_failed')
  try {
    return { mime: media.mime, bytes: keyring.openBytes({ bytes: sealed, keyId: media.keyId }), fileName: mediaFileName(media.mime) }
  } catch {
    throw unavailable('media_failed')
  }
}
