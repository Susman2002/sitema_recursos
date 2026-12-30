# Diagrama de la base de datos — Sistema de RR. HH. AGEMED

**Base de datos:** `rrhh_sistema_dev` (PostgreSQL, esquema `public`)  
**Generado:** 2026-12-30 desde el esquema real (`information_schema` / `pg_catalog`)  
**Tablas:** 35 tablas de negocio + `schema_migrations` (control de migraciones, omitida del diagrama)  
**Relaciones:** 76 claves foráneas en total; 36 referencias de auditoría hacia `users` se omiten como aristas en los diagramas (sí se muestran como columnas `FK`).

> **Vista gráfica recomendada:** abrir `docs/arquitectura/diagrama-base-datos.html` en el navegador (autocontenido, sin internet). Este Markdown sirve para editar el diagrama o previsualizarlo en VS Code / GitHub (Mermaid).

**Leyenda de cardinalidad:** `||` uno y solo uno · `|o` cero o uno · `o{` cero o muchos · `o|` cero o uno.

## 1. Resumen general

Todas las tablas de negocio y sus relaciones estructurales. Las claves foráneas de auditoría hacia users (created_by, updated_by, etc.) se omiten aquí para facilitar la lectura; las columnas siguen listadas en los diagramas por módulo.

```mermaid
erDiagram
  employees ||--o{ cas_records : "employee_id"
  departments |o--o{ departments : "parent_id"
  employees ||--o{ employee_schedule_assignments : "employee_id"
  work_schedules ||--o{ employee_schedule_assignments : "schedule_id"
  employees ||--o{ employee_supervisors : "employee_id"
  employees ||--o{ employee_supervisors : "supervisor_id"
  departments ||--o{ employees : "department_id"
  users |o--o| employees : "user_id"
  departments ||--o{ employment_records : "department_id"
  employees ||--o{ employment_records : "employee_id"
  work_calendars ||--o{ holidays : "calendar_year_id"
  refresh_tokens |o--o{ refresh_tokens : "replaced_by_id"
  users ||--o{ refresh_tokens : "user_id"
  permissions ||--o{ role_permissions : "permission_id"
  roles ||--o{ role_permissions : "role_id"
  work_schedules ||--o{ schedule_segments : "schedule_id"
  roles ||--o{ user_roles : "role_id"
  users ||--o{ user_roles : "user_id"
  vacation_accrual_versions ||--o{ vacation_accrual_rates : "version_id"
  employees ||--o{ vacation_balance_adjustments : "employee_id"
  vacation_entitlement_versions ||--o{ vacation_entitlement_ranges : "version_id"
  employees ||--o{ vacation_initial_balances : "employee_id"
  initial_balance_imports ||--o{ vacation_initial_balances : "import_id"
  employees ||--o{ vacation_ledger : "employee_id"
  initial_balance_imports |o--o{ vacation_ledger : "source_import_id"
  employees ||--o{ vacation_programming_versions : "employee_id"
  vacation_reprogramming_requests |o--o{ vacation_programming_versions : "reprogramming_request_id"
  employees ||--o{ vacation_reprogramming_obligations : "employee_id"
  vacation_requests ||--o| vacation_reprogramming_obligations : "request_id"
  vacation_reservations ||--o{ vacation_reprogramming_obligations : "reservation_id"
  vacation_programming_versions |o--o{ vacation_reprogramming_requests : "applied_version_id"
  employees ||--o{ vacation_reprogramming_requests : "employee_id"
  vacation_requests |o--o{ vacation_reprogramming_requests : "related_request_id"
  employees ||--o{ vacation_request_attachments : "employee_id"
  vacation_requests ||--o{ vacation_request_attachments : "request_id"
  vacation_requests ||--o{ vacation_request_qr_codes : "request_id"
  vacation_requests ||--o{ vacation_request_status_history : "request_id"
  employees ||--o{ vacation_requests : "employee_id"
  employees ||--o{ vacation_reservations : "employee_id"
  vacation_requests ||--o| vacation_reservations : "request_id"
  audit_logs {
    bigint id PK
  }
  system_parameters {
    text key PK
  }
  vacation_year_closures {
    uuid id PK
  }
```

## 2. Identidad, acceso y organización

Usuarios, roles y permisos, sesiones de renovación, unidades organizacionales, funcionarios, historial laboral, jerarquía y auditoría.

**Tablas:** `roles`, `permissions`, `role_permissions`, `users`, `user_roles`, `refresh_tokens`, `departments`, `employees`, `employment_records`, `employee_supervisors`, `audit_logs`.

