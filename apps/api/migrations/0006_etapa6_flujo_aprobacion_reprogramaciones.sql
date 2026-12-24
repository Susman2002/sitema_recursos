-- Etapa 6: flujo de aprobaciA3n, bandeja RR. HH., reprogramaciones e historial auditable.
-- No activa el rechazo automA�tico (pendiente #4) ni fija plazos de reprogramaciA3n (pendiente #8).
-- Los dA-as y saldos siguen usando NUMERIC(16,6); nunca float/real.

-- ---------------------------------------------------------------------------
-- 6.1 Historial de estados de boletas (rastro no editable desde la UI)
-- ---------------------------------------------------------------------------
CREATE TABLE vacation_request_status_history (
  id BIGSERIAL PRIMARY KEY,
  request_id UUID NOT NULL REFERENCES vacation_requests(id) ON DELETE CASCADE,
  from_status TEXT CHECK (
    from_status IS NULL
    OR from_status IN ('BORRADOR', 'ELABORADO', 'APROBADO', 'RECHAZADO', 'CONSOLIDADO', 'RECHAZADO_RRHH')
  ),
  to_status TEXT NOT NULL CHECK (
    to_status IN ('BORRADOR', 'ELABORADO', 'APROBADO', 'RECHAZADO', 'CONSOLIDADO', 'RECHAZADO_RRHH')
  ),
  actor_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  actor_kind TEXT NOT NULL DEFAULT 'USUARIO' CHECK (actor_kind IN ('USUARIO', 'SISTEMA')),
  reason TEXT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata JSONB,
  CONSTRAINT vacation_request_status_history_unique_transition UNIQUE (request_id, to_status),
  CONSTRAINT vacation_request_status_history_actor_check CHECK (
    (actor_kind = 'USUARIO' AND actor_user_id IS NOT NULL)
    OR (actor_kind = 'SISTEMA' AND actor_user_id IS NULL)
  ),
  CONSTRAINT vacation_request_status_history_from_check CHECK (
    (to_status = 'BORRADOR' AND from_status IS NULL)
    OR (
      to_status <> 'BORRADOR'
      AND from_status IS NOT NULL
      AND from_status <> to_status
    )
  )
);

CREATE INDEX vacation_request_status_history_request_idx
  ON vacation_request_status_history (request_id, changed_at, id);

-- Permite rechazo automA�tico con actor SISTEMA (sin usuario) manteniendo la trazabilidad.
ALTER TABLE vacation_requests
  DROP CONSTRAINT IF EXISTS vacation_requests_state_fields;

ALTER TABLE vacation_requests
  ADD CONSTRAINT vacation_requests_state_fields CHECK (
    (status = 'BORRADOR'
      AND submitted_at IS NULL
      AND supervisor_decision_at IS NULL
      AND rrhh_decision_at IS NULL)
    OR (status = 'ELABORADO'
      AND submitted_at IS NOT NULL
      AND supervisor_decision_at IS NULL
      AND rrhh_decision_at IS NULL)
    OR (
      status = 'APROBADO'
      AND submitted_at IS NOT NULL
      AND supervisor_decision_at IS NOT NULL
      AND supervisor_decision_by IS NOT NULL
      AND rrhh_decision_at IS NULL
    )
    OR (
      status = 'RECHAZADO'
      AND submitted_at IS NOT NULL
      AND supervisor_decision_at IS NOT NULL
      AND (
        supervisor_decision_by IS NOT NULL
        OR (
          supervisor_decision_reason IS NOT NULL
          AND length(btrim(supervisor_decision_reason)) > 0
        )
      )
      AND rrhh_decision_at IS NULL
    )
    OR (status = 'CONSOLIDADO'
      AND submitted_at IS NOT NULL
      AND supervisor_decision_at IS NOT NULL
      AND supervisor_decision_by IS NOT NULL
      AND rrhh_decision_at IS NOT NULL
      AND rrhh_decision_by IS NOT NULL)
    OR (status = 'RECHAZADO_RRHH'
      AND submitted_at IS NOT NULL
      AND supervisor_decision_at IS NOT NULL
      AND supervisor_decision_by IS NOT NULL
      AND rrhh_decision_at IS NOT NULL
      AND rrhh_decision_by IS NOT NULL
      AND rrhh_decision_reason IS NOT NULL
      AND length(btrim(rrhh_decision_reason)) > 0)
  );

ALTER TABLE vacation_reservations
  DROP CONSTRAINT IF EXISTS vacation_reservations_state_fields;

ALTER TABLE vacation_reservations
  ADD CONSTRAINT vacation_reservations_state_fields CHECK (
    (status = 'ACTIVA' AND released_at IS NULL AND consumed_at IS NULL)
    OR (
      status = 'LIBERADA'
      AND released_at IS NOT NULL
      AND consumed_at IS NULL
      AND (
        released_by IS NOT NULL
        OR (release_reason IS NOT NULL AND length(btrim(release_reason)) > 0)
      )
    )
    OR (status = 'CONSUMIDA' AND consumed_at IS NOT NULL AND consumed_by IS NOT NULL)
  );

ALTER TABLE vacation_reprogramming_obligations
  DROP CONSTRAINT IF EXISTS vacation_reprogramming_obligations_state_fields;

ALTER TABLE vacation_reprogramming_obligations
  ADD CONSTRAINT vacation_reprogramming_obligations_state_fields CHECK (
    (status = 'PENDIENTE' AND resolved_at IS NULL)
    OR (status IN ('ANULADA', 'CUMPLIDA') AND resolved_at IS NOT NULL)
  );

-- El libro admite movimientos del sistema (actor_kind = SISTEMA, created_by NULL).
ALTER TABLE vacation_ledger
  ADD COLUMN actor_kind TEXT NOT NULL DEFAULT 'USUARIO'
    CHECK (actor_kind IN ('USUARIO', 'SISTEMA'));

ALTER TABLE vacation_ledger
  ALTER COLUMN created_by DROP NOT NULL,
  ADD CONSTRAINT vacation_ledger_actor_check CHECK (
    (actor_kind = 'USUARIO' AND created_by IS NOT NULL)
    OR (actor_kind = 'SISTEMA' AND created_by IS NULL)
  );

-- Sincroniza el historial de boletas existentes al aplicar la migraciA3n.
INSERT INTO vacation_request_status_history (
  request_id, from_status, to_status, actor_user_id, actor_kind, reason, changed_at
)
SELECT id, NULL, 'BORRADOR', created_by, 'USUARIO', NULL, created_at
FROM vacation_requests
ON CONFLICT (request_id, to_status) DO NOTHING;

INSERT INTO vacation_request_status_history (
  request_id, from_status, to_status, actor_user_id, actor_kind, reason, changed_at
)
SELECT id, 'BORRADOR', 'ELABORADO', created_by, 'USUARIO', NULL, submitted_at
FROM vacation_requests
WHERE submitted_at IS NOT NULL
ON CONFLICT (request_id, to_status) DO NOTHING;

INSERT INTO vacation_request_status_history (
  request_id, from_status, to_status, actor_user_id, actor_kind, reason, changed_at
)
SELECT
  id,
  'ELABORADO',
  CASE WHEN status IN ('APROBADO', 'CONSOLIDADO') THEN 'APROBADO' ELSE 'RECHAZADO' END,
  supervisor_decision_by,
  'USUARIO',
  supervisor_decision_reason,
  supervisor_decision_at
FROM vacation_requests
WHERE supervisor_decision_at IS NOT NULL
  AND supervisor_decision_by IS NOT NULL
  AND status IN ('APROBADO', 'RECHAZADO', 'CONSOLIDADO', 'RECHAZADO_RRHH')
ON CONFLICT (request_id, to_status) DO NOTHING;

INSERT INTO vacation_request_status_history (
  request_id, from_status, to_status, actor_user_id, actor_kind, reason, changed_at
)
SELECT
  id,
  'APROBADO',
  CASE WHEN status = 'CONSOLIDADO' THEN 'CONSOLIDADO' ELSE 'RECHAZADO_RRHH' END,
  rrhh_decision_by,
  'USUARIO',
  rrhh_decision_reason,
  rrhh_decision_at
FROM vacation_requests
WHERE rrhh_decision_at IS NOT NULL
  AND rrhh_decision_by IS NOT NULL
  AND status IN ('CONSOLIDADO', 'RECHAZADO_RRHH')
ON CONFLICT (request_id, to_status) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 6.2 Reprogramaciones de vacaciones dirigidas directamente a RR. HH.
-- ---------------------------------------------------------------------------
CREATE TABLE vacation_reprogramming_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  calendar_year INTEGER NOT NULL CHECK (calendar_year BETWEEN 2000 AND 2200),
  current_start_date DATE NOT NULL,
  current_end_date DATE NOT NULL,
  new_start_date DATE NOT NULL,
  new_end_date DATE NOT NULL,
  reason TEXT NOT NULL CHECK (length(btrim(reason)) > 0),
  related_request_id UUID REFERENCES vacation_requests(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'PENDIENTE'
    CHECK (status IN ('PENDIENTE', 'APROBADA', 'RECHAZADA')),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  review_reason TEXT,
  applied_version_id UUID,
  applied_version_number INTEGER,
  CONSTRAINT vacation_reprogramming_requests_dates_check CHECK (
    current_start_date <= current_end_date
    AND new_start_date <= new_end_date
  ),
  CONSTRAINT vacation_reprogramming_requests_version_check CHECK (
    (applied_version_id IS NULL AND applied_version_number IS NULL)
    OR (
      applied_version_id IS NOT NULL
      AND applied_version_number IS NOT NULL
      AND applied_version_number > 0
    )
  ),
  CONSTRAINT vacation_reprogramming_requests_state_fields CHECK (
    (status = 'PENDIENTE'
      AND reviewed_at IS NULL
      AND reviewed_by IS NULL
      AND applied_version_id IS NULL
      AND applied_version_number IS NULL)
    OR (status = 'APROBADA'
      AND reviewed_at IS NOT NULL
      AND reviewed_by IS NOT NULL
      AND applied_version_id IS NOT NULL
      AND applied_version_number IS NOT NULL)
    OR (status = 'RECHAZADA'
      AND reviewed_at IS NOT NULL
      AND reviewed_by IS NOT NULL
      AND review_reason IS NOT NULL
      AND length(btrim(review_reason)) > 0
      AND applied_version_id IS NULL
      AND applied_version_number IS NULL)
  )
);

CREATE INDEX vacation_reprogramming_requests_employee_idx
  ON vacation_reprogramming_requests (employee_id, calendar_year, status);

CREATE INDEX vacation_reprogramming_requests_inbox_idx
  ON vacation_reprogramming_requests (status, created_at ASC);

-- Versiones inmutables de la programaciA3n aprobada; nunca se sobrescribe la anterior.
CREATE TABLE vacation_programming_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  calendar_year INTEGER NOT NULL CHECK (calendar_year BETWEEN 2000 AND 2200),
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('PROGRAMACION_ANTERIOR', 'REPROGRAMACION')),
  reprogramming_request_id UUID REFERENCES vacation_reprogramming_requests(id) ON DELETE RESTRICT,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT vacation_programming_versions_dates_check CHECK (start_date <= end_date),
  CONSTRAINT vacation_programming_versions_unique UNIQUE (employee_id, calendar_year, version_number),
  CONSTRAINT vacation_programming_versions_source_origin_check CHECK (
    (source = 'REPROGRAMACION' AND reprogramming_request_id IS NOT NULL)
    OR (source = 'PROGRAMACION_ANTERIOR' AND reprogramming_request_id IS NULL)
  )
);

