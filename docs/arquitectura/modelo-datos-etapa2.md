# Modelo de datos — Etapa 2 (identidad, control de acceso y organización)

**Migración:** `apps/api/migrations/0002_etapa2_identidad_organizacion.sql`
**Fecha:** 22 de diciembre de 2026
**Alcance:** usuarios, roles, permisos, sesiones de renovación, unidades organizacionales,
funcionarios, historial laboral, jerarquía con vigencia y auditoría. No incluye saldos, tasas,
boletas, horarios, calendario, CAS ni reprogramaciones (etapas posteriores y reglas pendientes de
RR. HH.).

## 1. Diagrama entidad-relación

```mermaid
erDiagram
    ROLES ||--o{ ROLE_PERMISSIONS : tiene
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : asignado
    USERS ||--o{ USER_ROLES : posee
    ROLES ||--o{ USER_ROLES : asignado
    USERS ||--o{ REFRESH_TOKENS : emite
    REFRESH_TOKENS ||--o| REFRESH_TOKENS : reemplaza
    USERS ||--o| EMPLOYEES : vincula
    DEPARTMENTS ||--o{ DEPARTMENTS : contiene
    DEPARTMENTS ||--o{ EMPLOYEES : ubica
    EMPLOYEES ||--o{ EMPLOYMENT_RECORDS : historial
    EMPLOYEES ||--o{ EMPLOYEE_SUPERVISORS : subordinado
    EMPLOYEES ||--o{ EMPLOYEE_SUPERVISORS : superior
    USERS ||--o{ AUDIT_LOGS : actor
    USERS ||--o{ EMPLOYEES : crea_actualiza
    USERS ||--o{ EMPLOYMENT_RECORDS : crea
    USERS ||--o{ EMPLOYEE_SUPERVISORS : crea

    ROLES {
        uuid id PK
        text code UK
        text name
        text description
        timestamptz created_at
    }
    PERMISSIONS {
        uuid id PK
        text code UK
        text description
        timestamptz created_at
    }
    ROLE_PERMISSIONS {
        uuid role_id FK
        uuid permission_id FK
    }
    USERS {
        uuid id PK
        text email
        text first_name
        text last_name
        text password_hash
        boolean active
        integer token_version
        timestamptz last_login_at
        timestamptz created_at
        timestamptz updated_at
        uuid created_by FK
        uuid updated_by FK
    }
    USER_ROLES {
        uuid user_id FK
        uuid role_id FK
        timestamptz assigned_at
        uuid assigned_by FK
    }
    REFRESH_TOKENS {
        uuid id PK
        uuid user_id FK
        text token_hash UK
        timestamptz expires_at
        timestamptz revoked_at
        uuid replaced_by_id FK
        timestamptz created_at
    }
    DEPARTMENTS {
        uuid id PK
        text code UK
        text name
        uuid parent_id FK
        boolean active
        timestamptz created_at
        timestamptz updated_at
    }
    EMPLOYEES {
        uuid id PK
        uuid user_id FK_UK
        text institutional_id UK
        text ci
        text first_name
        text last_name
        text email
        text phone
        uuid department_id FK
        text position
        date hire_date
        date recognized_seniority_date
        text employment_status
        timestamptz created_at
        timestamptz updated_at
        uuid created_by FK
        uuid updated_by FK
    }
    EMPLOYEE_SUPERVISORS {
        uuid id PK
        uuid employee_id FK
        uuid supervisor_id FK
        date valid_from
        date valid_to
        text notes
        timestamptz created_at
        uuid created_by FK
    }
    EMPLOYMENT_RECORDS {
        uuid id PK
        uuid employee_id FK
        date effective_date
        text employment_status
        uuid department_id FK
        text position
        date recognized_seniority_date
        text notes
        timestamptz created_at
        uuid created_by FK
    }
    AUDIT_LOGS {
        bigserial id PK
        uuid actor_user_id FK
        text action
        text entity_type
        text entity_id
        text outcome
        jsonb detail
        timestamptz created_at
    }
```

