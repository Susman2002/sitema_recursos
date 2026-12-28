import {
  INITIAL_BALANCE_FORMAT,
  type InitialBalance,
  type InitialBalanceCommitResult,
  type InitialBalanceImportSummary,
  type InitialBalanceIssue,
  type InitialBalanceOverview,
  type InitialBalancePreview,
  type InitialBalancePreviewRow,
  type InitialBalanceReconciliation,
  type InitialBalanceReconciliationRow,
} from '@rrhh/contracts';
import type { Pool } from 'pg';
import type { Db } from '../../database/pool.js';
import { isUniqueViolation, queryOne, withTransaction } from '../../database/pool.js';
import {
  formatScaled,
  parseDecimal,
  trimDecimalText,
} from '../../shared/decimal.js';
import { AppError, badRequest, conflict } from '../../shared/errors.js';
import {
  isRecord,
  optionalString,
  requireArray,
  requireObject,
  requiredString,
} from '../../shared/validation.js';
import { recordAudit } from '../audit/audit.service.js';
import { parseInitialBalanceFile } from './initial-balance-files.js';
import { assertYearOpen } from './vacation-balances.service.js';

const AMOUNT_SCALE = 6;
const MAX_AMOUNT = '9999999999.999999';

interface ParsedRow {
  rowIndex: number;
  institutionalId: string;
  balanceScaled: bigint | null;
  carriedScaled: bigint | null;
  evidenceReference: string;
  notes: string | null;
  departmentCode: string | null;
  departmentName: string | null;
  parseIssues: InitialBalanceIssue[];
}

export interface InitialBalanceFileMetadata {
  year?: unknown;
  sourceReference?: unknown;
  authorizationReference?: unknown;
  notes?: unknown;
  fileName?: unknown;
}

interface ParsedPayload {
  year: number;
  sourceReference: string;
  authorizationReference: string | null;
  notes: string | null;
  rows: ParsedRow[];
  totalBalanceScaled: bigint;
  totalCarriedScaled: bigint;
}

interface ValidatedRow extends ParsedRow {
  employeeId: string;
  employeeName: string;
  employmentStatus: string;
  rowIssues: InitialBalanceIssue[];
}

interface ValidatedPayload {
  preview: InitialBalancePreview;
  validRows: ValidatedRow[];
  allRows: ValidatedRow[];
}

interface ImportSummaryRow {
  id: string;
  calendar_year: number;
  format: string;
  source_reference: string;
  authorization_reference: string;
  row_count: number;
  total_balance_days: string;
  total_carried_over_days: string;
  imported_by: string;
  imported_by_name: string | null;
  imported_at: Date;
}

interface BalanceRow {
  id: string;
  import_id: string;
  employee_id: string;
  institutional_id: string;
  employee_name: string;
  calendar_year: number;
  balance_days: string;
  carried_over_days: string;
  evidence_reference: string;
  notes: string | null;
  created_at: Date;
}

interface EmployeeLookupRow {
  id: string;
  institutional_id: string;
  employee_name: string;
  employment_status: string;
  department_code: string;
  department_name: string;
}

const IMPORT_SELECT = `
  SELECT
    ib.id,
    ib.calendar_year,
    ib.format,
    ib.source_reference,
    ib.authorization_reference,
    ib.row_count,
    ib.total_balance_days::text AS total_balance_days,
    ib.total_carried_over_days::text AS total_carried_over_days,
    ib.imported_by,
    u.first_name || ' ' || u.last_name AS imported_by_name,
    ib.imported_at
  FROM initial_balance_imports ib
  LEFT JOIN users u ON u.id = ib.imported_by
`;

const BALANCE_SELECT = `
  SELECT
    vib.id,
    vib.import_id,
    vib.employee_id,
    e.institutional_id,
    e.first_name || ' ' || e.last_name AS employee_name,
    vib.calendar_year,
    vib.balance_days::text AS balance_days,
    vib.carried_over_days::text AS carried_over_days,
    vib.evidence_reference,
    vib.notes,
    vib.created_at
  FROM vacation_initial_balances vib
  JOIN employees e ON e.id = vib.employee_id
`;

