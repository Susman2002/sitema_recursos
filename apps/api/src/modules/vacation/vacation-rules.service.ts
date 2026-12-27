import type {
  AccrualAppliedRate,
  AccrualRulesOverview,
  AccrualSimulation,
  AccrualSimulationHoliday,
  AccrualSimulationMonth,
  EntitlementEvaluation,
  VacationAccrualRate,
  VacationAccrualVersion,
  VacationEntitlementVersion,
  VacationRuleStatus,
} from '@rrhh/contracts';
import type { Pool } from 'pg';
import type { Db } from '../../database/pool.js';
import { isUniqueViolation, queryOne, withTransaction } from '../../database/pool.js';
import {
  decimalKey,
  formatScaled,
  parseDecimal,
  trimDecimalText,
} from '../../shared/decimal.js';
import {
  enumerateDateRange,
  isWeekendIso,
  todayIsoLocal,
} from '../../shared/dates.js';
import { badRequest, conflict, notFound } from '../../shared/errors.js';
import {
  isRecord,
  optionalString,
  optionalUuid,
  requireArray,
  requireObject,
  requiredDate,
  requiredString,
} from '../../shared/validation.js';
import { recordAudit } from '../audit/audit.service.js';
import { completedYears, findEntitlementRange } from './seniority.js';

interface EntitlementVersionRow {
  id: string;
  version_number: number;
  effective_from: string;
  status: VacationRuleStatus;
  source_reference: string;
  notes: string | null;
  created_at: Date;
}

interface EntitlementRangeRow {
  id: string;
  version_id: string;
  min_years: number;
  max_years: number | null;
  annual_days: string;
}

interface AccrualVersionRow {
  id: string;
  version_number: number;
  effective_from: string;
  status: 'PENDING_RRHH';
  source_reference: string;
  notes: string | null;
  created_at: Date;
}

interface AccrualRateRow {
  version_id: string;
  annual_entitlement_days: string;
  daily_rate: string;
}

interface HolidaySimRow {
  date: string;
  name: string;
  is_official: boolean;
}

export const ENTITLEMENT_PENDING_WARNING =
  'La escala de derechos está marcada como PENDING_RRHH; el respaldo institucional está pendiente (#12).';

const ACCRUAL_WARNINGS = [
  'El motor de devengamiento automático está desactivado hasta que RR. HH. apruebe fórmula, calendario, precisión y redondeo (pendiente #2).',
  'Las tasas iniciales son propuestas PENDING_RRHH y no constituyen norma definitiva.',
  '0.0835 × 240 días = 20.04 días, que no equivale exactamente a 20 días.',
];

function mapEntitlementVersion(
  row: EntitlementVersionRow,
  ranges: EntitlementRangeRow[],
): VacationEntitlementVersion {
  return {
    id: row.id,
    versionNumber: row.version_number,
    effectiveFrom: row.effective_from,
    status: row.status,
    sourceReference: row.source_reference,
    notes: row.notes,
    createdAt: row.created_at.toISOString(),
    ranges: ranges
      .filter((range) => range.version_id === row.id)
      .sort((a, b) => a.min_years - b.min_years)
      .map((range) => ({
        id: range.id,
        minYears: range.min_years,
        maxYears: range.max_years,
        annualDays: trimDecimalText(range.annual_days),
      })),
  };
}

function mapAccrualVersion(
  row: AccrualVersionRow,
  rates: AccrualRateRow[],
): VacationAccrualVersion {
  return {
    id: row.id,
    versionNumber: row.version_number,
    effectiveFrom: row.effective_from,
    status: row.status,
    sourceReference: row.source_reference,
    notes: row.notes,
    createdAt: row.created_at.toISOString(),
    rates: rates
      .filter((rate) => rate.version_id === row.id)
      .sort(
        (a, b) =>
          parseFloat(a.annual_entitlement_days) - parseFloat(b.annual_entitlement_days),
      )
      .map<VacationAccrualRate>((rate) => ({
        annualEntitlementDays: trimDecimalText(rate.annual_entitlement_days),
        dailyRate: trimDecimalText(rate.daily_rate),
      })),
  };
}

function requiredInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw badRequest(`El campo ${field} debe ser un número entero`);
  }
  return value;
}

function evaluateFromVersions(
  versions: VacationEntitlementVersion[],
  recognizedSeniorityDate: string,
  asOfDate: string,
): EntitlementEvaluation {
  const applicable = [...versions]
    .filter((version) => version.effectiveFrom <= asOfDate)
    .sort(
      (a, b) =>
        b.effectiveFrom.localeCompare(a.effectiveFrom) || b.versionNumber - a.versionNumber,
    )[0];
  const years = completedYears(recognizedSeniorityDate, asOfDate);
  if (!applicable) {
    return {
      asOfDate,
      recognizedSeniorityDate,
      completedYears: years,
      entitlementDays: null,
      versionId: null,
      versionNumber: null,
      ruleStatus: null,
      pendingReason: 'No hay una versión de escala de derechos vigente para la fecha consultada.',
      warnings: [],
    };
  }
  const warnings =
    applicable.status === 'PENDING_RRHH' ? [ENTITLEMENT_PENDING_WARNING] : [];
  if (years < 1) {
    return {
      asOfDate,
      recognizedSeniorityDate,
      completedYears: years,
      entitlementDays: null,
      versionId: applicable.id,
      versionNumber: applicable.versionNumber,
      ruleStatus: applicable.status,
      pendingReason:
        'Antigüedad menor a 1 año: derecho anual sin definir (pendiente #11); no se otorgan días.',
      warnings,
    };
  }
  const range = findEntitlementRange(applicable.ranges, years);
  if (!range) {
    return {
      asOfDate,
      recognizedSeniorityDate,
      completedYears: years,
      entitlementDays: null,
      versionId: applicable.id,
      versionNumber: applicable.versionNumber,
      ruleStatus: applicable.status,
      pendingReason: `No existe un tramo configurado para ${years} año(s) de antigüedad.`,
      warnings,
    };
  }
  return {
    asOfDate,
    recognizedSeniorityDate,
    completedYears: years,
    entitlementDays: decimalKey(range.annualDays),
    versionId: applicable.id,
    versionNumber: applicable.versionNumber,
    ruleStatus: applicable.status,
    pendingReason: null,
    warnings,
  };
}

export class VacationRulesService {
  constructor(private readonly pool: Pool) {}

  async listEntitlementVersions(): Promise<VacationEntitlementVersion[]> {
    return this.loadEntitlementVersions(this.pool);
  }

  private async loadEntitlementVersions(db: Db): Promise<VacationEntitlementVersion[]> {
    const versionsResult = await db.query<EntitlementVersionRow>(
      `SELECT id, version_number,
              to_char(effective_from, 'YYYY-MM-DD') AS effective_from,
              status, source_reference, notes, created_at
       FROM vacation_entitlement_versions
       ORDER BY effective_from DESC, version_number DESC`,
    );
    const rangesResult = await db.query<EntitlementRangeRow>(
      `SELECT id, version_id, min_years, max_years, annual_days::text AS annual_days
       FROM vacation_entitlement_ranges
       ORDER BY min_years ASC`,
    );
    return versionsResult.rows.map((row) => mapEntitlementVersion(row, rangesResult.rows));
  }

