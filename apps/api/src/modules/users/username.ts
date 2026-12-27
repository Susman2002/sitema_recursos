function normalizeToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Inicial del primer nombre + primer apellido, sin tildes y en minúsculas.
 * Ej.: "José Tapia" -> "jtapia"; "María José Flores Gutiérrez" -> "mflores".
 */
export function buildUsernameBase(firstName: string, lastName: string): string {
  const firstToken = normalizeToken(firstName.trim().split(/\s+/)[0] ?? '');
  const lastToken = normalizeToken(lastName.trim().split(/\s+/)[0] ?? '');
  if (!firstToken || !lastToken) {
    return 'usuario';
  }
  return `${firstToken.charAt(0)}${lastToken}`.slice(0, 45);
}

/** Devuelve el nickname base o el primero con sufijo numérico disponible. */
export function pickAvailableUsername(base: string, taken: Iterable<string>): string {
  const used = new Set(Array.from(taken, (value) => value.toLowerCase()));
  if (!used.has(base)) {
    return base;
  }
  let suffix = 2;
  while (used.has(`${base}${suffix}`)) {
    suffix += 1;
  }
  return `${base}${suffix}`;
}
