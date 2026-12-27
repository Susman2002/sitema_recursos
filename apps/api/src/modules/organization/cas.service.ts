import type { CasRecord } from '@rrhh/contracts';
import type { Pool } from 'pg';
import { queryOne } from '../../database/pool.js';
import { addDaysIso, todayIsoLocal } from '../../shared/dates.js';
import { notFound } from '../../shared/errors.js';
import {
  ENTITLEMENT_PENDING_WARNING,
  VacationRulesService,
} from '../vacation/vacation-rules.service.js';
import { anniversaryDateIso, completedYears, findEntitlementRange } from '../vacation/seniority.js';

interface CasEmployeeRow {
  id: string;
  institutional_id: string;
  first_name: string;
  last_name: string;
  recognized_seniority_date: string;
}

function formatTierLabel(minYears: number, maxYears: number | null): string {
  return maxYears === null ? `CAS ${minYears} o más` : `CAS ${minYears} a ${maxYears}`;
}

export const casInternals = {
  formatTierLabel,
};

export class CasService {
  private readonly rulesService: VacationRulesService;

  constructor(private readonly pool: Pool) {
    this.rulesService = new VacationRulesService(pool);
  }

  /**
   * Historial CAS calculado en tiempo de consulta a partir de la antigüedad
   * reconocida del funcionario y los tramos de la escala vigente a `asOfDate`.
   * No persiste registros ni admite altas manuales.
   */
  async list(employeeId: string, asOfDate?: string): Promise<CasRecord[]> {
    const employee = await queryOne<CasEmployeeRow>(
      this.pool,
      `SELECT
         id,
         institutional_id,
         first_name,
         last_name,
         to_char(recognized_seniority_date, 'YYYY-MM-DD') AS recognized_seniority_date
       FROM employees
       WHERE id = $1`,
      [employeeId],
    );
    if (!employee) {
      throw notFound('Funcionario no encontrado', 'EMPLOYEE_NOT_FOUND');
    }

    const referenceDate = asOfDate ?? todayIsoLocal();
    const versions = await this.rulesService.listEntitlementVersions();
    const applicable = [...versions]
      .filter((version) => version.effectiveFrom <= referenceDate)
      .sort(
        (a, b) =>
          b.effectiveFrom.localeCompare(a.effectiveFrom) || b.versionNumber - a.versionNumber,
      )[0];
    if (!applicable) {
      return [];
    }

    const years = completedYears(employee.recognized_seniority_date, referenceDate);
    const currentRange = findEntitlementRange(applicable.ranges, years);
    const warnings = applicable.status === 'PENDING_RRHH' ? [ENTITLEMENT_PENDING_WARNING] : [];

    return applicable.ranges
      .filter((range) => range.minYears >= 1 && range.minYears <= years)
      .sort((a, b) => b.minYears - a.minYears)
      .map((range) => ({
        id: `${applicable.id}:${range.id}`,
        employeeId: employee.id,
        institutionalId: employee.institutional_id,
        employeeName: `${employee.first_name} ${employee.last_name}`,
        recognizedSeniorityDate: employee.recognized_seniority_date,
        effectiveDate: anniversaryDateIso(employee.recognized_seniority_date, range.minYears),
        endDate:
          range.maxYears === null
            ? null
            : addDaysIso(
                anniversaryDateIso(employee.recognized_seniority_date, range.maxYears),
                -1,
              ),
        asOfDate: referenceDate,
        completedYears: years,
        minYears: range.minYears,
        maxYears: range.maxYears,
        tierLabel: formatTierLabel(range.minYears, range.maxYears),
        annualDays: range.annualDays,
        status: currentRange?.id === range.id ? 'VIGENTE' : 'FINALIZADO',
        versionId: applicable.id,
        versionNumber: applicable.versionNumber,
        ruleStatus: applicable.status,
        warnings,
      }));
  }
}