## 2. Diccionario de datos

### 2.1 Identidad y acceso

| Tabla | Columna | Tipo | Restricciones / notas |
| --- | --- | --- | --- |
| `roles` | `id` | `UUID` | PK, `gen_random_uuid()` |
| `roles` | `code` | `TEXT` | Único; `CHECK` en `ADMIN`, `RRHH`, `APROBADOR`, `FUNCIONARIO` |
| `roles` | `name`, `description` | `TEXT` | Nombre y descripción del catálogo base |
| `roles` | `created_at` | `TIMESTAMPTZ` | `now()` |
| `permissions` | `id` | `UUID` | PK |
| `permissions` | `code` | `TEXT` | Único (`users.manage`, `audit.read`, `departments.read/write`, `employees.read/write/read.scope`, `hierarchy.write`) |
| `permissions` | `description` | `TEXT` | Descripción funcional |
| `role_permissions` | `role_id`, `permission_id` | `UUID` | PK compuesta; FK `ON DELETE CASCADE` |
| `users` | `id` | `UUID` | PK |
| `users` | `username` | `TEXT` | Obligatorio desde `0009_usuario_nickname.sql`; login con nickname; formato `^[a-z0-9][a-z0-9._-]{1,49}$`; índice único `users_username_lower_uidx` sobre `lower(username)` |
| `users` | `email` | `TEXT` | Obligatorio (dato de contacto); índice único `users_email_lower_uidx` sobre `lower(email)` |
| `users` | `first_name`, `last_name` | `TEXT` | Obligatorios (API máximo 100 caracteres) |
| `users` | `password_hash` | `TEXT` | Hash `scrypt`; nunca se expone por API |
| `users` | `active` | `BOOLEAN` | `TRUE` por defecto; baja lógica |
| `users` | `token_version` | `INTEGER` | `>= 0`; se incrementa al cambiar contraseña o desactivar |
| `users` | `last_login_at` | `TIMESTAMPTZ` | Último acceso exitoso; nulo si nunca ingresó |
| `users` | `created_at`, `updated_at` | `TIMESTAMPTZ` | Instantes de alta y última modificación |
| `users` | `created_by`, `updated_by` | `UUID` | FK a `users(id)` `ON DELETE SET NULL` |
| `user_roles` | `user_id`, `role_id` | `UUID` | PK compuesta; FK `ON DELETE CASCADE`; un usuario puede tener varios roles |
| `user_roles` | `assigned_at` | `TIMESTAMPTZ` | `now()` |
| `user_roles` | `assigned_by` | `UUID` | FK a `users(id)` `ON DELETE SET NULL` |
| `refresh_tokens` | `id` | `UUID` | PK |
| `refresh_tokens` | `user_id` | `UUID` | FK a `users(id)` `ON DELETE CASCADE`; índice `(user_id, expires_at)` |
| `refresh_tokens` | `token_hash` | `TEXT` | Único; SHA-256 del token opaco; nunca se guarda el token en claro |
| `refresh_tokens` | `expires_at` | `TIMESTAMPTZ` | Vencimiento |
| `refresh_tokens` | `revoked_at` | `TIMESTAMPTZ` | Nulo si activo; se marca en rotación, logout, reutilización, cambio de contraseña o baja |
| `refresh_tokens` | `replaced_by_id` | `UUID` | FK a `refresh_tokens(id)` `ON DELETE SET NULL`; trazabilidad de rotación |
| `refresh_tokens` | `created_at` | `TIMESTAMPTZ` | `now()` |

### 2.2 Organización, funcionarios y jerarquía

