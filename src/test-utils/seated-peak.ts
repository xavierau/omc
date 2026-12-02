/**
 * BOOK-019 (migration 099), for the fakes: the most guests seated at any minute of
 * [time, time + d), capped at 24:00, by a plain minute scan, written independently of
 * the domain's `slotLoad` so the fakes mirror the SQL, not the code under test.
 */
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

export function seatedPeak(rows: ReadonlyArray<{ bookingTime: string; partySize: number }>, time: string, d: number): number {
  let peak = 0
  for (let m = minutesOf(time); m < Math.min(minutesOf(time) + d, 24 * 60); m++) {
    const seated = rows.filter((r) => minutesOf(r.bookingTime) <= m && m < minutesOf(r.bookingTime) + d).reduce((n, r) => n + r.partySize, 0)
    peak = Math.max(peak, seated)
  }
  return peak
}
