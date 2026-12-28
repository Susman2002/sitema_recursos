/** Decodifica CSV UTF-8 (con o sin BOM) y tolera archivos ANSI/latin1 de Excel. */
export function decodeCsvText(buffer: Buffer): string {
  let text = buffer.toString('utf8');
  if (text.includes('\uFFFD')) {
    text = buffer.toString('latin1');
  }
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  return text;
}

function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? '';
  let bestDelimiter = ',';
  let bestCount = -1;
  for (const delimiter of [',', ';', '\t']) {
    const count = firstLine.split(delimiter).length - 1;
    if (count > bestCount) {
      bestCount = count;
      bestDelimiter = delimiter;
    }
  }
  return bestDelimiter;
}

/** Parser CSV simple con soporte de comillas, comillas escapadas y saltos CRLF/LF. */
export function parseCsv(buffer: Buffer): string[][] {
  const text = decodeCsvText(buffer);
  if (text.trim().length === 0) {
    return [];
  }
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldStarted = false;

  const pushField = () => {
    row.push(field);
    field = '';
    fieldStarted = false;
  };
  const pushRow = () => {
    pushField();
    if (row.some((cell) => cell.trim() !== '')) {
      rows.push(row);
    }
    row = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? '';
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && !fieldStarted && field.length === 0) {
      inQuotes = true;
      fieldStarted = true;
      continue;
    }
    if (char === delimiter) {
      pushField();
      continue;
    }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') {
        index += 1;
      }
      pushRow();
      continue;
    }
    field += char;
    fieldStarted = true;
  }
  if (field.length > 0 || row.length > 0 || fieldStarted) {
    pushRow();
  }
  return rows;
}