function mapImportSummary(row: ImportSummaryRow): InitialBalanceImportSummary {
  return {
    id: row.id,
    year: row.calendar_year,
    format: row.format,
    sourceReference: row.source_reference,
    authorizationReference: row.authorization_reference,
    rowCount: row.row_count,
    totalBalanceDays: trimDecimalText(row.total_balance_days),
    totalCarriedOverDays: trimDecimalText(row.total_carried_over_days),
    importedBy: row.imported_by,
    importedByName: row.imported_by_name,
    importedAt: row.imported_at.toISOString(),
  };
}

function mapBalance(row: BalanceRow): InitialBalance {
  return {
    id: row.id,
    importId: row.import_id,
    employeeId: row.employee_id,
    institutionalId: row.institutional_id,
    employeeName: row.employee_name,
    year: row.calendar_year,
    balanceDays: trimDecimalText(row.balance_days),
    carriedOverDays: trimDecimalText(row.carried_over_days),
    evidenceReference: row.evidence_reference,
    notes: row.notes,
    createdAt: row.created_at.toISOString(),
  };
}

function requireYear(value: unknown, field = 'year'): number {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isInteger(parsed) || parsed < 2000 || parsed > 2200) {
    throw badRequest(`El campo ${field} debe ser un año entero entre 2000 y 2200`);
  }
  return parsed;
}

function parseRow(
  raw: unknown,
  rowIndex: number,
  onIssue: (issue: InitialBalanceIssue) => void,
): ParsedRow {
  const issue = (field: string | null, code: string, message: string) => {
    const entry: InitialBalanceIssue = {
      rowIndex,
      institutionalId: null,
      field,
      code,
      message,
    };
    onIssue(entry);
  };
  if (!isRecord(raw)) {
    issue(null, 'INVALID_ROW', 'La fila debe ser un objeto JSON');
    return {
      rowIndex,
      institutionalId: '',
      balanceScaled: null,
      carriedScaled: null,
      evidenceReference: '',
      notes: null,
      departmentCode: null,
      departmentName: null,
      parseIssues: [],
    };
  }

  let institutionalId = '';
  if (typeof raw.institutionalId !== 'string' || raw.institutionalId.trim().length === 0) {
    issue('institutionalId', 'INSTITUTIONAL_ID_REQUIRED', 'El identificador institucional es obligatorio');
  } else {
    institutionalId = raw.institutionalId.trim().toUpperCase();
    if (institutionalId.length > 50) {
      issue('institutionalId', 'INVALID_INSTITUTIONAL_ID', 'El identificador institucional no puede superar 50 caracteres');
    }
  }

  let balanceScaled: bigint | null = null;
  if (raw.balanceDays === undefined || raw.balanceDays === null || raw.balanceDays === '') {
    issue('balanceDays', 'BALANCE_REQUIRED', 'El saldo inicial es obligatorio');
  } else {
    try {
      balanceScaled = parseDecimal(raw.balanceDays, 'balanceDays', AMOUNT_SCALE, {
        min: '0',
        max: MAX_AMOUNT,
      });
    } catch (error) {
      issue(
        'balanceDays',
        'INVALID_BALANCE',
        error instanceof AppError ? error.message : 'El saldo inicial no es válido',
      );
    }
  }

  let carriedScaled: bigint | null = null;
  if (
    raw.carriedOverDays === undefined ||
    raw.carriedOverDays === null ||
    raw.carriedOverDays === ''
  ) {
    issue('carriedOverDays', 'CARRIED_OVER_REQUIRED', 'El saldo arrastrado es obligatorio');
  } else {
    try {
      carriedScaled = parseDecimal(raw.carriedOverDays, 'carriedOverDays', AMOUNT_SCALE, {
        min: '0',
        max: MAX_AMOUNT,
      });
    } catch (error) {
      issue(
        'carriedOverDays',
        'INVALID_CARRIED_OVER',
        error instanceof AppError ? error.message : 'El saldo arrastrado no es válido',
      );
    }
  }

  if (
    balanceScaled !== null &&
    carriedScaled !== null &&
    carriedScaled > balanceScaled
  ) {
    issue(
      'carriedOverDays',
      'CARRIED_EXCEEDS_BALANCE',
      'El saldo arrastrado no puede ser mayor que el saldo inicial total',
    );
  }

  let evidenceReference = '';
  try {
    evidenceReference = requiredString(raw.evidenceReference, 'evidenceReference', {
      min: 3,
      max: 300,
    });
  } catch (error) {
    issue(
      'evidenceReference',
      'EVIDENCE_REQUIRED',
      error instanceof AppError ? error.message : 'La referencia de respaldo es obligatoria',
    );
  }

  let notes: string | null = null;
  try {
    notes = optionalString(raw.notes, 'notes', { max: 500 }) ?? null;
  } catch (error) {
    issue(
      'notes',
      'INVALID_NOTES',
      error instanceof AppError ? error.message : 'Las notas no son válidas',
    );
  }

  let departmentCode: string | null = null;
  try {
    const parsedCode = optionalString(raw.departmentCode, 'departmentCode', { max: 50 });
    departmentCode = parsedCode ? parsedCode.toUpperCase() : null;
  } catch (error) {
    issue(
      'departmentCode',
      'INVALID_DEPARTMENT',
      error instanceof AppError ? error.message : 'El código de unidad institucional no es válido',
    );
  }

  let departmentName: string | null = null;
  try {
    departmentName = optionalString(raw.departmentName, 'departmentName', { max: 200 }) ?? null;
  } catch (error) {
    issue(
      'departmentName',
      'INVALID_DEPARTMENT',
      error instanceof AppError ? error.message : 'El nombre de unidad institucional no es válido',
    );
  }

  return {
    rowIndex,
    institutionalId,
    balanceScaled,
    carriedScaled,
    evidenceReference,
    notes,
    departmentCode,
    departmentName,
    parseIssues: [],
  };
}

