import type { PermissionCode } from '@rrhh/contracts';
import type { Db } from '../../database/pool.js';
import { queryOne } from '../../database/pool.js';
import { AppError, forbidden } from '../../shared/errors.js';

export interface VacationActor {
  userId: string;
  employeeId: string | null;
  permissions: readonly PermissionCode[];
}

export function hasPermission(actor: VacationActor, permission: PermissionCode): boolean {
  return actor.permissions.includes(permission);
}

/** RRHH/ADMIN tienen alcance global sobre saldos y solicitudes (permisos administrativos). */
export function hasGlobalVacationScope(actor: VacationActor): boolean {
  return (
    actor.permissions.includes('vacation-balances.adjust') ||
    actor.permissions.includes('vacation-balances.carryover') ||
    actor.permissions.includes('vacation-requests.consolidate')
  );
}

export async function isActiveSupervisorOf(
  db: Db,
  supervisorEmployeeId: string,
  employeeId: string,
): Promise<boolean> {
  const row = await queryOne<{ exists: boolean }>(
    db,
    `SELECT EXISTS (
       SELECT 1 FROM employee_supervisors
       WHERE supervisor_id = $1
         AND employee_id = $2
         AND valid_from <= CURRENT_DATE
         AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)
     ) AS exists`,
    [supervisorEmployeeId, employeeId],
  );
  return row?.exists === true;
}

export async function hasActiveSupervisor(db: Db, employeeId: string): Promise<boolean> {
  const row = await queryOne<{ exists: boolean }>(
    db,
    `SELECT EXISTS (
       SELECT 1 FROM employee_supervisors
       WHERE employee_id = $1
         AND valid_from <= CURRENT_DATE
         AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)
     ) AS exists`,
    [employeeId],
  );
  return row?.exists === true;
}

/**
 * Un funcionario solo ve sus propios datos; un aprobador además ve a sus subordinados
 * vigentes; RRHH/ADMIN tienen alcance global.
 */
export async function assertCanViewEmployee(
  db: Db,
  actor: VacationActor,
  employeeId: string,
): Promise<void> {
  if (hasGlobalVacationScope(actor)) {
    return;
  }
  if (actor.employeeId && actor.employeeId === employeeId) {
    return;
  }
  if (
    actor.employeeId &&
    actor.permissions.includes('vacation-requests.approve') &&
    (await isActiveSupervisorOf(db, actor.employeeId, employeeId))
  ) {
    return;
  }
  throw forbidden('No tiene autorización para consultar datos de este funcionario');
}

export function requireOwnEmployee(actor: VacationActor): string {
  if (!actor.employeeId) {
    throw new AppError(
      403,
      'EMPLOYEE_NOT_LINKED',
      'El usuario no tiene un funcionario vinculado para operar solicitudes propias',
    );
  }
  return actor.employeeId;
}
