-- Etapa 3: parametrización de RR. HH., horarios, CAS, calendario y saldos iniciales.
-- No activa el motor de devengamiento ni define el formato oficial de carga histórica.
-- Reglas y montos usan NUMERIC/DECIMAL (nunca float/real).

-- ---------------------------------------------------------------------------
-- 3.1 Horarios y asignaciones
-- ---------------------------------------------------------------------------
CREATE TABLE work_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  schedule_type TEXT NOT NULL
    CHECK (schedule_type IN ('CONTINUO', 'DISCONTINUO', 'LACTANCIA', 'ESTUDIANTIL_DOCENCIA')),
  description TEXT,
  break_minutes INTEGER CHECK (break_minutes IS NULL OR break_minutes >= 0),
  class_minutes INTEGER CHECK (class_minutes IS NULL OR (class_minutes > 0 AND class_minutes <= 720)),
  replacement_minutes INTEGER CHECK (replacement_minutes IS NULL OR (replacement_minutes >= 0 AND replacement_minutes <= 720)),
  mark_tolerance_minutes INTEGER CHECK (mark_tolerance_minutes IS NULL OR (mark_tolerance_minutes >= 0 AND mark_tolerance_minutes <= 120)),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE schedule_segments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id UUID NOT NULL REFERENCES work_schedules(id) ON DELETE CASCADE,
  segment_type TEXT NOT NULL CHECK (segment_type IN ('JORNADA', 'CLASES', 'DESCANSO')),
  label TEXT NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT schedule_segments_valid_range CHECK (start_time < end_time),
  CONSTRAINT schedule_segments_unique_order UNIQUE (schedule_id, sort_order)
);

CREATE INDEX schedule_segments_schedule_idx ON schedule_segments (schedule_id, sort_order);

CREATE TABLE employee_schedule_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  schedule_id UUID NOT NULL REFERENCES work_schedules(id) ON DELETE RESTRICT,
  valid_from DATE NOT NULL,
  valid_to DATE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT employee_schedule_assignments_valid_range
    CHECK (valid_to IS NULL OR valid_to >= valid_from),
  CONSTRAINT employee_schedule_assignments_unique_start UNIQUE (employee_id, valid_from)
);

CREATE INDEX employee_schedule_assignments_employee_idx
  ON employee_schedule_assignments (employee_id, valid_from DESC, valid_to);
CREATE INDEX employee_schedule_assignments_schedule_idx
  ON employee_schedule_assignments (schedule_id);

-- ---------------------------------------------------------------------------
-- 3.2 CAS, derechos de vacaciones versionados
-- ---------------------------------------------------------------------------
CREATE TABLE cas_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  recognized_seniority_date DATE NOT NULL,
  effective_date DATE NOT NULL,
  evidence_reference TEXT NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT cas_records_unique_version
    UNIQUE (employee_id, effective_date, recognized_seniority_date)
);

CREATE INDEX cas_records_employee_idx ON cas_records (employee_id, effective_date DESC, created_at DESC);

CREATE TABLE vacation_entitlement_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_number INTEGER NOT NULL UNIQUE CHECK (version_number > 0),
  effective_from DATE NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'PENDING_RRHH'
    CHECK (status IN ('PENDING_RRHH', 'CONFIRMED')),
  source_reference TEXT NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE vacation_entitlement_ranges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id UUID NOT NULL REFERENCES vacation_entitlement_versions(id) ON DELETE CASCADE,
  min_years INTEGER NOT NULL CHECK (min_years >= 0),
  max_years INTEGER CHECK (max_years IS NULL OR max_years > min_years),
  annual_days NUMERIC(8, 4) NOT NULL CHECK (annual_days > 0 AND annual_days <= 60),
  CONSTRAINT vacation_entitlement_ranges_unique_min UNIQUE (version_id, min_years)
);

