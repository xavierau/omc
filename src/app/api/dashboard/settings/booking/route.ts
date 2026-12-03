/**
 * BOOK-001 AC-1/AC-2/AC-3: read and save a restaurant's booking settings.
 *
 * PUT is admin only (`requireTenantAdmin`; owner 2026-11-12, stricter than the
 * other settings routes, R14): the external URL is sent to every diner, so
 * staff must not be able to point it at a phishing page. The restaurant id
 * comes from the session, never the body.
 *
 * W3: saving Simple booking then provisions the booking templates. The
 * settings are saved first and stay saved if provisioning fails; the response
 * carries each template's status. GET (any tenant member: the campaign form
 * needs the mode) returns the mode, the external URL, those statuses, and
 * whether this member may set a campaign booking URL (admin only, F4/R14).
 * BOOK-002: GET also returns `templateEditor` — per kind × language the live
 * status, the pending/rejected edit with Meta's reason, the custom and default
 * text and the allowed placeholders — and whether this member may edit it.
 * F1: the save writes only the form's fields onto the stored config (a
 * compare-and-swap, C2), and GET reads booking_config once (C10).
 * BOOK-009: PUT accepts `bookingHours` (admin only, validated per path, R1);
 * GET returns it, without special dates already past (spec S1.4), and its
 * rules `summary` per language (null when hours are not set), the same text
 * the agents get.
 * BOOK-014 W2: PUT accepts `deposit` (the deposit rule, admin only, R53).
 * Turning it on needs the restaurant's payment account to be active: 409
 * `payment_account_not_active` otherwise (R52, AC-4). A rule already on stays
 * savable when the account later goes inactive (deposits are then paused by
 * startDeposit), so other edits and turning it off are never blocked.
 * BOOK-021 (spec AC-2; threat R79): for a restaurant DEPOSITS_ENABLED leaves
 * off, a PUT never stores deposit fields (the stored rule stays as it was and
 * returns when the switch is on again) and answers with the rule shown as off;
 * the message list has no deposit request (booking-template-deps).
 */
import { NextRequest, NextResponse } from 'next/server'
import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { isTenantAdmin, requireTenantAdmin } from '@/infrastructure/supabase/guards/require-tenant-admin'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'
import { getBookingConfig, saveBookingSettings } from '@/infrastructure/supabase/repositories/booking-config-repository'
import { parseBookingSettings, type BookingConfig } from '@/domain/value-objects/booking-config'
import {
  bookingTemplateOverviewFor,
  bookingTemplateStatusesFor,
  provisionBookingTemplatesFor,
} from '@/application/booking/booking-template-deps'
import type { BookingTemplateStatuses } from '@/domain/services/booking-templates'
import { hongKongToday } from '@/domain/services/booking-submission'
import { summarizeInWindow } from '@/domain/services/agent-booking'
import { activeSchedule, keepDateDeposits, withoutDateDeposits, withoutPastSpecialDates } from '@/domain/value-objects/booking-hours'
import { findPaymentAccountForRestaurant } from '@/infrastructure/supabase/repositories/merchant-payment-account-repository'
import { isChargeable } from '@/domain/entities/merchant-payment-account'
import { DEPOSIT_RULE_OFF } from '@/domain/value-objects/deposit-rule'
import { depositsEnabledFor } from '@/infrastructure/config/deposits-switch'

/**
 * BOOK-009: the hours as the form loads them, and their summary in both
 * languages. F1: window-filtered as agents get it (P3-5), only while the
 * schedule switch is on (P2-1; off = any time, no summary). BOOK-010: staff
 * also see the guest limits, which agents never get (spec AC-1, AC-15).
 */
function hoursView(config: BookingConfig) {
  const today = hongKongToday(new Date())
  const hours = config.bookingHours ? withoutPastSpecialDates(config.bookingHours, today) : null
  const schedule = activeSchedule(hours)
  const summary = schedule
    ? { zh_hk: summarizeInWindow(schedule, config.maxPartySize, 'zh_hk', today), en: summarizeInWindow(schedule, config.maxPartySize, 'en', today) }
    : null
  return { bookingHours: hours, summary }
}

/**
 * BOOK-021: an off restaurant's saved settings come back with the deposit rule shown as off (the stored one is kept).
 * BOOK-020: so do its special dates' own deposit rules.
 */
