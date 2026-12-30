# Base de datos local (PostgreSQL, sin Docker)

**Entorno detectado:** PostgreSQL 17 como servicio Windows `postgresql-x64-17`, escuchando en `localhost:5432`.
No se usa Docker ni contenedores (regla de `AGENTS.md`).

## 1. Crear rol y base de datos de desarrollo

Con un usuario administrador de PostgreSQL (por ejemplo `postgres`). Reemplace `CAMBIAR_PASSWORD` por una contraseña local segura; no la versione.

```powershell
psql -h localhost -U postgres -d postgres
```

```sql
CREATE ROLE rrhh_dev WITH LOGIN PASSWORD 'CAMBIAR_PASSWORD';
CREATE DATABASE rrhh_sistema_dev OWNER rrhh_dev;
```

> **Estado actual (30/12/2026):** verificado. La base `rrhh_sistema_dev` existe en el PostgreSQL 17
> local y tiene aplicadas `0001` a `0012` en `schema_migrations` (incluidas
> `0010_feriados_oficiales_2026_2027.sql`, que fija la política de feriados en `EXCLUIR` y carga el
> calendario nacional 2026/2027, `0011_relacion_laboral_funcionarios.sql`, que agrega la relación
> laboral de funcionarios, y `0012_ci_funcionario.sql`, que agrega el CI del funcionario). La
> conexión de desarrollo usa el usuario `postgres` definido en `.env`; crear el rol dedicado
> `rrhh_dev` queda como recomendación para separar privilegios.

## 2. Configurar `.env`

Copiar `.env.example` a `.env` en la raíz del monorepo y completar:

```dotenv
PORT=3000
NODE_ENV=development
DATABASE_URL=postgresql://postgres:CAMBIAR_PASSWORD@localhost:5432/rrhh_sistema_dev
JWT_SECRET=CAMBIAR_SECRETO_ALEATORIO_DE_AL_MENOS_32_CARACTERES
JWT_ACCESS_TTL_SECONDS=900
REFRESH_TOKEN_TTL_SECONDS=604800
```

