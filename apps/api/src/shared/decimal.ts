import { badRequest } from './errors.js';

export interface DecimalLimits {
  min?: string;
  max?: string;
}

export function parseDecimal(
  value: unknown,
  field: string,
  scale: number,
  limits: DecimalLimits & { allowNegative?: boolean } = {},
): bigint {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw badRequest(`El campo ${field} debe ser un número decimal`);
  }
  const raw = typeof value === 'number' ? String(value) : value.trim();
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw badRequest(`El campo ${field} debe ser un número decimal válido`);
  }
  const allowNegative = limits.allowNegative === true;
  const pattern = allowNegative ? /^-?\d+(\.\d+)?$/ : /^\d+(\.\d+)?$/;
  if (!pattern.test(raw)) {
    throw badRequest(
      `El campo ${field} debe ser un decimal válido${allowNegative ? '' : ' no negativo'}`,
    );
  }
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [integerPart = '0', fractionPart = ''] = unsigned.split('.');
  if (fractionPart.length > scale) {
    throw badRequest(`El campo ${field} admite como máximo ${scale} decimales`);
  }
  const scaled =
    BigInt(integerPart + fractionPart.padEnd(scale, '0')) * (negative ? -1n : 1n);
  const min = limits.min !== undefined ? parseDecimal(limits.min, 'min', scale) : undefined;
  const max = limits.max !== undefined ? parseDecimal(limits.max, 'max', scale) : undefined;
  if (min !== undefined && scaled < min) {
    throw badRequest(`El campo ${field} debe ser mayor o igual a ${limits.min}`);
  }
  if (max !== undefined && scaled > max) {
    throw badRequest(`El campo ${field} debe ser menor o igual a ${limits.max}`);
  }
  return scaled;
}

/** Formatea un entero escalado. Con trim=true elimina ceros finales y el punto decimal. */
export function formatScaled(scaled: bigint, scale: number, trim = true): string {
  const negative = scaled < 0n;
  const absolute = negative ? -scaled : scaled;
  if (scale === 0) {
    return `${negative ? '-' : ''}${absolute.toString()}`;
  }
  const digits = absolute.toString().padStart(scale + 1, '0');
  const integerPart = digits.slice(0, -scale);
  let fractionPart = digits.slice(-scale);
  if (trim) {
    fractionPart = fractionPart.replace(/0+$/, '');
  }
  if (fractionPart.length === 0) {
    return `${negative && absolute !== 0n ? '-' : ''}${integerPart}`;
  }
  return `${negative ? '-' : ''}${integerPart}.${fractionPart}`;
}

/** Normaliza un texto NUMERIC devuelto por PostgreSQL para mostrarlo sin ceros innecesarios. */
export function trimDecimalText(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return '0';
  }
  const raw = typeof value === 'number' ? String(value) : value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    return raw;
  }
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [integerPartRaw = '0', fractionPartRaw = ''] = unsigned.split('.');
  const integerPart = integerPartRaw.replace(/^0+(?=\d)/, '');
  const fractionPart = fractionPartRaw.replace(/0+$/, '');
  if (!fractionPart) {
    return `${negative && integerPart !== '0' ? '-' : ''}${integerPart}`;
  }
  return `${negative ? '-' : ''}${integerPart}.${fractionPart}`;
}

/** Clave canónica para comparar valores decimales (p. ej. 15 = 15.00). */
export function decimalKey(value: string | number): string {
  return trimDecimalText(value);
}
