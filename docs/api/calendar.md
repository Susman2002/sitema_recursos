# API — Calendario laboral, feriados y política de rangos (Etapa 3, Fase 3.4)

**Base:** `/api/calendar`.
**Autenticación:** Bearer obligatorio.
**Autorización:** `calendar.read` para consultas (`ADMIN`, `RRHH`, `APROBADOR` y `FUNCIONARIO`); `calendar.write` para administración (`ADMIN` y `RRHH`).
**Contratos:** `WorkCalendarYear`, `Holiday`, `CalendarDay`, `CalendarRangeCheck`, `CalendarSettings`, `ImportHolidaysRequest` en `packages/contracts/src/index.ts`.

Reglas base: solo cuentan días laborables de **lunes a viernes**; sábados y domingos no descuentan saldo. Un feriado **nunca** descuenta saldo y no se permite solicitar permisos en feriados ni fines de semana. La migración `0010_feriados_oficiales_2026_2027.sql` carga los feriados nacionales oficiales/propuesta de `Gestión 2026` (14 fechas) y `Gestión 2027` (11 fechas), y fija la política de feriados en rangos de vacaciones en `EXCLUIR`. `ADMIN` y `RRHH` pueden reemplazar/importar listas por gestión (`POST /holidays/import`) o agregar feriados adicionales manualmente (`POST /holidays`); los feriados departamentales/institucionales adicionales se confirman después.

## 1. Gestiones / años laborales

| Método | Ruta | Permiso | Respuesta |
| --- | --- | --- | --- |
| `GET` | `/api/calendar/years` | `calendar.read` | `200 WorkCalendarYear[]` (año descendente, con `holidaysCount`) |
| `POST` | `/api/calendar/years` | `calendar.write` | `201 WorkCalendarYear` |
| `PATCH` | `/api/calendar/years/:id` | `calendar.write` | `200 WorkCalendarYear` |

- `POST`: `{ "year": 2027, "name": "Gestión 2027", "notes": null, "active": true }`. `year` entero entre 2000 y 2200; único (`409 CALENDAR_YEAR_EXISTS`). `name` por defecto `Gestión {year}`.
- `PATCH`: `name`, `notes` y `active` (al menos uno). Para deshabilitar una gestión use `active=false`.

## 2. Feriados

| Método | Ruta | Permiso | Respuesta |
| --- | --- | --- | --- |
| `GET` | `/api/calendar/holidays?year=2027` | `calendar.read` | `200 Holiday[]` (fecha ascendente; `year` opcional) |
| `POST` | `/api/calendar/holidays` | `calendar.write` | `201 Holiday` |
| `PATCH` | `/api/calendar/holidays/:id` | `calendar.write` | `200 Holiday` |
| `DELETE` | `/api/calendar/holidays/:id` | `calendar.write` | `204` |
| `POST` | `/api/calendar/holidays/import` | `calendar.write` | `201 Holiday[]` de la gestión |

- `POST`: `{ "year": 2027, "date": "2027-01-01", "name": "Año Nuevo", "isOfficial": true, "notes": null }`.
  - El año debe existir (`400 CALENDAR_YEAR_NOT_FOUND`); la fecha debe pertenecer a ese año (`400 HOLIDAY_YEAR_MISMATCH`).
  - Fecha única global (`409 HOLIDAY_EXISTS`).
- `PATCH`: permite corregir `date`, `name`, `isOfficial` y `notes`; revalida año y unicidad.
- `POST /holidays/import` (`ImportHolidaysRequest`):
  ```json
  {
    "year": 2027,
    "sourceReference": "Calendario oficial RR. HH. 2027",
    "replaceExisting": false,
    "holidays": [
      { "date": "2027-01-01", "name": "Año Nuevo", "isOfficial": true }
    ]
  }
  ```
  - 1 a 500 feriados; fechas únicas y del año indicado; gestión existente.
  - Con `replaceExisting=false` (por defecto) rechaza si alguna fecha ya existe (`409 HOLIDAY_EXISTS`). Con `replaceExisting=true` reemplaza los feriados de la gestión dentro de la misma transacción.
  - Todo queda auditado con `holiday.import` (año, cantidad, reemplazo, referencia de fuente).

## 3. Consulta por día

`GET /api/calendar/day?date=2027-05-01` (`calendar.read`) devuelve `CalendarDay`:

```json
{
  "date": "2027-05-01",
  "year": 2027,
  "calendarYearExists": true,
  "dayOfWeek": 6,
  "isWeekend": true,
  "isHoliday": true,
  "holiday": { "id": "uuid", "date": "2027-05-01", "name": "Día del Trabajo", "isOfficial": true },
  "isBusinessDay": false,
  "warning": null
}
```

