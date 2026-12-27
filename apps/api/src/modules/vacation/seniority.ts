import { formatDateUtc, parseIsoDateUtc } from '../../shared/dates.js';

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

/**
 * Fecha en la que se cumple el aniversario `years` según la misma semántica de
 * `completedYears`: si la fecha reconocida es 29 de febrero, en años no bisiestos
 * el aniversario se alcanza el 1 de marzo.
 */
export function anniversaryDateIso(recognizedDate: string, years: number): string {
  const recognized = parseIsoDateUtc(recognizedDate, 'recognizedSeniorityDate');
  const target = new Date(
    Date.UTC(
      recognized.getUTCFullYear() + years,
      recognized.getUTCMonth(),
      recognized.getUTCDate(),
    ),
  );
  return formatDateUtc(target);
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