function shownConfig(config: BookingConfig, deposits: boolean): BookingConfig {
  if (deposits) return config
  return { ...config, deposit: DEPOSIT_RULE_OFF, bookingHours: config.bookingHours ? withoutDateDeposits(config.bookingHours) : config.bookingHours }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** BOOK-020: a special date as sent, without its own deposit field. */
function specialWithoutDeposit(s: unknown): unknown {
  if (!isObject(s)) return s
  const { deposit: _deposit, ...rest } = s
  return rest
}

/**
 * BOOK-021 (R79): an off restaurant's PUT carries no deposit fields to the parser, so the stored rule is kept.
 * BOOK-020: nor any special date's own deposit field (restored from the stored dates by `keptDateDeposits`).
 */
function withoutDepositFields(body: unknown, deposits: boolean): unknown {
  if (deposits || !isObject(body)) return body
  const rest = { ...body }
  delete rest.deposit
  const hours = rest.bookingHours
  if (isObject(hours) && Array.isArray(hours.special)) rest.bookingHours = { ...hours, special: hours.special.map(specialWithoutDeposit) }
  return rest
}

/** BOOK-020 × BOOK-021 (R79): with deposits off, each date keeps the deposit rule it had stored. */
function keptDateDeposits(config: BookingConfig, current: BookingConfig, deposits: boolean): BookingConfig {
  if (deposits || !config.bookingHours) return config
  return { ...config, bookingHours: keepDateDeposits(config.bookingHours, current.bookingHours) }
}

function authError(error: unknown) {
  return error instanceof AuthError ? NextResponse.json({ error: error.message }, { status: error.statusCode }) : null
}

export async function GET() {
  try {
    const ctx = await getTenantContext()
    const { restaurantId } = ctx
    const config = await getBookingConfig(restaurantId)
    const { templates, slots } = await bookingTemplateOverviewFor(restaurantId, config)
    const admin = isTenantAdmin(ctx)
    return NextResponse.json({
      mode: config.mode,
      externalUrl: config.externalUrl,
      templates,
      canEditBookingUrl: admin,
      templateEditor: { canEdit: admin, slots },
      // BOOK-020 × BOOK-021: an off restaurant's special dates show no deposit rule.
      ...hoursView(shownConfig(config, depositsEnabledFor(restaurantId))),
    })
  } catch (error) {
    const denied = authError(error)
    if (denied) return denied
    console.error('[BookingSettings] read failed:', (error as Error).message)
    return NextResponse.json({ error: 'Failed to load booking settings' }, { status: 500 })
  }
}

/** Never fails the save: on a crash, report what is stored. */
async function templatesAfterSave(restaurantId: string, config: BookingConfig): Promise<BookingTemplateStatuses | null> {
  try {
    if (config.mode === 'simple') return await provisionBookingTemplatesFor(restaurantId)
    return await bookingTemplateStatusesFor(restaurantId)
  } catch (error) {
    console.error('[BookingSettings] template provisioning failed:', (error as Error).message)
    return bookingTemplateStatusesFor(restaurantId).catch(() => null)
  }
}

/** BOOK-020: the special dates whose own deposit rule is on. */
const datesWithDeposit = (config: BookingConfig) => new Set((config.bookingHours?.special ?? []).filter((d) => d.deposit?.enabled).map((d) => d.date))

/** R52: a deposit rule (BOOK-020: or a special date's) is switched on only onto an account that can take charges. */
async function depositNeedsAccount(restaurantId: string, current: BookingConfig, next: BookingConfig): Promise<boolean> {
  const before = datesWithDeposit(current)
  const newDate = [...datesWithDeposit(next)].some((d) => !before.has(d))
  if (!newDate && (!next.deposit.enabled || current.deposit.enabled)) return false
  return !isChargeable(await findPaymentAccountForRestaurant(restaurantId))
}

export async function PUT(request: NextRequest) {
  try {
    const ctx = await getTenantContext()
    requireTenantAdmin(ctx)
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 })
    }
    const deposits = depositsEnabledFor(ctx.restaurantId)
    const current = await getBookingConfig(ctx.restaurantId)
    const result = parseBookingSettings(withoutDepositFields(body, deposits), current, hongKongToday(new Date()))
    if (!result.ok) return NextResponse.json({ error: 'invalid', fields: result.errors }, { status: 400 })
    const config = keptDateDeposits(result.config, current, deposits)
    if (await depositNeedsAccount(ctx.restaurantId, current, config)) {
      return NextResponse.json({ error: 'payment_account_not_active' }, { status: 409 })
    }
    await saveBookingSettings(ctx.restaurantId, config)
    const templates = await templatesAfterSave(ctx.restaurantId, config)
    return NextResponse.json({ success: true, config: shownConfig(config, deposits), templates })
  } catch (error) {
    const denied = authError(error)
    if (denied) return denied
    console.error('[BookingSettings] update failed:', (error as Error).message)
    return NextResponse.json({ error: 'Failed to update booking settings' }, { status: 500 })
  }
}
