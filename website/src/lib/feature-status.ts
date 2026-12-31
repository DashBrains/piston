/** From done to untouched. A design page gives each of its features one. */
export const featureStatuses = [
  'built',
  'in progress',
  'designed',
  'not designed',
] as const

export type FeatureStatus = (typeof featureStatuses)[number]

export type PageStatus = FeatureStatus | 'partly designed'
