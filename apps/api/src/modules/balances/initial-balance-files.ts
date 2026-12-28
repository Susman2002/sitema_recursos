import {
  INITIAL_BALANCE_XLSX_MIME_TYPE,
  TWO_HOURS_MONTHLY_LIMIT_MINUTES,
  type InitialBalanceRowInput,
} from '@rrhh/contracts';
import { parseCsv } from '../../shared/csv.js';
import { badRequest } from '../../shared/errors.js';
import { buildXlsxWorkbook, readXlsx } from '../../shared/xlsx.js';

export type InitialBalanceFileKind = 'XLSX' | 'CSV';

type ColumnKey =
  | 'institutionalId'
  | 'balanceDays'
  | 'carriedOverDays'
  | 'evidenceReference'
  | 'notes'
  | 'departmentCode'
  | 'departmentName';

export const INITIAL_BALANCE_TEMPLATE_HEADERS: readonly ColumnKey[] = [
  'institutionalId',
  'balanceDays',
  'carriedOverDays',
  'evidenceReference',
  'notes',
  'departmentCode',
  'departmentName',
];

export const INITIAL_BALANCE_TWO_HOURS_SHEET = 'Dos horas administrativas';
export const INITIAL_BALANCE_TWO_HOURS_NOTE =
  `Dos horas administrativas: ${TWO_HOURS_MONTHLY_LIMIT_MINUTES} minutos (2 horas) al mes no acumulables. ` +
  'El saldo restante se calcula automáticamente por mes.';
export const INITIAL_BALANCE_TWO_HOURS_ROWS: readonly (readonly string[])[] = [
  ['Concepto', 'Detalle'],
  ['Límite mensual', `${TWO_HOURS_MONTHLY_LIMIT_MINUTES} minutos (2 horas) por mes, no acumulables`],
  ['Renovación', 'Se renueva cada mes'],
  [
    'Saldo restante',
    'El sistema muestra al funcionario las horas y minutos que le quedan en el mes; no se importa desde esta planilla.',
  ],
];

const REQUIRED_COLUMNS: readonly ColumnKey[] = [
  'institutionalId',
  'balanceDays',
  'carriedOverDays',
  'evidenceReference',
];

const HEADER_ALIASES: Record<ColumnKey, readonly string[]> = {
  institutionalId: [
    'institutionalid',
    'identificadorinstitucional',
    'identificador',
    'codigofuncionario',
    'codigo',
  ],
  balanceDays: [
    'balancedays',
    'saldodias',
    'saldototal',
    'saldototaldias',
    'diasacumulables',
    'diasacumulablesgestion',
    'dias',
  ],
  carriedOverDays: [
    'carriedoverdays',
    'arrastredias',
    'arrastre',
    'diasarrastre',
    'saldoarrastre',
    'saldorearrastre',
  ],
  evidenceReference: [
    'evidencereference',
    'referenciaevidencia',
    'evidencia',
    'referenciaderespaldo',
    'referenciarespaldo',
    'respaldo',
    'documentorespaldo',
  ],
  notes: ['notes', 'notas', 'observaciones', 'observacion'],
  departmentCode: [
    'departmentcode',
    'codigounidad',
    'codigodelaunidad',
    'codigounidadinstitucional',
    'codigodepartamento',
    'unidadcodigo',
  ],
  departmentName: [
    'departmentname',
    'unidad',
    'unidadinstitucional',
    'nombreunidad',
    'nombredeunidad',
    'departamento',
    'unidadorganizacional',
  ],
};

const ALIAS_TO_COLUMN = new Map<string, ColumnKey>();
for (const [column, aliases] of Object.entries(HEADER_ALIASES) as [ColumnKey, readonly string[]][]) {
  for (const alias of aliases) {
    ALIAS_TO_COLUMN.set(alias, column);
  }
}

