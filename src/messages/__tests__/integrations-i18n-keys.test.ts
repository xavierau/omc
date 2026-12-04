import { describe, it, expect } from 'vitest'
import en from '../en.json'
import zhHK from '../zh-HK.json'

// INT-001 WI-9/WI-10 — `locale-parity.test.ts` only proves en.json and
// zh-HK.json carry the SAME key set (stays green if a key is deleted from
// both). This pins every `integrations.*` string this WI's cards render
// (§8.2/§8.3 feedback states, every settings error code, nav.integrations),
// so a silently-removed or never-added key fails loudly here instead of
// surfacing as a raw `integrations.xyz` string in production.
//
// WI-10 extends this list (delivery log / activity log / paused banner /
// resume) and retires `activityComingSoon` — the placeholder copy it
// replaced with the real Activity tab content (see
// `src/app/dashboard/integrations/[id]/page.tsx`). Every WI-9 key below is
// otherwise unchanged.
const REQUIRED_KEYS = [
  'heading',
  'description',
  'loadFailed',
  'notFound',
  'backToList',
  'createNameLabel',
  'createNamePlaceholder',
  'createNameRequired',
  'createFailed',
  'emptyTitle',
  'emptyDescription',
  'tabSettings',
  'tabDeliveries',
  'tabActivity',
  'adminOnlySettings',
  'pausedBannerTitle',
  'pausedBannerStreak',
  'pausedBannerResume',
  'pausedBannerResuming',
  'pausedBannerResumeSuccess',
  'errorResumeUrlInvalid',
  'deadLetteredSinceSecretChange',
  'deliveryLogTitle',
  'deliveryLogEmpty',
  'deliveryStatusFilterLabel',
  'deliveryStatusAll',
  'deliveryStatusQueued',
  'deliveryStatusDelivering',
  'deliveryStatusRetrying',
  'deliveryStatusDelivered',
  'deliveryStatusDeadLettered',
  'deliveryStatusPaused',
  'deliveryStatusSkipped',
  'deliveryColEvent',
  'deliveryColEventId',
  'deliveryColOccurredAt',
  'deliveryColAttempts',
  'deliveryColStatus',
  'deliveryColLastHttp',
  'deliveryColNextRetry',
  'deliveryColActions',
  'deliveryRetryButton',
  'deliveryRetryPending',
  'deliveryRetried',
  'errorAlreadyRetried',
  'deliveryLoadMore',
  'deliveryLoadFailed',
  'activityLogTitle',
  'activityLogEmpty',
  'activityColSubmittedAt',
  'activityColOutcome',
  'activityColAssertedLevel',
  'activityColConsentActions',
  'activityColWelcome',
  'activityColPhone',
  'activityOutcomeCreated',
  'activityOutcomeExisting',
  'activityJobStatusQueued',
  'activityJobStatusProcessing',
  'activityJobStatusFailed',
  'assertedLevelNone',
  'assertedLevelUtility',
  'assertedLevelAll',
  'welcomeStatusNone',
  'welcomeStatusUnknown',
  'welcomeStatusQueued',
  'welcomeStatusSent',
  'welcomeStatusFailed',
  'welcomeStatusSkippedOff',
  'welcomeStatusSkippedByRequest',
  'welcomeStatusSkippedExisting',
  'welcomeStatusSkippedOptedOut',
  'welcomeStatusSkippedNoTemplate',
  'welcomeStatusSkippedConsentLevel',
  'welcomeStatusSkippedQualityPaused',
  'welcomeStatusSkippedRateCapped',
  'welcomeStatusSkippedMemberMissing',
  'activityLoadMore',
  'activityLoadFailed',
  'outboundTestViewInLog',
  'inboundCardTitle',
  'inboundCardDescription',
  'webhookUrlLabel',
  'inboundSecretLabel',
  'secretMasked',
  'secretNotSet',
  'rotateSecret',
  'rotateConfirmWarning',
  'rotateConfirmButton',
  'rotating',
  'rotateRevealNotice',
  'rotateRevealDone',
  'welcomeCardTitle',
  'welcomeCardDescription',
  'welcomeChoiceOff',
  'welcomeChoiceDefault',
  'welcomeSpecificLabel',
  'welcomeSpecificUnknown',
  'welcomeHelperOff',
  'welcomeHelperPending',
  'welcomeHelperDefault',
  'welcomeMarketingNote',
  'welcomeWarningQualityPaused',
  'welcomeErrorTemplateLink',
  'savedIndicator',
  'attestationCardTitle',
  'attestationCardDescription',
  'attestationTextLabel',
  'attestationTextPlaceholder',
  'attestationAckLabel',
  'attestationGradeStrong',
  'attestationGradeWeak',
  'outboundCardTitle',
  'outboundCardDescription',
  'outboundUrlLabel',
  'outboundUrlPlaceholder',
  'outboundEventsLabel',
  'outboundPiiAckLabel',
  'outboundEnabledLabel',
  'outboundEnablePrereqHint',
  'statusActive',
  'statusPausedAuto',
  'statusPausedManual',
  'outboundSecretLabel',
  'outboundSecretPlaceholder',
  'outboundSecretSwapWarning',
  'outboundSecretConfirmButton',
  'outboundSecretSaved',
  'outboundTestSend',
  'outboundTestSending',
  'outboundTestQueued',
  'errorGeneric',
  'errorUnknownField',
  'errorInvalidTemplateId',
  'errorInvalidAttestationText',
  'errorInvalidAttestationAck',
  'errorInvalidEvents',
  'errorInvalidEnabled',
  'errorInvalidPiiAck',
  'errorTemplateNotFound',
  'errorTemplateNotApproved',
  'errorTemplateNotOwned',
  'errorNoDefaultTemplate',
  'errorUrlNotHttps',
  'errorUrlPrivateAddress',
  'errorUrlInvalid',
  'errorUrlPort',
  'errorUrlUserinfo',
  'errorPiiAckRequired',
  'errorSecretTooShort',
  'errorTestUrlNotSaved',
  'errorTestNotEligible',
  'errorIntegrationNotFound',
  // EATS-002: the Eats365 connect panel and card (nested namespace).
  'eats365.connectButton',
  'eats365.connectTitle',
  'eats365.connectDescription',
  'eats365.connectNameLabel',
  'eats365.connectNamePlaceholder',
  'eats365.connectSubmit',
  'eats365.connecting',
  'eats365.nameRequired',
  'eats365.connectFailed',
  'eats365.revealNotice',
  'eats365.revealHelp',
  'eats365.sidLabel',
  'eats365.keyLabel',
  'eats365.hostUrlLabel',
  'eats365.copy',
  'eats365.revealDone',
  'eats365.revealCloseWarning',
  'eats365.revealCloseConfirm',
  'eats365.cardTitle',
  'eats365.cardDescription',
  'eats365.keyMasked',
  'eats365.keyNotSet',
  'eats365.keyRotatedAtLabel',
  'eats365.never',
  'eats365.statusLabel',
  'eats365.statusActive',
  'eats365.statusInactive',
  'eats365.rotateButton',
  'eats365.rotateWarning',
  'eats365.rotateConfirm',
  'eats365.rotating',
  'eats365.rotateFailed',
  'eats365.switchOff',
  'eats365.switchOn',
  'eats365.switchOffWarning',
  'eats365.switchOffConfirm',
  'eats365.switching',
  'eats365.statusFailed',
  'eats365.readOnlyNote',
] as const