  async createEntitlementVersion(
    actorUserId: string,
    body: unknown,
  ): Promise<VacationEntitlementVersion> {
    const input = requireObject(body);
    const effectiveFrom = requiredDate(input.effectiveFrom, 'effectiveFrom');
    if (effectiveFrom < todayIsoLocal()) {
      throw badRequest(
        'La vigencia de una nueva versión no puede iniciar en una fecha pasada',
        'RULE_EFFECTIVE_DATE_IN_PAST',
      );
    }
    const sourceReference = requiredString(input.sourceReference, 'sourceReference', {
      min: 3,
      max: 300,
    });
    const notes = optionalString(input.notes, 'notes', { max: 500 }) ?? null;
    const rawRanges = requireArray(input.ranges, 'ranges');
    if (rawRanges.length < 1 || rawRanges.length > 10) {
      throw badRequest('Debe configurar entre 1 y 10 tramos de antigüedad');
    }
    const ranges = rawRanges.map((item, index) => {
      if (!isRecord(item)) {
        throw badRequest(`El tramo ${index + 1} debe ser un objeto JSON`);
      }
      const minYears = requiredInteger(item.minYears, `ranges[${index}].minYears`);
      if (minYears < 0 || minYears > 100) {
        throw badRequest(`ranges[${index}].minYears debe estar entre 0 y 100`);
      }
      let maxYears: number | null = null;
      if (item.maxYears !== undefined && item.maxYears !== null) {
        maxYears = requiredInteger(item.maxYears, `ranges[${index}].maxYears`);
        if (maxYears <= minYears || maxYears > 100) {
          throw badRequest(
            `ranges[${index}].maxYears debe ser mayor que minYears y no superar 100`,
          );
        }
      }
      const annualDaysScaled = parseDecimal(item.annualDays, `ranges[${index}].annualDays`, 4, {
        min: '0.0001',
        max: '60',
      });
      return {
        minYears,
        maxYears,
        annualDaysDb: formatScaled(annualDaysScaled, 4, false),
      };
    });

    const sorted = [...ranges].sort((a, b) => a.minYears - b.minYears);
    for (let index = 1; index < sorted.length; index += 1) {
      const previous = sorted[index - 1];
      const current = sorted[index];
      if (!previous || !current) continue;
      if (previous.maxYears === null || current.minYears < previous.maxYears) {
        throw badRequest(
          'Los tramos de antigüedad no pueden superponerse',
          'ENTITLEMENT_RANGES_OVERLAP',
        );
      }
    }

    try {
      const id = await withTransaction(this.pool, async (client) => {
        await client.query('LOCK TABLE vacation_entitlement_versions IN SHARE ROW EXCLUSIVE MODE');
        const existingDate = await queryOne<{ id: string }>(
          client,
          'SELECT id FROM vacation_entitlement_versions WHERE effective_from = $1',
          [effectiveFrom],
        );
        if (existingDate) {
          throw conflict(
            'Ya existe una versión de escala con esa fecha de vigencia',
            'ENTITLEMENT_VERSION_EXISTS',
          );
        }
        const nextVersion = await queryOne<{ next: number }>(
          client,
          'SELECT COALESCE(MAX(version_number), 0) + 1 AS next FROM vacation_entitlement_versions',
        );
        const versionNumber = nextVersion?.next ?? 1;
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO vacation_entitlement_versions (
             version_number, effective_from, status, source_reference, notes, created_by
           )
           VALUES ($1, $2, 'PENDING_RRHH', $3, $4, $5)
           RETURNING id`,
          [versionNumber, effectiveFrom, sourceReference, notes, actorUserId],
        );
        const newId = inserted.rows[0]?.id;
        if (!newId) {
          throw new Error('No se pudo crear la versión de escala');
        }
        for (const range of sorted) {
          await client.query(
            `INSERT INTO vacation_entitlement_ranges (version_id, min_years, max_years, annual_days)
             VALUES ($1, $2, $3, $4)`,
            [newId, range.minYears, range.maxYears, range.annualDaysDb],
          );
        }
        await recordAudit(client, {
          actorUserId,
          action: 'vacation_entitlement.create',
          entityType: 'vacation_entitlement_version',
          entityId: newId,
          outcome: 'SUCCESS',
          detail: { effectiveFrom, versionNumber, rangeCount: sorted.length },
        });
        return newId;
      });
      const versions = await this.listEntitlementVersions();
      const created = versions.find((version) => version.id === id);
      if (!created) {
        throw new Error('No se pudo recuperar la versión de escala creada');
      }
      return created;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict(
          'Ya existe una versión de escala con esa fecha de vigencia',
          'ENTITLEMENT_VERSION_EXISTS',
        );
      }
      throw error;
    }
  }

  async evaluateEntitlement(body: unknown): Promise<EntitlementEvaluation> {
    const input = requireObject(body);
    const asOfDate =
      input.asOfDate !== undefined && input.asOfDate !== null
        ? requiredDate(input.asOfDate, 'asOfDate')
        : todayIsoLocal();
    let recognizedSeniorityDate: string;
    const employeeId = optionalUuid(input.employeeId, 'employeeId');
    if (employeeId) {
      const employee = await queryOne<{ recognized_seniority_date: string }>(
        this.pool,
        `SELECT to_char(recognized_seniority_date, 'YYYY-MM-DD') AS recognized_seniority_date
         FROM employees WHERE id = $1`,
        [employeeId],
      );
      if (!employee) {
        throw notFound('Funcionario no encontrado', 'EMPLOYEE_NOT_FOUND');
      }
      recognizedSeniorityDate = employee.recognized_seniority_date;
    } else {
      recognizedSeniorityDate = requiredDate(
        input.recognizedSeniorityDate,
        'recognizedSeniorityDate',
      );
    }
    const versions = await this.listEntitlementVersions();
    return evaluateFromVersions(versions, recognizedSeniorityDate, asOfDate);
  }

  async getAccrualOverview(): Promise<AccrualRulesOverview> {
    return {
      engineEnabled: false,
      enginePendingReason:
        'Motor desactivado: la fórmula, tope anual, precisión y redondeo están pendientes de confirmación (#2).',
      precisionNote:
        'Los valores se almacenan con NUMERIC. El simulador opera con enteros escalados hasta 10 decimales y no aplica redondeo definitivo.',
      warnings: ACCRUAL_WARNINGS,
      versions: await this.loadAccrualVersions(this.pool),
    };
  }

  async listAccrualVersions(): Promise<VacationAccrualVersion[]> {
    return this.loadAccrualVersions(this.pool);
  }

  private async loadAccrualVersions(db: Db): Promise<VacationAccrualVersion[]> {
    const versionsResult = await db.query<AccrualVersionRow>(
      `SELECT id, version_number,
              to_char(effective_from, 'YYYY-MM-DD') AS effective_from,
              status, source_reference, notes, created_at
       FROM vacation_accrual_versions
       ORDER BY effective_from DESC, version_number DESC`,
    );
    const ratesResult = await db.query<AccrualRateRow>(
      `SELECT version_id, annual_entitlement_days::text AS annual_entitlement_days,
              daily_rate::text AS daily_rate
       FROM vacation_accrual_rates`,
    );
    return versionsResult.rows.map((row) => mapAccrualVersion(row, ratesResult.rows));
  }

  async createAccrualVersion(
    actorUserId: string,
    body: unknown,
  ): Promise<VacationAccrualVersion> {
    const input = requireObject(body);
    const effectiveFrom = requiredDate(input.effectiveFrom, 'effectiveFrom');
    if (effectiveFrom < todayIsoLocal()) {
      throw badRequest(
        'La vigencia de una nueva versión no puede iniciar en una fecha pasada',
        'RULE_EFFECTIVE_DATE_IN_PAST',
      );
    }
    const sourceReference = requiredString(input.sourceReference, 'sourceReference', {
      min: 3,
      max: 300,
    });
    const notes = optionalString(input.notes, 'notes', { max: 500 }) ?? null;
    const rawRates = requireArray(input.rates, 'rates');
    if (rawRates.length < 1 || rawRates.length > 10) {
      throw badRequest('Debe configurar entre 1 y 10 tasas diarias');
    }
    const rates = rawRates.map((item, index) => {
      if (!isRecord(item)) {
        throw badRequest(`La tasa ${index + 1} debe ser un objeto JSON`);
      }
      const tierScaled = parseDecimal(
        item.annualEntitlementDays,
        `rates[${index}].annualEntitlementDays`,
        2,
        { min: '0.01', max: '60' },
      );
      const rateScaled = parseDecimal(item.dailyRate, `rates[${index}].dailyRate`, 10, {
        min: '0.0000000001',
        max: '0.9999999999',
      });
      return {
        tierScaled,
        rateScaled,
        tierDb: formatScaled(tierScaled, 2, false),
        rateDb: formatScaled(rateScaled, 10, false),
      };
    });
    const seen = new Set<bigint>();
    for (const rate of rates) {
      if (seen.has(rate.tierScaled)) {
        throw badRequest(
          'No pueden existir dos tasas para el mismo derecho anual',
          'ACCRUAL_RATES_DUPLICATED',
        );
      }
      seen.add(rate.tierScaled);
    }

    try {
      const id = await withTransaction(this.pool, async (client) => {
        await client.query('LOCK TABLE vacation_accrual_versions IN SHARE ROW EXCLUSIVE MODE');
        const existingDate = await queryOne<{ id: string }>(
          client,
          'SELECT id FROM vacation_accrual_versions WHERE effective_from = $1',
          [effectiveFrom],
        );
        if (existingDate) {
          throw conflict(
            'Ya existe una versión de tasas con esa fecha de vigencia',
            'ACCRUAL_VERSION_EXISTS',
          );
        }
        const nextVersion = await queryOne<{ next: number }>(
          client,
          'SELECT COALESCE(MAX(version_number), 0) + 1 AS next FROM vacation_accrual_versions',
        );
        const versionNumber = nextVersion?.next ?? 1;
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO vacation_accrual_versions (
             version_number, effective_from, status, source_reference, notes, created_by
           )
           VALUES ($1, $2, 'PENDING_RRHH', $3, $4, $5)
           RETURNING id`,
          [versionNumber, effectiveFrom, sourceReference, notes, actorUserId],
        );
        const newId = inserted.rows[0]?.id;
        if (!newId) {
          throw new Error('No se pudo crear la versión de tasas');
        }
        for (const rate of rates) {
          await client.query(
            `INSERT INTO vacation_accrual_rates (version_id, annual_entitlement_days, daily_rate)
             VALUES ($1, $2, $3)`,
            [newId, rate.tierDb, rate.rateDb],
          );
        }
        await recordAudit(client, {
          actorUserId,
          action: 'vacation_accrual.create',
          entityType: 'vacation_accrual_version',
          entityId: newId,
          outcome: 'SUCCESS',
          detail: { effectiveFrom, versionNumber, rateCount: rates.length },
        });
        return newId;
      });
      const versions = await this.listAccrualVersions();
      const created = versions.find((version) => version.id === id);
      if (!created) {
        throw new Error('No se pudo recuperar la versión de tasas creada');
      }
      return created;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict(
          'Ya existe una versión de tasas con esa fecha de vigencia',
          'ACCRUAL_VERSION_EXISTS',
        );
      }
      throw error;
    }
  }

  async simulateAccrual(body: unknown): Promise<AccrualSimulation> {
    const input = requireObject(body);
    const recognizedSeniorityDate = requiredDate(
      input.recognizedSeniorityDate,
      'recognizedSeniorityDate',
    );
    const fromDate = requiredDate(input.fromDate, 'fromDate');
    const toDate = requiredDate(input.toDate, 'toDate');
    if (toDate < fromDate) {
      throw badRequest('La fecha final no puede ser anterior a la fecha inicial', 'INVALID_DATE_RANGE');
    }
    const dates = enumerateDateRange(fromDate, toDate, 731);
    const fixedVersionId = optionalUuid(input.versionId, 'versionId') ?? null;

    const [entitlementVersions, accrualVersions, holidaysResult] = await Promise.all([
      this.loadEntitlementVersions(this.pool),
      this.loadAccrualVersions(this.pool),
      this.pool.query<HolidaySimRow>(
        `SELECT to_char(holiday_date, 'YYYY-MM-DD') AS date, name, is_official
         FROM holidays
         WHERE holiday_date BETWEEN $1 AND $2
         ORDER BY holiday_date ASC`,
        [fromDate, toDate],
      ),
    ]);

    const sortedAccrual = [...accrualVersions].sort((a, b) =>
      a.effectiveFrom === b.effectiveFrom
        ? b.versionNumber - a.versionNumber
        : b.effectiveFrom.localeCompare(a.effectiveFrom),
    );
    let fixedVersion: VacationAccrualVersion | null = null;
    if (fixedVersionId) {
      fixedVersion = accrualVersions.find((version) => version.id === fixedVersionId) ?? null;
      if (!fixedVersion) {
        throw badRequest('La versión de tasas indicada no existe', 'ACCRUAL_VERSION_NOT_FOUND');
      }
    } else if (!sortedAccrual.some((version) => version.effectiveFrom <= fromDate)) {
      throw badRequest(
        'No existe una versión de tasas vigente para la fecha inicial de la simulación',
        'ACCRUAL_VERSION_NOT_FOUND',
      );
    }

    const holidayMap = new Map<string, HolidaySimRow>();
    for (const row of holidaysResult.rows) {
      holidayMap.set(row.date, row);
    }
    const holidaysUsed: AccrualSimulationHoliday[] = holidaysResult.rows.map((row) => ({
      date: row.date,
      name: row.name,
      isOfficial: row.is_official,
    }));

    interface MonthAccumulator {
      calendarDays: number;
      weekdays: number;
      holidayWeekdays: number;
      accruedWeekdaysOnly: bigint;
      accruedExcludingHolidays: bigint;
    }
    const monthMap = new Map<string, MonthAccumulator>();
    const appliedRateMap = new Map<string, AccrualAppliedRate>();
    const rateScale = 10;
    let totalWeekdays = 0;
    let totalHolidayWeekdays = 0;
    let totalBusinessDays = 0;
    let accruedWeekdaysOnly = 0n;
    let accruedExcludingHolidays = 0n;
    let unqualifiedWeekdays = 0;
    let missingRateWeekdays = 0;

    for (const date of dates) {
      const monthKey = date.slice(0, 7);
      let month = monthMap.get(monthKey);
      if (!month) {
        month = {
          calendarDays: 0,
          weekdays: 0,
          holidayWeekdays: 0,
          accruedWeekdaysOnly: 0n,
          accruedExcludingHolidays: 0n,
        };
        monthMap.set(monthKey, month);
      }
      month.calendarDays += 1;
      if (isWeekendIso(date)) {
        continue;
      }

      totalWeekdays += 1;
      month.weekdays += 1;
      const holiday = holidayMap.get(date) ?? null;
      if (holiday) {
        totalHolidayWeekdays += 1;
        month.holidayWeekdays += 1;
      } else {
        totalBusinessDays += 1;
      }

      const accrualVersion =
        fixedVersion ??
        sortedAccrual.find((version) => version.effectiveFrom <= date) ??
        null;
      const evaluation = evaluateFromVersions(entitlementVersions, recognizedSeniorityDate, date);
      const rate = accrualVersion && evaluation.entitlementDays
        ? (accrualVersion.rates.find(
            (item) =>
              decimalKey(item.annualEntitlementDays) === decimalKey(evaluation.entitlementDays as string),
          ) ?? null)
        : null;
      if (!evaluation.entitlementDays) {
        unqualifiedWeekdays += 1;
        continue;
      }
      if (!rate || !accrualVersion) {
        missingRateWeekdays += 1;
        continue;
      }
      const rateScaled = parseDecimal(rate.dailyRate, 'dailyRate', rateScale);
      accruedWeekdaysOnly += rateScaled;
      month.accruedWeekdaysOnly += rateScaled;
      if (!holiday) {
        accruedExcludingHolidays += rateScaled;
        month.accruedExcludingHolidays += rateScaled;
      }
      const appliedKey = `${accrualVersion.id}:${decimalKey(rate.annualEntitlementDays)}:${decimalKey(rate.dailyRate)}`;
      if (!appliedRateMap.has(appliedKey)) {
        appliedRateMap.set(appliedKey, {
          versionId: accrualVersion.id,
          versionNumber: accrualVersion.versionNumber,
          effectiveFrom: accrualVersion.effectiveFrom,
          annualEntitlementDays: decimalKey(rate.annualEntitlementDays),
          dailyRate: decimalKey(rate.dailyRate),
        });
      }
    }

    const months: AccrualSimulationMonth[] = [...monthMap.entries()].map(([month, values]) => ({
      month,
      calendarDays: values.calendarDays,
      weekdays: values.weekdays,
      holidayWeekdays: values.holidayWeekdays,
      businessDays: values.weekdays - values.holidayWeekdays,
      accruedWeekdaysOnly: formatScaled(values.accruedWeekdaysOnly, rateScale),
      accruedExcludingHolidays: formatScaled(values.accruedExcludingHolidays, rateScale),
    }));

    const appliedRates = [...appliedRateMap.values()].sort(
      (a, b) =>
        a.versionNumber - b.versionNumber ||
        parseFloat(a.annualEntitlementDays) - parseFloat(b.annualEntitlementDays),
    );

    const warnings: string[] = [
      'Simulación: el motor de devengamiento está desactivado y no se persisten saldos (pendiente #2).',
      'Sin redondeo definitivo: los importes se muestran con precisión decimal exacta hasta 10 posiciones; la política de redondeo está pendiente (#2).',
      'Advertencia matemática de las tasas propuestas: 0.0835 × 240 = 20.04 días (no equivale exactamente a 20 días) y 0.0625 × 261 días L–V = 16.3125 días (supera la referencia de 15 días); pendiente #2.',
    ];
    if (appliedRates.some((rate) => rate.dailyRate === '0.0835')) {
      warnings.push(
        'La tasa propuesta 0.0835 para 20 días produce 0.0835 × 240 = 20.04 días en 240 días laborables (no equivale exactamente a 20; pendiente #2).',
      );
    }
    if (appliedRates.some((rate) => rate.dailyRate === '0.0625')) {
      warnings.push(
        'La tasa propuesta 0.0625 × 261 días L–V = 16.3125 días, superior a los 15 días de referencia; el tope anual está pendiente (#2).',
      );
    }
    if (unqualifiedWeekdays > 0) {
      warnings.push(
        `${unqualifiedWeekdays} día(s) L–V no devengaron por antigüedad menor a 1 año o ausencia de tramo (pendiente #11/#2).`,
      );
    }
    if (missingRateWeekdays > 0) {
      warnings.push(
        `${missingRateWeekdays} día(s) L–V no devengaron porque la versión de tasas no contiene una tasa para el tramo de derecho aplicable.`,
      );
    }
    if (holidaysUsed.some((holiday) => !holiday.isOfficial)) {
      warnings.push(
        'La simulación incluyó feriados registrados como no oficiales; RR. HH. debe cargar la lista oficial.',
      );
    }

    return {
      simulationOnly: true,
      engineEnabled: false,
      recognizedSeniorityDate,
      fromDate,
      toDate,
      versionMode: fixedVersion ? 'FIXED_VERSION' : 'LATEST_EFFECTIVE',
      totalCalendarDays: dates.length,
      totalWeekdays,
      totalHolidayWeekdays,
      totalBusinessDays,
      accruedWeekdaysOnly: formatScaled(accruedWeekdaysOnly, rateScale),
      accruedExcludingHolidays: formatScaled(accruedExcludingHolidays, rateScale),
      months,
      holidaysUsed,
      appliedRates,
      warnings,
    };
  }
}
