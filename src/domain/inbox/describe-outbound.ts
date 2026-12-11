/**
 * INBOX-001 AC-2 / R9: what an automated send shows in the staff thread — the
 * words the diner saw, in reading order. A CTA's URL is left out (it can carry
 * a diner's personal token); staff need the button's words, not the link.
 * A template is shown by its name only.
 */
export interface MirroredContent {
  readonly messageType: 'text' | 'image' | 'interactive' | 'template'
  readonly text: string | null
  readonly templateName: string | null
}

function withOptions(body: string, options: readonly string[]): string {
  return [body, ...options.map((title) => `[${title}]`)].filter((line) => line !== '').join('\n')
}

export function describeText(text: string): MirroredContent {
  return { messageType: 'text', text, templateName: null }
}

export function describeImage(caption: string | undefined): MirroredContent {
  return { messageType: 'image', text: caption ? `[image] ${caption}` : '[image]', templateName: null }
}

export function describeButtons(body: string, buttons: ReadonlyArray<{ title: string }>): MirroredContent {
  return { messageType: 'interactive', text: withOptions(body, buttons.map((b) => b.title)), templateName: null }
}

export function describeList(body: string, sections: ReadonlyArray<{ rows: ReadonlyArray<{ title: string }> }>): MirroredContent {
  const rows = sections.flatMap((s) => s.rows.map((r) => r.title))
  return { messageType: 'interactive', text: withOptions(body, rows), templateName: null }
}

/** Also used for a Flow send: its CTA is the visible button. */
export function describeCta(body: string, displayText: string): MirroredContent {
  return { messageType: 'interactive', text: withOptions(body, displayText ? [displayText] : []), templateName: null }
}

export function describeTemplate(templateName: string): MirroredContent {
  return { messageType: 'template', text: null, templateName }
}
