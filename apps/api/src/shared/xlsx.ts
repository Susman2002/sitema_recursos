import { deflateRawSync, inflateRawSync } from 'node:zlib';

/** Límites defensivos para hojas .xlsx cargadas manualmente (sin dependencias). */
const MAX_ZIP_ENTRY_BYTES = 10 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 500;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    const tableValue = CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0;
    crc = tableValue ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(value: string): string {
  let sanitized = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    const invalid =
      code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d;
    if (!invalid) {
      sanitized += char;
    }
  }
  return sanitized
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_match, entity: string) => {
    switch (entity) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default:
        if (entity.startsWith('#x') || entity.startsWith('#X')) {
          const code = Number.parseInt(entity.slice(2), 16);
          return Number.isFinite(code) ? String.fromCodePoint(code) : _match;
        }
        if (entity.startsWith('#')) {
          const code = Number.parseInt(entity.slice(1), 10);
          return Number.isFinite(code) ? String.fromCodePoint(code) : _match;
        }
        return _match;
    }
  });
}

function columnLetters(index: number): string {
  let value = index + 1;
  let result = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

function columnIndex(reference: string): number | null {
  const match = /^([A-Za-z]+)\d+$/.exec(reference.trim());
  if (!match?.[1]) {
    return null;
  }
  let index = 0;
  for (const char of match[1].toUpperCase()) {
    index = index * 26 + (char.charCodeAt(0) - 64);
  }
  return index - 1;
}

interface ZipInputEntry {
  name: string;
  data: Buffer;
}

function createZip(entries: readonly ZipInputEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
    const crc = crc32(entry.data);
    const compressed = deflateRawSync(entry.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);

    offset += local.length + name.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectory, end]);
}

