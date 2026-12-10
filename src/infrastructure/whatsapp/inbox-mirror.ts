/**
 * INBOX-001 R9: the ONE place automated sends are mirrored into the inbox — a
 * decorator around the messaging and template ports (wired in
 * provider-factory.ts). Each send's result is returned unchanged and at once;
 * the recording runs after, detached, so a recorder failure or a slow DB never
 * fails or delays a send. Only sends are wrapped; template management calls
 * pass straight through. Staff sends (W2) must use the undecorated base ports
 * (getBase*Provider) and record themselves with authorship.
 */
import {
  describeButtons,
  describeCta,
  describeImage,
  describeList,
  describeTemplate,
  describeText,
  type MirroredContent,
} from '@/domain/inbox/describe-outbound'
import type { WhatsAppMessagingPort } from '@/domain/ports/whatsapp-messaging'
import type { WhatsAppTemplatePort } from '@/domain/ports/whatsapp-templates'
import type { SendResult } from '@/domain/value-objects/send-result'

export type SendRecorder = (phoneNumberId: string, to: string, content: MirroredContent, result: SendResult) => Promise<unknown>

const pending = new Set<Promise<void>>()

function detach(record: SendRecorder, args: Parameters<SendRecorder>): void {
  let task: Promise<void>
  try {
    task = record(...args).then(
      () => undefined,
      (err: unknown) => logMirrorFailure(err)
    )
  } catch (err) {
    logMirrorFailure(err)
    return
  }
  pending.add(task)
  void task.finally(() => pending.delete(task))
}

function logMirrorFailure(err: unknown): void {
  const error = err instanceof Error && err.message.startsWith('inbox.') ? err.message : err instanceof Error ? err.name : 'unknown'
  console.warn(JSON.stringify({ level: 'warn', event: 'inbox.mirror_failed', error }))
}

/** Test seam: wait for every detached recording started so far. */
export async function flushInboxMirror(): Promise<void> {
  while (pending.size > 0) await Promise.all([...pending])
}

async function mirrored(
  record: SendRecorder,
  phoneNumberId: string,
  to: string,
  content: MirroredContent,
  send: Promise<SendResult>
): Promise<SendResult> {
  const result = await send
  if (result.ok) detach(record, [phoneNumberId, to, content, result])
  return result
}

export function mirrorMessaging(base: WhatsAppMessagingPort, record: SendRecorder): WhatsAppMessagingPort {
  return {
    sendText: (id, to, text) => mirrored(record, id, to, describeText(text), base.sendText(id, to, text)),
    sendImage: (id, to, url, caption) =>
      mirrored(record, id, to, describeImage(caption), base.sendImage(id, to, url, caption)),
    sendInteractiveButtons: (id, to, body, buttons, footer) =>
      mirrored(record, id, to, describeButtons(body, buttons), base.sendInteractiveButtons(id, to, body, buttons, footer)),
    sendInteractiveList: (id, to, body, buttonText, sections, footer) =>
      mirrored(record, id, to, describeList(body, sections), base.sendInteractiveList(id, to, body, buttonText, sections, footer)),
    sendCtaUrlButton: (id, to, body, display, url, footer) =>
      mirrored(record, id, to, describeCta(body, display), base.sendCtaUrlButton(id, to, body, display, url, footer)),
    sendInteractiveFlow: (id, to, body, params, footer) =>
      mirrored(record, id, to, describeCta(body, params.flowCta), base.sendInteractiveFlow(id, to, body, params, footer)),
  }
}

export function mirrorTemplates(base: WhatsAppTemplatePort, record: SendRecorder): WhatsAppTemplatePort {
  return {
    createTemplate: (wabaId, params) => base.createTemplate(wabaId, params),
    editTemplate: (wabaId, metaTemplateId, edit) => base.editTemplate(wabaId, metaTemplateId, edit),
    listTemplates: (wabaId) => base.listTemplates(wabaId),
    getTemplate: (wabaId, templateId) => base.getTemplate(wabaId, templateId),
    deleteTemplate: (wabaId, templateName) => base.deleteTemplate(wabaId, templateName),
    resolveWabaId: (phoneNumberId) => base.resolveWabaId(phoneNumberId),
    sendTemplate: (id, to, params) =>
      mirrored(record, id, to, describeTemplate(params.templateName), base.sendTemplate(id, to, params)),
  }
}
