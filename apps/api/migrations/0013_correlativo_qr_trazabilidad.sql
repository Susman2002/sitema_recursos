-- Etapa 7: correlativo anual NNNN/AAAA con secuencia segura ante concurrencia
-- y QR único de trazabilidad/verificación con divulgación mínima.
-- Aditiva sobre 0007_etapa7_correlativo_qr.sql y 0012_ci_funcionario.sql.

-- ---------------------------------------------------------------------------
-- 1. Secuencia anual independiente por gestión para correlativo NNNN/AAAA
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vacation_request_correlative_sequences (
  calendar_year INTEGER PRIMARY KEY,
  last_number INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT vacation_request_correlative_sequences_year_check
    CHECK (calendar_year BETWEEN 1900 AND 2999),
  CONSTRAINT vacation_request_correlative_sequences_last_number_check
    CHECK (last_number >= 0)
);

-- ---------------------------------------------------------------------------
-- 2. Regularización de boletas emitidas previas a Etapa 7 (si existieran)
--    Los borradores nunca reciben correlativo ni QR.
-- ---------------------------------------------------------------------------
WITH existing_max AS (
  SELECT
    calendar_year,
    COALESCE(
      MAX((split_part(correlativo_anual, '/', 1))::integer),
      0
    ) AS max_num
  FROM vacation_requests
  WHERE correlativo_anual IS NOT NULL
    AND correlativo_anual ~ '^[0-9]{4,}/[0-9]{4}$'
  GROUP BY calendar_year
),
missing AS (
  SELECT
    r.id,
    r.calendar_year,
    COALESCE(em.max_num, 0) + ROW_NUMBER() OVER (
      PARTITION BY r.calendar_year
      ORDER BY COALESCE(r.submitted_at, r.created_at) ASC, r.id ASC
    ) AS assigned_num
  FROM vacation_requests r
  LEFT JOIN existing_max em ON em.calendar_year = r.calendar_year
  WHERE r.status <> 'BORRADOR'
    AND r.correlativo_anual IS NULL
)
UPDATE vacation_requests r
SET correlativo_anual = lpad(m.assigned_num::text, 4, '0') || '/' || m.calendar_year::text
FROM missing m
WHERE r.id = m.id;

-- Asegura que los borradores nunca tengan correlativo ni QR
UPDATE vacation_requests
SET correlativo_anual = NULL
WHERE status = 'BORRADOR'
  AND correlativo_anual IS NOT NULL;

DELETE FROM vacation_request_qr_codes qr
USING vacation_requests r
WHERE qr.request_id = r.id
  AND r.status = 'BORRADOR';

-- Si por algún motivo hubiera más de un QR para una misma solicitud, conservar el primero
DELETE FROM vacation_request_qr_codes qr
WHERE qr.id IN (
  SELECT id
  FROM (
    SELECT
      id,
      ROW_NUMBER() OVER (PARTITION BY request_id ORDER BY created_at ASC, id ASC) AS rn
    FROM vacation_request_qr_codes
  ) ranked
  WHERE ranked.rn > 1
);

-- Genera QR opaco para boletas ya emitidas que aún no tenían registro QR
INSERT INTO vacation_request_qr_codes (request_id, token, metadata)
SELECT
  r.id,
  replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  jsonb_build_object(
    'policy', 'TOKEN_ONLY',
    'correlative', r.correlativo_anual,
    'year', r.calendar_year,
    'backfilled', true
  )
FROM vacation_requests r
WHERE r.status <> 'BORRADOR'
  AND r.correlativo_anual IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM vacation_request_qr_codes qr WHERE qr.request_id = r.id
  );

-- Sincroniza la secuencia anual con el máximo correlativo existente por gestión
INSERT INTO vacation_request_correlative_sequences (calendar_year, last_number, updated_at)
SELECT
  calendar_year,
  MAX((split_part(correlativo_anual, '/', 1))::integer) AS last_number,
  now()
FROM vacation_requests
WHERE correlativo_anual IS NOT NULL
  AND correlativo_anual ~ '^[0-9]{4,}/[0-9]{4}$'
GROUP BY calendar_year
ON CONFLICT (calendar_year)
DO UPDATE SET
  last_number = GREATEST(
    vacation_request_correlative_sequences.last_number,
    EXCLUDED.last_number
  ),
  updated_at = now();

-- ---------------------------------------------------------------------------
-- 3. Restricciones e índices de unicidad
-- ---------------------------------------------------------------------------
ALTER TABLE vacation_requests
  ADD CONSTRAINT vacation_requests_draft_no_correlativo_check
    CHECK (status <> 'BORRADOR' OR correlativo_anual IS NULL),
  ADD CONSTRAINT vacation_requests_correlativo_format_check
    CHECK (correlativo_anual IS NULL OR correlativo_anual ~ '^[0-9]{4,}/[0-9]{4}$');

CREATE UNIQUE INDEX IF NOT EXISTS vacation_requests_correlativo_unique
  ON vacation_requests (correlativo_anual)
  WHERE correlativo_anual IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS vacation_request_qr_codes_request_unique
  ON vacation_request_qr_codes (request_id);

-- ---------------------------------------------------------------------------
-- 4. Parámetros del sistema para correlativo y política de privacidad QR
-- ---------------------------------------------------------------------------
INSERT INTO system_parameters (key, value, description) VALUES
  (
    'correlativo_start_number',
    '1'::jsonb,
    'Número inicial del correlativo anual NNNN/AAAA (se reinicia cada gestión)'
  ),
  (
    'qr_code_enabled',
    'true'::jsonb,
    'Activa la generación automática de QR de trazabilidad al enviar una boleta a ELABORADO'
  ),
  (
    'qr_code_policy',
    '"TOKEN_ONLY"'::jsonb,
    'Política de privacidad QR: TOKEN_ONLY codifica únicamente el enlace con token aleatorio no predecible, sin CI ni datos personales en claro (#9).'
  )
ON CONFLICT (key) DO NOTHING;
