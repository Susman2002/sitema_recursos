import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ScheduleSegment } from '@rrhh/contracts';
import { AppError } from '../src/shared/errors.js';
import {
  decimalKey,
  formatScaled,
  parseDecimal,
  trimDecimalText,
} from '../src/shared/decimal.js';
import {
  addDaysIso,
  daysInMonth,
  enumerateDateRange,
  isWeekendIso,
  isoWeekday,
  parseIsoDateUtc,
} from '../src/shared/dates.js';
import { casInternals } from '../src/modules/organization/cas.service.js';
import { scheduleInternals } from '../src/modules/organization/schedules.service.js';
import {
  anniversaryDateIso,
  completedYears,
  findEntitlementRange,
} from '../src/modules/vacation/seniority.js';

test('Etapa 3: decimales escalados, formato y límites sin float', () => {
  assert.equal(parseDecimal('0.0835', 'tasa', 10), 835_000_000n);
  assert.equal(formatScaled(835_000_000n, 10), '0.0835');
  assert.equal(formatScaled(parseDecimal(15, 'dias', 4), 4), '15');
  assert.equal(formatScaled(-15_000n, 4), '-1.5');
  assert.equal(formatScaled(0n, 4), '0');
  assert.equal(decimalKey('15.0000'), '15');
  assert.equal(trimDecimalText('00015.5000'), '15.5');
  assert.equal(trimDecimalText('-0.0000'), '0');
  assert.equal(trimDecimalText(null), '0');

  assert.throws(
    () => parseDecimal('-0.1', 'saldo', 4),
    (error: unknown) =>
      error instanceof AppError && error.status === 400 && error.message.includes('no negativo'),
  );
  assert.throws(
    () => parseDecimal('0.123456', 'saldo', 4),
    (error: unknown) =>
      error instanceof AppError && error.message.includes('como máximo 4 decimales'),
  );
  assert.throws(
    () => parseDecimal('12', 'saldo', 4, { max: '10.5' }),
    (error: unknown) => error instanceof AppError && error.message.includes('menor o igual'),
  );
});

test('Etapa 3: fechas ISO, año bisiesto, días laborables y rangos', () => {
  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(daysInMonth(2027, 2), 28);
  assert.equal(parseIsoDateUtc('2028-02-29').toISOString().slice(0, 10), '2028-02-29');
  assert.throws(
    () => parseIsoDateUtc('2027-02-29'),
    (error: unknown) => error instanceof AppError && error.status === 400,
  );

  assert.deepEqual(enumerateDateRange('2028-02-28', '2028-03-01'), [
    '2028-02-28',
    '2028-02-29',
    '2028-03-01',
  ]);
  assert.equal(isoWeekday('2028-02-29'), 2);
  assert.equal(isWeekendIso('2028-02-29'), false);
  assert.equal(isWeekendIso('2026-12-26'), true);
  assert.equal(isWeekendIso('2026-12-27'), true);
  assert.equal(addDaysIso('2028-02-28', 1), '2028-02-29');
  assert.equal(addDaysIso('2027-12-31', 1), '2028-01-01');

  assert.throws(
    () => enumerateDateRange('2028-03-02', '2028-03-01'),
    (error: unknown) => error instanceof AppError && error.code === 'INVALID_DATE_RANGE',
  );
  assert.throws(
    () => enumerateDateRange('2028-01-01', '2029-01-02', 366),
    (error: unknown) => error instanceof AppError && error.code === 'DATE_RANGE_TOO_LONG',
  );
});

