export function isMeetingsV1Enabled(): boolean {
  const value = process.env.NEXT_PUBLIC_FEATURE_MEETINGS_V1 ?? process.env.FEATURE_MEETINGS_V1 ?? 'false'
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase())
}
