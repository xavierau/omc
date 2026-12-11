/**
 * INBOX-001 W2 R7: request bodies, parsed once at the route (zod). The limits
 * here only bound the payload; the domain rules (staff-send-rules,
 * template-variables) answer each refusal with its own 422 code.
 */
import { z } from 'zod'

export const SendTextBody = z.object({ text: z.string().max(20_000) })

export const SendTemplateBody = z.object({
  templateId: z.string().max(64),
  variables: z.record(z.string().max(64), z.string().max(4_096)).default({}),
})

export const MarkReadBody = z.object({ upToMessageId: z.string().max(64) })

export const EmptyBody = z.object({}).passthrough()

/**
 * INBOX-002: "me" (compare-and-set), a user id (checked against the restaurant in SQL), or null (unassign).
 * W1 r2 F2: with "me", expectedAssigneeUserId is the assignee the user saw (missing = null = unassigned).
 */
export const AssignBody = z.object({
  userId: z.union([z.string().max(64), z.null()]),
  expectedAssigneeUserId: z.union([z.string().max(64), z.null()]).optional(),
})
