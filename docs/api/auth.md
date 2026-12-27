# API — Autenticación (Etapa 2)

**Base:** `/api/auth`
**Contratos:** `AuthResponse`, `AuthUser`, `LoginRequest`, `ChangePasswordRequest`, `RoleCode`, `PermissionCode` en `packages/contracts/src/index.ts`.
**Errores:** formato uniforme `{ "error": { "code": "...", "message": "..." } }`.

## 1. `POST /api/auth/login`

**Autenticación:** pública (no requiere Bearer).
**Cuerpo (`LoginRequest`):**

```json
{ "username": "mflores", "password": "Demo-Func-2026!" }
```

**Respuesta 200 (`AuthResponse`)** + cookie `rrhh_refresh`:

```json
{
  "accessToken": "<jwt HS256>",
  "tokenType": "Bearer",
  "expiresIn": 900,
  "user": {
    "id": "uuid",
    "username": "mflores",
    "email": "funcionario@agemed.test",
    "firstName": "María José",
    "lastName": "Flores Gutiérrez",
    "roles": ["FUNCIONARIO"],
    "permissions": [],
    "employeeId": "uuid"
  }
}
```

- `expiresIn` es `JWT_ACCESS_TTL_SECONDS` (900 s por defecto).
- El access token es un JWT HS256 con `sub`, `ver` (`token_version`), `iat`, `exp`; se conserva solo en memoria en la web.
- La cookie `rrhh_refresh` contiene un token opaco aleatorio (32 bytes base64url). En la base solo se guarda su hash SHA-256. Atributos: `HttpOnly`, `SameSite=Strict`, `Path=/api/auth`, `Max-Age=REFRESH_TOKEN_TTL_SECONDS` (604800 s por defecto) y `Secure` cuando `NODE_ENV=production`.
- El ingreso es únicamente con `username` y contraseña; el correo es un dato de contacto y no autentica. Los usuarios existentes usan su nickname; los funcionarios creados con acceso desde `POST /api/employees` usan su Identificador institucional (`institutionalId`) en minúsculas como `username`, por lo que pueden escribir su Identificador tal cual (por ejemplo `FUN-002`).
- El `username` se recorta, se pasa a minúsculas y debe cumplir `^[a-z0-9][a-z0-9._-]{1,49}$` (2 a 50 caracteres). La contraseña no se recorta.
- Se registra `auth.login` en `audit_logs` (`SUCCESS` o `FAILURE`) sin contraseña ni token.

**Errores:**

| HTTP | `code` | Cuándo |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Cuerpo inválido, `username` con formato inválido (incluye correo) o contraseña vacía |
| 400 | `INVALID_JSON` | Cuerpo no es JSON válido |
| 401 | `INVALID_CREDENTIALS` | Usuario inexistente, contraseña incorrecta o usuario inactivo (mismo código y mensaje) |
| 429 | `TOO_MANY_ATTEMPTS` | 5 intentos fallidos por nombre de usuario en 5 minutos (bloqueo temporal en memoria) |
| 503 | `DATABASE_UNAVAILABLE` | Falta `DATABASE_URL` o `JWT_SECRET` al iniciar la API |

## 2. `POST /api/auth/refresh`

**Autenticación:** cookie `rrhh_refresh` (el cuerpo se ignora; la web envía `{}`).
**Respuesta 200 (`AuthResponse`)** + nueva cookie `rrhh_refresh` rotada.

- Busca el hash del token con `FOR UPDATE` dentro de una transacción.
- Si es válido, no está revocado ni vencido y el usuario está activo: crea un token nuevo, marca el anterior como revocado con `replaced_by_id` y devuelve un nuevo access token.
- **Reutilización:** si se presenta un token ya revocado, se revocan todos los refresh tokens activos del usuario, se registra auditoría `DENIED` (`refresh_token_reuse`) y se responde 401.
- Token vencido o usuario inactivo: se revoca ese token y se responde 401.

**Errores:**