- `JWT_SECRET` es obligatorio para arrancar la API (mínimo 32 caracteres). Generar uno aleatorio
  sin imprimirlo ni versionarlo, por ejemplo:
  `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
- `JWT_ACCESS_TTL_SECONDS` (900 por defecto) y `REFRESH_TOKEN_TTL_SECONDS` (604800 por defecto) son
  enteros positivos.
- `.env` está en `.gitignore`; nunca debe subirse al repositorio.

## 3. Aplicar migraciones

```powershell
npm run migrate -w api
```

El runner:

- Crea `schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ)` si no existe.
- Lee `apps/api/migrations/*.sql` ordenados por nombre.
- Ejecuta cada migración pendiente dentro de `BEGIN`/`COMMIT`; hace `ROLLBACK` si falla.
- Registra el archivo aplicado para no repetirlo.

Migraciones existentes:

| Archivo | Contenido |
| --- | --- |
| `0001_base.sql` | Base mínima de control (`schema_migrations`) |
| `0002_etapa2_identidad_organizacion.sql` | `roles`, `permissions`, `role_permissions`, `users`, `user_roles`, `refresh_tokens`, `departments`, `employees`, `employee_supervisors`, `employment_records`, `audit_logs`; catálogo base de roles/permisos (`ADMIN`, `RRHH`, `APROBADOR`, `FUNCIONARIO`) |
| `0003_etapa3_parametrizacion.sql` | `work_schedules`, `schedule_segments`, `employee_schedule_assignments`, `cas_records`, `vacation_entitlement_versions`, `vacation_entitlement_ranges`, `vacation_accrual_versions`, `vacation_accrual_rates`, `work_calendars`, `holidays`, `system_parameters`, `initial_balance_imports`, `vacation_initial_balances`, `vacation_ledger`; catálogos base de escalas/tasas v1 (`PENDING_RRHH`), parámetros pendientes y 8 permisos nuevos |
| `0004_etapa4_motor_saldos.sql` | Extiende `vacation_ledger` (`idempotency_key`, nuevos tipos de movimiento y `CHECK` de signos); crea `vacation_requests`, `vacation_reservations`, `vacation_reprogramming_obligations`, `vacation_balance_adjustments`, `vacation_year_closures`; 6 permisos nuevos de Etapa 4 y su asignación a roles |
| `0005_etapa5_boletas.sql` | Amplía `vacation_requests` a los cuatro tipos de boleta (`start_date`, `end_date`, `portion`, `minutes`, `day_moment`, marcados, `modality`, `rule_snapshot` y `CHECK` por tipo); crea `vacation_request_attachments`; agrega índices y el parámetro `mark_tolerance_minutes = 5` |
| `0006_etapa6_flujo_aprobacion_reprogramaciones.sql` | Flujo de aprobación, historial de estados, bandeja RR. HH. y reprogramaciones |
| `0007_etapa7_correlativo_qr.sql` | Correlativo anual `NNNN/AAAA` y QR de verificación |
| `0008_etapa8_conciliacion.sql` | Reportes administrativos y conciliación de saldos |
| `0009_usuario_nickname.sql` | Agrega `users.username` (obligatorio), backfill con inicial + primer apellido (sufijo numérico por colisión), índice único `users_username_lower_uidx` y `CHECK` de formato `^[a-z0-9][a-z0-9._-]{1,49}$` |
| `0010_feriados_oficiales_2026_2027.sql` | Fija `holiday_in_vacation_range_policy = EXCLUIR` si estaba `NULL`; renombra las gestiones 2026/2027 (`Gestión 2026`/`Gestión 2027`); elimina feriados demo no oficiales de esas gestiones y carga la lista nacional oficial/propuesta (14 fechas 2026 y 11 fechas 2027) con `is_official = true` y referencia normativa en notas |
| `0011_relacion_laboral_funcionarios.sql` | Agrega la relación laboral en `employees` y `employment_records` (`labor_relation_type`, `item_number`, `eventual_months`, `contract_relation_type`) con `CHECK` de coherencia por tipo (`ITEM`, `EVENTUAL`, `CONTRATO`) |
| `0012_ci_funcionario.sql` | Agrega `employees.ci TEXT` (nullable para registros legados) con `CHECK` de formato `employees_ci_format_check`: 6 a 10 caracteres, solo dígitos con letras opcionales al final (`^[0-9]+[A-Z]*$`) |

> **Verificación (30/12/2026):** `0001` a `0012` quedaron aplicadas en `rrhh_sistema_dev`. Una
> segunda ejecución de `npm run migrate -w api` responde «Sin migraciones pendientes». El detalle de esquemas está en `docs/arquitectura/modelo-datos-etapa2.md`,
> `docs/arquitectura/modelo-datos-etapa3.md`, `docs/arquitectura/modelo-datos-etapa4.md` y
> `docs/arquitectura/modelo-datos-etapa5.md`.
>
> **Diagrama vigente de toda la base:** abrir [`docs/arquitectura/diagrama-base-datos.html`](../arquitectura/diagrama-base-datos.html)
> en el navegador (SVG estático, no requiere internet) o revisar
> [`docs/arquitectura/diagrama-base-datos.md`](../arquitectura/diagrama-base-datos.md) (Mermaid).
> Se genera desde el esquema real con `node scripts/generate-db-diagram.mjs` (requiere `DATABASE_URL`
> y, para hornear los SVG, Chrome o Edge instalado).

Para producción (tras compilar): `npm run migrate:prod -w api` (requiere `dist/`).

## 4. Semillas de desarrollo

```powershell
npm run seed:dev -w api
```

`apps/api/src/database/seed.ts` es **idempotente** y está **bloqueado si `NODE_ENV=production`**.
Carga usuarios, funcionarios, unidades y horarios ficticios con dominio `.test`; el calendario usa
la lista nacional oficial/propuesta 2026/2027:

- **4 unidades:** `DIRECCION` (raíz), `RRHH`, `SISTEMAS` y `ADMIN` (hijas de `DIRECCION`).
- **5 funcionarios** (`DIR-001`, `RRHH-001`, `SIS-001`, `SIS-002`, `SIS-003`) con registro inicial
  en `employment_records` y CI demo válido (`1234567`, `2345678`, `3456789`, `4567890LP`,
  `5678901`). El seed también completa `employees.ci` de estos funcionarios demo si estaba nulo y
  no sobrescribe CIs ya cargados.
- **Jerarquía vigente desde `2025-01-02`:** `DIR-001` es superior de `RRHH-001`, `SIS-001`,
  `SIS-002` y `SIS-003`; `SIS-001` es superior de `SIS-002` y `SIS-003`.
- **Horarios demo (Etapa 3):** `CONT-0800` (continuo 08:00–16:00), `DISC-0800` (discontinuo
  08:00–12:00 / 14:00–18:00), `LACT-0930` (lactancia 09:30–12:30 / 14:30–18:30) y `DOC-MANANA`
  (docencia mañana, medio día bloqueado por pendiente #6). Asignaciones demo vigentes: `DIR-001` y
  `RRHH-001` → `CONT-0800`; `SIS-001` → `DISC-0800`; `SIS-002` → `DOC-MANANA`; `SIS-003` →
  `LACT-0930`.
- **CAS y calendario:** el historial CAS se calcula automáticamente para funcionarios demo;
  gestiones `Gestión 2026` y `Gestión 2027` con la lista nacional de feriados oficiales/propuesta
  (2026: 14 fechas con DS 2750/5510/5521; 2027: 11 fechas base pendiente del DS anual). Los
  feriados departamentales/institucionales o adicionales se cargan por alta manual o importación
  desde `/calendario` (ADMIN/RRHH). **No** se precargan saldos iniciales.
  El motor de devengamiento permanece desactivado (`accrual_engine_enabled = false`), la política
  de feriados en rangos de vacaciones es `EXCLUIR` (confirmada el 28/12/2026) y no se precargan
  solicitudes, reservas ni ajustes de saldo.
- **5 usuarios demo** (solo desarrollo local; no usar en producción):

| Usuario (login) | Correo (contacto) | Contraseña | Rol | Funcionario vinculado |
| --- | --- | --- | --- | --- |
| `aquispe` | `admin@agemed.test` | `Demo-Admin-2026!` | `ADMIN` | `DIR-001` |
| `cvargas` | `rrhh@agemed.test` | `Demo-RRHH-2026!` | `RRHH` | `RRHH-001` |
| `dmartinez` | `aprobador@agemed.test` | `Demo-Apro-2026!` | `APROBADOR` | `SIS-001` |
| `mflores` | `funcionario@agemed.test` | `Demo-Func-2026!` | `FUNCIONARIO` | `SIS-002` |
| `jramos` | `funcionario2@agemed.test` | `Demo-Func2-2026!` | `FUNCIONARIO` | `SIS-003` |

El login se realiza con la columna **Usuario** (nickname) y la contraseña; el correo es solo dato
de contacto y ya no autentica. El script imprime usuario, correo y rol, nunca contraseñas. Las
contraseñas se almacenan como hash `scrypt` con sal aleatoria.

## 5. Verificar la API

```powershell
npm run dev:api
Invoke-RestMethod http://localhost:3000/api/health
```

- `database.status = "up"` → `status = "ok"`.
- `database.status = "not_configured"` → falta `DATABASE_URL`.
- `database.status = "down"` → PostgreSQL no responde o credenciales inválidas.
- Si falta `JWT_SECRET` o es más corto que 32 caracteres, el servidor no arranca.
- Con `DATABASE_URL` o `JWT_SECRET` ausentes, los endpoints de negocio responden
  `503 DATABASE_UNAVAILABLE`; `/api/health` sigue disponible.

Prueba rápida de login (PowerShell):

```powershell
$login = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/auth/login `
  -ContentType 'application/json' `
  -Body '{"username":"aquispe","password":"Demo-Admin-2026!"}'
Invoke-RestMethod http://localhost:3000/api/auth/me -Headers @{ Authorization = "Bearer $($login.accessToken)" }
```

Contratos y códigos de error en [`docs/api/`](../api/README.md).

## 6. Backup y restauración (referencia local)

```powershell
pg_dump -h localhost -U postgres -d rrhh_sistema_dev -Fc -f "C:\backups\rrhh_dev_$(Get-Date -Format yyyyMMdd_HHmmss).dump"
pg_restore -h localhost -U postgres -d rrhh_sistema_dev_restore --clean --if-exists "C:\backups\archivo.dump"
```

Probar la restauración antes de usar datos reales. No ejecutar migraciones destructivas en producción sin autorización y backup verificado.
