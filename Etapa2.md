# Etapa 2 — Modelo de datos, autenticación y control de acceso

**Fecha:** 22 de diciembre de 2026
**Rama de trabajo:** `etapa-2` (creada desde `etapa-1`)
**Estado:** Completada con pendientes documentados (ver sección 6). Migración `0002` aplicada y
verificada en PostgreSQL local; semillas demo cargadas en desarrollo.
**Alcance del plan:** Etapa 2 (Fases 2.1 modelado de datos y migraciones, 2.2 autenticación,
2.3 roles/permisos, 2.4 funcionarios/unidades/jerarquía).

---

## 1. Resumen de lo realizado

| Fase | Entregable | Estado |
| --- | --- | --- |
| 2.1 Modelo de datos | ADR-003 (`pg` directo + `node:crypto`), diagrama ER y diccionario en `docs/arquitectura/modelo-datos-etapa2.md`, migración `0002_etapa2_identidad_organizacion.sql` | Hecho: migración aplicada en `rrhh_sistema_dev` |
| 2.2 Autenticación | Hash `scrypt` nativo, JWT HS256 con expiración, refresh token opaco rotado en cookie `HttpOnly`, logout, cambio de contraseña, bloqueo temporal por intentos, pantalla de login y guards/interceptor Angular, pruebas | Hecho |
| 2.3 Roles y permisos | Catálogo `ADMIN`, `RRHH`, `APROBADOR`, `FUNCIONARIO`; matriz de permisos en BD; `users.manage`, `audit.read`, `departments.*`, `employees.*`, `hierarchy.write`; gestión de usuarios/roles en API y web; pruebas negativas | Hecho |
| 2.4 Organización y jerarquía | CRUD de unidades organizacionales y funcionarios, historial laboral (`employment_records`), jerarquía de superior inmediato con vigencia/historial (`employee_supervisors`), pantallas Angular y pruebas de alcance | Hecho |

---

## 2. Cómo se hizo (paso a paso)

### 2.1 Base de datos y migraciones (Fase 2.1)

- **Stack aprobado por el responsable:** `pg` directo con SQL parametrizado (sin ORM), migraciones
  SQL versionadas, criptografía nativa de Node.js (`scrypt`, `crypto.createHmac`,
  `timingSafeEqual`, `randomBytes`) y **sin instalar librerías nuevas**.
- `docs/decisiones/ADR-003-acceso-datos-auth-nativa.md` registra la decisión; `ADR-002` quedó
  marcado con la nota de que ORM/JWT se resolvieron en ADR-003.
- `apps/api/src/database/pool.ts`: pool compartido, helpers `queryOne`, `withTransaction`
  (`BEGIN`/`COMMIT`/`ROLLBACK` sobre cliente dedicado) y detección de unicidad (`23505`).
- `apps/api/migrations/0002_etapa2_identidad_organizacion.sql` crea:
  - Identidad/acceso: `roles`, `permissions`, `role_permissions`, `users` (con
    `token_version`, `active`, `last_login_at`, auditoría de alta/modificación), `user_roles`,
    `refresh_tokens` (hash SHA-256, `expires_at`, `revoked_at`, `replaced_by_id`).
  - Organización: `departments` (jerarquía con `parent_id`, `active`), `employees` (`DATE` para
    fechas calendario, `TIMESTAMPTZ` para instantes, vínculo opcional `user_id` único),
    `employee_supervisors` (vigencia `[valid_from, valid_to]`, sin auto-supervisión, sin
    superposición), `employment_records` (historial laboral).
  - Auditoría: `audit_logs` (`BIGSERIAL`, actor, acción, entidad, resultado, detalle JSONB,
    fecha).
  - Catálogo base: 4 roles y 8 permisos. Matriz inicial: `ADMIN` todos los permisos; `RRHH`
    `departments.read/write`, `employees.read/write`, `hierarchy.write`; `APROBADOR`
    `departments.read`, `employees.read.scope`; `FUNCIONARIO` sin permisos administrativos.
  - Sin tablas de saldos, tasas, boletas, horarios, calendario, QR ni reprogramaciones (fuera de
    alcance y sujetas a definiciones pendientes de RR. HH.).
- **Verificación local:** `0002` quedó registrada en `schema_migrations`; ejecutar
  `npm run migrate -w api` de nuevo responde «Sin migraciones pendientes».

### 2.2 Semillas de desarrollo