| HTTP | `code` | Cuándo |
| --- | --- | --- |
| 401 | `REFRESH_TOKEN_INVALID` | Cookie ausente, token inexistente, revocado, vencido, reutilizado o usuario inactivo |
| 503 | `DATABASE_UNAVAILABLE` | API sin base de datos o secreto configurado |

## 3. `POST /api/auth/logout`

**Autenticación:** cookie `rrhh_refresh` (opcional).
**Respuesta 204** sin cuerpo; limpia la cookie. Si la cookie identifica un token activo, lo revoca y audita `auth.logout`; si no hay cookie o ya estaba revocado, responde igualmente 204 (idempotente).

## 4. `GET /api/auth/me`

**Autenticación:** `Authorization: Bearer <accessToken>`.
**Respuesta 200 (`AuthUser`):**

```json
{
  "id": "uuid",
  "username": "mflores",
  "email": "funcionario@agemed.test",
  "firstName": "María José",
  "lastName": "Flores Gutiérrez",
  "roles": ["FUNCIONARIO"],
  "permissions": [],
  "employeeId": "uuid"
}
```

En cada petición autenticada el middleware valida la firma HS256, el vencimiento (`exp`), que el usuario exista y esté activo y que `ver` coincida con `users.token_version`; luego recarga roles y permisos desde PostgreSQL. Un cambio de roles se refleja en la siguiente petición.

**Errores:**

| HTTP | `code` | Cuándo |
| --- | --- | --- |
| 401 | `TOKEN_REQUIRED` | Falta el header Bearer o el token está vacío |
| 401 | `TOKEN_INVALID` | Firma/estructura inválida o sesión revocada (`token_version` distinto o usuario inactivo) |
| 401 | `TOKEN_EXPIRED` | `exp` ya pasó |

## 5. `POST /api/auth/change-password`

**Autenticación:** Bearer.
**Cuerpo (`ChangePasswordRequest`):**

```json
{ "currentPassword": "Demo-Func-2026!", "newPassword": "Nueva-Clave-2026!" }
```

- Política vigente: nueva contraseña de 8 a 128 caracteres y distinta de la actual.
- Verifica la contraseña actual; si falla registra auditoría `FAILURE` y responde 400 `CURRENT_PASSWORD_INVALID`.
- En transacción: actualiza `password_hash`, incrementa `token_version` (invalida access tokens previos), revoca todos los refresh tokens activos del usuario y audita `auth.change_password`.
- **Respuesta 204** sin cuerpo; limpia la cookie `rrhh_refresh`.

**Errores:**

| HTTP | `code` | Cuándo |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Campos faltantes, política de contraseña o nueva igual a la actual |
| 400 | `CURRENT_PASSWORD_INVALID` | Contraseña actual incorrecta |
| 401 | `TOKEN_REQUIRED` / `TOKEN_INVALID` / `TOKEN_EXPIRED` | Token ausente, inválido o vencido |
| 503 | `DATABASE_UNAVAILABLE` | API sin base de datos o secreto configurado |

## 6. Códigos de error transversales

| HTTP | `code` | Descripción |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR`, `INVALID_JSON` | Entrada inválida (validación manual en backend) |
| 401 | `TOKEN_REQUIRED`, `TOKEN_INVALID`, `TOKEN_EXPIRED`, `REFRESH_TOKEN_INVALID`, `INVALID_CREDENTIALS` | Autenticación |
| 403 | `FORBIDDEN` | Autenticado sin permiso o sin alcance sobre el recurso |
| 404 | `NOT_FOUND` | Ruta inexistente |
| 409 | códigos de conflicto por recurso | Ver documentos de cada módulo |
| 429 | `TOO_MANY_ATTEMPTS` | Bloqueo temporal de login |
| 500 | `INTERNAL_ERROR` | Fallo no controlado sin filtrar detalles internos |
| 503 | `DATABASE_UNAVAILABLE` | Servicio de negocio sin configuración de BD/JWT |