function parsePayload(body: unknown): ParsedPayload {
  const input = requireObject(body);
  const year = requireYear(input.year);
  const sourceReference = requiredString(input.sourceReference, 'sourceReference', {
    min: 3,
    max: 300,
  });
  const authorizationReference =
    optionalString(input.authorizationReference, 'authorizationReference', { max: 300 }) ?? null;
  const notes = optionalString(input.notes, 'notes', { max: 1000 }) ?? null;
  const rawRows = requireArray(input.rows, 'rows');
  if (rawRows.length < 1) {
    throw badRequest('Debe incluir al menos una fila de saldo inicial');
  }
  if (rawRows.length > 2000) {
    throw badRequest('La importación no puede superar 2000 filas');
  }

  const issues: InitialBalanceIssue[] = [];
  const rows: ParsedRow[] = rawRows.map((raw, index) => {
    const row = parseRow(raw, index, (entry) => issues.push(entry));
    return row;
  });
  for (const entry of issues) {
    if (entry.rowIndex !== null) {
      rows[entry.rowIndex]?.parseIssues.push(entry);
    }
  }

  const seen = new Map<string, number>();
  for (const row of rows) {
    if (!row.institutionalId) continue;
    const firstIndex = seen.get(row.institutionalId);
    if (firstIndex !== undefined) {
      const entry: InitialBalanceIssue = {
        rowIndex: row.rowIndex,
        institutionalId: row.institutionalId,
        field: 'institutionalId',
        code: 'DUPLICATE_INSTITUTIONAL_ID',
        message: `El identificador ${row.institutionalId} está duplicado en la importación (primera fila: ${firstIndex + 1})`,
      };
      issues.push(entry);
      row.parseIssues.push(entry);
    } else {
      seen.set(row.institutionalId, row.rowIndex);
    }
  }

  let totalBalanceScaled = 0n;
  let totalCarriedScaled = 0n;
  for (const row of rows) {
    totalBalanceScaled += row.balanceScaled ?? 0n;
    totalCarriedScaled += row.carriedScaled ?? 0n;
  }

  return {
    year,
    sourceReference,
    authorizationReference,
    notes,
    rows,
    totalBalanceScaled,
    totalCarriedScaled,
  };
}

function normalizePayload(rawBody: unknown): { year: number; payload: ParsedPayload } {
  const payload = parsePayload(rawBody);
  return { year: payload.year, payload };
}

