/**
 * INBOX-001 spec F7 (for W2): the composer's quick replies, in code config,
 * not admin-editable yet. Short, neutral openers per dashboard locale.
 */
export const QUICK_REPLIES: Readonly<Record<'zh-HK' | 'en', readonly string[]>> = {
  'zh-HK': ['你好，我是餐廳的同事，請問有甚麼可以幫你？', '收到，我們會跟進並盡快回覆你。', '謝謝你的耐心等候。'],
  en: ["Hi, this is the restaurant team. How can we help?", "Thanks, we're looking into it and will reply soon.", 'Thank you for your patience.'],
}

export function quickRepliesFor(locale: string): readonly string[] {
  return locale === 'en' ? QUICK_REPLIES.en : QUICK_REPLIES['zh-HK']
}
