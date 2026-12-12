/**
 * Bilingual adapter-layer reply copy for inbound WhatsApp commands.
 *
 * Each key has an `en` and `zhHk` entry — either a literal string or a
 * template function that accepts interpolation vars. The caller passes the
 * resolved {@link Language} and the vars; this module is pure and does no IO.
 *
 * Scope is adapter-layer chrome (non-member prompt, balance reply, rewards
 * header, unsubscribe ack, receipt ack, button labels). Use-case-specific
 * copy (coupon redemption outcomes, reward redemption celebration, receipt
 * rejection reasons) lives in `src/application/messages/` alongside the
 * use case that owns it.
 */
import { Language } from '@/domain/value-objects/language'

type ReplyTemplate<V> = V extends void ? string : (vars: V) => string

interface ReplyEntry<V> {
  en: ReplyTemplate<V>
  zhHk: ReplyTemplate<V>
}

type NoVars = void
interface PointsVars { points: number }
interface CantAffordVars { points: number; name: string; cost: number }
interface RewardButtonVars { name: string; cost: number }
interface ClaimReadyVars { code: string }

export interface ReplyVarsMap {
  nonMember: NoVars
  balance: PointsVars
  unsubscribed: NoVars
  resubscribed: NoVars
  alreadySubscribed: NoVars
  rewardsEmpty: NoVars
  rewardsHeader: PointsVars
  cantAfford: CantAffordVars
  receiptAck: NoVars
  receiptImageMissing: NoVars
  buttonPoints: NoVars
  buttonRewards: NoVars
  buttonHelp: NoVars
  rewardButton: RewardButtonVars
  campaignUnavailable: NoVars
  claimReady: ClaimReadyVars
  handoverAck: NoVars
}

export type ReplyKey = keyof ReplyVarsMap

type Replies = {
  [K in ReplyKey]: ReplyEntry<ReplyVarsMap[K]>
}

const REPLIES: Replies = {
  nonMember: {
    en: "You're not a member yet. Reply JOIN to sign up!",
    zhHk: '您尚未成為會員。回覆 JOIN 就可以加入！',
  },
  balance: {
    en: ({ points }) =>
      `Your balance: ${points} points. Send a receipt photo to earn more!`,
    zhHk: ({ points }) =>
      `您目前有 ${points} 積分。傳送收據相片就可以賺取更多！`,
  },
  // WAQ-015: STOP is a marketing opt-out only; the diner stays a member.
  unsubscribed: {
    en: "You won't get promotional messages any more. Your points and rewards aren't affected. Reply START to receive them again.",
    zhHk: '已停止接收推廣訊息。你嘅會員積分同獎賞不受影響。回覆 START 可重新接收。',
  },
  resubscribed: {
    en: "You'll get our promotions again. Reply STOP anytime to stop.",
    zhHk: '已重新接收推廣訊息。回覆 STOP 可隨時停止。',
  },
  alreadySubscribed: {
    en: "You're already receiving our promotions.",
    zhHk: '你已經會收到推廣訊息。',
  },
  rewardsEmpty: {
    en: 'No rewards available yet. Stay tuned!',
    zhHk: '暫未有獎賞，請密切留意！',
  },
  rewardsHeader: {
    en: ({ points }) => `🎁 You have ${points} points! Choose a reward:`,
    zhHk: ({ points }) => `🎁 您有 ${points} 積分！請選擇獎賞：`,
  },
  cantAfford: {
    en: ({ points, name, cost }) =>
      `You have ${points} points. Keep earning to unlock rewards! Next reward: ${name} (${cost} pts)`,
    zhHk: ({ points, name, cost }) =>
      `您有 ${points} 積分。繼續賺取就可以解鎖獎賞！下一個獎賞：${name}（${cost} 積分）`,
  },
  receiptAck: {
    en: 'Got your receipt! Scanning now... this takes about 10 seconds.',
    zhHk: '已收到您的收據！正在掃描中…約需 10 秒。',
  },
  receiptImageMissing: {
    en: 'Sorry, I could not retrieve that image. Please try again.',
    zhHk: '抱歉，無法取得該相片，請再試一次。',
  },
  buttonPoints: { en: 'Check Points', zhHk: '查詢積分' },
  buttonRewards: { en: 'View Rewards', zhHk: '查看獎賞' },
  buttonHelp: { en: 'Help', zhHk: '幫助' },
  rewardButton: {
    en: ({ name, cost }) => `${name} (${cost}pts)`,
    zhHk: ({ name, cost }) => `${name} (${cost} 積分)`,
  },
  campaignUnavailable: {
    en: "Sorry, this promotion isn't available right now.",
    zhHk: '抱歉，此優惠目前未能使用。',
  },
  claimReady: {
    en: ({ code }) =>
      `Here's your coupon! Show this QR code to redeem. Code: ${code}`,
    zhHk: ({ code }) => `這是您的優惠券！出示此 QR 碼即可兌換。代碼：${code}`,
  },
  // INBOX-001 O4: the one acknowledgement when the diner starts a handover (owner-approved copy, 2026-12-09).
  handoverAck: {
    en: "We've passed you to our team; they'll reply here.",
    zhHk: '已轉交我們的同事，他們會盡快在此回覆你。',
  },
}

// Overload: keys with no vars don't require the vars argument.
export function getSystemReply<K extends ReplyKey>(
  key: K,
  language: Language,
  ...vars: ReplyVarsMap[K] extends void ? [] : [ReplyVarsMap[K]]
): string
export function getSystemReply(
  key: ReplyKey,
  language: Language,
  vars?: unknown
): string {
  const entry = REPLIES[key]
  const template = language.equals(Language.EN) ? entry.en : entry.zhHk
  return typeof template === 'function'
    ? (template as (v: unknown) => string)(vars)
    : template
}