function comparableText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function buildFileImportBody(
  metadata: InitialBalanceFileMetadata,
  content: unknown,
  contentType: string | undefined,
): Record<string, unknown> {
  const fileName = typeof metadata.fileName === 'string' ? metadata.fileName : undefined;
  const parsed = parseInitialBalanceFile(content as Buffer, fileName, contentType);
  return {
    year: metadata.year,
    sourceReference: metadata.sourceReference,
    authorizationReference: metadata.authorizationReference,
    notes: metadata.notes,
    rows: parsed.rows,
  };
}

export class InitialBalancesService {
  constructor(private readonly pool: Pool) {}

  async preview(body: unknown): Promise<InitialBalancePreview> {
    const { payload } = normalizePayload(body);
    const validated = await this.validateWithDb(this.pool, payload);
    return validated.preview;
  }

  async previewFile(
    metadata: InitialBalanceFileMetadata,
    content: unknown,
    contentType?: string,
  ): Promise<InitialBalancePreview> {
    return this.preview(buildFileImportBody(metadata, content, contentType));
  }

  async commitFile(
    actorUserId: string,
    metadata: InitialBalanceFileMetadata,
    content: unknown,
    contentType?: string,
  ): Promise<InitialBalanceCommitResult> {
    return this.commit(actorUserId, buildFileImportBody(metadata, content, contentType));
  }