- `apps/api/src/database/seed.ts` bloqueado cuando `NODE_ENV=production`, idempotente y con datos
  ficticios de dominio `.test`: 5 usuarios demo (ADMIN, RRHH, APROBADOR, dos FUNCIONARIO),
  4 unidades (`DIRECCION`, `RRHH`, `SISTEMAS`, `ADMIN`), 5 funcionarios y asignaciones de superior
  vigentes desde `2025-01-02`.
- El script imprime solo correos y roles, nunca contraseñas. Credenciales y detalle en
  `docs/operacion/base-de-datos-local.md`.
- Ejecución verificada: primera carga y segunda ejecución idempotente sin duplicados.

### 2.3 Autenticación (Fase 2.2)

- `apps/api/src/auth/password.ts`: `scrypt` (`N=16384, r=8, p=1`, sal aleatoria de 16 bytes, clave
  de 64 bytes, comparación `timingSafeEqual`), formato `scrypt$N$r$p$salt$derived`; política
  vigente 8–128 caracteres.
- `apps/api/src/auth/jwt.ts`: JWT HS256 con payload `sub`, `ver`, `iat`, `exp`; rechaza firma
  alterada, algoritmo distinto de HS256, `alg: none`, tokens malformados y vencidos
  (`TOKEN_EXPIRED`).
- `apps/api/src/auth/cookies.ts`: refresh token opaco de 32 bytes (base64url), cookie
  `rrhh_refresh` (`HttpOnly`, `SameSite=Strict`, `Path=/api/auth`, `Secure` en producción).
  En BD solo se guarda el hash SHA-256.
- `apps/api/src/modules/auth/auth.service.ts`:
  - Login con normalización de correo, hash dummy para mitigar diferencias de tiempo cuando el
    correo no existe, mensaje/código genéricos (`401 INVALID_CREDENTIALS`) y bloqueo temporal en
    memoria tras 5 fallos por correo en 5 minutos (`429 TOO_MANY_ATTEMPTS`).
  - **Refresh con rotación transaccional** (`SELECT ... FOR UPDATE`): emite token nuevo, revoca el
    anterior y enlaza `replaced_by_id`. La reutilización de un token revocado revoca todas las
    sesiones activas del usuario y audita `DENIED`.
  - Logout idempotente (`204`) que revoca la cookie si está activa y la limpia.
  - Cambio de contraseña: valida contraseña actual, guarda nuevo hash, incrementa `token_version`
    (invalida access tokens previos), revoca refresh tokens y limpia cookie.
- `apps/api/src/modules/auth/auth.middleware.ts`: en cada petición valida el Bearer contra
  `JWT_SECRET`, comprueba usuario activo y `ver === token_version`, y **recarga roles y permisos
  desde PostgreSQL** (los cambios de rol se reflejan en la siguiente petición).
- Endpoints en `docs/api/auth.md`: `/api/auth/login`, `/refresh`, `/logout`, `/me`,
  `/change-password`.
- Frontend:
  - `AuthService` guarda access token y usuario solo en memoria (signals); nunca en
    `localStorage`/`sessionStorage`.
  - `authInterceptor` añade `withCredentials`, adjunta `Bearer` y ante un `401` llama una sola vez
    a `/api/auth/refresh` (con `shareReplay` para peticiones concurrentes) y reintenta la petición
    original; si el refresh falla, limpia sesión y redirige a `/login`.
  - `authGuard`, `publicOnlyGuard` y `permissionGuard` son controles de UX; la autorización real
    vive en el backend.
  - `provideAppInitializer` intenta restaurar la sesión al arrancar mediante `/auth/refresh`.
  - Pantalla `Login` con validación local, estado de carga, mensaje de error y bloqueo de doble
    envío; layout `Shell` con navegación filtrada por permisos, cambio de contraseña en diálogo y
    cierre de sesión.

### 2.4 Roles, permisos y usuarios (Fase 2.3)

- Matriz rol→permiso aplicada en la migración y documentada en `docs/api/users-roles.md`.
  `ADMIN` y `RRHH` **no** son equivalentes: solo `ADMIN` posee `users.manage` y `audit.read`.
