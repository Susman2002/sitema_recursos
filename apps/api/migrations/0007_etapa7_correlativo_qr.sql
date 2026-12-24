-- Etapa 7: correlativo anual NNNN/AAAA y QR de verificación.
-- No activa funcionalidades definitivas hasta confirmación institucional.
-- Los días y saldos siguen usando NUMERIC(16,6); nunca float/real.

-- ---------------------------------------------------------------------------
-- 7.1 Correlativo anual NNNN/AAAA asignado al entrar en ELABORADO
-- ---------------------------------------------------------------------------
-- Se añade columna opcional al modelo vacation_requests para almacenar
-- el correlativo generado. El cálculo y asignación lógica quedará en el
-- servicio (submit/approve) para evitar duplicados y garantizar unicidad.

ALTER TABLE vacation_requests
  ADD COLUMN correlativo_anual TEXT;

-- Índice no único para búsquedas por año y tipo (opcional, según necesidad):
CREATE INDEX idx_vacation_requests_correlativo
  ON vacation_requests (correlativo_anual)
  WHERE correlativo_anual IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 7.2 Tabla vacation_request_qr_codes: QR único para verificación pública
-- ---------------------------------------------------------------------------
CREATE TABLE vacation_request_qr_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES vacation_requests(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ,
  -- metadata opcional: puede contener hash del QR, versión, etc., pero NUNCA
  -- datos personales sensibles (CI, nombres completos, saldos, etc.)
  metadata JSONB DEFAULT '{}'::jsonb,
  CONSTRAINT qr_codes_token_check CHECK (length(token) >= 16)
);

CREATE INDEX idx_qr_codes_request_id
  ON vacation_request_qr_codes (request_id);

CREATE INDEX idx_qr_codes_token
  ON vacation_request_qr_codes (token);

-- ---------------------------------------------------------------------------
-- 7.3 Parámetros del sistema (bandera y número inicial)
-- ---------------------------------------------------------------------------
-- INSERT INTO system_parameters (key, value, description) VALUES
--   (
--     'correlativo_start_number',
--     '1'::jsonb,
--     'Número inicial del correlativo anual NNNN/AAAA (se reinicia cada gestión)'
--   ),
--   (
--     'qr_code_enabled',
--     'true'::jsonb,
--     'Feature flag: activa la generación de QR en las boletas ELABORADO'
--   ),
--   (
--     'qr_code_policy',
--     'token'::jsonb,
--     'Política de contenido QR: token (solo token), minimal (token+fecha), full (datos mínimos).'
--   )
-- ON CONFLICT (key) DO NOTHING;