  async commit(actorUserId: string, body: unknown): Promise<InitialBalanceCommitResult> {
    const { payload } = normalizePayload(body);
    const authorizationReference = payload.authorizationReference;
    if (!authorizationReference) {
      throw badRequest(
        'La referencia de autorización es obligatoria para confirmar la importación',
        'AUTHORIZATION_REQUIRED',
      );
    }

    if (authorizationReference.length < 3) {
      throw badRequest('La referencia de autorización debe tener al menos 3 caracteres');
    }

    const result = await withTransaction(this.pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `initial_balance_import:${payload.year}`,
      ]);
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        'vacation_year_closure',
      ]);
      await assertYearOpen(client, payload.year);
      const validated = await this.validateWithDb(client, payload);
      if (!validated.preview.valid) {
        throw new AppError(
          422,
          'INITIAL_BALANCE_INVALID',
          `La importación contiene ${validated.preview.errors.length} error(es); no se modificó ningún saldo.`,
        );
      }

      const imported = await client.query<{ id: string; imported_at: Date }>(
        `INSERT INTO initial_balance_imports (
           calendar_year, format, source_reference, authorization_reference,
           row_count, total_balance_days, total_carried_over_days, notes, imported_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, imported_at`,
        [
          payload.year,
          INITIAL_BALANCE_FORMAT,
          payload.sourceReference,
          authorizationReference,
          validated.validRows.length,
          formatScaled(payload.totalBalanceScaled, AMOUNT_SCALE, false),
          formatScaled(payload.totalCarriedScaled, AMOUNT_SCALE, false),
          payload.notes,
          actorUserId,
        ],
      );
      const importId = imported.rows[0]?.id;
      const importedAt = imported.rows[0]?.imported_at;
      if (!importId || !importedAt) {
        throw new Error('No se pudo crear la importación de saldos iniciales');
      }

      const createdBalances: InitialBalance[] = [];
      const effectiveDate = `${payload.year}-01-01`;
      for (const row of validated.validRows) {
        const balanceScaled = row.balanceScaled as bigint;
        const carriedScaled = row.carriedScaled as bigint;
        const newScaled = balanceScaled - carriedScaled;
        const insertedBalance = await client.query<{ id: string; created_at: Date }>(
          `INSERT INTO vacation_initial_balances (
             import_id, employee_id, calendar_year, balance_days, carried_over_days,
             evidence_reference, notes
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, created_at`,
          [
            importId,
            row.employeeId,
            payload.year,
            formatScaled(balanceScaled, AMOUNT_SCALE, false),
            formatScaled(carriedScaled, AMOUNT_SCALE, false),
            row.evidenceReference,
            row.notes,
          ],
        );
        const balanceId = insertedBalance.rows[0]?.id;
        const createdAt = insertedBalance.rows[0]?.created_at;
        if (!balanceId || !createdAt) {
          throw new Error('No se pudo crear el saldo inicial');
        }

        const metadata = JSON.stringify({
          institutionalId: row.institutionalId,
          evidenceReference: row.evidenceReference,
          grossBalanceDays: formatScaled(balanceScaled, AMOUNT_SCALE),
          carriedOverDays: formatScaled(carriedScaled, AMOUNT_SCALE),
        });

        if (newScaled > 0n || carriedScaled === 0n) {
          await client.query(
            `INSERT INTO vacation_ledger (
               employee_id, calendar_year, movement_type, source_import_id,
               reference_type, reference_id, amount_days, description,
               effective_date, created_by, metadata, idempotency_key
             )
             VALUES ($1, $2, 'SALDO_INICIAL', $3, 'INITIAL_BALANCE_IMPORT', $3, $4, $5, $6, $7, $8::jsonb, $9)`,
            [
              row.employeeId,
              payload.year,
              importId,
              formatScaled(newScaled, AMOUNT_SCALE, false),
              `Saldo inicial no arrastrado (importación ${importId})`,
              effectiveDate,
              actorUserId,
              metadata,
              `initial_balance:${importId}:${row.employeeId}:SALDO_INICIAL`,
            ],
          );
        }
        if (carriedScaled > 0n) {
          await client.query(
            `INSERT INTO vacation_ledger (
               employee_id, calendar_year, movement_type, source_import_id,
               reference_type, reference_id, amount_days, description,
               effective_date, created_by, metadata, idempotency_key
             )
             VALUES ($1, $2, 'ARRASTRE_INICIAL', $3, 'INITIAL_BALANCE_IMPORT', $3, $4, $5, $6, $7, $8::jsonb, $9)`,
            [
              row.employeeId,
              payload.year,
              importId,
              formatScaled(carriedScaled, AMOUNT_SCALE, false),
              `Saldo arrastrado de gestión anterior (importación ${importId})`,
              effectiveDate,
              actorUserId,
              metadata,
              `initial_balance:${importId}:${row.employeeId}:ARRASTRE_INICIAL`,
            ],
          );
        }

        createdBalances.push({
          id: balanceId,
          importId,
          employeeId: row.employeeId,
          institutionalId: row.institutionalId,
          employeeName: row.employeeName,
          year: payload.year,
          balanceDays: formatScaled(balanceScaled, AMOUNT_SCALE),
          carriedOverDays: formatScaled(carriedScaled, AMOUNT_SCALE),
          evidenceReference: row.evidenceReference,
          notes: row.notes,
          createdAt: createdAt.toISOString(),
        });
      }

      const userRow = await queryOne<{ name: string | null }>(
        client,
        `SELECT first_name || ' ' || last_name AS name FROM users WHERE id = $1`,
        [actorUserId],
      );

      await recordAudit(client, {
        actorUserId,
        action: 'initial_balance.commit',
        entityType: 'initial_balance_import',
        entityId: importId,
        outcome: 'SUCCESS',
        detail: {
          year: payload.year,
          format: INITIAL_BALANCE_FORMAT,
          rowCount: validated.validRows.length,
          totalBalanceDays: formatScaled(payload.totalBalanceScaled, AMOUNT_SCALE),
          totalCarriedOverDays: formatScaled(payload.totalCarriedScaled, AMOUNT_SCALE),
          hasAuthorization: true,
          sourceReference: payload.sourceReference,
        },
      });

      return {
        id: importId,
        year: payload.year,
        format: INITIAL_BALANCE_FORMAT,
        sourceReference: payload.sourceReference,
        authorizationReference,
        rowCount: validated.validRows.length,
        totalBalanceDays: formatScaled(payload.totalBalanceScaled, AMOUNT_SCALE),
        totalCarriedOverDays: formatScaled(payload.totalCarriedScaled, AMOUNT_SCALE),
        importedBy: actorUserId,
        importedByName: userRow?.name ?? null,
        importedAt: importedAt.toISOString(),
        rows: createdBalances,
      } satisfies InitialBalanceCommitResult;
    }).catch((error: unknown) => {
      if (isUniqueViolation(error)) {
        throw conflict(
          'Ya existe un saldo inicial para uno de los funcionarios en la gestión indicada',
          'INITIAL_BALANCE_EXISTS',
        );
      }
      throw error;
    });
    return result;
  }

  async overview(yearInput?: unknown): Promise<InitialBalanceOverview> {
    const year =
      yearInput === undefined || yearInput === null || yearInput === ''
        ? null
        : requireYear(yearInput);
    const importResult = await this.pool.query<ImportSummaryRow>(
      `${IMPORT_SELECT}
       ${year !== null ? 'WHERE ib.calendar_year = $1' : ''}
       ORDER BY ib.imported_at DESC, ib.id DESC`,
      year !== null ? [year] : [],
    );
    const balanceResult = await this.pool.query<BalanceRow>(
      `${BALANCE_SELECT}
       ${year !== null ? 'WHERE vib.calendar_year = $1' : ''}
       ORDER BY vib.calendar_year DESC, e.institutional_id ASC`,
      year !== null ? [year] : [],
    );
    return {
      year,
      imports: importResult.rows.map(mapImportSummary),
      balances: balanceResult.rows.map(mapBalance),
    };
  }

  async reconciliation(yearInput: unknown): Promise<InitialBalanceReconciliation> {
    const year = requireYear(yearInput);
    const [importsResult, balancesResult, ledgerResult] = await Promise.all([
      this.pool.query<ImportSummaryRow>(
        `${IMPORT_SELECT} WHERE ib.calendar_year = $1 ORDER BY ib.imported_at DESC, ib.id DESC`,
        [year],
      ),
      this.pool.query<BalanceRow>(
        `${BALANCE_SELECT} WHERE vib.calendar_year = $1 ORDER BY e.institutional_id ASC`,
        [year],
      ),
      this.pool.query<{
        employee_id: string;
        ledger_days: string;
        ledger_carried: string;
      }>(
        `SELECT
           employee_id,
           SUM(amount_days)::text AS ledger_days,
           COALESCE(SUM(CASE WHEN movement_type = 'ARRASTRE_INICIAL' THEN amount_days ELSE 0 END), 0)::text AS ledger_carried
         FROM vacation_ledger
         WHERE calendar_year = $1
           AND movement_type IN ('SALDO_INICIAL', 'ARRASTRE_INICIAL')
         GROUP BY employee_id`,
        [year],
      ),
    ]);

    const ledgerByEmployee = new Map<string, { total: bigint; carried: bigint }>();
    let ledgerTotalScaled = 0n;
    let ledgerCarriedScaled = 0n;
    for (const row of ledgerResult.rows) {
      const total = parseDecimal(row.ledger_days, 'ledger_days', AMOUNT_SCALE, {
        allowNegative: true,
      });
      const carried = parseDecimal(row.ledger_carried, 'ledger_carried', AMOUNT_SCALE, {
        allowNegative: true,
      });
      ledgerByEmployee.set(row.employee_id, { total, carried });
      ledgerTotalScaled += total;
      ledgerCarriedScaled += carried;
    }

    let planillaTotalScaled = 0n;
    let planillaCarriedScaled = 0n;
    const rows: InitialBalanceReconciliationRow[] = [];
    for (const balance of balancesResult.rows) {
      const balanceScaled = parseDecimal(balance.balance_days, 'balance_days', AMOUNT_SCALE);
      const carriedScaled = parseDecimal(balance.carried_over_days, 'carried_over_days', AMOUNT_SCALE);
      planillaTotalScaled += balanceScaled;
      planillaCarriedScaled += carriedScaled;
      const ledger = ledgerByEmployee.get(balance.employee_id) ?? { total: 0n, carried: 0n };
      const difference = balanceScaled - ledger.total;
      rows.push({
        employeeId: balance.employee_id,
        institutionalId: balance.institutional_id,
        employeeName: balance.employee_name,
        balanceDays: formatScaled(balanceScaled, AMOUNT_SCALE),
        carriedOverDays: formatScaled(carriedScaled, AMOUNT_SCALE),
        ledgerDays: formatScaled(ledger.total, AMOUNT_SCALE),
        differenceDays: formatScaled(difference, AMOUNT_SCALE),
        reconciled: difference === 0n,
      });
    }

    const differenceScaled = planillaTotalScaled - ledgerTotalScaled;
    const carriedDifferenceScaled = planillaCarriedScaled - ledgerCarriedScaled;
    const allRowsReconciled = rows.every((row) => row.reconciled);
    const reconciled =
      differenceScaled === 0n && carriedDifferenceScaled === 0n && allRowsReconciled;
    const warnings = [
      'Formato técnico provisional TECHNICAL_PROVISIONAL_V1; el formato oficial de carga histórica está pendiente de RR. HH. (#10).',
    ];
    if (importsResult.rows.length === 0) {
      warnings.push('No existen importaciones confirmadas para la gestión consultada.');
    }
    if (!reconciled) {
      warnings.push('La conciliación detectó diferencias entre la planilla cargada y el libro de movimientos.');
    }

    return {
      year,
      format: INITIAL_BALANCE_FORMAT,
      formatPending: true,
      planillaTotalBalanceDays: formatScaled(planillaTotalScaled, AMOUNT_SCALE),
      planillaTotalCarriedOverDays: formatScaled(planillaCarriedScaled, AMOUNT_SCALE),
      ledgerTotalDays: formatScaled(ledgerTotalScaled, AMOUNT_SCALE),
      ledgerCarriedOverDays: formatScaled(ledgerCarriedScaled, AMOUNT_SCALE),
      ledgerNewDays: formatScaled(ledgerTotalScaled - ledgerCarriedScaled, AMOUNT_SCALE),
      differenceDays: formatScaled(differenceScaled, AMOUNT_SCALE),
      reconciled,
      importCount: importsResult.rows.length,
      balanceCount: balancesResult.rows.length,
      imports: importsResult.rows.map(mapImportSummary),
      rows,
      warnings,
    };
  }

  private async validateWithDb(db: Db, payload: ParsedPayload): Promise<ValidatedPayload> {
    const ids = [...new Set(payload.rows.map((row) => row.institutionalId).filter(Boolean))];
    const employeeMap = new Map<string, EmployeeLookupRow>();
    if (ids.length > 0) {
      const employeeResult = await db.query<EmployeeLookupRow>(
        `SELECT e.id, e.institutional_id,
                e.first_name || ' ' || e.last_name AS employee_name,
                e.employment_status,
                d.code AS department_code,
                d.name AS department_name
         FROM employees e
         JOIN departments d ON d.id = e.department_id
         WHERE e.institutional_id = ANY($1::text[])`,
        [ids],
      );
      for (const row of employeeResult.rows) {
        employeeMap.set(row.institutional_id, row);
      }
    }

    const existingMap = new Map<string, string>();
    const carryoverSet = new Set<string>();
    const employeeIds = [...employeeMap.values()].map((employee) => employee.id);
    if (employeeIds.length > 0) {
      const existing = await db.query<{ employee_id: string; import_id: string }>(
        `SELECT employee_id, import_id
         FROM vacation_initial_balances
         WHERE calendar_year = $1 AND employee_id = ANY($2::uuid[])`,
        [payload.year, employeeIds],
      );
      for (const row of existing.rows) {
        existingMap.set(row.employee_id, row.import_id);
      }
      const carryover = await db.query<{ employee_id: string }>(
        `SELECT DISTINCT employee_id
         FROM vacation_ledger
         WHERE calendar_year = $1
           AND movement_type = 'ARRASTRE'
           AND employee_id = ANY($2::uuid[])`,
        [payload.year, employeeIds],
      );
      for (const row of carryover.rows) {
        carryoverSet.add(row.employee_id);
      }
    }

    const issues: InitialBalanceIssue[] = [];
    const previewRows: InitialBalancePreviewRow[] = [];
    const allRows: ValidatedRow[] = [];
    const validRows: ValidatedRow[] = [];

    for (const row of payload.rows) {
      const rowIssues: InitialBalanceIssue[] = [...row.parseIssues];
      const employee = row.institutionalId ? (employeeMap.get(row.institutionalId) ?? null) : null;
      if (row.institutionalId && !employee) {
        rowIssues.push({
          rowIndex: row.rowIndex,
          institutionalId: row.institutionalId,
          field: 'institutionalId',
          code: 'EMPLOYEE_NOT_FOUND',
          message: `No existe un funcionario con identificador ${row.institutionalId}`,
        });
      }
      if (employee) {
        const existingImportId = existingMap.get(employee.id);
        if (existingImportId) {
          rowIssues.push({
            rowIndex: row.rowIndex,
            institutionalId: row.institutionalId,
            field: 'institutionalId',
            code: 'INITIAL_BALANCE_EXISTS',
            message: `El funcionario ${row.institutionalId} ya tiene saldo inicial en la gestión ${payload.year}`,
          });
        }
        if (carryoverSet.has(employee.id)) {
          rowIssues.push({
            rowIndex: row.rowIndex,
            institutionalId: row.institutionalId,
            field: 'institutionalId',
            code: 'YEAR_CARRYOVER_EXISTS',
            message: `El funcionario ${row.institutionalId} ya tiene saldo arrastrado por cierre de gestión en la gestión ${payload.year}`,
          });
        }
        if (
          row.departmentCode &&
          row.departmentCode.toUpperCase() !== employee.department_code.trim().toUpperCase()
        ) {
          rowIssues.push({
            rowIndex: row.rowIndex,
            institutionalId: row.institutionalId,
            field: 'departmentCode',
            code: 'DEPARTMENT_MISMATCH',
            message: `El código de unidad informado (${row.departmentCode}) no coincide con la unidad del funcionario (${employee.department_code}).`,
          });
        }
        if (
          row.departmentName &&
          comparableText(row.departmentName) !== comparableText(employee.department_name)
        ) {
          rowIssues.push({
            rowIndex: row.rowIndex,
            institutionalId: row.institutionalId,
            field: 'departmentName',
            code: 'DEPARTMENT_MISMATCH',
            message: `La unidad institucional informada (${row.departmentName}) no coincide con la unidad del funcionario (${employee.department_name}).`,
          });
        }
      }
      issues.push(...rowIssues);
      const valid = rowIssues.length === 0 && employee !== null;
      const validatedRow: ValidatedRow | null =
        employee !== null
          ? {
              ...row,
              employeeId: employee.id,
              employeeName: employee.employee_name,
              employmentStatus: employee.employment_status,
              rowIssues,
            }
          : null;
      if (validatedRow) {
        allRows.push(validatedRow);
        if (valid) {
          validRows.push(validatedRow);
        }
      }
      previewRows.push({
        rowIndex: row.rowIndex,
        institutionalId: row.institutionalId,
        employeeId: employee?.id ?? null,
        employeeName: employee?.employee_name ?? null,
        employmentStatus: employee?.employment_status ?? null,
        departmentCode: employee?.department_code ?? null,
        departmentName: employee?.department_name ?? null,
        reportedDepartmentCode: row.departmentCode,
        reportedDepartmentName: row.departmentName,
        balanceDays:
          row.balanceScaled !== null ? formatScaled(row.balanceScaled, AMOUNT_SCALE) : null,
        carriedOverDays:
          row.carriedScaled !== null ? formatScaled(row.carriedScaled, AMOUNT_SCALE) : null,
        evidenceReference: row.evidenceReference || null,
        notes: row.notes,
        valid,
      });
    }

    const preview: InitialBalancePreview = {
      format: INITIAL_BALANCE_FORMAT,
      formatPending: true,
      year: payload.year,
      sourceReference: payload.sourceReference,
      authorizationReferencePresent: payload.authorizationReference !== null,
      valid: issues.length === 0,
      rowCount: payload.rows.length,
      validRowCount: validRows.length,
      totalBalanceDays: formatScaled(payload.totalBalanceScaled, AMOUNT_SCALE),
      totalCarriedOverDays: formatScaled(payload.totalCarriedScaled, AMOUNT_SCALE),
      computedNewDays: formatScaled(
        payload.totalBalanceScaled - payload.totalCarriedScaled,
        AMOUNT_SCALE,
      ),
      errors: issues,
      rows: previewRows,
      warnings: [
        'Formato técnico provisional TECHNICAL_PROVISIONAL_V1; el formato oficial de carga histórica está pendiente de RR. HH. (#10).',
        'La previsualización no modifica la base de datos.',
      ],
    };
    return { preview, validRows, allRows };
  }
}