```mermaid
erDiagram
  roles {
    uuid id PK
    text code UK
    text name
    text description
    timestamptz created_at
  }
  permissions {
    uuid id PK
    text code UK
    text description
    timestamptz created_at
  }
  role_permissions {
    uuid role_id PK, FK "-> roles.id"
    uuid permission_id PK, FK "-> permissions.id"
  }
  users {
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
    uuid created_by FK "-> users.id"
    uuid updated_by FK "-> users.id"
    text username
  }
  user_roles {
    uuid user_id PK, FK "-> users.id"
    uuid role_id PK, FK "-> roles.id"
    timestamptz assigned_at
    uuid assigned_by FK "-> users.id"
  }
  refresh_tokens {
    uuid id PK
    uuid user_id FK "-> users.id"
    text token_hash UK
    timestamptz expires_at
    timestamptz revoked_at
    uuid replaced_by_id FK "-> refresh_tokens.id"
    timestamptz created_at
  }
  departments {
    uuid id PK
    text code UK
    text name
    uuid parent_id FK "-> departments.id"
    boolean active
    timestamptz created_at
    timestamptz updated_at
  }
  employees {
    uuid id PK
    uuid user_id FK, UK "-> users.id"
    text institutional_id UK
    text first_name
    text last_name
    text email
    text phone
    uuid department_id FK "-> departments.id"
    text position
    date hire_date
    date recognized_seniority_date
    text employment_status
    timestamptz created_at
    timestamptz updated_at
    uuid created_by FK "-> users.id"
    uuid updated_by FK "-> users.id"
    text labor_relation_type
    integer item_number
    integer eventual_months
    text contract_relation_type
    text ci
  }
  employment_records {
    uuid id PK
    uuid employee_id FK "-> employees.id"
    date effective_date
    text employment_status
    uuid department_id FK "-> departments.id"
    text position
    date recognized_seniority_date
    text notes
    timestamptz created_at
    uuid created_by FK "-> users.id"
    text labor_relation_type
    integer item_number
    integer eventual_months
    text contract_relation_type
  }
  employee_supervisors {
    uuid id PK
    uuid employee_id FK "-> employees.id"
    uuid supervisor_id FK "-> employees.id"
    date valid_from
    date valid_to
    text notes
    timestamptz created_at
    uuid created_by FK "-> users.id"
  }
  audit_logs {
    bigint id PK
    uuid actor_user_id FK "-> users.id"
    text action
    text entity_type
    text entity_id
    text outcome
    jsonb detail
    timestamptz created_at
  }
  permissions ||--o{ role_permissions : "permission_id"
  roles ||--o{ role_permissions : "role_id"
  roles ||--o{ user_roles : "role_id"
  users ||--o{ user_roles : "user_id"
  refresh_tokens |o--o{ refresh_tokens : "replaced_by_id"
  users ||--o{ refresh_tokens : "user_id"
  departments |o--o{ departments : "parent_id"
  departments ||--o{ employees : "department_id"
  users |o--o| employees : "user_id"
  departments ||--o{ employment_records : "department_id"
  employees ||--o{ employment_records : "employee_id"
  employees ||--o{ employee_supervisors : "employee_id"
  employees ||--o{ employee_supervisors : "supervisor_id"
```

## 3. Parámetros, horarios, calendario y reglas

Parámetros del sistema, catálogo de horarios y segmentos, asignaciones por funcionario, historial CAS, calendario laboral con feriados y reglas versionadas de escalas y devengamiento.

**Tablas:** `system_parameters`, `work_schedules`, `schedule_segments`, `employee_schedule_assignments`, `cas_records`, `work_calendars`, `holidays`, `vacation_entitlement_versions`, `vacation_entitlement_ranges`, `vacation_accrual_versions`, `vacation_accrual_rates`.

