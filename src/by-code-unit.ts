/**
 * UTF-16 code-unit order: the order a bare `.sort()` gives, spelled out. `localeCompare` depends on
 * the machine's language data and reorders names that differ by case or punctuation (`zz-a` against
 * `zz_a`, `Z` against `a`).
 */
export function byCodeUnit(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