-- Catálogo base: escala confirmada en AGENTS.md §6, con respaldo institucional pendiente (#12).
WITH version AS (
  INSERT INTO vacation_entitlement_versions (
    version_number, effective_from, status, source_reference, notes
  )
  VALUES (
    1,
    DATE '2000-01-01',
    'PENDING_RRHH',
    'AGENTS.md §6 (escala 15/20/30; respaldo institucional pendiente #12)',
    'Versión base. Fronteras exactas: 2 años = 20 días; 5 años = 30 días; más de 10 años conserva 30 días sin bonos.'
  )
  RETURNING id
)
INSERT INTO vacation_entitlement_ranges (version_id, min_years, max_years, annual_days)
SELECT id, min_years, max_years, annual_days
FROM version
CROSS JOIN (
  VALUES
    (1, 2, 15.0000),
    (2, 5, 20.0000),
    (5, 10, 30.0000),
    (10, NULL, 30.0000)
) AS base(min_years, max_years, annual_days);

-- ---------------------------------------------------------------------------
-- 3.3 Tasas diarias versionadas (propuestas PENDING_RRHH, motor desactivado)
-- ---------------------------------------------------------------------------
CREATE TABLE vacation_accrual_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_number INTEGER NOT NULL UNIQUE CHECK (version_number > 0),
  effective_from DATE NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'PENDING_RRHH' CHECK (status = 'PENDING_RRHH'),
  source_reference TEXT NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE vacation_accrual_rates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id UUID NOT NULL REFERENCES vacation_accrual_versions(id) ON DELETE CASCADE,
  annual_entitlement_days NUMERIC(8, 2) NOT NULL CHECK (annual_entitlement_days > 0 AND annual_entitlement_days <= 60),
  daily_rate NUMERIC(16, 10) NOT NULL CHECK (daily_rate > 0 AND daily_rate < 1),
  CONSTRAINT vacation_accrual_rates_unique_tier UNIQUE (version_id, annual_entitlement_days)
);

WITH version AS (
  INSERT INTO vacation_accrual_versions (
    version_number, effective_from, status, source_reference, notes
  )
  VALUES (
    1,
    DATE '2027-01-01',
    'PENDING_RRHH',
    'Valores propuestos por el responsable; pendiente de confirmación (#2)',
    'Tasas propuestas: 15 días = 0.0625; 20 días = 0.0835 (0.0835 × 240 = 20.04); 30 días = 0.1250. No usar para generar saldos definitivos.'
  )
  RETURNING id
)
INSERT INTO vacation_accrual_rates (version_id, annual_entitlement_days, daily_rate)
SELECT id, tier, rate
FROM version
CROSS JOIN (
  VALUES
    (15.00, 0.0625000000),
    (20.00, 0.0835000000),
    (30.00, 0.1250000000)
) AS proposed(tier, rate);

