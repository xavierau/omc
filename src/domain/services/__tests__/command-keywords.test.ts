import { describe, it, expect } from 'vitest'
import { matchCommand } from '@/domain/services/command-keywords'

describe('matchCommand', () => {
  describe('POINTS synonyms', () => {
    it('matches POINTS (upper)', () => {
      expect(matchCommand('POINTS')).toBe('POINTS')
    })
    it('matches points (lower)', () => {
      expect(matchCommand('points')).toBe('POINTS')
    })
    it('matches Points (mixed case)', () => {
      expect(matchCommand('Points')).toBe('POINTS')
    })
    it('matches 積分', () => {
      expect(matchCommand('積分')).toBe('POINTS')
    })
    it('matches 查積分', () => {
      expect(matchCommand('查積分')).toBe('POINTS')
    })
    it('matches 查詢積分', () => {
      expect(matchCommand('查詢積分')).toBe('POINTS')
    })
  })

  describe('HELP synonyms', () => {
    it('matches HELP', () => {
      expect(matchCommand('HELP')).toBe('HELP')
    })
    it('matches help (lower)', () => {
      expect(matchCommand('help')).toBe('HELP')
    })
    it('matches 幫助', () => {
      expect(matchCommand('幫助')).toBe('HELP')
    })
    it('matches 說明', () => {
      expect(matchCommand('說明')).toBe('HELP')
    })
  })

  describe('STOP synonyms', () => {
    it('matches STOP', () => {
      expect(matchCommand('STOP')).toBe('STOP')
    })
    it('matches 退訂', () => {
      expect(matchCommand('退訂')).toBe('STOP')
    })
    it('matches 停止', () => {
      expect(matchCommand('停止')).toBe('STOP')
    })
  })

  // WAQ-017 (r1 + r2): more ways to say STOP, still whole-message exact match.
  describe('STOP opt-out synonyms (WAQ-017)', () => {
    const english = [
      'UNSUBSCRIBE', 'UNSUB', 'OPT OUT', 'OPTOUT', 'OPT-OUT', 'STOP PROMO', 'STOP PROMOS',
      'STOP PROMOTIONS', 'STOP ALL',
      // r2
      'REMOVE ME', 'DELETE ME', 'UNSUBSCRIBE ME', 'STOP SENDING', 'STOP MESSAGING', 'STOP MESSAGES',
      'STOP ADS', 'NO ADS', 'NO PROMO', 'NO PROMOS', 'NO MORE ADS', 'NO MORE MESSAGES', 'DONT SEND',
      "DON'T SEND", 'OPT ME OUT', 'TAKE ME OFF', 'UNSUBSCRIBE PLEASE', 'PLEASE UNSUBSCRIBE',
    ]
    const chinese = [
      '取消訂閱', '取消订阅', '取消接收', '停止接收', '停止推廣', '唔要推廣', '不要推廣', '拒收', '退订',
      // r2
      '唔好再send', '唔好再send俾我', '唔好再發', '唔好再傳', '唔使再send', '唔要再send', '唔想再收',
      '唔想收廣告', '唔要廣告', '停止發送', '取消推廣', '退出名單', '移除我', '刪除我', '唔好再搵我', '不要再發',
      '不想再收', '取消訂閱推廣', '停止推送',
    ]

    it.each(english)('%s → STOP', (text) => {
      expect(matchCommand(text)).toBe('STOP')
    })
    it.each(english)('%s in lower case with extra spaces → STOP', (text) => {
      expect(matchCommand(`  ${text.toLowerCase().replace(/ /g, '   ')} `)).toBe('STOP')
    })
    it.each(chinese)('%s → STOP', (text) => {
      expect(matchCommand(text)).toBe('STOP')
    })
    it.each(chinese)('%s with surrounding spaces → STOP', (text) => {
      expect(matchCommand(`  ${text}\n`)).toBe('STOP')
    })

    it('取消 alone is still NO', () => {
      expect(matchCommand('取消')).toBe('NO')
    })
    // Review F4: ordinary conversational replies; the model's Route 1/2 decides them.
    it.each(['NO MORE', 'no more', '退出', '唔想收'])('%s is no longer STOP', (text) => {
      expect(matchCommand(text)).not.toBe('STOP')
    })
    it.each(['退出名單', '唔想再收', '唔想收廣告'])('%s (longer form) is still STOP', (text) => {
      expect(matchCommand(text)).toBe('STOP')
    })
    // Review F7: phone keyboards type curly apostrophes; mixed-script text folds its ASCII case.
    it.each([
      'Don\u2019t send', 'don\u2019t send', 'DON\u2018T SEND', 'Don\'t Send',
      '唔好再Send', '唔好再SEND', '唔好再send', '唔好再SEND俾我', '唔使再Send', '唔要再SEND',
    ])('%s → STOP', (text) => {
      expect(matchCommand(text)).toBe('STOP')
    })
    it.each(['REMOVE', 'DELETE', '唔要', 'NO'])('bare %s is not STOP', (text) => {
      expect(matchCommand(text)).not.toBe('STOP')
    })
    it.each([
      'cancel my booking', '取消訂位', 'STOP BY', 'stop by tomorrow', 'unsubscribe me from nothing',
      'remove me from the waiting list', '我想退會',
    ])('%s is not STOP (whole-message match only)', (text) => {
      expect(matchCommand(text)).not.toBe('STOP')
    })
  })

  // WAQ-015: START turns marketing back on after STOP.
  describe('START synonyms (WAQ-015)', () => {
    it('matches START', () => {
      expect(matchCommand('START')).toBe('START')
    })
    it('matches start (lower)', () => {
      expect(matchCommand('start')).toBe('START')
    })
    it('matches " START " (trimmed)', () => {
      expect(matchCommand(' START ')).toBe('START')
    })
    it('matches 訂閱', () => {
      expect(matchCommand('訂閱')).toBe('START')
    })
    it('matches 重新訂閱', () => {
      expect(matchCommand('重新訂閱')).toBe('START')
    })
    it('does not match "START NOW" (exact match only)', () => {
      expect(matchCommand('START NOW')).toBeNull()
    })
    it('does not match 訂閱我 (exact match only)', () => {
      expect(matchCommand('訂閱我')).toBeNull()
    })
  })

  describe('YES synonyms', () => {
    it('matches YES', () => {
      expect(matchCommand('YES')).toBe('YES')
    })
    it('matches Y', () => {
      expect(matchCommand('Y')).toBe('YES')
    })
    it('matches y (lower)', () => {
      expect(matchCommand('y')).toBe('YES')
    })
    it('matches 是', () => {
      expect(matchCommand('是')).toBe('YES')
    })
    it('matches 確認', () => {
      expect(matchCommand('確認')).toBe('YES')
    })
    it('matches 確定', () => {
      expect(matchCommand('確定')).toBe('YES')
    })
  })

  describe('NO synonyms', () => {
    it('matches NO', () => {
      expect(matchCommand('NO')).toBe('NO')
    })
    it('matches N', () => {
      expect(matchCommand('N')).toBe('NO')
    })
    it('matches 否', () => {
      expect(matchCommand('否')).toBe('NO')
    })
    it('matches 取消', () => {
      expect(matchCommand('取消')).toBe('NO')
    })
  })

  describe('REWARDS synonyms', () => {
    it('matches REWARDS', () => {
      expect(matchCommand('REWARDS')).toBe('REWARDS')
    })
    it('matches REWARD (singular, regression: pre-ONBOARD-007 behavior)', () => {
      expect(matchCommand('REWARD')).toBe('REWARDS')
    })
    it('matches 獎賞', () => {
      expect(matchCommand('獎賞')).toBe('REWARDS')
    })
    it('matches 兌換項目 (disambiguates from 兌換 REDEEM)', () => {
      expect(matchCommand('兌換項目')).toBe('REWARDS')
    })
  })

  describe('REDEEM synonyms', () => {
    it('matches REDEEM', () => {
      expect(matchCommand('REDEEM')).toBe('REDEEM')
    })
    it('matches 兌換 (bare → REDEEM)', () => {
      expect(matchCommand('兌換')).toBe('REDEEM')
    })
  })

  describe('MY_CARD synonyms', () => {
    it('matches CARD', () => {
      expect(matchCommand('CARD')).toBe('MY_CARD')
    })
    it('matches card (lower, case-folded)', () => {
      expect(matchCommand('card')).toBe('MY_CARD')
    })
    it('matches QR', () => {
      expect(matchCommand('QR')).toBe('MY_CARD')
    })
    it('matches qr (lower, case-folded)', () => {
      expect(matchCommand('qr')).toBe('MY_CARD')
    })
    it('matches 我的會員碼', () => {
      expect(matchCommand('我的會員碼')).toBe('MY_CARD')
    })
    it('matches 會員碼', () => {
      expect(matchCommand('會員碼')).toBe('MY_CARD')
    })
    it('matches 我嘅會員碼', () => {
      expect(matchCommand('我嘅會員碼')).toBe('MY_CARD')
    })
    it('matches 我張卡', () => {
      expect(matchCommand('我張卡')).toBe('MY_CARD')
    })
    it('matches 會員卡', () => {
      expect(matchCommand('會員卡')).toBe('MY_CARD')
    })
    it('does NOT match a near-miss like 會員 (must be exact)', () => {
      expect(matchCommand('會員')).toBeNull()
    })
  })

  describe('CONTACT synonyms (REPLY-001)', () => {
    it('matches CONTACT (upper)', () => {
      expect(matchCommand('CONTACT')).toBe('CONTACT')
    })
    it('matches contact (lower, case-folded)', () => {
      expect(matchCommand('contact')).toBe('CONTACT')
    })
    it('matches 客服', () => {
      expect(matchCommand('客服')).toBe('CONTACT')
    })
    it('matches 聯絡', () => {
      expect(matchCommand('聯絡')).toBe('CONTACT')
    })
    it('matches 聯絡我們', () => {
      expect(matchCommand('聯絡我們')).toBe('CONTACT')
    })
    it('matches 聯繫', () => {
      expect(matchCommand('聯繫')).toBe('CONTACT')
    })
    it('does NOT match a non-synonym like 聯 (must be exact)', () => {
      expect(matchCommand('聯')).not.toBe('CONTACT')
    })
    it('does NOT match unrelated English', () => {
      expect(matchCommand('reach out')).not.toBe('CONTACT')
    })
  })

  describe('whitespace normalization', () => {
    it('trims leading/trailing whitespace', () => {
      expect(matchCommand('  POINTS  ')).toBe('POINTS')
    })
    it('trims and matches CJK after trim', () => {
      expect(matchCommand('  積分  ')).toBe('POINTS')
    })
    it('collapses internal whitespace for ASCII (but still must match exactly)', () => {
      // "POINTS " or "  POINTS" → POINTS. "POINT S" would collapse to "POINT S" which is NOT in list.
      expect(matchCommand('POINTS\t')).toBe('POINTS')
    })
  })

  describe('boundaries — no partial match', () => {
    it('POINT (singular) returns null', () => {
      expect(matchCommand('POINT')).toBeNull()
    })
    it('POINTS! with punctuation returns null', () => {
      expect(matchCommand('POINTS!')).toBeNull()
    })
    it('XPOINTS returns null', () => {
      expect(matchCommand('XPOINTS')).toBeNull()
    })
    it('POINTSX returns null', () => {
      expect(matchCommand('POINTSX')).toBeNull()
    })
    it('mixed HELP幫助 returns null (not ASCII-only, CJK kept as-is and not in list)', () => {
      expect(matchCommand('HELP幫助')).toBeNull()
    })
  })

  describe('BOOK (BOOK-001 AC-5)', () => {
    it.each(['BOOK', 'book', 'Booking', '  booking  ', '訂位', '訂枱'])('%s → BOOK', (text) => {
      expect(matchCommand(text)).toBe('BOOK')
    })
    it.each(['BOOK NOW', '我想訂位', '訂位 4位', 'BOOKS'])('%s is not exact → null', (text) => {
      expect(matchCommand(text)).toBeNull()
    })
  })

  describe('empty / nullish input', () => {
    it('empty string returns null', () => {
      expect(matchCommand('')).toBeNull()
    })
    it('whitespace-only returns null', () => {
      expect(matchCommand('   ')).toBeNull()
    })
    it('null returns null', () => {
      expect(matchCommand(null)).toBeNull()
    })
    it('undefined returns null', () => {
      expect(matchCommand(undefined)).toBeNull()
    })
  })

  describe('unknown commands', () => {
    it('random English returns null', () => {
      expect(matchCommand('hello world')).toBeNull()
    })
    it('random CJK returns null', () => {
      expect(matchCommand('你好')).toBeNull()
    })
  })

  describe('CJK preservation (no uppercasing on CJK strings)', () => {
    it('CJK string is not uppercased (would break lookup)', () => {
      // Regression guard: if we accidentally called toUpperCase() on CJK,
      // the result would still equal the original (CJK has no case),
      // so this also asserts that matching does not rely on case conversion
      // for the CJK branch.
      expect(matchCommand('積分')).toBe('POINTS')
      expect(matchCommand('獎賞')).toBe('REWARDS')
    })
  })
})