| Tabla | Columna | Tipo | Restricciones / notas |
| --- | --- | --- | --- |
| `departments` | `id` | `UUID` | PK |
| `departments` | `code` | `TEXT` | Único; la API lo normaliza a mayúsculas (formato `^[A-Z0-9_-]{2,30}$`) |
| `departments` | `name` | `TEXT` | Obligatorio (API máximo 150) |
| `departments` | `parent_id` | `UUID` | FK a `departments(id)` `ON DELETE RESTRICT`; índice; la API impide ciclos |
| `departments` | `active` | `BOOLEAN` | `TRUE` por defecto; baja lógica |
| `departments` | `created_at`, `updated_at` | `TIMESTAMPTZ` | Instantes de alta y modificación |
| `employees` | `id` | `UUID` | PK |
| `employees` | `user_id` | `UUID` | Único, FK a `users(id)` `ON DELETE SET NULL`; vínculo opcional con usuario |
| `employees` | `institutional_id` | `TEXT` | Único; identificador institucional/de acceso normalizado a mayúsculas (máx. 50); **no es el CI** |
| `employees` | `ci` | `TEXT` | Agregado por `0012_ci_funcionario.sql`; opcional en BD para registros legados, obligatorio en la API al crear; `CHECK` `employees_ci_format_check`: si no es `NULL`, 6 a 10 caracteres y patrón `^[0-9]+[A-Z]*$` (dígitos con letras opcionales solo al final, nunca al inicio); normalizado a mayúsculas |
| `employees` | `first_name`, `last_name` | `TEXT` | Obligatorios (máx. 100); la API solo acepta letras y espacios |
| `employees` | `email`, `phone` | `TEXT` | Opcionales; email con formato válido; teléfono solo dígitos, máx. 8 |
| `employees` | `department_id` | `UUID` | FK a `departments(id)` `ON DELETE RESTRICT`; índice |
| `employees` | `position` | `TEXT` | Cargo (máx. 150) |
| `employees` | `hire_date` | `DATE` | Fecha de ingreso administrativa (`YYYY-MM-DD`); en el alta se deriva de `recognized_seniority_date` si se omite y la interfaz ya no la solicita |
| `employees` | `recognized_seniority_date` | `DATE` | Fecha reconocida por RR. HH. para antigüedad |
| `employees` | `employment_status` | `TEXT` | `ACTIVO` o `INACTIVO` (baja lógica); por defecto `ACTIVO` |
| `employees` | `created_at`, `updated_at` | `TIMESTAMPTZ` | Instantes de alta y modificación |
| `employees` | `created_by`, `updated_by` | `UUID` | FK a `users(id)` `ON DELETE SET NULL` |
| `employee_supervisors` | `id` | `UUID` | PK |
| `employee_supervisors` | `employee_id` | `UUID` | FK a `employees(id)` `ON DELETE CASCADE`; subordinado |
| `employee_supervisors` | `supervisor_id` | `UUID` | FK a `employees(id)` `ON DELETE RESTRICT`; superior inmediato |
| `employee_supervisors` | `valid_from`, `valid_to` | `DATE` | Vigencia inclusiva; `valid_to` nulo = vigente; `CHECK` `valid_to >= valid_from`; `CHECK` `employee_id <> supervisor_id` |
| `employee_supervisors` | `notes` | `TEXT` | Opcional (máx. 500) |
| `employee_supervisors` | `created_at` | `TIMESTAMPTZ` | `now()` |
| `employee_supervisors` | `created_by` | `UUID` | FK a `users(id)` `ON DELETE SET NULL` |
| `employment_records` | `id` | `UUID` | PK |
| `employment_records` | `employee_id` | `UUID` | FK a `employees(id)` `ON DELETE CASCADE`; índice por `(employee_id, effective_date DESC, created_at DESC)` |
| `employment_records` | `effective_date` | `DATE` | Fecha efectiva del registro (ingreso o fecha de actualización administrativa) |
| `employment_records` | `employment_status` | `TEXT` | `ACTIVO` o `INACTIVO` |
| `employment_records` | `department_id` | `UUID` | FK a `departments(id)` `ON DELETE RESTRICT`; unidad al momento del registro |
| `employment_records` | `position` | `TEXT` | Cargo al momento del registro |
| `employment_records` | `recognized_seniority_date` | `DATE` | Antigüedad reconocida al momento del registro |
| `employment_records` | `notes` | `TEXT` | Motivo/nota (`Registro inicial`, `Actualización administrativa`) |
| `employment_records` | `created_at`, `created_by` | `TIMESTAMPTZ`, `UUID` | Instante y actor del registro |

