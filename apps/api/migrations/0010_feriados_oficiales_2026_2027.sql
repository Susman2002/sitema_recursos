-- ---------------------------------------------------------------------------
-- 0010: política de feriados en rangos de vacaciones y calendario oficial
-- 2026-2027
--
-- Regla confirmada por el responsable (28/12/2026, pendiente #1):
--   - Un permiso no se permite en día feriado (HOLIDAY_NOT_ALLOWED).
--   - Si un rango de vacaciones incluye un feriado intermedio, el feriado no
--     descuenta saldo: política EXCLUIR.
--
-- Los feriados se cargan como lista nacional oficial/propuesta; los feriados
-- departamentales/institucionales y adicionales quedan para carga manual o
-- importación posterior por ADMIN/RRHH.
-- ---------------------------------------------------------------------------

UPDATE system_parameters
SET value = '"EXCLUIR"'::jsonb,
    description = 'Política de feriado dentro de rango de vacaciones: EXCLUIR (no descuenta saldo); configurable vía /api/calendar/settings.',
    updated_at = now()
WHERE key = 'holiday_in_vacation_range_policy'
  AND (value IS NULL OR value = 'null'::jsonb);

INSERT INTO work_calendars (year, name, notes, active)
VALUES
  (
    2026,
    'Gestión 2026',
    'Feriados nacionales oficiales 2026 (DS 2750, DS 5510 y DS 5521); no incluye feriados departamentales ni institucionales.',
    TRUE
  ),
  (
    2027,
    'Gestión 2027',
    'Feriados nacionales base 2027 (lista propuesta al 28/12/2026, pendiente de publicación del DS anual); no incluye feriados departamentales ni institucionales.',
    TRUE
  )
ON CONFLICT (year) DO UPDATE
SET name = EXCLUDED.name,
    notes = EXCLUDED.notes,
    updated_at = now();

-- Elimina únicamente los feriados demo no oficiales de estas gestiones.
DELETE FROM holidays h
USING work_calendars wc
WHERE h.calendar_year_id = wc.id
  AND wc.year IN (2026, 2027)
  AND h.is_official = FALSE
  AND h.notes LIKE 'Feriado demo no oficial%';

WITH official(year, holiday_date, name, notes) AS (
  VALUES
    (2026, DATE '2026-01-01', 'Año Nuevo', 'DS 2750'),
    (2026, DATE '2026-01-02', 'Feriado adicional por Año Nuevo', 'DS 5510'),
    (2026, DATE '2026-01-23', 'Día de la Creación del Estado Plurinacional de Bolivia', 'DS 5521 (trasladado del 22 de enero)'),
    (2026, DATE '2026-02-16', 'Carnaval', 'Calendario nacional 2026'),
    (2026, DATE '2026-02-17', 'Carnaval', 'Calendario nacional 2026'),
    (2026, DATE '2026-04-03', 'Viernes Santo', 'Calendario nacional 2026'),
    (2026, DATE '2026-05-01', 'Día del Trabajo', 'Calendario nacional 2026'),
    (2026, DATE '2026-06-04', 'Corpus Christi', 'Calendario nacional 2026'),
    (2026, DATE '2026-06-05', 'Feriado adicional por Corpus Christi', 'DS 5521'),
    (2026, DATE '2026-06-22', 'Año Nuevo Andino Amazónico y Chaqueño', 'DS 5521 (trasladado del 21 de junio)'),
    (2026, DATE '2026-08-06', 'Día de la Independencia de Bolivia', 'Calendario nacional 2026'),
    (2026, DATE '2026-08-07', 'Feriado adicional por Independencia', 'DS 5521'),
    (2026, DATE '2026-11-02', 'Día de Todos los Difuntos', 'Calendario nacional 2026'),
    (2026, DATE '2026-12-25', 'Navidad', 'Calendario nacional 2026'),
    (2027, DATE '2027-01-01', 'Año Nuevo', 'Calendario nacional base 2027 (pendiente DS anual)'),
    (2027, DATE '2027-01-22', 'Día de la Creación del Estado Plurinacional de Bolivia', 'Calendario nacional base 2027 (pendiente DS anual)'),
    (2027, DATE '2027-02-08', 'Carnaval', 'Calendario nacional base 2027 (pendiente DS anual)'),
    (2027, DATE '2027-02-09', 'Carnaval', 'Calendario nacional base 2027 (pendiente DS anual)'),
    (2027, DATE '2027-03-26', 'Viernes Santo', 'Calendario nacional base 2027 (pendiente DS anual)'),
    (2027, DATE '2027-05-01', 'Día del Trabajo', 'Calendario nacional base 2027 (sábado; pendiente DS anual)'),
    (2027, DATE '2027-05-27', 'Corpus Christi', 'Calendario nacional base 2027 (pendiente DS anual)'),
    (2027, DATE '2027-06-21', 'Año Nuevo Andino Amazónico y Chaqueño', 'Calendario nacional base 2027 (pendiente DS anual)'),
    (2027, DATE '2027-08-06', 'Día de la Independencia de Bolivia', 'Calendario nacional base 2027 (pendiente DS anual)'),
    (2027, DATE '2027-11-02', 'Día de Todos los Difuntos', 'Calendario nacional base 2027 (pendiente DS anual)'),
    (2027, DATE '2027-12-25', 'Navidad', 'Calendario nacional base 2027 (sábado; pendiente DS anual)')
)
INSERT INTO holidays (calendar_year_id, holiday_date, name, is_official, notes)
SELECT wc.id, o.holiday_date, o.name, TRUE, o.notes
FROM official o
JOIN work_calendars wc ON wc.year = o.year
ON CONFLICT (holiday_date) DO UPDATE
SET calendar_year_id = EXCLUDED.calendar_year_id,
    name = EXCLUDED.name,
    is_official = TRUE,
    notes = EXCLUDED.notes,
    updated_at = now();
