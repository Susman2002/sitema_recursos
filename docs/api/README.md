# Documentación de la API (Etapa 5)

Todos los endpoints responden JSON con el formato de error uniforme
`{ "error": { "code": "...", "message": "..." } }`. Los contratos TypeScript viven en
`packages/contracts/src/index.ts`.

| Módulo | Base | Documento |
| --- | --- | --- |
| Salud | `GET /api/health` | [`health.md`](./health.md) |
| Autenticación | `/api/auth` | [`auth.md`](./auth.md) |
| Usuarios y roles | `/api/users` | [`users-roles.md`](./users-roles.md) |
| Unidades organizacionales | `/api/departments` | [`departments.md`](./departments.md) |
| Funcionarios y jerarquía | `/api/employees` | [`employees-hierarchy.md`](./employees-hierarchy.md) |
| Horarios y asignaciones | `/api/schedules`, `/api/employees/:id/schedules` | [`schedules.md`](./schedules.md) |
| CAS y reglas de vacaciones | `/api/employees/:id/cas-records`, `/api/vacation-rules` | [`cas-vacation-rules.md`](./cas-vacation-rules.md) |
| Calendario y feriados | `/api/calendar` | [`calendar.md`](./calendar.md) |
| Saldos iniciales | `/api/initial-balances` | [`initial-balances.md`](./initial-balances.md) |
| Saldos, libro de movimientos y cierre anual | `/api/vacation-balances` | [`vacation-balances.md`](./vacation-balances.md) |
| Boletas de permiso y vacaciones | `/api/vacation-requests` | [`vacation-requests.md`](./vacation-requests.md) |
| Auditoría | `/api/audit-logs` | [`audit.md`](./audit.md) |

## Autenticación

1. `POST /api/auth/login` recibe `{ "username": "<nickname>", "password": "<clave>" }`
   (el correo ya no autentica), devuelve `accessToken` (JWT HS256 en memoria) y fija la cookie
   `rrhh_refresh` (`HttpOnly`, `SameSite=Strict`, `Path=/api/auth`).
2. Las peticiones protegidas envían `Authorization: Bearer <accessToken>`.
3. Ante `401`, la web llama una vez a `POST /api/auth/refresh` (con `withCredentials`) para
   rotar la cookie y reintentar la petición original.
4. `POST /api/auth/logout` revoca la cookie y limpia la sesión.

## Matriz de acceso rápida

| Recurso | `ADMIN` | `RRHH` | `APROBADOR` | `FUNCIONARIO` |
| --- | --- | --- | --- | --- |
| `/api/users*` (`users.manage`) | ✓ | — | — | — |
| `/api/audit-logs` (`audit.read`) | ✓ | — | — | — |
| `/api/departments` lectura (`departments.read`) | ✓ | ✓ | ✓ | — |
| `/api/departments` escritura (`departments.write`) | ✓ | ✓ | — | — |
| `/api/employees` lectura total (`employees.read`) | ✓ | ✓ | — | — |
| `/api/employees` escritura (`employees.write`) | ✓ | ✓ | — | — |
| Subordinados propios (`employees.read.scope`) | ✓ | — | ✓ | — |
| Jerarquía (`hierarchy.write`) | ✓ | ✓ | — | — |
| Horarios lectura (`schedules.read`) | ✓ | ✓ | — | — |
| Horarios escritura y asignaciones (`schedules.write`) | ✓ | ✓ | — | — |
| CAS y reglas de vacaciones lectura (`vacation-rules.read`) | ✓ | ✓ | — | — |
| CAS y reglas de vacaciones escritura (`vacation-rules.write`) | ✓ | ✓ | — | — |
| Calendario lectura (`calendar.read`) | ✓ | ✓ | ✓ | ✓ |
| Calendario escritura (`calendar.write`) | ✓ | ✓ | — | — |
| Saldos iniciales lectura/conciliación (`initial-balances.read`) | ✓ | ✓ | — | — |
| Saldos iniciales carga/commit (`initial-balances.write`) | ✓ | ✓ | — | — |
| Saldos de vacaciones lectura (`vacation-balances.read`) | ✓ | ✓ | ✓ (propio y subordinados) | ✓ (propio) |
| Ajustes de saldo (`vacation-balances.adjust`) | ✓ | ✓ | — | — |
| Cierre anual y arrastre (`vacation-balances.carryover`) | ✓ | ✓ | — | — |
| Solicitudes propias (`vacation-requests.write`) | ✓ | ✓ | ✓ | ✓ |
| Aprobar/rechazar solicitudes (`vacation-requests.approve`) | ✓ (subordinados) | — | ✓ (subordinados) | — |
| Consolidar/rechazar RR. HH. (`vacation-requests.consolidate`) | ✓ | ✓ | — | — |
| Ficha propia (`/api/employees/me`, `/:id` propio) | ✓ | ✓ | ✓ | ✓ |
| Cambio de contraseña propia | ✓ | ✓ | ✓ | ✓ |

La autorización se valida siempre en el backend; los guards y la navegación de Angular son
solo experiencia de usuario. Los permisos de aprobación además exigen relación vigente de
superior inmediato (`employee_supervisors`) y nunca permiten autoaprobación. La Etapa 5 incorpora
las pantallas web de saldos y solicitudes, los cuatro tipos de boleta, previsualización, uso,
bloqueo de boleta activa y adjuntos digitalizados validados. El correlativo anual y el QR oficial
corresponden a la Etapa 7.