- `requirePermission` protege cada endpoint; además los servicios validan reglas por recurso.
- Endpoints de usuarios (`/api/users`, `/api/users/roles`, `/api/users/:id`) solo con
  `users.manage`:
  - Alta con roles válidos no vacíos, correo único sin distinguir mayúsculas, contraseña con hash
    `scrypt`; nunca se expone `password_hash`.
  - Modificación de nombres, estado activo y roles; un usuario no puede desactivarse ni quitarse
    su propio rol `ADMIN`; desactivar incrementa `token_version` y revoca refresh tokens.
  - Baja lógica; sin borrado físico.
- Pantalla `Usuarios y roles` en Angular: listado, alta, edición de nombres/estado/roles; oculta
  acciones sin permiso (aunque el backend siempre valida).
- Auditoría (`audit_logs`): acciones de login, refresh (reutilización), logout, cambio de
  contraseña, usuarios, unidades, funcionarios y jerarquía; sin contraseñas, hashes, tokens ni CI.
  Consulta solo con `audit.read` vía `GET /api/audit-logs` (`limit` 1–200, por defecto 100).

### 2.5 Funcionarios, unidades y jerarquía (Fase 2.4)

- `departments`: CRUD con código normalizado a mayúsculas (`^[A-Z0-9][A-Z0-9_-]{0,29}$`),
  unicidad, unidad padre existente, prevención de ciclos con consulta recursiva y baja lógica.
- `employees`:
  - Alta con identificador institucional único, unidad existente, fechas reales `YYYY-MM-DD`,
    vínculo opcional a usuario; crea registro inicial en `employment_records` dentro de la misma
    transacción.
  - Modificación de datos administrativos; si cambia unidad, cargo, antigüedad reconocida o estado
    laboral, agrega un nuevo registro de historial con fecha efectiva `CURRENT_DATE` y nota
    «Actualización administrativa»; no sobrescribe historial.
  - Lectura: `employees.read` (ADMIN/RRHH) para listado y fichas; `APROBADOR` con
    `employees.read.scope` solo accede a subordinados **vigentes** y a su propia ficha si está
    vinculado; `FUNCIONARIO` solo a su propia ficha (`/me`, `/:id` propio, historial y superiores).
- `employee_supervisors`:
  - Asignación con `validFrom`/`validTo`, sin auto-supervisión, superior existente y `ACTIVO`, sin
    superposición de rangos inclusivos para el mismo funcionario (`409 SUPERVISOR_OVERLAP`),
    también respaldado por restricción única en BD.
  - Cierre/ajuste de vigencia mediante `PATCH .../supervisors/:assignmentId` con `validTo`
    obligatorio (puede ser `null`), manteniendo historial.
  - Pantalla `Jerarquías` para asignar y cerrar vigencias; pantalla `Funcionarios` con listado y
    ficha/historial; pantalla `Unidades` para CRUD.
- Contratos documentados en `docs/api/departments.md`, `docs/api/employees-hierarchy.md` y
  `docs/api/audit.md`.

### 2.6 Contratos y documentación

- `packages/contracts/src/index.ts` ampliado con tipos de roles, permisos, auth, usuarios,
  departamentos, funcionarios, historial, jerarquía y auditoría (compartidos API/web).
- `docs/arquitectura/modelo-datos-etapa2.md`: diagrama ER y diccionario de datos de la migración
  `0002`, más lista explícita de tablas diferidas.
- `docs/api/README.md` (índice y matriz de acceso), `auth.md`, `users-roles.md`, `departments.md`,
  `employees-hierarchy.md`, `audit.md`; `health.md` actualizado.
- `README.md`, `docs/operacion/base-de-datos-local.md`, `docs/requisitos/matriz-requisitos.md` y
  `docs/requisitos/pendientes-rrhh.md` actualizados.

---

## 3. Archivos creados / modificados

### Raíz y documentación

- Modificados: `.env.example`, `README.md`, `docs/api/health.md`,
  `docs/decisiones/ADR-002-api-contratos.md`, `docs/operacion/base-de-datos-local.md`,
  `docs/requisitos/matriz-requisitos.md`, `docs/requisitos/pendientes-rrhh.md`.
- Creados: `Etapa2.md`, `docs/decisiones/ADR-003-acceso-datos-auth-nativa.md`,
  `docs/arquitectura/modelo-datos-etapa2.md`, `docs/api/README.md`, `docs/api/auth.md`,
  `docs/api/users-roles.md`, `docs/api/departments.md`,
  `docs/api/employees-hierarchy.md`, `docs/api/audit.md`.
- `.env` local (ignorado por Git) recibió un `JWT_SECRET` aleatorio generado sin imprimirlo; no se
  versionó ningún secreto.

