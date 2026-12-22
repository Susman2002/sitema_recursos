import { parseIsoDateUtc } from '../../shared/dates.js';

export interface EntitlementRangeLike {
  minYears: number;
  maxYears: number | null;
  annualDays: string;
}

export function completedYears(recognizedDate: string, asOfDate: string): number {
  const recognized = parseIsoDateUtc(recognizedDate, 'recognizedSeniorityDate');
  const asOf = parseIsoDateUtc(asOfDate, 'asOfDate');
  let years = asOf.getUTCFullYear() - recognized.getUTCFullYear();
  const beforeAnniversary =
    asOf.getUTCMonth() < recognized.getUTCMonth() ||
    (asOf.getUTCMonth() === recognized.getUTCMonth() &&
      asOf.getUTCDate() < recognized.getUTCDate());
  if (beforeAnniversary) {
    years -= 1;
  }
  return Math.max(0, years);
}

export function findEntitlementRange<T extends EntitlementRangeLike>(
  ranges: readonly T[],
  completed: number,
): T | null {
  const sorted = [...ranges].sort((a, b) => a.minYears - b.minYears);
  for (const range of sorted) {
    if (completed >= range.minYears && (range.maxYears === null || completed < range.maxYears)) {
      return range;
    }
  }
  return null;
}
