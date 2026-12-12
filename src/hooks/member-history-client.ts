'use client'

/**
 * MEM-005: GET /api/dashboard/members/[id]/history. A non-ok answer or a body
 * that is not a page resolves to null, so the section shows its error state
 * instead of rendering an `{ error }` body as a page.
 */
import type { MemberHistoryPage } from '@/domain/entities/member-history'

function isPage(v: unknown): v is MemberHistoryPage {
  const p = v as MemberHistoryPage | null
  return !!p && Array.isArray(p.items) && (p.nextCursor === null || typeof p.nextCursor === 'string')
}

export async function fetchMemberHistory(memberId: string, before: string | null): Promise<MemberHistoryPage | null> {
  const qs = before ? `?${new URLSearchParams({ before })}` : ''
  try {
    const res = await fetch(`/api/dashboard/members/${encodeURIComponent(memberId)}/history${qs}`)
    if (!res.ok) return null
    const body: unknown = await res.json()
    return isPage(body) ? body : null
  } catch {
    return null
  }
}