`warning` informa si el año no está registrado o está inactivo. `isBusinessDay` es `true` solo si no es fin de semana ni feriado.

## 4. Validación de rangos

`GET /api/calendar/range-check?startDate=2027-01-01&endDate=2027-01-10&requestType=VACACION` (`calendar.read`; rango máximo 366 días). `requestType`: `PERMISO` o `VACACION`.

Respuesta `CalendarRangeCheck` con `totalCalendarDays`, `weekdays`, `holidayWeekdays`, `holidays[]`, `effectiveDays`, `policy`, `policyApplied`, `valid` y `errors[]`.

- Años del rango inexistentes (`CALENDAR_YEAR_NOT_CONFIGURED`) o inactivos (`CALENDAR_YEAR_INACTIVE`) generan error.
- **`PERMISO`:** bloquea fines de semana (`WEEKEND_NOT_ALLOWED`) y feriados (`HOLIDAY_NOT_ALLOWED`); `policyApplied = NOT_APPLICABLE`.
- **`VACACION`:**
  - Sin feriados hábiles: `policyApplied = NOT_APPLICABLE`, `valid = true`, `effectiveDays = weekdays`.
  - `EXCLUIR` (**política vigente por defecto**): `effectiveDays = weekdays - holidayWeekdays`; si queda en 0 agrega `NO_BUSINESS_DAYS`.
  - `BLOQUEAR`: `valid = false`, `effectiveDays = 0`, error `HOLIDAY_IN_RANGE_BLOCKED`.
  - **Sin política definida (`null`)**: comportamiento defensivo; `valid = false`, `effectiveDays = 0`, error `HOLIDAY_POLICY_UNDEFINED`.

## 5. Parámetro de política de feriados

| Método | Ruta | Permiso | Respuesta |
| --- | --- | --- | --- |
| `GET` | `/api/calendar/settings` | `calendar.read` | `200 CalendarSettings` |
| `PATCH` | `/api/calendar/settings` | `calendar.write` | `200 CalendarSettings` |

Body `PATCH`: `{ "holidayInVacationRangePolicy": "EXCLUIR" }` (acepta `EXCLUIR`, `BLOQUEAR` o `null` para volver a pendiente; valor inválido → `400 INVALID_HOLIDAY_POLICY`).

`CalendarSettings` expone `holidayInVacationRangePolicy` (vigente `EXCLUIR` desde la migración `0010`), `holidayPolicyPending` (`true` solo si el parámetro es `null`), `accrualEngineEnabled: false`, `updatedAt` y `notes` con la política vigente y el pendiente #2. El cambio queda auditado como `calendar.settings.update`.

## 6. Auditoría y errores

- Acciones auditadas: `calendar.year.create`, `calendar.year.update`, `holiday.create`, `holiday.update`, `holiday.delete`, `holiday.import`, `calendar.settings.update`.
- Errores comunes: `400 VALIDATION_ERROR` / `INVALID_HOLIDAY_POLICY` / `CALENDAR_YEAR_NOT_FOUND` / `HOLIDAY_YEAR_MISMATCH`, `401 TOKEN_*`, `403 FORBIDDEN`, `404 CALENDAR_YEAR_NOT_FOUND` / `HOLIDAY_NOT_FOUND`, `409 CALENDAR_YEAR_EXISTS` / `HOLIDAY_EXISTS`.
- Feriados cargados por la migración `0010`:
  - **2026 (14):** 01-01 Año Nuevo; 01-02 feriado adicional (DS 5510); 01-23 Creación del Estado Plurinacional (DS 5521); 02-16 y 02-17 Carnaval; 04-03 Viernes Santo; 05-01 Día del Trabajo; 06-04 Corpus Christi; 06-05 feriado adicional (DS 5521); 06-22 Año Nuevo Andino (DS 5521); 08-06 Independencia; 08-07 feriado adicional (DS 5521); 11-02 Todos los Difuntos; 12-25 Navidad.
  - **2027 (11):** 01-01 Año Nuevo; 01-22 Creación del Estado Plurinacional; 02-08 y 02-09 Carnaval; 03-26 Viernes Santo; 05-01 Día del Trabajo; 05-27 Corpus Christi; 06-21 Año Nuevo Andino; 08-06 Independencia; 11-02 Todos los Difuntos; 12-25 Navidad. Lista base propuesta al 28/12/2026, pendiente del DS anual 2027.
