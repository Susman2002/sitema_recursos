import type { VacationLedgerMovementType } from '@rrhh/contracts';
import { VACATION_A_CUENTA_ANNUAL_LIMIT_DAYS } from '@rrhh/contracts';
import { parseDecimal } from '../../shared/decimal.js';

/** Escala decimal de días/saldos: coincide con NUMERIC(16,6). */
export const BALANCE_AMOUNT_SCALE = 6;
/** 9999999999.999999 escalado a 6 decimales. */
export const MAX_BALANCE_AMOUNT_SCALED = 9_999_999_999_999_999n;
export const A_CUENTA_ANNUAL_LIMIT_SCALED = parseDecimal(
  VACATION_A_CUENTA_ANNUAL_LIMIT_DAYS,
  'aCuentaLimit',
  BALANCE_AMOUNT_SCALE,
);

export interface BalanceMovementLike {
  movementType: VacationLedgerMovementType;
  amountScaled: bigint;
  /** Fecha YYYY-MM-DD del movimiento (para devengamiento). */
  effectiveDate: string;
}

export interface BalanceComputation {
  /** Total reconocido: iniciales, arrastres, devengado vigente y ajustes. */
  recognizedScaled: bigint;
  /** Reservas activas (RESERVA + LIBERACION_RESERVA con signo invertido). */
  reservedScaled: bigint;
  /** Consumos consolidados (CONSOLIDACION con signo invertido). */
  consumedScaled: bigint;
  /** recognized - reserved - consumed. */
  availableScaled: bigint;
  /** Devengamiento registrado cuya fecha efectiva aún es posterior a asOfDate; no se suma. */
  futureAccrualScaled: bigint;
}

/**
 * Reconstruye total reconocido, reservado, consumido y disponible a partir de los movimientos.
 * Determinista: mismos movimientos y asOfDate producen siempre el mismo resultado.
 * No proyecta devengamiento futuro: solo incluye DEVENGAMIENTO con effectiveDate <= asOfDate.
 */
export function computeVacationBalance(
  movements: readonly BalanceMovementLike[],
  asOfDate: string,
): BalanceComputation {
  let recognizedScaled = 0n;
  let reservedFlowScaled = 0n;
  let consumedFlowScaled = 0n;
  let futureAccrualScaled = 0n;

  for (const movement of movements) {
    switch (movement.movementType) {
      case 'SALDO_INICIAL':
      case 'ARRASTRE_INICIAL':
      case 'ARRASTRE':
      case 'AJUSTE':
        recognizedScaled += movement.amountScaled;
        break;
      case 'DEVENGAMIENTO':
        if (movement.effectiveDate <= asOfDate) {
          recognizedScaled += movement.amountScaled;
        } else {
          futureAccrualScaled += movement.amountScaled;
        }
        break;
      case 'RESERVA':
      case 'LIBERACION_RESERVA':
        reservedFlowScaled += movement.amountScaled;
        break;
      case 'CONSOLIDACION':
        consumedFlowScaled += movement.amountScaled;
        break;
    }
  }

  const reservedScaled = -reservedFlowScaled;
  const consumedScaled = -consumedFlowScaled;
  return {
    recognizedScaled,
    reservedScaled,
    consumedScaled,
    availableScaled: recognizedScaled - reservedScaled - consumedScaled,
    futureAccrualScaled,
  };
}

/** Días restantes del límite anual de vacación a cuenta (5 días). */
export function aCuentaAvailableScaled(usedScaled: bigint): bigint {
  const remaining = A_CUENTA_ANNUAL_LIMIT_SCALED - usedScaled;
  return remaining > 0n ? remaining : 0n;
}