function readPath(root: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((node, key) => {
    if (node && typeof node === 'object') return (node as Record<string, unknown>)[key]
    return undefined
  }, root)
}

/** Every string's dotted path, so keys inside nested namespaces are tracked too. */
function leafPaths(node: unknown, prefix = ''): string[] {
  if (!node || typeof node !== 'object') return [prefix]
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
    leafPaths(value, prefix ? `${prefix}.${key}` : key))
}

describe('integrations i18n keys (INT-001 WI-9)', () => {
  it.each([
    ['en', en],
    ['zh-HK', zhHK],
  ])('%s carries every integrations.* key as a non-empty string', (_locale, messages) => {
    const integrations = readPath(messages, 'integrations')
    const missing = REQUIRED_KEYS.filter((key) => {
      const value = readPath(integrations, key)
      return typeof value !== 'string' || value.trim().length === 0
    })
    expect(missing).toEqual([])
  })

  it.each([
    ['en', en],
    ['zh-HK', zhHK],
  ])('%s carries nav.integrations as a non-empty string', (_locale, messages) => {
    const value = readPath(messages, 'nav.integrations')
    expect(typeof value).toBe('string')
    expect((value as string).trim().length).toBeGreaterThan(0)
  })

  it('the integrations namespace has no keys beyond what this test tracks (catches an unlocalized new string)', () => {
    const enKeys = leafPaths((en as Record<string, unknown>).integrations).sort()
    expect(enKeys).toEqual([...REQUIRED_KEYS].sort())
  })
})
