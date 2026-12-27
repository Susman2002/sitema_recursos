-- Etapa 8: reportes administrativos y conciliación de saldos.
-- No control de asistencia diaria (fuera de alcance).
-- Los días y saldos siguen usando NUMERIC(16,6); nunca float/real.

-- ---------------------------------------------------------------------------
-- 8.1 Función de conciliación de saldos por empleado
-- ---------------------------------------------------------------------------
-- Función que construye un resumen conciliado para un funcionario dado:
--   - reconocido: devengamientos con fecha efectiva <= hoy
--   - reservado: movimientos RESERVA no consumidos (status != CONSUMIDA)
--   - consumido: movimientos CONSOLIDACION (definitivo)
--   - disponible: reconocido - reservado - consumido (invariante: siempre >= 0)
--   - escalado: versión entera de available_days para precisión en la UI
CREATE OR REPLACE FUNCTION build_conciliation_summary(
  p_employee_id UUID,
  p_year INTEGER DEFAULT NULL
)
RETURNS TABLE (
  employee_id UUID,
  calendar_year INTEGER,
  recognized_days NUMERIC(16,6),
  reserved_days NUMERIC(16,6),
  consumed_days NUMERIC(16,6),
  available_days NUMERIC(16,6),
  recognized_scaled BIGINT,
  reserved_scaled BIGINT,
  consumed_scaled BIGINT,
  available_scaled BIGINT,
  is_balanced BOOLEAN,
  error_message TEXT
) LANGUAGE plpgsql STABLE STRICT AS
$$
BEGIN
  -- 1. Reconocido: movimientos DEVENGAMIENTO con fecha efectiva <= hoy
  --    solo aquellos cuya fecha efectiva no sea futura (nunca se ofrece como disponible)
  SELECT COALESCE(SUM(
    CASE
      WHEN movement_type = 'DEVENGAMIENTO' AND effective_date <= CURRENT_DATE THEN amount_days
      ELSE 0
    END
  ), 0) INTO recognized_days
  FROM vacation_ledger
  WHERE reference_type = 'VACATION_REQUEST'
    AND reference_id IN (
      SELECT id FROM vacation_requests WHERE employee_id = p_employee_id
    )
    AND (p_year IS NULL OR calendar_year = p_year);

  -- 2. Reservado: movimientos RESERVA con status != CONSUMIDA
  --    (ACTIVA y LIBERADA cuentan como reservadas, CONSUMIDA no)
  SELECT COALESCE(SUM(
    CASE
      WHEN movement_type = 'RESERVA' AND status != 'CONSUMIDA' THEN amount_days
      ELSE 0
    END
  ), 0) INTO reserved_days
  FROM vacation_ledger
  WHERE reference_type = 'VACATION_REQUEST'
    AND reference_id IN (
      SELECT id FROM vacation_requests WHERE employee_id = p_employee_id
    )
    AND (p_year IS NULL OR calendar_year = p_year);

  -- 3. Consumido: movimientos CONSOLIDACION (definitivo)
  SELECT COALESCE(SUM(amount_days), 0) INTO consumed_days
  FROM vacation_ledger
  WHERE reference_type = 'VACATION_REQUEST'
    AND reference_id IN (
      SELECT id FROM vacation_requests WHERE employee_id = p_employee_id
    )
    AND (p_year IS NULL OR calendar_year = p_year);

  -- 4. Disponible = Reconocido - Reservado - Consumido
  --    Invariante: never debe ser < 0; si ocurre, es error de datos
  available_days := recognized_days - reserved_days - consumed_days;

  -- 5. Escalar a BIGINT para precisión decimal en la UI (6 decimales)
  recognized_scaled := ROUND(recognized_days * 1000000)::BIGINT;
  reserved_scaled := ROUND(reserved_days * 1000000)::BIGINT;
  consumed_scaled := ROUND(consumed_days * 1000000)::BIGINT;
  available_scaled := ROUND(available_days * 1000000)::BIGINT;

  -- 6. Verificar invariante y retornar resultado
  IF available_days < 0 THEN
    is_balanced := FALSE;
    error_message := 'Saldo disponible negativo: reconocido=' || recognized_days || ', reservado=' || reserved_days || ', consumido=' || consumed_days;
  ELSE
    is_balanced := TRUE;
    error_message := NULL;
  END IF;

  RETURN NEXT;
END;
$$;

-- ---------------------------------------------------------------------------
-- 8.2 Endpoints y lÓgica en servicio (no migración SQL pura)
-- Se documentan aquí los endpoints que se añadirán en vacation-balances.routes.ts
-- y la lógica en vacation-balances.service.ts. La migración solo crea la función.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 8.3 Parámetros del sistema (bandera opcional)
-- ---------------------------------------------------------------------------
-- INSERT INTO system_parameters (key, value, description) VALUES
--   (
--     'conciliation_enabled',
--     'true'::jsonb,
--     'Feature flag: activa los endpoints y funciones de conciliación de saldos'
--   ),
--   (
--     'conciliation_policy',
--     'STRICT'::jsonb,
--     'Política de conciliación: STRICT (error si disponible < 0), PERMISSIVE (warn pero permite)'
--   )
-- ON CONFLICT (key) DO NOTHING;