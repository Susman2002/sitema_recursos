-- Etapa 5: emisión de boletas y reglas por tipo (permiso con goce, dos horas
-- administrativas, vacación a cuenta y vacación programada).
-- Migración aditiva y compatible con el flujo histórico basado en `days` de Etapa 4.
-- Los días y saldos siguen usando NUMERIC(16,6); nunca float/real.

-- ---------------------------------------------------------------------------
-- 5.1 Tipos de boleta, campos por tipo y restricciones estructurales
-- ---------------------------------------------------------------------------
ALTER TABLE vacation_requests
  DROP CONSTRAINT IF EXISTS vacation_requests_vacation_type_check;

ALTER TABLE vacation_requests
  ADD CONSTRAINT vacation_requests_vacation_type_check
  CHECK (vacation_type IN (
    'PERMISO_CON_GOCE',
    'DOS_HORAS_ADMINISTRATIVAS',
    'VACACION_A_CUENTA',
    'VACACION_PROGRAMADA'
  ));

ALTER TABLE vacation_requests
  DROP CONSTRAINT IF EXISTS vacation_requests_days_check;

ALTER TABLE vacation_requests
  ALTER COLUMN days DROP NOT NULL,
  ALTER COLUMN justification DROP NOT NULL,
  ADD COLUMN start_date DATE,
  ADD COLUMN end_date DATE,
  ADD COLUMN portion TEXT,
  ADD COLUMN minutes INTEGER,
  ADD COLUMN day_moment TEXT,
  ADD COLUMN first_mark_time TEXT,
  ADD COLUMN second_mark_time TEXT,
  ADD COLUMN modality TEXT,
  ADD COLUMN rule_snapshot JSONB;

ALTER TABLE vacation_requests
  ADD CONSTRAINT vacation_requests_days_check
  CHECK (days IS NULL OR days > 0);

ALTER TABLE vacation_requests
  ADD CONSTRAINT vacation_requests_dates_range_check
  CHECK (
    (start_date IS NULL AND end_date IS NULL)
    OR (start_date IS NOT NULL AND end_date IS NOT NULL AND end_date >= start_date)
  );

ALTER TABLE vacation_requests
  ADD CONSTRAINT vacation_requests_type_fields_check
  CHECK (
    (
      -- Permiso con goce de haberes: un día hábil, medio día (0.5) o completo (1).
      vacation_type = 'PERMISO_CON_GOCE'
      AND start_date IS NOT NULL
      AND end_date IS NOT NULL
      AND start_date = end_date
      AND portion IN ('DIA_COMPLETO', 'MEDIO_DIA')
      AND days = CASE WHEN portion = 'MEDIO_DIA' THEN 0.5::numeric ELSE 1::numeric END
      AND minutes IS NULL
      AND day_moment IS NULL
      AND first_mark_time IS NULL
      AND second_mark_time IS NULL
      AND modality IS NULL
    )
    OR (
      -- Dos horas administrativas: bloques de 30/60/90/120 minutos, marcados segun momento.
      vacation_type = 'DOS_HORAS_ADMINISTRATIVAS'
      AND start_date IS NOT NULL
      AND end_date IS NOT NULL
      AND start_date = end_date
      AND days IS NULL
      AND portion IS NULL
      AND minutes IN (30, 60, 90, 120)
      AND day_moment IN ('INICIO_JORNADA', 'MEDIO_JORNADA', 'FINAL_JORNADA')
      AND modality IN ('NORMAL', 'EMERGENCIA')
      AND first_mark_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      AND (
        (day_moment IN ('INICIO_JORNADA', 'FINAL_JORNADA') AND second_mark_time IS NULL)
        OR (
          day_moment = 'MEDIO_JORNADA'
          AND second_mark_time IS NOT NULL
          AND second_mark_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          AND second_mark_time > first_mark_time
        )
      )
      AND (
        modality = 'NORMAL'
        OR (justification IS NOT NULL AND length(btrim(justification)) > 0)
      )
    )
    OR (
      -- Vacaciones: rango/fracción con fechas (Etapa 5) o legado por días (Etapa 4).
      vacation_type IN ('VACACION_A_CUENTA', 'VACACION_PROGRAMADA')
      AND days IS NOT NULL
      AND days > 0
      AND justification IS NOT NULL
      AND length(btrim(justification)) > 0
      AND minutes IS NULL
      AND day_moment IS NULL
      AND first_mark_time IS NULL
      AND second_mark_time IS NULL
      AND modality IS NULL
      AND (
        (start_date IS NULL AND end_date IS NULL AND portion IS NULL)
        OR (
          start_date IS NOT NULL
          AND end_date IS NOT NULL
          AND portion IN ('DIA_COMPLETO', 'MEDIO_DIA')
          AND (
            portion = 'DIA_COMPLETO'
            OR (start_date = end_date AND days = 0.5::numeric)
          )
        )
      )
    )
  );

CREATE INDEX vacation_requests_employee_type_year_idx
  ON vacation_requests (employee_id, vacation_type, calendar_year, status);

CREATE INDEX vacation_requests_two_hours_month_idx
  ON vacation_requests (employee_id, start_date)
  WHERE vacation_type = 'DOS_HORAS_ADMINISTRATIVAS';

-- ---------------------------------------------------------------------------
-- 5.2 Adjuntos digitalizados (documento de respaldo del permiso con goce)
-- ---------------------------------------------------------------------------
CREATE TABLE vacation_request_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES vacation_requests(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('application/pdf', 'image/png', 'image/jpeg')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 2097152),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  content BYTEA NOT NULL,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT vacation_request_attachments_request_sha_unique UNIQUE (request_id, sha256)
);

CREATE INDEX vacation_request_attachments_request_idx
  ON vacation_request_attachments (request_id, created_at);

-- ---------------------------------------------------------------------------
-- 5.3 Parámetro de tolerancia de marcado (informativa; aplicación pendiente #7)
-- ---------------------------------------------------------------------------
INSERT INTO system_parameters (key, value, description)
VALUES (
  'mark_tolerance_minutes',
  '5'::jsonb,
  'Tolerancia de marcado en minutos para boletas (Etapa 5; aplicación exacta pendiente #7)'
)
ON CONFLICT (key) DO NOTHING;
