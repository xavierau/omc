import { createServerSupabaseClient } from '../client'

export async function createReceipt(params: {
  memberId: string
  restaurantId: string
  imageUrl: string
  status?: string
  flowforge_job_id?: string
}): Promise<string> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('receipts')
    .insert({
      member_id: params.memberId,
      restaurant_id: params.restaurantId,
      image_url: params.imageUrl,
      status: params.status ?? 'processing',
      flowforge_job_id: params.flowforge_job_id,
    })
    .select('id')
    .single()

  if (error || !data) throw new Error(`createReceipt: ${error?.message}`)
  return data.id
}

export async function isReceiptNumberUsed(
  restaurantId: string,
  receiptNumber: string
): Promise<boolean> {
  const supabase = createServerSupabaseClient()
  const { data } = await supabase
    .from('receipts')
    .select('id')
    .eq('restaurant_id', restaurantId)
    .eq('receipt_number', receiptNumber)
    .neq('status', 'rejected')
    .limit(1)

  return (data?.length ?? 0) > 0
}

export async function updateReceipt(
  receiptId: string,
  updates: {
    total_amount?: number
    items_json?: unknown
    points_awarded?: number
    confidence?: number
    status?: string
    pending_amount?: number
    processed_at?: string
    flowforge_job_id?: string
    receipt_number?: string
    merchant_name?: string
    tamper_flags?: unknown
    layout_score?: number
    layout_flags?: unknown
  }
): Promise<void> {
  const supabase = createServerSupabaseClient()
  const { error } = await supabase
    .from('receipts')
    .update(updates)
    .eq('id', receiptId)

  if (error) throw new Error(`updateReceipt: ${error.message}`)
}

// Tenant-scoped status write for dashboard routes: another restaurant's
// receipt matches no row, nothing changes, and the caller gets false.
export async function updateReceiptStatusForRestaurant(
  receiptId: string,
  restaurantId: string,
  status: string
): Promise<boolean> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('receipts')
    .update({ status })
    .eq('id', receiptId)
    .eq('restaurant_id', restaurantId)
    .select('id')

  if (error) throw new Error(`updateReceiptStatusForRestaurant: ${error.message}`)
  return (data?.length ?? 0) > 0
}

/** Head count of a tenant's flagged receipts (CAMP-016 Settings pill): reads no rows. */
export async function countFlaggedReceipts(restaurantId: string): Promise<number> {
  const supabase = createServerSupabaseClient()
  const { count, error } = await supabase
    .from('receipts')
    .select('id', { count: 'exact', head: true })
    .eq('restaurant_id', restaurantId)
    .eq('status', 'flagged')

  if (error) throw new Error(`countFlaggedReceipts: ${error.message}`)
  return count ?? 0
}

export async function findPendingReceipt(
  memberId: string
): Promise<Record<string, unknown> | null> {
  const supabase = createServerSupabaseClient()
  const { data } = await supabase
    .from('receipts')
    .select('*')
    .eq('member_id', memberId)
    .eq('status', 'pending_confirmation')
    .order('created_at', { ascending: false })
    .limit(1)
    .single()

  return data ?? null
}

export async function findReceiptByJobId(
  jobId: string
): Promise<Record<string, unknown> | null> {
  const supabase = createServerSupabaseClient()
  const { data } = await supabase
    .from('receipts')
    .select('*')
    .eq('flowforge_job_id', jobId)
    .single()

  return data ?? null
}
