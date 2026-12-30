# Modelo de datos – Etapa 3 (parametrización de RR. HH., horarios, calendario y saldos iniciales)

**Fecha:** 22 de diciembre de 2026
**Rama de trabajo:** `etapa-3`
**Migración:** `apps/api/migrations/0003_etapa3_parametrizacion.sql` (aplicada y verificada en `rrhh_sistema_dev`); actualización de calendario y política de feriados en `0010_feriados_oficiales_2026_2027.sql` (28/12/2026)
**Regla:** todos los saldos, tasas y días anuales usan `NUMERIC/DECIMAL`; nunca `float/real`.

## 1. Resumen de tablas nuevas

| Tabla | Propósito | Claves y restricciones relevantes |
| --- | --- | --- |
| `work_schedules` | Catálogo de tipos de horario | `code` único; tipo en `CONTINUO`, `DISCONTINUO`, `LACTANCIA`, `ESTUDIANTIL_DOCENCIA`; minutos de descanso, clases, reposición y tolerancia con `CHECK`; `mark_tolerance_minutes` aplica a todos los tipos (0–120, por defecto 5 al crear/editar si se omite) |
| `schedule_segments` | Segmentos horarios (`JORNADA`, `CLASES`, `DESCANSO`) | `start_time < end_time`; orden único por horario; `ON DELETE CASCADE` al eliminar un horario sin asignaciones |
| `employee_schedule_assignments` | Asignaciones individuales con vigencia e historial | `valid_to IS NULL OR valid_to >= valid_from`; inicio único por funcionario; solapamientos rechazados en transacción salvo `replaceOverlapping = true`, que cierra las asignaciones anteriores el día previo a `validFrom` y reemplaza en sitio si inician el mismo día; `schedule_id` con `ON DELETE RESTRICT` |
| `cas_records` | Tabla legada de registros CAS manuales (sin altas nuevas) | Conserva la restricción única por `(employee_id, effective_date, recognized_seniority_date)`; el historial CAS vigente se calcula en consulta desde `employees.recognized_seniority_date` y los tramos de `vacation_entitlement_*`; `POST /api/employees/:id/cas-records` responde `405 CAS_MANUAL_DISABLED` |
| `vacation_entitlement_versions` | Versiones de escala de derechos anuales | `version_number` y `effective_from` únicos; estado `PENDING_RRHH` o `CONFIRMED` |
| `vacation_entitlement_ranges` | Tramos de antigüedad de una versión | `min_years >= 0`, `max_years > min_years` o nulo, `NUMERIC(8,4)` para `annual_days` |
| `vacation_accrual_versions` | Versiones de tasas diarias propuestas | `status = 'PENDING_RRHH'`; `version_number` y `effective_from` únicos |
| `vacation_accrual_rates` | Tasas por día laborable según días anuales | Único por `(version_id, annual_entitlement_days)`; `daily_rate NUMERIC(16,10)` |
| `work_calendars` | Gestión o año laboral | `year` único entre 2000 y 2200; nombre, notas y estado activo |
| `holidays` | Feriados de una gestión | Fecha única global; `is_official`; `calendar_year_id` en cascada al eliminar gestión solo si no hay reglas de negocio que lo impidan |
| `system_parameters` | Parámetros institucionales | `key` PK, `value JSONB`; claves `holiday_in_vacation_range_policy` (`NULL` en `0003`, `EXCLUIR` desde `0010`) y `accrual_engine_enabled` (`false`) |
| `initial_balance_imports` | Cabecera de importación de saldos iniciales | Formato `TECHNICAL_PROVISIONAL_V1`; `source_reference`, `authorization_reference`, totales `NUMERIC(16,6)`, `imported_by` |
| `vacation_initial_balances` | Saldos iniciales por funcionario y gestión | Único por `(employee_id, calendar_year)`; `carried_over_days <= balance_days`; ambos `NUMERIC(16,6)` |
| `vacation_ledger` | Libro auditable de movimientos iniciales | `SALDO_INICIAL`, `ARRASTRE_INICIAL`; el saldo inicial no arrastrado se registra como `balance_days - carried_over_days`; `NUMERIC(16,6)` |

## 2. Datos base insertados por la migración

