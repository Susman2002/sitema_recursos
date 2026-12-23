-- Etapa 4: motor de saldos, devengamiento, reservas, liberaciones y consolidación.
-- No activa el devengamiento automático (pendiente #2) ni resuelve los pendientes #1, #3 y #10.
-- Todos los días y saldos usan NUMERIC(16,6) (nunca float/real); aritmética decimal escalada.

-- ---------------------------------------------------------------------------
-- 4.1 Libro de movimientos: nuevos tipos, idempotencia y convención de signos
-- ---------------------------------------------------------------------------
ALTER TABLE vacation_ledger
  DROP CONSTRAINT IF EXISTS vacation_ledger_movement_type_check;

ALTER TABLE vacation_ledger
  ADD CONSTRAINT vacation_ledger_movement_type_check
  CHECK (movement_type IN (
    'SALDO_INICIAL',
    'ARRASTRE_INICIAL',
    'ARRASTRE',
    'DEVENGAMIENTO',
    'RESERVA',
    'LIBERACION_RESERVA',
    'CONSOLIDACION',
    'AJUSTE'
  ));

ALTER TABLE vacation_ledger
  ADD COLUMN idempotency_key TEXT;

UPDATE vacation_ledger
SET idempotency_key = 'legacy:' || id
WHERE idempotency_key IS NULL;

ALTER TABLE vacation_ledger
  ALTER COLUMN idempotency_key SET NOT NULL,
  ADD CONSTRAINT vacation_ledger_idempotency_key_unique UNIQUE (idempotency_key);

-- Convención de signos:
--   Créditos que aumentan el saldo reconocido: SALDO_INICIAL (>=0), ARRASTRE_INICIAL (>0),
--   DEVENGAMIENTO (>0) y AJUSTE (+/- distinto de cero). ARRASTRE es +/- distinto de cero
--   (salida negativa en la gestión cerrada y entrada positiva en la gestión destino).
--   RESERVA y CONSOLIDACION son negativos; LIBERACION_RESERVA es positivo.
ALTER TABLE vacation_ledger
  ADD CONSTRAINT vacation_ledger_amount_sign_check CHECK (
    (movement_type = 'SALDO_INICIAL' AND amount_days >= 0)
    OR (movement_type IN ('ARRASTRE_INICIAL', 'DEVENGAMIENTO', 'LIBERACION_RESERVA') AND amount_days > 0)
    OR (movement_type = 'ARRASTRE' AND amount_days <> 0)
    OR (movement_type IN ('RESERVA', 'CONSOLIDACION') AND amount_days < 0)
    OR (movement_type = 'AJUSTE' AND amount_days <> 0)
  );

CREATE INDEX vacation_ledger_reference_idx ON vacation_ledger (reference_type, reference_id);
CREATE INDEX vacation_ledger_effective_idx ON vacation_ledger (employee_id, calendar_year, effective_date);
-- Una solicitud solo puede generar una reserva, una liberación y una consolidación en el libro.
CREATE UNIQUE INDEX vacation_ledger_request_movement_unique
  ON vacation_ledger (reference_id, movement_type)
  WHERE reference_type = 'VACATION_REQUEST'
    AND movement_type IN ('RESERVA', 'LIBERACION_RESERVA', 'CONSOLIDACION');

-- ---------------------------------------------------------------------------
-- 4.2 Solicitudes mínimas de vacaciones (base para las boletas de Etapa 5)
-- ---------------------------------------------------------------------------
CREATE TABLE vacation_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  vacation_type TEXT NOT NULL CHECK (vacation_type IN ('VACACION_A_CUENTA', 'VACACION_PROGRAMADA')),
  calendar_year INTEGER NOT NULL CHECK (calendar_year BETWEEN 2000 AND 2200),
  days NUMERIC(16, 6) NOT NULL CHECK (days > 0),
  justification TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'BORRADOR'
    CHECK (status IN ('BORRADOR', 'ELABORADO', 'APROBADO', 'RECHAZADO', 'CONSOLIDADO', 'RECHAZADO_RRHH')),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at TIMESTAMPTZ,
  supervisor_decision_at TIMESTAMPTZ,
  supervisor_decision_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  supervisor_decision_reason TEXT,
  rrhh_decision_at TIMESTAMPTZ,
  rrhh_decision_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  rrhh_decision_reason TEXT,
  CONSTRAINT vacation_requests_state_fields CHECK (
    (status = 'BORRADOR'
      AND submitted_at IS NULL
      AND supervisor_decision_at IS NULL
      AND rrhh_decision_at IS NULL)
    OR (status = 'ELABORADO'
      AND submitted_at IS NOT NULL
      AND supervisor_decision_at IS NULL
      AND rrhh_decision_at IS NULL)
    OR (status IN ('APROBADO', 'RECHAZADO')
      AND submitted_at IS NOT NULL
      AND supervisor_decision_at IS NOT NULL
      AND supervisor_decision_by IS NOT NULL
      AND rrhh_decision_at IS NULL)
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
  )
);