Restricciones de jerarquía aplicadas por la API dentro de transacciones: no solapamiento de
rangos `[valid_from, valid_to]` para el mismo funcionario (`409 SUPERVISOR_OVERLAP`); el superior
debe existir y estar `ACTIVO`; no se permite auto-supervisión; `valid_to` no puede preceder a
`valid_from`. El historial no se sobrescribe: las asignaciones se crean o se les fija `valid_to`.

### 2.3 Auditoría

| Tabla | Columna | Tipo | Restricciones / notas |
| --- | --- | --- | --- |
| `audit_logs` | `id` | `BIGSERIAL` | PK |
| `audit_logs` | `actor_user_id` | `UUID` | FK a `users(id)` `ON DELETE SET NULL`; nulo si el intento no identifica usuario (por ejemplo login fallido) |
| `audit_logs` | `action` | `TEXT` | Acción (`auth.login`, `auth.refresh`, `auth.logout`, `auth.change_password`, `user.create`, `user.update`, `department.create`, `department.update`, `employee.create`, `employee.update`, `employee.supervisor.assign`, `employee.supervisor.update`) |
| `audit_logs` | `entity_type`, `entity_id` | `TEXT` | Entidad afectada (`user`, `department`, `employee`) |
| `audit_logs` | `outcome` | `TEXT` | `SUCCESS`, `FAILURE` o `DENIED` |
| `audit_logs` | `detail` | `JSONB` | Detalle no sensible (campos modificados, roles, motivo); sin contraseñas, tokens ni CI |
| `audit_logs` | `created_at` | `TIMESTAMPTZ` | `now()`; índices por fecha y por actor |

## 3. Tablas candidatas diferidas

El plan de la Fase 2.1 enumera entidades candidatas de etapas posteriores. Para evitar esquema
prematuro y no inventar reglas pendientes de RR. HH., **no se crean aún**:

- `cas_records`, `vacation_entitlements`, `vacation_balances`, `vacation_ledger`,
  `vacation_reservations` (Etapas 3 y 4; tasas, redondeo y escala requieren aprobación/configuración).
- `work_schedules`, `schedule_segments`, `employee_schedule_assignments` (Etapa 3; medio día de
  docencia pendiente).
- `holiday_calendar`, `holidays`, `work_calendar_days` (Etapa 3; lista oficial y regla
  `EXCLUIR`/`BLOQUEAR` pendientes).
- `requests`, `request_attachments`, `request_status_history`, `vacation_programs`,
  `reschedule_requests`, `annual_sequences`, `qr_verifications` (Etapas 4–7).
- `system_parameters` (Etapa 3; parámetros configurables con vigencia e historial).

Las fechas de calendario usarán `DATE`; los instantes `TIMESTAMPTZ`; los saldos y tasas deberán
usar `NUMERIC/DECIMAL` en las migraciones futuras (nunca `float`/`real`).

## 4. Datos semilla de desarrollo

`apps/api/src/database/seed.ts` (bloqueado en producción) crea de forma idempotente 5 usuarios
demo con dominio `.test`, 4 unidades, 5 funcionarios vinculados y asignaciones de superior
vigentes desde `2025-01-02`. Las credenciales demo están documentadas en
`docs/operacion/base-de-datos-local.md` y son solo para desarrollo local.
