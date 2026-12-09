// EATS-004 spec AC-6, threat R5: a member's stamp progress for the till, in the member object's
// `extra_information` shape of the Eats365 API (docs.eats365pos.net/yaml/api.yaml, API 20250410:
// at most 5 items of { title: { default, tc?, sc?, en? }, value: string }). Only the campaign
// name and the counts, nothing else about the member.

export interface Eats365ExtraInformation {
  title: { default: string; tc?: string | null; sc?: string | null; en?: string | null }
  value: string
}

export interface StampProgress {
  campaignName: string
  stampsCount: number
  stampsRequired: number
}

const TITLE = { default: 'Stamps', en: 'Stamps', tc: '印花', sc: '印花' } as const

export function toStampProgressInformation(progress: StampProgress): Eats365ExtraInformation {
  return {
    title: { ...TITLE },
    value: `${progress.stampsCount}/${progress.stampsRequired} — ${progress.campaignName}`,
  }
}