-- ---------------------------------------------------------------------------
-- 3.4 Calendario laboral, feriados y parámetros
-- ---------------------------------------------------------------------------
CREATE TABLE work_calendars (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  year INTEGER NOT NULL UNIQUE CHECK (year BETWEEN 2000 AND 2200),
  name TEXT NOT NULL,
  notes TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE holidays (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  calendar_year_id UUID NOT NULL REFERENCES work_calendars(id) ON DELETE CASCADE,
  holiday_date DATE NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_official BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX holidays_year_idx ON holidays (calendar_year_id, holiday_date);

CREATE TABLE system_parameters (
  key TEXT PRIMARY KEY,
  value JSONB,
  description TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);

-- Política de feriado en rango de vacaciones SIN valor por defecto (pendiente #1).
-- Mientras sea NULL, el backend bloquea rangos de vacaciones con feriados.
INSERT INTO system_parameters (key, value, description) VALUES
  (
    'holiday_in_vacation_range_policy',
    NULL,
    'Política pendiente #1: EXCLUIR, BLOQUEAR o NULL (sin definir).'
  ),
  (
    'accrual_engine_enabled',
    'false'::jsonb,
    'Motor de devengamiento automático desactivado hasta aprobación de fórmula y calendario (#2).'
  );

-- ---------------------------------------------------------------------------
-- 3.5 Saldos iniciales (formato técnico provisional; formato oficial pendiente #10)
-- ---------------------------------------------------------------------------
CREATE TABLE initial_balance_imports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  calendar_year INTEGER NOT NULL CHECK (calendar_year BETWEEN 2000 AND 2200),
  format TEXT NOT NULL DEFAULT 'TECHNICAL_PROVISIONAL_V1',
  source_reference TEXT NOT NULL,
  authorization_reference TEXT NOT NULL,
  row_count INTEGER NOT NULL CHECK (row_count > 0),
  total_balance_days NUMERIC(16, 6) NOT NULL CHECK (total_balance_days >= 0),
  total_carried_over_days NUMERIC(16, 6) NOT NULL CHECK (total_carried_over_days >= 0),
  notes TEXT,
  imported_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX initial_balance_imports_year_idx ON initial_balance_imports (calendar_year, imported_at DESC);

CREATE TABLE vacation_initial_balances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id UUID NOT NULL REFERENCES initial_balance_imports(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  calendar_year INTEGER NOT NULL CHECK (calendar_year BETWEEN 2000 AND 2200),
  balance_days NUMERIC(16, 6) NOT NULL CHECK (balance_days >= 0),
  carried_over_days NUMERIC(16, 6) NOT NULL CHECK (carried_over_days >= 0),
  evidence_reference TEXT NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT vacation_initial_balances_carried_le_balance CHECK (carried_over_days <= balance_days),
  CONSTRAINT vacation_initial_balances_unique_employee_year UNIQUE (employee_id, calendar_year)
);

CREATE INDEX vacation_initial_balances_import_idx ON vacation_initial_balances (import_id);
CREATE INDEX vacation_initial_balances_year_idx ON vacation_initial_balances (calendar_year);

CREATE TABLE vacation_ledger (
  id BIGSERIAL PRIMARY KEY,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  calendar_year INTEGER NOT NULL CHECK (calendar_year BETWEEN 2000 AND 2200),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('SALDO_INICIAL', 'ARRASTRE_INICIAL', 'AJUSTE')),
  source_import_id UUID REFERENCES initial_balance_imports(id) ON DELETE RESTRICT,
  reference_type TEXT,
  reference_id UUID,
  amount_days NUMERIC(16, 6) NOT NULL,
  description TEXT NOT NULL,
  effective_date DATE NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  metadata JSONB
);

CREATE INDEX vacation_ledger_employee_year_idx ON vacation_ledger (employee_id, calendar_year);
CREATE INDEX vacation_ledger_import_idx ON vacation_ledger (source_import_id);
CREATE INDEX vacation_ledger_type_idx ON vacation_ledger (movement_type, calendar_year);

-- ---------------------------------------------------------------------------
-- Permisos de Etapa 3 y asignación a roles
-- ---------------------------------------------------------------------------
INSERT INTO permissions (code, description) VALUES
  ('schedules.read', 'Consultar tipos de horario y asignaciones'),
  ('schedules.write', 'Crear, modificar y asignar horarios'),
  ('vacation-rules.read', 'Consultar escalas, CAS y tasas de vacaciones'),
  ('vacation-rules.write', 'Configurar escalas, CAS y tasas de vacaciones'),
  ('calendar.read', 'Consultar calendario laboral, feriados y validaciones de rango'),
  ('calendar.write', 'Administrar gestión laboral, feriados y política de feriados'),
  ('initial-balances.read', 'Consultar importaciones y conciliación de saldos iniciales'),
  ('initial-balances.write', 'Previsualizar y confirmar importaciones de saldos iniciales')
ON CONFLICT (code) DO NOTHING;

-- ADMIN mantiene todos los permisos del sistema (incluidos los nuevos).
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.code = 'ADMIN'
ON CONFLICT DO NOTHING;

-- RRHH recibe los ocho permisos de Etapa 3 (sin administrar usuarios ni leer auditoría).
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'schedules.read', 'schedules.write',
  'vacation-rules.read', 'vacation-rules.write',
  'calendar.read', 'calendar.write',
  'initial-balances.read', 'initial-balances.write'
)
WHERE r.code = 'RRHH'
ON CONFLICT DO NOTHING;

-- APROBADOR y FUNCIONARIO solo pueden consultar el calendario.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code = 'calendar.read'
WHERE r.code IN ('APROBADOR', 'FUNCIONARIO')
ON CONFLICT DO NOTHING;