CREATE UNIQUE INDEX vacation_programming_versions_reprogramming_unique
  ON vacation_programming_versions (reprogramming_request_id)
  WHERE reprogramming_request_id IS NOT NULL;

CREATE INDEX vacation_programming_versions_employee_idx
  ON vacation_programming_versions (employee_id, calendar_year, version_number DESC);

ALTER TABLE vacation_reprogramming_requests
  ADD CONSTRAINT vacation_reprogramming_requests_applied_version_fk
  FOREIGN KEY (applied_version_id)
  REFERENCES vacation_programming_versions(id)
  ON DELETE RESTRICT;

-- ---------------------------------------------------------------------------
-- 6.3 ParA!metros de Etapa 6 (sin valores supuestos para pendientes #4 y #8)
-- ---------------------------------------------------------------------------
INSERT INTO system_parameters (key, value, description)
VALUES
  (
    'auto_reject_elaborado_enabled',
    'false'::jsonb,
    'Activa el rechazo automAtico de boletas ELABORADO sin respuesta del inmediato superior (pendiente #4; desactivado por defecto)'
  ),
  (
    'auto_reject_elaborado_timeout_hours',
    'null'::jsonb,
    'Plazo en horas para el rechazo automAtico de boletas ELABORADO (pendiente #4; sin valor por defecto)'
  )
ON CONFLICT (key) DO NOTHING;