```mermaid
erDiagram
  system_parameters {
    text key PK
    jsonb value
    text description
    timestamptz updated_at
    uuid updated_by FK "-> users.id"
  }
  work_schedules {
    uuid id PK
    text code UK
    text name
    text schedule_type
    text description
    integer break_minutes
    integer class_minutes
    integer replacement_minutes
    integer mark_tolerance_minutes
    boolean active
    timestamptz created_at
    timestamptz updated_at
    uuid created_by FK "-> users.id"
    uuid updated_by FK "-> users.id"
  }
  schedule_segments {
    uuid id PK
    uuid schedule_id FK "-> work_schedules.id"
    text segment_type
    text label
    time start_time
    time end_time
    integer sort_order
  }
  employee_schedule_assignments {
    uuid id PK
    uuid employee_id FK "-> employees.id"
    uuid schedule_id FK "-> work_schedules.id"
    date valid_from
    date valid_to
    text notes
    timestamptz created_at
    uuid created_by FK "-> users.id"
  }
  cas_records {
    uuid id PK
    uuid employee_id FK "-> employees.id"
    date recognized_seniority_date
    date effective_date
    text evidence_reference
    text notes
    timestamptz created_at
    uuid created_by FK "-> users.id"
  }
  work_calendars {
    uuid id PK
    integer year UK
    text name
    text notes
    boolean active
    timestamptz created_at
    timestamptz updated_at
    uuid created_by FK "-> users.id"
    uuid updated_by FK "-> users.id"
  }
  holidays {
    uuid id PK
    uuid calendar_year_id FK "-> work_calendars.id"
    date holiday_date UK
    text name
    boolean is_official
    text notes
    timestamptz created_at
    timestamptz updated_at
    uuid created_by FK "-> users.id"
    uuid updated_by FK "-> users.id"
  }
  vacation_entitlement_versions {
    uuid id PK
    integer version_number UK
    date effective_from UK
    text status
    text source_reference
    text notes
    timestamptz created_at
    uuid created_by FK "-> users.id"
  }
  vacation_entitlement_ranges {
    uuid id PK
    uuid version_id FK "-> vacation_entitlement_versions.id"
    integer min_years
    integer max_years
    numeric annual_days
  }
  vacation_accrual_versions {
    uuid id PK
    integer version_number UK
    date effective_from UK
    text status
    text source_reference
    text notes
    timestamptz created_at
    uuid created_by FK "-> users.id"
  }
  vacation_accrual_rates {
    uuid id PK
    uuid version_id FK "-> vacation_accrual_versions.id"
    numeric annual_entitlement_days
    numeric daily_rate
  }
  work_schedules ||--o{ schedule_segments : "schedule_id"
  employees ||--o{ employee_schedule_assignments : "employee_id"
  work_schedules ||--o{ employee_schedule_assignments : "schedule_id"
  employees ||--o{ cas_records : "employee_id"
  work_calendars ||--o{ holidays : "calendar_year_id"
  vacation_entitlement_versions ||--o{ vacation_entitlement_ranges : "version_id"
  vacation_accrual_versions ||--o{ vacation_accrual_rates : "version_id"
```

## 4. Saldos, movimientos y reservas

Carga de saldos iniciales, libro de movimientos (vacation_ledger), ajustes auditados, reservas por boleta y cierres anuales entre gestiones.

**Tablas:** `initial_balance_imports`, `vacation_initial_balances`, `vacation_ledger`, `vacation_balance_adjustments`, `vacation_reservations`, `vacation_year_closures`.

```mermaid
erDiagram
  initial_balance_imports {
    uuid id PK
    integer calendar_year
    text format
    text source_reference
    text authorization_reference
    integer row_count
    numeric total_balance_days
    numeric total_carried_over_days
    text notes
    uuid imported_by FK "-> users.id"
    timestamptz imported_at
  }
  vacation_initial_balances {
    uuid id PK
    uuid import_id FK "-> initial_balance_imports.id"
    uuid employee_id FK "-> employees.id"
    integer calendar_year
    numeric balance_days
    numeric carried_over_days
    text evidence_reference
    text notes
    timestamptz created_at
  }
  vacation_ledger {
    bigint id PK
    uuid employee_id FK "-> employees.id"
    integer calendar_year
    text movement_type
    uuid source_import_id FK "-> initial_balance_imports.id"
    text reference_type
    uuid reference_id
    numeric amount_days
    text description
    date effective_date
    timestamptz occurred_at
    uuid created_by FK "-> users.id"
    jsonb metadata
    text idempotency_key UK
    text actor_kind
  }
  vacation_balance_adjustments {
    uuid id PK
    uuid employee_id FK "-> employees.id"
    integer calendar_year
    numeric days
    text reason
    text reference
    date effective_date
    text idempotency_key UK
    uuid created_by FK "-> users.id"
    timestamptz created_at
  }
  vacation_reservations {
    uuid id PK
    uuid request_id FK, UK "-> vacation_requests.id"
    uuid employee_id FK "-> employees.id"
    integer calendar_year
    numeric reserved_days
    text status
    timestamptz created_at
    uuid created_by FK "-> users.id"
    timestamptz released_at
    uuid released_by FK "-> users.id"
    text release_reason
    timestamptz consumed_at
    uuid consumed_by FK "-> users.id"
  }
  vacation_year_closures {
    uuid id PK
    integer from_year
    integer to_year
    uuid closed_by FK "-> users.id"
    timestamptz closed_at
    integer employee_count
    numeric total_carried_days
    jsonb details
  }
  employees ||--o{ vacation_initial_balances : "employee_id"
  initial_balance_imports ||--o{ vacation_initial_balances : "import_id"
  employees ||--o{ vacation_ledger : "employee_id"
  initial_balance_imports |o--o{ vacation_ledger : "source_import_id"
  employees ||--o{ vacation_balance_adjustments : "employee_id"
  employees ||--o{ vacation_reservations : "employee_id"
  vacation_requests ||--o| vacation_reservations : "request_id"
```

