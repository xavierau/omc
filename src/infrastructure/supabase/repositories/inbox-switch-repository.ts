/**
 * INBOX-001 W2d (spec O7): the per-restaurant inbox switch, migration 113.
 * Its own query on its own table, never a column on a shared restaurant
 * select. Throws on a read error; the application wrapper (inbox-switch.ts)
 * turns that into OFF.
 */
import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import { inboxError } from './inbox-message-repository'

export async function readInboxSwitch(restaurantId: string): Promise<boolean> {
  const { data, error } = await createServerSupabaseClient()
    .from('inbox_enabled_restaurants')
    .select('restaurant_id')
    .eq('restaurant_id', restaurantId)
    .maybeSingle()
  if (error) throw inboxError('switch_read', error)
  return data !== null
}
