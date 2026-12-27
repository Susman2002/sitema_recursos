import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clearRefreshCookieOptions,
  generateRefreshToken,
  hashRefreshToken,
  parseCookies,
  refreshCookieOptions,
} from '../src/auth/cookies.js';
import { signAccessToken, verifyAccessToken } from '../src/auth/jwt.js';
import { assertPasswordPolicy, hashPassword, verifyPassword } from '../src/auth/password.js';
import { AppError } from '../src/shared/errors.js';
import {
  optionalEmail,
  optionalLimit,
  requiredDate,
  requiredEmail,
  requiredEnum,
  requiredUuid,
  requiredUsername,
} from '../src/shared/validation.js';
import {
  buildUsernameBase,
  pickAvailableUsername,
} from '../src/modules/users/username.js';

const SECRET = 'secreto-de-prueba-con-mas-de-32-caracteres-123456';

test('scrypt: hash y verificación de contraseña', async () => {
  const hash = await hashPassword('Clave-Segura-2026');
  assert.match(hash, /^scrypt\$16384\$8\$1\$/);
  assert.equal(await verifyPassword('Clave-Segura-2026', hash), true);
  assert.equal(await verifyPassword('Clave-Incorrecta-2026', hash), false);
  const secondHash = await hashPassword('Clave-Segura-2026');
  assert.notEqual(secondHash, hash, 'cada hash debe usar una sal distinta');
});

test('scrypt: hashes malformados no lanzan excepción', async () => {
  assert.equal(await verifyPassword('x', 'texto-plano'), false);
  assert.equal(await verifyPassword('x', 'scrypt$0$8$1$c2FsdA$a2V5'), false);
  assert.equal(await verifyPassword('x', 'scrypt$16384$8$1$!!!$!!!'), false);
});

test('política de contraseña: longitud entre 8 y 128 caracteres', () => {
  assert.equal(assertPasswordPolicy('12345678'), '12345678');
  assert.throws(() => assertPasswordPolicy('corta'));
  assert.throws(() => assertPasswordPolicy('a'.repeat(129)));
  assert.throws(() => assertPasswordPolicy(null));
});

test('JWT HS256: firma, verificación y expiración', () => {
  const now = 1_800_000_000;
  const { token, expiresIn } = signAccessToken('user-1', 3, SECRET, 900, now);
  assert.equal(expiresIn, 900);
  const payload = verifyAccessToken(token, SECRET, now + 10);
  assert.equal(payload.sub, 'user-1');
  assert.equal(payload.ver, 3);
  assert.equal(payload.exp, now + 900);

  assert.throws(
    () => verifyAccessToken(token, SECRET, now + 900),
    (error: unknown) => error instanceof AppError && error.code === 'TOKEN_EXPIRED',
  );
});

test('JWT HS256: token alterado, firma distinta o alg none son rechazados', () => {
  const now = 1_800_000_000;
  const { token } = signAccessToken('user-1', 0, SECRET, 900, now);
  const [header, payload, signature] = token.split('.');
  assert.ok(header && payload && signature);
  const tamperedSignature =
    (signature.startsWith('A') ? 'B' : 'A') + signature.slice(1);

  const cases = [
    `${header}.${payload}.${tamperedSignature}`,
    `${header}.${payload}`,
    `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${payload}.${signature}`,
    token,
  ];
  for (let index = 0; index < cases.length; index += 1) {
    const candidate = cases[index];
    assert.ok(candidate);
    assert.throws(
      () => verifyAccessToken(candidate, index === 3 ? 'otro-secreto-distinto' : SECRET, now),
      (error: unknown) => error instanceof AppError && error.status === 401,
    );
  }
});

test('refresh token: aleatorio, hash sha256 y cookies parseadas', () => {
  const a = generateRefreshToken();
  const b = generateRefreshToken();
  assert.notEqual(a, b);
  assert.equal(hashRefreshToken(a).length, 64);
  assert.notEqual(hashRefreshToken(a), a);

  const cookies = parseCookies(`foo=bar; rrhh_refresh=${encodeURIComponent(a)}; roto=%E0%A4%A`);
  assert.equal(cookies['foo'], 'bar');
  assert.equal(cookies['rrhh_refresh'], a);
  assert.ok(cookies['roto']);

  const options = refreshCookieOptions(3600, true);
  assert.equal(options.httpOnly, true);
  assert.equal(options.sameSite, 'strict');
  assert.equal(options.secure, true);
  assert.equal(clearRefreshCookieOptions(false).secure, false);
});

test('validación manual de entradas', () => {
  assert.equal(requiredEmail('  Usuario@Ejemplo.TEST '), 'usuario@ejemplo.test');
  assert.equal(optionalEmail(undefined), undefined);
  assert.equal(optionalEmail(''), null);
  assert.throws(() => requiredEmail('no-es-correo'));

  assert.equal(requiredDate('2024-02-29', 'fecha'), '2024-02-29');
  assert.throws(() => requiredDate('2023-02-29', 'fecha'));
  assert.throws(() => requiredDate('2024-13-01', 'fecha'));

  const uuid = '3f1c2a9e-8b7d-4c6a-9e2f-1a2b3c4d5e6f';
  assert.equal(requiredUuid(uuid, 'id'), uuid);
  assert.throws(() => requiredUuid('123', 'id'));

  assert.equal(requiredEnum('RRHH', 'rol', ['ADMIN', 'RRHH'] as const), 'RRHH');
  assert.throws(() => requiredEnum('OTRO', 'rol', ['ADMIN', 'RRHH'] as const));

  assert.equal(optionalLimit(undefined), 100);
  assert.equal(optionalLimit('25'), 25);
  assert.throws(() => optionalLimit('0'));
  assert.throws(() => optionalLimit('999'));
});

test('nickname: generación, sufijos y validación', () => {
  assert.equal(buildUsernameBase('José', 'Tapia'), 'jtapia');
  assert.equal(buildUsernameBase('María José', 'Flores Gutiérrez'), 'mflores');
  assert.equal(buildUsernameBase('  Diego Andrés ', ' Martínez Pérez '), 'dmartinez');
  assert.equal(buildUsernameBase('Ángel', 'Núñez'), 'anunez');
  assert.equal(buildUsernameBase('!!!', '???'), 'usuario');
  assert.equal(pickAvailableUsername('jtapia', []), 'jtapia');
  assert.equal(pickAvailableUsername('jtapia', ['jtapia']), 'jtapia2');
  assert.equal(pickAvailableUsername('jtapia', ['JTAPIA', 'jtapia2']), 'jtapia3');

  assert.equal(requiredUsername('  MFLores '), 'mflores');
  assert.equal(requiredUsername('usuario_1.prueba-x'), 'usuario_1.prueba-x');
  assert.throws(() => requiredUsername('a'));
  assert.throws(() => requiredUsername('con espacio'));
  assert.throws(() => requiredUsername('correo@agemed.test'));
  assert.throws(() => requiredUsername('a'.repeat(51)));
});