## 5. Boletas, adjuntos y trazabilidad

Boletas de los cuatro tipos con su flujo, adjuntos digitalizados, historial de estados y códigos QR de verificación.

**Tablas:** `vacation_requests`, `vacation_request_attachments`, `vacation_request_status_history`, `vacation_request_qr_codes`.

```mermaid
erDiagram
  vacation_requests {
    uuid id PK
    uuid employee_id FK "-> employees.id"
    text vacation_type
    integer calendar_year
    numeric days
    text justification
    text status
    uuid created_by FK "-> users.id"
    timestamptz created_at
    timestamptz updated_at
    timestamptz submitted_at
    timestamptz supervisor_decision_at
    uuid supervisor_decision_by FK "-> users.id"
    text supervisor_decision_reason
    timestamptz rrhh_decision_at
    uuid rrhh_decision_by FK "-> users.id"
    text rrhh_decision_reason
    date start_date
    date end_date
    text portion
    integer minutes
    text day_moment
    text first_mark_time
    text second_mark_time
    text modality
    jsonb rule_snapshot
    text correlativo_anual
  }
  vacation_request_attachments {
    uuid id PK
    uuid request_id FK "-> vacation_requests.id"
    uuid employee_id FK "-> employees.id"
    text file_name
    text mime_type
    integer size_bytes
    text sha256
    bytea content
    uuid created_by FK "-> users.id"
    timestamptz created_at
  }
  vacation_request_status_history {
    bigint id PK
    uuid request_id FK "-> vacation_requests.id"
    text from_status
    text to_status
    uuid actor_user_id FK "-> users.id"
    text actor_kind
    text reason
    timestamptz changed_at
    jsonb metadata
  }
  vacation_request_qr_codes {
    uuid id PK
    uuid request_id FK "-> vacation_requests.id"
    text token UK
    timestamptz created_at
    timestamptz expires_at
    jsonb metadata
  }
  employees ||--o{ vacation_requests : "employee_id"
  employees ||--o{ vacation_request_attachments : "employee_id"
  vacation_requests ||--o{ vacation_request_attachments : "request_id"
  vacation_requests ||--o{ vacation_request_status_history : "request_id"
  vacation_requests ||--o{ vacation_request_qr_codes : "request_id"
```

## 6. Reprogramaciones y programación

Solicitudes de reprogramación de vacaciones, obligaciones vinculadas a reservas y versiones de la programación del funcionario.

**Tablas:** `vacation_reprogramming_requests`, `vacation_reprogramming_obligations`, `vacation_programming_versions`.

```mermaid
erDiagram
  vacation_reprogramming_requests {
    uuid id PK
    uuid employee_id FK "-> employees.id"
    integer calendar_year
    date current_start_date
    date current_end_date
    date new_start_date
    date new_end_date
    text reason
    uuid related_request_id FK "-> vacation_requests.id"
    text status
    uuid created_by FK "-> users.id"
    timestamptz created_at
    timestamptz reviewed_at
    uuid reviewed_by FK "-> users.id"
    text review_reason
    uuid applied_version_id FK "-> vacation_programming_versions.id"
    integer applied_version_number
  }
  vacation_reprogramming_obligations {
    uuid id PK
    uuid request_id FK, UK "-> vacation_requests.id"
    uuid reservation_id FK "-> vacation_reservations.id"
    uuid employee_id FK "-> employees.id"
    integer calendar_year
    numeric days
    text origin
    text status
    timestamptz created_at
    uuid created_by FK "-> users.id"
    timestamptz resolved_at
    uuid resolved_by FK "-> users.id"
  }
  vacation_programming_versions {
    uuid id PK
    uuid employee_id FK "-> employees.id"
    integer calendar_year
    integer version_number
    date start_date
    date end_date
    text source
    uuid reprogramming_request_id FK "-> vacation_reprogramming_requests.id"
    uuid created_by FK "-> users.id"
    timestamptz created_at
  }
  vacation_programming_versions |o--o{ vacation_reprogramming_requests : "applied_version_id"
  employees ||--o{ vacation_reprogramming_requests : "employee_id"
  vacation_requests |o--o{ vacation_reprogramming_requests : "related_request_id"
  employees ||--o{ vacation_reprogramming_obligations : "employee_id"
  vacation_requests ||--o| vacation_reprogramming_obligations : "request_id"
  vacation_reservations ||--o{ vacation_reprogramming_obligations : "reservation_id"
  employees ||--o{ vacation_programming_versions : "employee_id"
  vacation_reprogramming_requests |o--o{ vacation_programming_versions : "reprogramming_request_id"
```

---

Generado con `node scripts/generate-db-diagram.mjs`. Si cambia el esquema (nuevas migraciones), volver a ejecutarlo para actualizar este archivo y el HTML.
