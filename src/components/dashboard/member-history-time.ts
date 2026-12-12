/** MEM-005: history times are shown in Hong Kong time, whatever the browser's zone. */
export const HISTORY_TIME_ZONE = 'Asia/Hong_Kong'

export function formatHistoryTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: HISTORY_TIME_ZONE,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso))
}