test('Etapa 3: fronteras exactas de antigüedad 1, 2 y 5 años y tramos', () => {
  assert.equal(completedYears('2024-05-10', '2025-05-09'), 0);
  assert.equal(completedYears('2024-05-10', '2025-05-10'), 1);
  assert.equal(completedYears('2024-05-10', '2026-05-09'), 1);
  assert.equal(completedYears('2024-05-10', '2026-05-10'), 2);
  assert.equal(completedYears('2024-05-10', '2029-05-09'), 4);
  assert.equal(completedYears('2024-05-10', '2029-05-10'), 5);
  assert.equal(completedYears('2010-01-01', '2026-12-31'), 16);
  // Nacido un 29 de febrero: el aniversario se alcanza el 1 de marzo en años no bisiestos.
  assert.equal(completedYears('2024-02-29', '2025-02-28'), 0);
  assert.equal(completedYears('2024-02-29', '2025-03-01'), 1);
  assert.equal(anniversaryDateIso('2024-02-29', 1), '2025-03-01');
  assert.equal(anniversaryDateIso('2024-02-29', 4), '2028-02-29');

  // Ejemplo funcional: antigüedad 10/10/2025 al 27/12/2026 => 1 año cumplido (CAS 1 a 2).
  assert.equal(completedYears('2025-10-10', '2026-12-27'), 1);
  assert.equal(completedYears('2025-10-10', '2027-10-09'), 1);
  assert.equal(completedYears('2025-10-10', '2027-10-10'), 2);

  const baseRanges = [
    { minYears: 1, maxYears: 2, annualDays: '15' },
    { minYears: 2, maxYears: 5, annualDays: '20' },
    { minYears: 5, maxYears: 10, annualDays: '30' },
    { minYears: 10, maxYears: null, annualDays: '30' },
  ];
  assert.equal(findEntitlementRange(baseRanges, 0), null);
  assert.equal(findEntitlementRange(baseRanges, 1)?.annualDays, '15');
  assert.equal(findEntitlementRange(baseRanges, 2)?.annualDays, '20');
  assert.equal(findEntitlementRange(baseRanges, 4)?.annualDays, '20');
  assert.equal(findEntitlementRange(baseRanges, 5)?.annualDays, '30');
  assert.equal(findEntitlementRange(baseRanges, 10)?.annualDays, '30');
  assert.equal(findEntitlementRange(baseRanges, 25)?.annualDays, '30');
  assert.equal(
    findEntitlementRange(baseRanges, completedYears('2025-10-10', '2026-12-27'))?.annualDays,
    '15',
  );
  assert.equal(
    findEntitlementRange(baseRanges, completedYears('2025-10-10', '2027-10-10'))?.annualDays,
    '20',
  );

  assert.equal(casInternals.formatTierLabel(1, 2), 'CAS 1 a 2');
  assert.equal(casInternals.formatTierLabel(2, 5), 'CAS 2 a 5');
  assert.equal(casInternals.formatTierLabel(5, 10), 'CAS 5 a 10');
  assert.equal(casInternals.formatTierLabel(10, null), 'CAS 10 o más');
});

test('Etapa 3: cálculo de horas de horarios y medio día pendiente en docencia', () => {
  const segment = (
    id: string,
    segmentType: ScheduleSegment['segmentType'],
    startTime: string,
    endTime: string,
    durationMinutes: number,
  ): ScheduleSegment => ({
    id,
    scheduleId: 'schedule-demo',
    segmentType,
    label: segmentType,
    startTime,
    endTime,
    sortOrder: 0,
    durationMinutes,
  });

  assert.equal(scheduleInternals.parseTimeToMinutes('08:30', 'startTime'), 510);
  assert.equal(scheduleInternals.minutesToTime(510), '08:30');
  assert.throws(
    () => scheduleInternals.parseTimeToMinutes('24:00', 'startTime'),
    (error: unknown) => error instanceof AppError,
  );

  const continuo = scheduleInternals.calculateScheduleHours('CONTINUO', [
    segment('a', 'JORNADA', '08:00', '16:00', 480),
  ]);
  assert.deepEqual(continuo, {
    workMinutes: 480,
    halfDayMinutes: 240,
    halfDayEnabled: true,
    halfDayReason: null,
  });

  const lactancia = scheduleInternals.calculateScheduleHours('LACTANCIA', [
    segment('a', 'JORNADA', '09:30', '12:30', 180),
    segment('b', 'JORNADA', '14:30', '18:30', 240),
  ]);
  assert.equal(lactancia.workMinutes, 420);
  assert.equal(lactancia.halfDayMinutes, 210);

  const docencia = scheduleInternals.calculateScheduleHours('ESTUDIANTIL_DOCENCIA', [
    segment('a', 'CLASES', '08:30', '10:30', 120),
    segment('b', 'JORNADA', '10:30', '12:30', 120),
    segment('c', 'JORNADA', '14:30', '19:30', 300),
  ]);
  assert.equal(docencia.workMinutes, 420);
  assert.equal(docencia.halfDayMinutes, null);
  assert.equal(docencia.halfDayEnabled, false);
  assert.match(docencia.halfDayReason ?? '', /pendiente.*#6/i);
});
