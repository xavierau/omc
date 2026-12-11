/**
 * Bilingual inbound keyword matcher.
 *
 * Exact-match lookup against a locked synonym list. ASCII-only strings are
 * uppercased before comparison; CJK strings are preserved as-is (CJK has no
 * case). Whitespace is trimmed and collapsed. No fuzzy or contains-match.
 *
 * Pure: zero infra imports, safe to call from any layer.
 */

export type CommandRoute =
  | 'POINTS'
  | 'HELP'
  | 'STOP'
  | 'START'
  | 'YES'
  | 'NO'
  | 'REWARDS'
  | 'REDEEM'
  | 'MY_CARD'
  | 'CONTACT'
  | 'BOOK'

const KEYWORDS: Record<CommandRoute, readonly string[]> = {
  POINTS: ['POINTS', '積分', '查積分', '查詢積分'],
  HELP: ['HELP', '幫助', '說明'],
  // WAQ-017 (owner, r1 + r2): more whole-message ways to opt out. Never bare
  // 取消 (NO), REMOVE, DELETE or 唔要: too ambiguous. Free-text requests in any
  // other wording reach the opt-out question on the classifier.
  STOP: [
    'STOP', '退訂', '停止',
    'UNSUBSCRIBE', 'UNSUB', 'OPT OUT', 'OPTOUT', 'OPT-OUT', 'STOP PROMO', 'STOP PROMOS', 'STOP PROMOTIONS',
    'STOP ALL', 'NO MORE', 'REMOVE ME', 'DELETE ME', 'UNSUBSCRIBE ME', 'STOP SENDING', 'STOP MESSAGING',
    'STOP MESSAGES', 'STOP ADS', 'NO ADS', 'NO PROMO', 'NO PROMOS', 'NO MORE ADS', 'NO MORE MESSAGES',
    'DONT SEND', "DON'T SEND", 'OPT ME OUT', 'TAKE ME OFF', 'UNSUBSCRIBE PLEASE', 'PLEASE UNSUBSCRIBE',
    '取消訂閱', '取消订阅', '取消接收', '停止接收', '停止推廣', '唔要推廣', '不要推廣', '拒收', '退出', '退订',
    '唔好再send', '唔好再send俾我', '唔好再發', '唔好再傳', '唔使再send', '唔要再send', '唔想收', '唔想再收',
    '唔想收廣告', '唔要廣告', '停止發送', '取消推廣', '退出名單', '移除我', '刪除我', '唔好再搵我', '不要再發',
    '不想再收', '取消訂閱推廣', '停止推送',
  ],
  // WAQ-015: STOP opts out of marketing only; START turns it back on.
  START: ['START', '訂閱', '重新訂閱'],
  YES: ['YES', 'Y', '是', '確認', '確定'],
  NO: ['NO', 'N', '否', '取消'],
  REWARDS: ['REWARDS', 'REWARD', '獎賞', '兌換項目'],
  REDEEM: ['REDEEM', '兌換'],
  MY_CARD: ['CARD', 'QR', '我的會員碼', '會員碼', '我嘅會員碼', '我張卡', '會員卡'],
  CONTACT: ['CONTACT', '客服', '聯絡', '聯絡我們', '聯繫'],
  // BOOK-001 (spec AC-5): only routed when the tenant's booking mode is not off.
  BOOK: ['BOOK', 'BOOKING', '訂位', '訂枱'],
}

const ASCII_ONLY = /^[\x00-\x7F]+$/

function normalize(text: string): string {
  const collapsed = text.trim().replace(/\s+/g, ' ')
  if (collapsed.length === 0) return ''
  return ASCII_ONLY.test(collapsed) ? collapsed.toUpperCase() : collapsed
}

export function matchCommand(
  text: string | null | undefined
): CommandRoute | null {
  if (text == null) return null
  const normalized = normalize(text)
  if (normalized.length === 0) return null

  for (const route of Object.keys(KEYWORDS) as CommandRoute[]) {
    if (KEYWORDS[route].includes(normalized)) return route
  }
  return null
}