CREATE INDEX vacation_requests_employee_idx ON vacation_requests (employee_id, calendar_year, status);
CREATE INDEX vacation_requests_status_idx ON vacation_requests (status, calendar_year);
CREATE INDEX vacation_requests_created_idx ON vacation_requests (created_at DESC);
-- Bloqueo de nueva boleta activa del mismo tipo por funcionario (control separado de la reserva).
CREATE UNIQUE INDEX vacation_requests_active_type_unique
  ON vacation_requests (employee_id, vacation_type)
  WHERE status IN ('ELABORADO', 'APROBADO');

-- ---------------------------------------------------------------------------
-- 4.3 Reservas asociadas a una solicitud específica
-- ---------------------------------------------------------------------------
CREATE TABLE vacation_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES vacation_requests(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  calendar_year INTEGER NOT NULL CHECK (calendar_year BETWEEN 2000 AND 2200),
  reserved_days NUMERIC(16, 6) NOT NULL CHECK (reserved_days > 0),
  status TEXT NOT NULL DEFAULT 'ACTIVA' CHECK (status IN ('ACTIVA', 'LIBERADA', 'CONSUMIDA')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  released_at TIMESTAMPTZ,
  released_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  release_reason TEXT,
  consumed_at TIMESTAMPTZ,
  consumed_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT vacation_reservations_request_unique UNIQUE (request_id),
  CONSTRAINT vacation_reservations_state_fields CHECK (
    (status = 'ACTIVA' AND released_at IS NULL AND consumed_at IS NULL)
    OR (status = 'LIBERADA' AND released_at IS NOT NULL AND released_by IS NOT NULL AND consumed_at IS NULL)
    OR (status = 'CONSUMIDA' AND consumed_at IS NOT NULL AND consumed_by IS NOT NULL)
  )
);

CREATE INDEX vacation_reservations_balance_idx
  ON vacation_reservations (employee_id, calendar_year, status);

-- ---------------------------------------------------------------------------
-- 4.4 Obligación de reprogramación originada por una vacación a cuenta
-- ---------------------------------------------------------------------------
CREATE TABLE vacation_reprogramming_obligations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES vacation_requests(id) ON DELETE RESTRICT,
  reservation_id UUID NOT NULL REFERENCES vacation_reservations(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  calendar_year INTEGER NOT NULL CHECK (calendar_year BETWEEN 2000 AND 2200),
  days NUMERIC(16, 6) NOT NULL CHECK (days > 0),
  origin TEXT NOT NULL DEFAULT 'VACACION_A_CUENTA' CHECK (origin = 'VACACION_A_CUENTA'),
  status TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (status IN ('PENDIENTE', 'CUMPLIDA', 'ANULADA')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT vacation_reprogramming_obligations_request_unique UNIQUE (request_id),
  CONSTRAINT vacation_reprogramming_obligations_state_fields CHECK (
    (status = 'PENDIENTE' AND resolved_at IS NULL)
    OR (status = 'ANULADA' AND resolved_at IS NOT NULL AND resolved_by IS NOT NULL)
    OR (status = 'CUMPLIDA' AND resolved_at IS NOT NULL AND resolved_by IS NOT NULL)
  )
);

CREATE INDEX vacation_reprogramming_obligations_employee_idx
  ON vacation_reprogramming_obligations (employee_id, calendar_year, status);

-- ---------------------------------------------------------------------------
-- 4.5 Ajustes auditados y cierre anual con arrastre entre gestiones
-- ---------------------------------------------------------------------------
CREATE TABLE vacation_balance_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  calendar_year INTEGER NOT NULL CHECK (calendar_year BETWEEN 2000 AND 2200),
  days NUMERIC(16, 6) NOT NULL CHECK (days <> 0),
  reason TEXT NOT NULL,
  reference TEXT NOT NULL,
  effective_date DATE NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX vacation_balance_adjustments_employee_idx
  ON vacation_balance_adjustments (employee_id, calendar_year, created_at DESC);

CREATE TABLE vacation_year_closures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  from_year INTEGER NOT NULL CHECK (from_year BETWEEN 2000 AND 2199),
  to_year INTEGER NOT NULL CHECK (to_year = from_year + 1),
  closed_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  employee_count INTEGER NOT NULL CHECK (employee_count >= 0),
  total_carried_days NUMERIC(16, 6) NOT NULL CHECK (total_carried_days >= 0),
  details JSONB NOT NULL DEFAULT '[]'::jsonb,
  CONSTRAINT vacation_year_closures_unique_years UNIQUE (from_year, to_year)
);

-- ---------------------------------------------------------------------------
-- 4.6 Permisos de Etapa 4 y asignación a roles
-- ---------------------------------------------------------------------------
INSERT INTO permissions (code, description) VALUES
  ('vacation-balances.read', 'Consultar saldos, movimientos, reservas y obligaciones de vacaciones'),
  ('vacation-balances.adjust', 'Registrar ajustes auditados de saldo de vacaciones'),
  ('vacation-balances.carryover', 'Cerrar gestión anual y arrastrar saldos de vacaciones'),
  ('vacation-requests.write', 'Crear, editar, eliminar y enviar solicitudes de vacaciones propias'),
  ('vacation-requests.approve', 'Aprobar o rechazar solicitudes de vacaciones de subordinados'),
  ('vacation-requests.consolidate', 'Consolidar o rechazar solicitudes aprobadas desde RR. HH.')
ON CONFLICT (code) DO NOTHING;

-- ADMIN mantiene todos los permisos del sistema (convención existente). La aprobación de
-- solicitudes además exige relación vigente de superior inmediato y nunca permite autoaprobación.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.code = 'ADMIN'
ON CONFLICT DO NOTHING;

-- RRHH: lectura, ajustes, cierre anual, solicitudes propias y consolidación/rechazo RR. HH.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'vacation-balances.read',
  'vacation-balances.adjust',
  'vacation-balances.carryover',
  'vacation-requests.write',
  'vacation-requests.consolidate'
)
WHERE r.code = 'RRHH'
ON CONFLICT DO NOTHING;

-- APROBADOR: lectura (con alcance), solicitudes propias y aprobación/rechazo de subordinados.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'vacation-balances.read',
  'vacation-requests.write',
  'vacation-requests.approve'
)
WHERE r.code = 'APROBADOR'
ON CONFLICT DO NOTHING;

-- FUNCIONARIO: lectura de su propio saldo y gestión de sus solicitudes.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'vacation-balances.read',
  'vacation-requests.write'
)
WHERE r.code = 'FUNCIONARIO'
ON CONFLICT DO NOTHING;
