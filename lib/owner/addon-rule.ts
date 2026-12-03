/** How a group's choice rule is described: which message, with which numbers. */
export type AddonRule =
  | { key: 'optionalAny' }
  | { key: 'optionalUpTo'; max: number }
  | { key: 'requiredOne' }
  | { key: 'requiredAtLeast'; min: number }
  | { key: 'requiredRange'; min: number; max: number }
  | { key: 'requiredExactly'; count: number };

export function addonRule(min: number, max: number | null): AddonRule {
  if (min <= 0) return max === null ? { key: 'optionalAny' } : { key: 'optionalUpTo', max };
  if (max === null) return { key: 'requiredAtLeast', min };
  if (min === 1 && max === 1) return { key: 'requiredOne' };
  if (min === max) return { key: 'requiredExactly', count: min };
  return { key: 'requiredRange', min, max };
}