### Contratos

- `packages/contracts/src/index.ts`

### API (`apps/api`)

- Modificados: `package.json` (script de pruebas), `src/app.ts`, `src/config/env.ts`,
  `src/database/seed.ts`, `src/middlewares/errors.ts`, `src/middlewares/request-logger.ts`,
  `src/server.ts`.
- Creados:
  - `migrations/0002_etapa2_identidad_organizacion.sql`
  - `src/auth/password.ts`, `src/auth/jwt.ts`, `src/auth/cookies.ts`
  - `src/database/pool.ts`
  - `src/shared/errors.ts`, `src/shared/http.ts`, `src/shared/validation.ts`
  - `src/modules/auth/auth.repository.ts`, `auth.middleware.ts`, `auth.service.ts`,
    `auth.routes.ts`
  - `src/modules/users/users.service.ts`, `users.routes.ts`
  - `src/modules/organization/departments.service.ts`, `departments.routes.ts`,
    `employees.service.ts`, `employees.routes.ts`
  - `src/modules/audit/audit.service.ts`, `audit.routes.ts`
  - `tests/security.test.ts`, `tests/auth.integration.test.ts`

### Web (`apps/web`)

- Modificados: `src/app/app.config.ts`, `app.css`, `app.html`, `app.routes.ts`, `app.spec.ts`,
  `src/app/core/api-client.ts`, `src/app/pages/home/home.css`, `home.html`, `home.spec.ts`,
  `home.ts`, `src/styles.css`.
- Creados:
  - `src/app/core/auth.service.ts`, `auth.interceptor.ts`, `auth.guards.ts`, `http-error.ts`,
    `auth.service.spec.ts`, `auth.guards.spec.ts`
  - `src/app/layout/shell/shell.ts`, `shell.html`, `shell.css`, `shell.spec.ts`
  - `src/app/pages/login/login.ts`, `login.html`, `login.css`, `login.spec.ts`
  - `src/app/pages/users/users.ts`, `users.html`
  - `src/app/pages/departments/departments.ts`, `departments.html`
  - `src/app/pages/employees/employees.ts`, `employees.html`
  - `src/app/pages/hierarchy/hierarchy.ts`, `hierarchy.html`

---

## 4. Dependencias y migraciones

- **Dependencias nuevas:** ninguna. Se mantiene el stack aprobado (`express`, `pg`, Angular 21,
  PrimeNG 21); la autenticación y validación usan módulos nativos de Node.js.
- **Migraciones creadas:** `apps/api/migrations/0002_etapa2_identidad_organizacion.sql`.
- **Migraciones aplicadas en `rrhh_sistema_dev`:** `0001_base.sql`, `0002_etapa2_identidad_organizacion.sql`.
- **Semillas:** `npm run seed:dev -w api` ejecutado en local (idempotente).

---

## 5. Verificación ejecutada y resultados

| Comprobación | Comando / acción | Resultado |
| --- | --- | --- |
| Migraciones | `npm run migrate -w api` | «Sin migraciones pendientes» (0002 ya aplicada) |
| Semillas | `npm run seed:dev -w api` | Idempotente; sin contraseñas en salida |
| Lint | `npm run lint` | 0 errores |
| Typecheck | `npm run typecheck` | OK en contracts, api y web |
| Pruebas API | `npm run test -w api` | **22/22** pruebas aprobadas, 0 fallidas (health, migrate, security, integración auth/permisos/funcionarios/jerarquía) |
| Pruebas web | `npm run test -w web -- --watch=false` | **6 archivos, 16/16** pruebas aprobadas (auth.service, auth.guards, login, shell, home, app) |
| Build raíz | `npm run build` | OK; bundle inicial web 449.80 kB (103.31 kB estimado) con chunks lazy por pantalla |
| API + web en vivo | `npm run dev:api` y `npm run dev:web` | `GET /api/health` → 200 `ok`/`up` directo y vía proxy `http://localhost:4200/api/health`; web 200 con `<app-root>` |
| Smoke de permisos | Login demo y llamadas con token por rol | Ver detalle abajo |
| Procesos y puertos | Cierre de servidores de desarrollo | Puertos 3000 y 4200 liberados |

### Smoke en vivo (resumen)

- `funcionario@agemed.test`: login 200, `/api/auth/me` 200; `/api/users`, `/api/audit-logs`,
  `/api/departments`, `/api/employees`, `/api/employees/mine/subordinates` → 403;
  `/api/employees/me` → 200.