function normalizeHeader(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function resolveInitialBalanceFileKind(
  fileName: string | undefined,
  contentType: string | undefined,
): InitialBalanceFileKind {
  const name = (fileName ?? '').trim().toLowerCase();
  const mime = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (name.endsWith('.xlsx')) {
    return 'XLSX';
  }
  if (name.endsWith('.csv')) {
    return 'CSV';
  }
  if (name.endsWith('.xls')) {
    throw badRequest(
      'El formato .xls antiguo no está soportado; guarde la planilla como .xlsx o CSV.',
      'UNSUPPORTED_FILE_TYPE',
    );
  }
  if (!name) {
    if (mime === INITIAL_BALANCE_XLSX_MIME_TYPE) {
      return 'XLSX';
    }
    if (mime === 'text/csv' || mime === 'application/csv') {
      return 'CSV';
    }
  }
  throw badRequest('Use un archivo Excel (.xlsx) o CSV (.csv).', 'UNSUPPORTED_FILE_TYPE');
}

function cellValue(row: readonly string[], columnIndex: number | undefined): string {
  if (columnIndex === undefined) {
    return '';
  }
  return (row[columnIndex] ?? '').trim();
}

function decimalCellValue(row: readonly string[], columnIndex: number | undefined): string {
  const value = cellValue(row, columnIndex);
  // Excel en configuración regional es-BO/ES puede exportar CSV con coma decimal.
  return /^\d+,\d{1,6}$/.test(value) ? value.replace(',', '.') : value;
}

export function parseInitialBalanceFile(
  content: Buffer,
  fileName?: string,
  contentType?: string,
): { kind: InitialBalanceFileKind; rows: InitialBalanceRowInput[] } {
  if (!Buffer.isBuffer(content) || content.length === 0) {
    throw badRequest('El archivo está vacío o no se recibió contenido', 'EMPTY_FILE');
  }
  const kind = resolveInitialBalanceFileKind(fileName, contentType);
  let table: string[][];
  try {
    table = kind === 'XLSX' ? readXlsx(content) : parseCsv(content);
  } catch (error) {
    throw badRequest(
      error instanceof Error
        ? error.message
        : 'No se pudo leer el archivo; verifique que sea un Excel .xlsx o CSV válido',
      'INVALID_FILE_CONTENT',
    );
  }
  const contentRows = table.filter((row) => !(row[0] ?? '').trimStart().startsWith('#'));
  const headerRow = contentRows[0];
  if (!headerRow) {
    throw badRequest('El archivo no contiene encabezados de columna', 'INVALID_FILE_CONTENT');
  }
  const columnIndexes = new Map<ColumnKey, number>();
  for (let index = 0; index < headerRow.length; index += 1) {
    const header = normalizeHeader(headerRow[index] ?? '');
    if (!header) {
      continue;
    }
    const column = ALIAS_TO_COLUMN.get(header);
    if (!column) {
      continue;
    }
    if (columnIndexes.has(column)) {
      throw badRequest(
        `La columna ${column} está duplicada en el encabezado de la planilla`,
        'DUPLICATED_COLUMN',
      );
    }
    columnIndexes.set(column, index);
  }
  const missing = REQUIRED_COLUMNS.filter((column) => !columnIndexes.has(column));
  if (missing.length > 0) {
    throw badRequest(
      `Faltan columnas obligatorias en la planilla: ${missing.join(', ')}. Use la plantilla descargable (${INITIAL_BALANCE_TEMPLATE_HEADERS.join(', ')}).`,
      'MISSING_COLUMNS',
    );
  }

  const dataRows = contentRows.slice(1).filter((row) => row.some((cell) => cell.trim() !== ''));
  if (dataRows.length === 0) {
    throw badRequest(
      'El archivo no contiene filas de datos de saldos iniciales',
      'NO_DATA_ROWS',
    );
  }
  if (dataRows.length > 2000) {
    throw badRequest('La importación no puede superar 2000 filas', 'TOO_MANY_ROWS');
  }

  const rows: InitialBalanceRowInput[] = dataRows.map((row) => {
    const notes = cellValue(row, columnIndexes.get('notes'));
    const departmentCode = cellValue(row, columnIndexes.get('departmentCode'));
    const departmentName = cellValue(row, columnIndexes.get('departmentName'));
    return {
      institutionalId: cellValue(row, columnIndexes.get('institutionalId')),
      balanceDays: decimalCellValue(row, columnIndexes.get('balanceDays')),
      carriedOverDays: decimalCellValue(row, columnIndexes.get('carriedOverDays')),
      evidenceReference: cellValue(row, columnIndexes.get('evidenceReference')),
      notes: notes.length > 0 ? notes : null,
      departmentCode: departmentCode.length > 0 ? departmentCode : null,
      departmentName: departmentName.length > 0 ? departmentName : null,
    };
  });

  return { kind, rows };
}

export function buildInitialBalanceTemplateXlsx(): Buffer {
  return buildXlsxWorkbook([
    { name: 'Saldos', rows: [[...INITIAL_BALANCE_TEMPLATE_HEADERS]] },
    { name: INITIAL_BALANCE_TWO_HOURS_SHEET, rows: INITIAL_BALANCE_TWO_HOURS_ROWS },
  ]);
}

export function buildInitialBalanceTemplateCsv(): Buffer {
  // BOM UTF-8 para que Excel reconozca acentos y comas en español.
  return Buffer.from(
    `\uFEFF"# ${INITIAL_BALANCE_TWO_HOURS_NOTE}"\r\n${INITIAL_BALANCE_TEMPLATE_HEADERS.join(',')}\r\n`,
    'utf8',
  );
}
