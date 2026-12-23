import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { VacationLedgerMovementType } from '@rrhh/contracts';
import { formatScaled, parseDecimal } from '../src/shared/decimal.js';
import {
  A_CUENTA_ANNUAL_LIMIT_SCALED,
  BALANCE_AMOUNT_SCALE,
  aCuentaAvailableScaled,
  computeVacationBalance,
  type BalanceMovementLike,
} from '../src/modules/balances/vacation-balance-calculator.js';
import {
  assertEffectiveDateInYear,
  currentLocalYear,
  parsePositiveDays,
  parseSignedDays,
  resolveYearOrDefault,
} from '../src/modules/balances/vacation-balances.service.js';

function scaled(value: string): bigint {
  return parseDecimal(value, 'days', BALANCE_AMOUNT_SCALE, { allowNegative: true });
}

function movement(
  movementType: VacationLedgerMovementType,
  days: string,
  effectiveDate = '2026-01-01',
): BalanceMovementLike {
  return { movementType, amountScaled: scaled(days), effectiveDate };
}

function fmt(value: bigint): string {
  return formatScaled(value, BALANCE_AMOUNT_SCALE);
}

test('Etapa 4: reconstrucción determinista desde movimientos del libro', () => {
  const movements: BalanceMovementLike[] = [
    movement('SALDO_INICIAL', '9.5'),
    movement('ARRASTRE_INICIAL', '5.5'),
    movement('DEVENGAMIENTO', '1.25', '2026-03-31'),
    movement('DEVENGAMIENTO', '2.5', '2026-12-31'),
  ];

  const beforeAccrual = computeVacationBalance(movements, '2026-03-30');
  assert.equal(fmt(beforeAccrual.recognizedScaled), '15');
  assert.equal(fmt(beforeAccrual.futureAccrualScaled), '3.75');
  assert.equal(fmt(beforeAccrual.availableScaled), '15');

  const atAccrual = computeVacationBalance(movements, '2026-03-31');
  assert.equal(fmt(atAccrual.recognizedScaled), '16.25');
  assert.equal(fmt(atAccrual.futureAccrualScaled), '2.5');
  assert.equal(fmt(atAccrual.availableScaled), '16.25');

  const atYearEnd = computeVacationBalance(movements, '2026-12-31');
  const repeated = computeVacationBalance(movements, '2026-12-31');
  assert.deepEqual(atYearEnd, repeated);
  assert.equal(fmt(atYearEnd.recognizedScaled), '18.75');
  assert.equal(fmt(atYearEnd.futureAccrualScaled), '0');
});

test('Etapa 4: reserva, liberación y consolidación sin doble descuento', () => {
  const base = [movement('SALDO_INICIAL', '15')];

  const reserved = computeVacationBalance(
    [...base, movement('RESERVA', '-4.5')],
    '2026-01-01',
  );
  assert.equal(fmt(reserved.recognizedScaled), '15');
  assert.equal(fmt(reserved.reservedScaled), '4.5');
  assert.equal(fmt(reserved.consumedScaled), '0');
  assert.equal(fmt(reserved.availableScaled), '10.5');

  const released = computeVacationBalance(
    [
      ...base,
      movement('RESERVA', '-4.5'),
      movement('LIBERACION_RESERVA', '4.5', '2026-01-02'),
    ],
    '2026-01-02',
  );
  assert.equal(fmt(released.reservedScaled), '0');
  assert.equal(fmt(released.consumedScaled), '0');
  assert.equal(fmt(released.availableScaled), '15');

  const consolidated = computeVacationBalance(
    [
      ...base,
      movement('RESERVA', '-4.5'),
      movement('LIBERACION_RESERVA', '4.5', '2026-01-03'),
      movement('CONSOLIDACION', '-4.5', '2026-01-03'),
    ],
    '2026-01-03',
  );
  assert.equal(fmt(consolidated.recognizedScaled), '15');
  assert.equal(fmt(consolidated.reservedScaled), '0');
  assert.equal(fmt(consolidated.consumedScaled), '4.5');
  assert.equal(fmt(consolidated.availableScaled), '10.5');
});

test('Etapa 4: ajustes, arrastre entre gestiones y suma de reservas de distintos tipos', () => {
  const sourceYear = [
    movement('SALDO_INICIAL', '20'),
    movement('RESERVA', '-6'),
    movement('LIBERACION_RESERVA', '6', '2026-02-01'),
    movement('CONSOLIDACION', '-6', '2026-02-01'),
    movement('AJUSTE', '-1.25', '2026-05-15'),
  ];
  const source = computeVacationBalance(sourceYear, '2026-12-31');
  assert.equal(fmt(source.recognizedScaled), '18.75');
  assert.equal(fmt(source.consumedScaled), '6');
  assert.equal(fmt(source.availableScaled), '12.75');

  const targetYear = [
    movement('ARRASTRE', '12.75', '2027-01-01'),
    movement('RESERVA', '-5', '2027-01-10'),
    movement('RESERVA', '-4', '2027-01-11'),
  ];
  const target = computeVacationBalance(targetYear, '2027-01-11');
  assert.equal(fmt(target.recognizedScaled), '12.75');
  assert.equal(fmt(target.reservedScaled), '9');
  assert.equal(fmt(target.availableScaled), '3.75');
});

test('Etapa 4: límite anual de vacación a cuenta de 5 días', () => {
  assert.equal(fmt(A_CUENTA_ANNUAL_LIMIT_SCALED), '5');
  assert.equal(fmt(aCuentaAvailableScaled(scaled('0'))), '5');
  assert.equal(fmt(aCuentaAvailableScaled(scaled('1.5'))), '3.5');
  assert.equal(fmt(aCuentaAvailableScaled(scaled('5'))), '0');
  assert.equal(fmt(aCuentaAvailableScaled(scaled('5.25'))), '0');
});

test('Etapa 4: validaciones decimales y de gestión', () => {
  assert.equal(fmt(parsePositiveDays('0.000001', 'days')), '0.000001');
  assert.throws(() => parsePositiveDays('0', 'days'), /mayor o igual/);
  assert.throws(() => parsePositiveDays('-1', 'days'), /no negativo/);
  assert.throws(() => parsePositiveDays('1.1234567', 'days'), /máximo 6 decimales/);

  assert.equal(parseSignedDays('-2.5', 'days'), scaled('-2.5'));
  assert.throws(() => parseSignedDays('0', 'days'), /distinto de cero/);

  assert.equal(resolveYearOrDefault(undefined), currentLocalYear());
  assert.equal(resolveYearOrDefault('2027'), 2027);
  assert.throws(() => resolveYearOrDefault(1999), /entre 2000 y 2200/);

  assert.doesNotThrow(() => assertEffectiveDateInYear('2026-01-01', 2026));
  assert.throws(
    () => assertEffectiveDateInYear('2027-01-01', 2026),
    /dentro de la gestión 2026/,
  );
});
