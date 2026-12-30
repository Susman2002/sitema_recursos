import { badRequest } from './errors.js';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function requireObject(value: unknown, field = 'cuerpo'): Record<string, unknown> {
  if (!isRecord(value)) {
    throw badRequest(`El ${field} debe ser un objeto JSON`);
  }
  return value;
}

export function requiredString(
  value: unknown,
  field: string,
  options: { min?: number; max?: number } = {},
): string {
  if (typeof value !== 'string') {
    throw badRequest(`El campo ${field} es obligatorio y debe ser texto`);
  }
  const trimmed = value.trim();
  const min = options.min ?? 1;
  const max = options.max ?? 200;
  if (trimmed.length < min || trimmed.length > max) {
    throw badRequest(`El campo ${field} debe tener entre ${min} y ${max} caracteres`);
  }
  return trimmed;
}

export function optionalString(
  value: unknown,
  field: string,
  options: { max?: number; nullable?: boolean } = {},
): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    if (options.nullable === false) {
      throw badRequest(`El campo ${field} no puede ser nulo`);
    }
    return null;
  }
  if (typeof value !== 'string') {
    throw badRequest(`El campo ${field} debe ser texto`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const max = options.max ?? 200;
  if (trimmed.length > max) {
    throw badRequest(`El campo ${field} no puede superar ${max} caracteres`);
  }
  return trimmed;
}

const PERSON_NAME_PATTERN = /^[\p{L} ]+$/u;

export function requiredPersonName(value: unknown, field: string): string {
  const name = requiredString(value, field, { max: 100 });
  if (!PERSON_NAME_PATTERN.test(name)) {
    throw badRequest(`El campo ${field} solo debe contener letras y espacios`);
  }
  return name;
}

const PHONE_PATTERN = /^\d{1,8}$/;

export function optionalPhone(value: unknown, field = 'phone'): string | null | undefined {
  const phone = optionalString(value, field, { max: 50 });
  if (phone === undefined || phone === null) {
    return phone;
  }
  if (!PHONE_PATTERN.test(phone)) {
    throw badRequest(`El campo ${field} solo puede contener números y un máximo de 8 dígitos`);
  }
  return phone;
}

const CI_PATTERN = /^\d+[A-Z]*$/;

export function requiredCi(value: unknown, field = 'ci'): string {
  if (typeof value !== 'string') {
    throw badRequest(`El campo ${field} es obligatorio y debe ser texto`);
  }
  const ci = value.trim().toUpperCase();
  if (ci.length < 6 || ci.length > 10 || !CI_PATTERN.test(ci)) {
    throw badRequest(
      `El campo ${field} debe tener entre 6 y 10 caracteres, solo números y letras al final (nunca al inicio)`,
    );
  }
  return ci;
}

const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{1,49}$/;

export function requiredUsername(value: unknown, field = 'username'): string {
  const username = requiredString(value, field, { max: 50 }).toLowerCase();
  if (!USERNAME_PATTERN.test(username)) {
    throw badRequest(
      `El campo ${field} debe tener entre 2 y 50 caracteres y solo usar letras minúsculas, números, punto, guion o guion bajo`,
    );
  }
  return username;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function requiredEmail(value: unknown, field = 'email'): string {
  const email = requiredString(value, field, { max: 254 }).toLowerCase();
  if (!EMAIL_PATTERN.test(email)) {
    throw badRequest(`El campo ${field} no tiene un formato de correo válido`);
  }
  return email;
}

export function optionalEmail(value: unknown, field = 'email'): string | null | undefined {
  const email = optionalString(value, field, { max: 254 });
  if (email === undefined || email === null) {
    return email;
  }
  const normalized = email.toLowerCase();
  if (!EMAIL_PATTERN.test(normalized)) {
    throw badRequest(`El campo ${field} no tiene un formato de correo válido`);
  }
  return normalized;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function requiredUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw badRequest(`El campo ${field} debe ser un UUID válido`);
  }
  return value;
}

export function optionalUuid(value: unknown, field: string): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null || value === '') {
    return null;
  }
  return requiredUuid(value, field);
}

export function requiredBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw badRequest(`El campo ${field} debe ser verdadero o falso`);
  }
  return value;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Valida una fecha calendario YYYY-MM-DD y que exista realmente. */
export function requiredDate(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw badRequest(`El campo ${field} debe ser una fecha YYYY-MM-DD`);
  }
  const trimmed = value.trim();
  const match = DATE_PATTERN.exec(trimmed);
  if (!match) {
    throw badRequest(`El campo ${field} debe tener formato YYYY-MM-DD`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw badRequest(`El campo ${field} no es una fecha válida`);
  }
  return trimmed;
}

export function optionalDate(value: unknown, field: string): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null || value === '') {
    return null;
  }
  return requiredDate(value, field);
}

export function requiredEnum<T extends string>(
  value: unknown,
  field: string,
  allowed: readonly T[],
): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw badRequest(`El campo ${field} debe ser uno de: ${allowed.join(', ')}`);
  }
  return value as T;
}

export function requireArray(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) {
    throw badRequest(`El campo ${field} debe ser una lista`);
  }
  return value;
}

export function optionalLimit(value: unknown, fallback = 100, max = 200): number {
  if (value === undefined) {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw badRequest(`El parámetro limit debe ser un entero entre 1 y ${max}`);
  }
  return parsed;
}