- `rrhh@agemed.test`: login 200; `/api/departments` 200 (4), `/api/employees` 200 (5);
  `/api/users` 403, `/api/audit-logs` 403; permisos `users.manage=false`, `audit.read=false`.
- `aprobador@agemed.test`: login 200; `/api/employees/mine/subordinates` 200 (2);
  `/api/users` 403, `/api/employees` 403, `POST /api/employees` 403; ficha de subordinado 200 y
  ficha de funcionario ajeno 403.
- `admin@agemed.test`: login 200; `/api/users` 200 (5), `/api/users/roles` 200 (4),
  `/api/audit-logs` 200.
- Seguridad: credenciales incorrectas → 401 `INVALID_CREDENTIALS`; sin token → 401
  `TOKEN_REQUIRED`; token inválido → 401 `TOKEN_INVALID`; refresh con rotación 200/200; reutilizar
  el token viejo → 401 `REFRESH_TOKEN_INVALID` y el token rotado deja de servir; logout 204 y
  refresh posterior 401.

Además, las pruebas automatizadas cubren: 429 por bloqueo de intentos, concurrencia de refresh,
cambio de contraseña con revocación de sesiones, desactivación de usuario, cambio de rol con
efecto inmediato, validaciones de fechas/códigos/duplicados, solapamiento de jerarquía y ausencia
de secretos en respuestas y auditoría.

---

## 6. Pendientes y riesgos

1. **Reglas pendientes de RR. HH.:** no se resolvió ni implementó ninguna de las 12 dudas de
   `docs/requisitos/pendientes-rrhh.md`. No hay tablas ni lógica de saldos, devengamiento,
   calendario/feriados, horarios, boletas, QR, adjuntos ni reprogramaciones.
2. **Organigrama y suplencias:** la jerarquía usa datos ficticios de semilla; no hay lógica de
   suplencias, delegaciones ni aprobador de máxima autoridad. La definición oficial sigue
   pendiente.
3. **Contraseñas:** política vigente 8–128 caracteres; no existe recuperación de contraseña
   olvidada ni cambio forzado en primer ingreso (pendientes de definición institucional).
4. **Bloqueo de intentos de login:** es un contador en memoria por proceso; si la API se ejecuta
   con varias instancias deberá usarse un almacenamiento compartido (fuera de alcance actual).
5. **JWT:** un solo `JWT_SECRET` sin `kid` ni rotación de claves; cambiarlo invalida todas las
   sesiones activas. El access token dura 900 s por defecto y los refresh 7 días.
6. **Cookie y CSRF:** el refresh token usa cookie `SameSite=Strict` restringida a `/api/auth` y el
   access token viaja en `Authorization: Bearer` (no en cookie); en producción debe usarse HTTPS
   para activar `Secure` (ya condicionado a `NODE_ENV=production`).
7. **Auditoría:** no existe política de retención/purga de `audit_logs` definida. Los inicios de
   sesión fallidos sin usuario identificado se registran con `actor_user_id` nulo.
8. **Vínculo usuario–funcionario:** es opcional. Un usuario sin funcionario vinculado recibe
   `404 EMPLOYEE_NOT_LINKED` en `/api/employees/me`; la pantalla de inicio lo informa. Definir si
   todo usuario debe tener funcionario queda como observación para RR. HH.
9. **Pruebas de integración:** usan la base local configurada en `.env` y crean/limpian filas
   propias con sufijo aleatorio; si falta `DATABASE_URL` o la migración `0002`, se omiten. No
   usar en producción.
10. **Git:** trabajo local en rama `etapa-2`; **no se hizo push, merge ni rebase**; no se tocó
    `main` ni otras ramas remotas. Se requiere autorización explícita del responsable para push.

---

## 7. Cumplimiento de reglas

- Se trabajó únicamente en la rama local `etapa-2`; no se descartaron cambios ni se usaron
  comandos destructivos.
- No se instalaron librerías nuevas; no se crearon archivos Docker ni configuraciones de
  contenedores.
- No se versionaron secretos: `.env` sigue ignorado y `.env.example` contiene solo marcadores.
- La autorización se valida en backend en cada endpoint y por recurso; los guards de Angular son
  solo UX.
- No se implementaron reglas pendientes de RR. HH. ni cálculos de saldos/asistencia.
- **No se creó ningún pull request.**