function buildWorksheetXml(rows: readonly (readonly string[])[]): string {
  const rowXml = rows
    .map((row, rowIndex) => {
      const cells = row
        .map((value, cellIndex) => {
          const reference = `${columnLetters(cellIndex)}${rowIndex + 1}`;
          if (value === '') {
            return `<c r="${reference}"/>`;
          }
          return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    })
    .join('');
  const maxColumns = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const dimension = maxColumns > 0 ? `A1:${columnLetters(maxColumns - 1)}${Math.max(rows.length, 1)}` : 'A1';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<dimension ref="${dimension}"/>
<sheetData>${rowXml}</sheetData>
</worksheet>`;
}

export interface XlsxSheetInput {
  name: string;
  rows: readonly (readonly string[])[];
}

function safeSheetName(name: string, fallbackIndex: number): string {
  return name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || `Hoja${fallbackIndex + 1}`;
}

/** Genera un .xlsx mínimo con una o varias hojas de celdas de texto (sin dependencias). */
export function buildXlsxWorkbook(sheets: readonly XlsxSheetInput[]): Buffer {
  if (sheets.length === 0) {
    throw new Error('El libro .xlsx debe contener al menos una hoja');
  }
  const normalized = sheets.map((sheet, index) => ({
    name: safeSheetName(sheet.name, index),
    rows: sheet.rows,
  }));
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${normalized
  .map(
    (_sheet, index) =>
      `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  )
  .join('\n')}
</Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${normalized
    .map(
      (sheet, index) =>
        `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
    )
    .join('')}</sheets>
</workbook>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${normalized
  .map(
    (_sheet, index) =>
      `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
  )
  .join('\n')}
</Relationships>`;

  const sheetEntries: ZipInputEntry[] = normalized.map((sheet, index) => ({
    name: `xl/worksheets/sheet${index + 1}.xml`,
    data: Buffer.from(buildWorksheetXml(sheet.rows), 'utf8'),
  }));

  return createZip([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRels, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbook, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRels, 'utf8') },
    ...sheetEntries,
  ]);
}

/** Genera un .xlsx mínimo de una sola hoja con celdas de texto (sin dependencias). */
export function buildXlsx(rows: readonly (readonly string[])[], sheetName = 'Hoja1'): Buffer {
  return buildXlsxWorkbook([{ name: sheetName, rows }]);
}

function readZipEntries(buffer: Buffer): Map<string, Buffer> {
  if (buffer.length < 22) {
    throw new Error('El archivo no es un libro .xlsx válido');
  }
  const minimumOffset = Math.max(0, buffer.length - 65_557);
  let endOffset = -1;
  for (let offset = buffer.length - 22; offset >= minimumOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      endOffset = offset;
      break;
    }
  }
  if (endOffset < 0) {
    throw new Error('El archivo no es un libro .xlsx válido (ZIP no encontrado)');
  }
  const entryCount = buffer.readUInt16LE(endOffset + 10);
  const centralOffset = buffer.readUInt32LE(endOffset + 16);
  if (entryCount === 0xffff || centralOffset === 0xffffffff) {
    throw new Error('El libro .xlsx usa ZIP64 y no está soportado');
  }
  if (entryCount > MAX_ZIP_ENTRIES) {
    throw new Error('El libro .xlsx contiene demasiadas partes internas');
  }
  if (centralOffset >= buffer.length) {
    throw new Error('El archivo no es un libro .xlsx válido (directorio central inválido)');
  }

  const entries = new Map<string, Buffer>();
  let cursor = centralOffset;
  let totalUncompressed = 0;
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('El archivo no es un libro .xlsx válido (directorio central dañado)');
    }
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLength;
    if (nameEnd > buffer.length) {
      throw new Error('El archivo no es un libro .xlsx válido (nombre de parte inválido)');
    }
    const name = buffer
      .subarray(nameStart, nameEnd)
      .toString('utf8')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '');
    cursor = nameEnd + extraLength + commentLength;

    totalUncompressed += uncompressedSize;
    if (
      uncompressedSize > MAX_ZIP_ENTRY_BYTES ||
      compressedSize > MAX_ZIP_ENTRY_BYTES ||
      totalUncompressed > MAX_ZIP_TOTAL_BYTES
    ) {
      throw new Error('El archivo .xlsx supera los límites de tamaño descomprimido permitidos');
    }
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error('El archivo no es un libro .xlsx válido (cabecera local dañada)');
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) {
      throw new Error('El archivo no es un libro .xlsx válido (datos incompletos)');
    }
    const compressed = buffer.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(compressed);
    } else if (method === 8) {
      try {
        data = inflateRawSync(compressed, { maxOutputLength: MAX_ZIP_ENTRY_BYTES });
      } catch {
        throw new Error('El archivo no es un libro .xlsx válido (no se pudo descomprimir)');
      }
    } else {
      throw new Error('El libro .xlsx usa un método de compresión no soportado');
    }
    if (name.length > 0) {
      entries.set(name, data);
    }
  }
  return entries;
}

function getAttribute(tagAttributes: string, name: string): string | null {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\s)${escapedName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(
    tagAttributes,
  );
  if (!match) {
    return null;
  }
  return decodeXmlEntities(match[1] ?? match[2] ?? '');
}

function extractTextRuns(xml: string): string {
  const withoutPhonetic = xml.replace(/<[^>]*rPh\b[\s\S]*?<\/[^>]*rPh>/g, '');
  let text = '';
  const pattern = /<(?:[A-Za-z0-9]+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?t>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(withoutPhonetic)) !== null) {
    text += decodeXmlEntities(match[1] ?? '');
  }
  return text;
}

function extractFirstValue(xml: string): string {
  const match = /<(?:[A-Za-z0-9]+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?v>/.exec(xml);
  return match?.[1] !== undefined ? decodeXmlEntities(match[1]) : '';
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) {
    return [];
  }
  const strings: string[] = [];
  const pattern = /<(?:[A-Za-z0-9]+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?si>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) {
    strings.push(extractTextRuns(match[1] ?? ''));
  }
  return strings;
}

function resolveZipPath(baseDirectory: string, target: string): string {
  if (target.startsWith('/')) {
    return target.replace(/^\/+/, '');
  }
  const segments = `${baseDirectory}/${target}`.split('/');
  const resolved: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      resolved.pop();
    } else {
      resolved.push(segment);
    }
  }
  return resolved.join('/');
}

interface WorkbookSheetRef {
  name: string;
  path: string;
}

function resolveWorkbookSheets(entries: Map<string, Buffer>): WorkbookSheetRef[] {
  const workbook = entries.get('xl/workbook.xml')?.toString('utf8');
  const workbookRels = entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8');
  const targets = new Map<string, string>();
  if (workbookRels) {
    const relationshipPattern = /<(?:[A-Za-z0-9]+:)?Relationship\b([^>]*?)\/?>/g;
    let relationshipMatch: RegExpExecArray | null;
    while ((relationshipMatch = relationshipPattern.exec(workbookRels)) !== null) {
      const attributes = relationshipMatch[1] ?? '';
      const id = getAttribute(attributes, 'Id');
      const target = getAttribute(attributes, 'Target');
      if (id && target) {
        targets.set(id, resolveZipPath('xl', target));
      }
    }
  }
  const sheets: WorkbookSheetRef[] = [];
  if (workbook) {
    const sheetPattern = /<(?:[A-Za-z0-9]+:)?sheet\b([^>]*?)\/?>/g;
    let sheetMatch: RegExpExecArray | null;
    let sheetIndex = 0;
    while ((sheetMatch = sheetPattern.exec(workbook)) !== null) {
      const attributes = sheetMatch[1] ?? '';
      const name = getAttribute(attributes, 'name') ?? `Hoja${sheetIndex + 1}`;
      const relationId = getAttribute(attributes, 'r:id') ?? getAttribute(attributes, 'id');
      const path = relationId ? targets.get(relationId) : undefined;
      if (path && entries.has(path)) {
        sheets.push({ name, path });
      }
      sheetIndex += 1;
    }
  }
  if (sheets.length > 0) {
    return sheets;
  }
  const fallback = [...entries.keys()]
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort();
  return fallback.map((path, index) => ({ name: `Hoja${index + 1}`, path }));
}

function parseWorksheetXml(xml: string, sharedStrings: readonly string[]): string[][] {
  const rows: string[][] = [];
  const rowPattern = /<(?:[A-Za-z0-9]+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?row>)/g;
  let rowMatch: RegExpExecArray | null;
  let nextRowIndex = 0;
  while ((rowMatch = rowPattern.exec(xml)) !== null) {
    const rowAttributes = rowMatch[1] ?? '';
    const rowBody = rowMatch[2] ?? '';
    const rowReferenceText = getAttribute(rowAttributes, 'r');
    const rowReference = rowReferenceText ? Number.parseInt(rowReferenceText, 10) : Number.NaN;
    const rowIndex = Number.isInteger(rowReference) && rowReference > 0 ? rowReference - 1 : nextRowIndex;
    nextRowIndex = rowIndex + 1;
    const cells: string[] = [];
    const cellPattern =
      /<(?:[A-Za-z0-9]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?c>)/g;
    let cellMatch: RegExpExecArray | null;
    let nextCellIndex = 0;
    while ((cellMatch = cellPattern.exec(rowBody)) !== null) {
      const attributes = cellMatch[1] ?? '';
      const body = cellMatch[2] ?? '';
      const reference = getAttribute(attributes, 'r');
      const parsedIndex = reference ? columnIndex(reference) : null;
      const cellIndex = parsedIndex === null ? nextCellIndex : parsedIndex;
      nextCellIndex = cellIndex + 1;
      const type = getAttribute(attributes, 't');
      let value: string;
      if (type === 'inlineStr') {
        value = extractTextRuns(body);
      } else if (type === 's') {
        const sharedIndex = Number.parseInt(extractFirstValue(body), 10);
        value = Number.isInteger(sharedIndex) ? (sharedStrings[sharedIndex] ?? '') : '';
      } else if (type === 'b') {
        value = extractFirstValue(body) === '1' ? 'TRUE' : 'FALSE';
      } else if (type === 'e') {
        value = '';
      } else {
        value = extractFirstValue(body);
      }
      while (cells.length < cellIndex) {
        cells.push('');
      }
      cells[cellIndex] = value;
    }
    while (rows.length <= rowIndex) {
      rows.push([]);
    }
    rows[rowIndex] = cells;
  }
  return rows.filter((row) => row.some((cell) => cell.trim() !== ''));
}

/** Lee todas las hojas de un .xlsx y devuelve sus nombres y filas de texto. */
export function readXlsxSheets(buffer: Buffer): { name: string; rows: string[][] }[] {
  if (buffer.length === 0) {
    throw new Error('El archivo está vacío');
  }
  const entries = readZipEntries(buffer);
  const sheetRefs = resolveWorkbookSheets(entries);
  if (sheetRefs.length === 0) {
    throw new Error('El libro .xlsx no contiene una hoja legible');
  }
  const sharedStringsEntry =
    entries.get('xl/sharedStrings.xml') ??
    [...entries.entries()].find(([name]) => /sharedStrings\.xml$/i.test(name))?.[1];
  const sharedStrings = parseSharedStrings(sharedStringsEntry?.toString('utf8'));
  return sheetRefs.map((sheet) => {
    const worksheetXml = entries.get(sheet.path)?.toString('utf8');
    if (!worksheetXml) {
      throw new Error(`No se pudo leer la hoja ${sheet.name} del libro .xlsx`);
    }
    return { name: sheet.name, rows: parseWorksheetXml(worksheetXml, sharedStrings) };
  });
}

/** Lee la primera hoja de un .xlsx y devuelve filas de texto (celdas vacías incluidas). */
export function readXlsx(buffer: Buffer): string[][] {
  return readXlsxSheets(buffer)[0]?.rows ?? [];
}
