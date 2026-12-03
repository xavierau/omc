/**
 * BOOK-001 W3: composition root for booking template provisioning and status
 * reads. The settings route calls these; tests mock this module or pass fakes
 * to provisionBookingTemplates directly. BOOK-002 adds the message editor's
 * read (overview) and write (edit).
 * BOOK-021 (spec AC-2): for a restaurant DEPOSITS_ENABLED leaves off, the
 * deposit request is neither submitted to Meta nor listed in Settings →
 * Booking (statuses, overview); its stored template ids are kept.
 */
import { randomBytes } from 'crypto'
import { createWhatsAppTemplate } from '@/application/create-whatsapp-template'
import { updateWhatsAppTemplate } from '@/application/update-whatsapp-template'
import { ensureWabaId } from '@/application/ensure-waba-id'
import { appBaseUrl } from '@/infrastructure/config/app-url'
import { depositsEnabledFor } from '@/infrastructure/config/deposits-switch'
import { withoutDepositTemplate } from '@/application/payments/deposits-release'
import { findManyByIdsForRestaurant } from '@/infrastructure/supabase/repositories/whatsapp-template-repository'
import {
  getBookingConfig,
  saveBookingTemplateEdit,
  saveProvisionedBookingTemplates,
} from '@/infrastructure/supabase/repositories/booking-config-repository'
import { provisionBookingTemplates } from './provision-booking-templates'
import { bookingTemplateOverview, bookingTemplateStatuses, type BookingTemplateOverview } from './booking-template-statuses'
import { editBookingTemplate, type EditBookingTemplateInput, type EditBookingTemplateResult } from './edit-booking-template'
import type { BookingTemplateStatuses } from '@/domain/services/booking-templates'
import type { BookingConfig } from '@/domain/value-objects/booking-config'

/** 6 hex chars: a fresh, valid template-name suffix per attempt. */
const suffix = () => randomBytes(3).toString('hex')

/** BOOK-021: the deposit request is listed only for a restaurant the switch has on. */
function listed<T extends BookingTemplateStatuses | BookingTemplateOverview['slots']>(restaurantId: string, byKind: T): T {
  return depositsEnabledFor(restaurantId) ? byKind : withoutDepositTemplate(byKind)
}

export async function provisionBookingTemplatesFor(restaurantId: string): Promise<BookingTemplateStatuses> {
  const deposits = depositsEnabledFor(restaurantId)
  const statuses = await provisionBookingTemplates(restaurantId, {
    getConfig: getBookingConfig,
    findTemplates: findManyByIdsForRestaurant,
    createTemplate: createWhatsAppTemplate,
    resubmitTemplate: (id, restaurantId, components) => updateWhatsAppTemplate(id, restaurantId, { components }),
    saveProvisioned: saveProvisionedBookingTemplates,
    ensureWabaId,
    suffix,
    // BOOK-014 W4: the deposit request's /p button. BOOK-021: none while the switch is off, so it is not submitted.
    appBaseUrl: deposits ? appBaseUrl() : undefined,
  })
  return listed(restaurantId, statuses)
}

export async function bookingTemplateStatusesFor(restaurantId: string): Promise<BookingTemplateStatuses> {
  return listed(restaurantId, await bookingTemplateStatuses(restaurantId, { getConfig: getBookingConfig, findTemplates: findManyByIdsForRestaurant }))
}

/** `config` = the booking config the caller already read (one read per request). */
export async function bookingTemplateOverviewFor(restaurantId: string, config?: BookingConfig): Promise<BookingTemplateOverview> {
  const overview = await bookingTemplateOverview(restaurantId, { getConfig: getBookingConfig, findTemplates: findManyByIdsForRestaurant }, config)
  return { templates: listed(restaurantId, overview.templates), slots: listed(restaurantId, overview.slots) }
}

export function editBookingTemplateFor(input: EditBookingTemplateInput): Promise<EditBookingTemplateResult> {
  return editBookingTemplate(input, {
    getConfig: getBookingConfig,
    findTemplates: findManyByIdsForRestaurant,
    createTemplate: createWhatsAppTemplate,
    saveTemplateEdit: saveBookingTemplateEdit,
    suffix,
  })
}
