# API — Usuarios y roles (Etapa 2)

**Base:** `/api/users`
**Autenticación:** Bearer obligatorio en todos los endpoints.
**Autorización:** `users.manage`. En el catálogo base solo `ADMIN` posee este permiso; `RRHH` no administra usuarios.
**Contratos:** `RoleSummary`, `UserSummary`, `CreateUserRequest`, `UpdateUserRequest` en `packages/contracts/src/index.ts`.

## 1. Matriz rol → permiso (catálogo base)

| Permiso | `ADMIN` | `RRHH` | `APROBADOR` | `FUNCIONARIO` |
| --- | :---: | :---: | :---: | :---: |
| `users.manage` | ✓ | — | — | — |
| `audit.read` | ✓ | — | — | — |
| `departments.read` | ✓ | ✓ | ✓ | — |
| `departments.write` | ✓ | ✓ | — | — |
| `employees.read` | ✓ | ✓ | — | — |
| `employees.write` | ✓ | ✓ | — | — |
| `employees.read.scope` | ✓ | — | ✓ | — |
| `hierarchy.write` | ✓ | ✓ | — | — |

- Los permisos efectivos se calculan en cada petición desde PostgreSQL (`user_roles` → `role_permissions` → `permissions`).
- Un usuario puede tener varios roles; sus permisos son la unión.
- `ADMIN` y `RRHH` no son equivalentes.

## 2. `GET /api/users/roles`

**Respuesta 200 (`RoleSummary[]`):**

```json
[
  {
    "id": "uuid",
    "code": "ADMIN",
    "name": "Administrador",
    "description": "Jefe de RR. HH. y administración global autorizada"
  }
]
```

## 3. `GET /api/users`

**Respuesta 200 (`UserSummary[]`)**, ordenado por `createdAt` y correo. Nunca incluye `password_hash`.

```json
[
  {
    "id": "uuid",
    "username": "aquispe",
    "email": "admin@agemed.test",
    "firstName": "Ana María",
    "lastName": "Quispe Rojas",
    "active": true,
    "roles": ["ADMIN"],
    "employeeId": "uuid",
    "lastLoginAt": "2026-12-22T04:30:00.000Z",
    "createdAt": "2026-12-22T04:00:00.000Z",
    "updatedAt": "2026-12-22T04:00:00.000Z"
  }
]
```

## 4. `GET /api/users/:id`

**Respuesta 200 (`UserSummary`)**.
**Errores:** `400 VALIDATION_ERROR` (UUID inválido), `404 USER_NOT_FOUND`.

## 5. `POST /api/users`

**Cuerpo (`CreateUserRequest`):**

```json
{
  "email": "nuevo.usuario@agemed.test",
  "firstName": "Nombre",
  "lastName": "Apellido",
  "password": "Clave-Segura-2026!",
  "roles": ["FUNCIONARIO"]
}
```

- `email`: obligatorio, formato válido, máximo 254, se normaliza a minúsculas; unicidad sin distinguir mayúsculas (`users_email_lower_uidx`). Es dato de contacto y no se usa para iniciar sesión.
- `firstName` / `lastName`: obligatorios, 1–100 caracteres (se recortan).
- `password`: 8–128 caracteres; se almacena como hash `scrypt` con sal aleatoria; nunca se devuelve ni audita.
- `roles`: lista no vacía con valores de `ADMIN`, `RRHH`, `APROBADOR`, `FUNCIONARIO` (se deduplican).
- `username` (nickname) es **generado automáticamente** al crear: inicial del primer nombre + primer apellido, sin tildes y en minúsculas (p. ej. `José Tapia` → `jtapia`; `María José Flores Gutiérrez` → `mflores`). Si ya existe, se agrega el primer sufijo numérico libre (`jtapia2`, `jtapia3`, …). No se envía en el cuerpo de alta; se devuelve en la respuesta.
- Crea usuario y asignaciones en una transacción; audita `user.create` (incluye el `username` asignado).

**Respuesta 201 (`UserSummary`)**.
**Errores:** `400 VALIDATION_ERROR`; `409 EMAIL_EXISTS`; `409 USERNAME_EXISTS` (colisión concurrente al reservar el nickname).

## 6. `PATCH /api/users/:id`

**Cuerpo (`UpdateUserRequest`)** — al menos un campo:

```json
{
  "username": "ntapia",
  "firstName": "Nombre",
  "lastName": "Apellido",
  "active": false,
  "roles": ["RRHH"]
}
```

- `username` (opcional): solo `ADMIN` puede corregirlo manualmente. Se recorta, se pasa a minúsculas y debe cumplir `^[a-z0-9][a-z0-9._-]{1,49}$` (2–50 caracteres: letras minúsculas, números, punto, guion o guion bajo). Unicidad sin distinguir mayúsculas (`users_username_lower_uidx`). Cambiar nombres/apellidos no modifica el nickname. Audita `user.update` con `previousUsername` y `username`.
- `active: false` incrementa `token_version` y revoca todos los refresh tokens activos del usuario (cierre de sesiones inmediato).
- Un usuario no puede desactivar su propia cuenta (`400 SELF_DEACTIVATION`) ni quitarse su propio rol `ADMIN` (`400 SELF_ROLE_CHANGE`).
- El cambio de roles reemplaza la lista completa dentro de la transacción y surte efecto en la siguiente petición del usuario afectado.
- Audita `user.update` con campos modificados; no registra contraseñas ni tokens.

**Respuesta 200 (`UserSummary`)**.
**Errores:** `400 VALIDATION_ERROR`, `400 SELF_DEACTIVATION`, `400 SELF_ROLE_CHANGE`, `404 USER_NOT_FOUND`, `409 USERNAME_EXISTS`.

## 7. Reglas de seguridad

- El alta de funcionario con acceso (`POST /api/employees` con `role` y `temporaryPassword`, además del `ci` obligatorio del funcionario) la puede realizar quien tenga `employees.write` (`ADMIN` o `RRHH`), pero solo con roles `RRHH`, `APROBADOR` o `FUNCIONARIO`; `ADMIN` no es asignable por esa vía. El `username` del nuevo usuario es el `institutionalId` en minúsculas; el `ci` es un dato distinto del funcionario y su contraseña temporal se hashea con `scrypt`.
- No existe endpoint para leer `password_hash` ni para cambiar la contraseña de otro usuario desde administración.
- No existe borrado físico de usuarios; la baja es lógica (`active = false`).
- El correo de un usuario no se modifica por API en esta etapa.
- El `username` se genera en el alta y solo puede corregirse manualmente mediante `PATCH` (permiso `users.manage`, es decir `ADMIN`).