- **Catálogo de escala v1** (`effective_from = 2000-01-01`, `PENDING_RRHH`):
  - `[1, 2)` → 15 días
  - `[2, 5)` → 20 días
  - `[5, 10)` → 30 días
  - `[10, ∞)` → 30 días (sin bonos especiales)
- **Catálogo de tasas v1** (`effective_from = 2027-01-01`, `PENDING_RRHH`):
  - 15 días → `0.0625`
  - 20 días → `0.0835`
  - 30 días → `0.1250`
- **Parámetros:**
  - `holiday_in_vacation_range_policy`: `NULL` en `0003` (sin valor por defecto); fijado en `EXCLUIR` por `0010` el 28/12/2026 al confirmarse la pendiente #1
  - `accrual_engine_enabled = false` (motor desactivado hasta confirmación #2)
- **Permisos nuevos:** `schedules.read`, `schedules.write`, `vacation-rules.read`, `vacation-rules.write`, `calendar.read`, `calendar.write`, `initial-balances.read`, `initial-balances.write`.
  - `ADMIN`: todos los permisos del sistema.
  - `RRHH`: los ocho permisos nuevos (sin `users.manage` ni `audit.read`).
  - `APROBADOR` y `FUNCIONARIO`: solo `calendar.read` como permiso nuevo.

## 3. Relaciones principales

```text
work_schedules 1──N schedule_segments
work_schedules 1──N employee_schedule_assignments N──1 employees
employees 1──N cas_records        (legado; sin altas nuevas)
vacation_entitlement_versions 1──N vacation_entitlement_ranges
vacation_accrual_versions 1──N vacation_accrual_rates
work_calendars 1──N holidays
initial_balance_imports 1──N vacation_initial_balances N──1 employees
initial_balance_imports 1──N vacation_ledger
```

El historial CAS no persiste filas nuevas: se deriva en consulta de `employees.recognized_seniority_date`
y de los tramos de `vacation_entitlement_versions`/`vacation_entitlement_ranges` vigentes a la fecha
consultada (`GET /api/employees/:id/cas-records`). `cas_records` permanece en el esquema únicamente como
legado de la migración `0003`.

## 4. Reglas pendientes que permanecen sin resolver

1. **Política de feriados en rangos de vacaciones (#1):** **confirmada el 28/12/2026** como
   `EXCLUIR`: un feriado intermedio dentro de un rango de vacaciones no descuenta saldo. Si el
   parámetro quedara en `NULL`, el backend mantiene el bloqueo defensivo de rangos con feriados
   hábiles (`HOLIDAY_POLICY_UNDEFINED`); `BLOQUEAR` sigue disponible como opción configurable.
2. **Devengamiento (#2):** `accrual_engine_enabled = false`; las tasas están registradas solo como
   propuesta; no existe cálculo ni generación automática de `DEVENGAMIENTO` ni simulador. El motor de
   saldos de Etapa 4 solo reconstruye movimientos ya registrados en el libro.
3. **Origen histórico del formato de carga (#10):** la importación usa el formato técnico provisional
   `TECHNICAL_PROVISIONAL_V1`, con carga JSON o masiva por plantilla Excel/CSV (`.xlsx`/`.csv`) y
   validación opcional de unidad institucional contra la unidad actual del funcionario; el formato
   oficial queda pendiente.
4. **Demás pendientes (#3–#9, #11–#12):** no se crearon tablas de boletas, reservas, QR, adjuntos ni
   reprogramaciones en esta etapa; la antigüedad menor a 1 año sigue sin derecho definido.

## 5. Semillas demo añadidas

`apps/api/src/database/seed.ts` (idempotente, bloqueado en producción) incorpora:

- Horarios demo: `CONT-0800`, `DISC-0800`, `LACT-0930`, `DOC-MANANA`.
- Asignaciones demo para `DIR-001`, `RRHH-001`, `SIS-001`, `SIS-002` (docencia) y `SIS-003`.
- La semilla ya no inserta registros en `cas_records`; el historial CAS se calcula automáticamente a partir de la antigüedad reconocida de cada funcionario demo.
- Gestiones `Gestión 2026` y `Gestión 2027` con feriados nacionales oficiales/propuesta (14 fechas
  en 2026 y 11 en 2027) cargados por `0010`; la lista 2027 queda pendiente del DS anual y los
  feriados departamentales/institucionales se agregan por alta manual o importación.
- No se precargan saldos iniciales.
