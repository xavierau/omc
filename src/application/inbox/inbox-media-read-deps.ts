/**
 * INBOX-003 D5: composition root of the media route (as staff-inbox-deps.ts).
 * Route tests replace this module with fakes.
 */
import { loadInboxKeyring } from '@/infrastructure/config/inbox-encryption-config'
import { inboxMediaReader } from '@/infrastructure/supabase/repositories/inbox-media-repository'
import { inboxMediaObjects } from '@/infrastructure/supabase/storage/inbox-media-store'
import type { InboxMediaReadDeps } from './read-inbox-media'

export function inboxMediaReadDeps(): InboxMediaReadDeps {
  return { reader: inboxMediaReader, objects: inboxMediaObjects, keyring: () => loadInboxKeyring() }
}
