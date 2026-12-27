# API — CAS y reglas de vacaciones (Etapa 3, Fases 3.2 y 3.3)

**Bases:** `/api/employees/:id/cas-records` y `/api/vacation-rules`.
**Autenticación:** Bearer obligatorio.
**Autorización:** `vacation-rules.read` para consultas/evaluación/simulación y `vacation-rules.write` para altas de reglas (`ADMIN` y `RRHH`).
**Contratos:** `CasRecord`, `CasTierStatus`, `VacationEntitlementVersion`, `EntitlementEvaluation`, `AccrualRulesOverview`, `AccrualSimulation`, `VacationAccrualVersion` en `packages/contracts/src/index.ts`.

> **Regla crítica:** las reglas de esta sección están registradas como **`PENDING_RRHH`**. El motor de devengamiento automático está **desactivado** (`accrual_engine_enabled = false`) y ninguna operación persiste saldos por devengamiento. Los días anuales y tasas usan `NUMERIC/DECIMAL`; nunca `float/real`.

## 1. Historial CAS calculado automáticamente

| Método | Ruta | Permiso | Respuesta |
| --- | --- | --- | --- |
| `GET` | `/api/employees/:id/cas-records?asOfDate=YYYY-MM-DD` | `vacation-rules.read` | `200 CasRecord[]` ordenado por `minYears` descendente |
| `POST` | `/api/employees/:id/cas-records` | `vacation-rules.write` | `405 CAS_MANUAL_DISABLED` |

- El historial CAS **no se registra manualmente** por ADMIN, RRHH ni FUNCIONARIO: se calcula en tiempo de consulta a partir de `employees.recognized_seniority_date` (fecha reconocida por RR. HH.) y de los tramos de la versión de escala vigente a `asOfDate`.
- `asOfDate` es opcional (por defecto la fecha local actual); si se envía, debe ser una fecha real `YYYY-MM-DD`.
- Se calculan todos los tramos con `minYears >= 1` y `minYears <= completedYears` a `asOfDate` (misma semántica de aniversarios que `completedYears`: 29/02 alcanza aniversario el 01/03 en años no bisiestos). Antes de 1 año devuelve `[]`.
- Cada `CasRecord` incluye: `id` (`versionId:rangeId`), `employeeId`, `institutionalId`, `employeeName`, `recognizedSeniorityDate`, `effectiveDate` (aniversario de inicio del tramo), `endDate` (día anterior al aniversario de `maxYears`, o `null` si el tramo es abierto), `asOfDate`, `completedYears`, `minYears`, `maxYears`, `tierLabel` (p. ej. `CAS 1 a 2`, `CAS 10 o más`), `annualDays`, `status` (`VIGENTE` para el tramo actual, `FINALIZADO` para los anteriores), `versionId`, `versionNumber`, `ruleStatus` y `warnings`.
- Si la versión vigente está `PENDING_RRHH`, cada registro incluye la advertencia del respaldo institucional pendiente (#12).
- `POST` no modifica la antigüedad reconocida ni `employment_records`; responde `405 CAS_MANUAL_DISABLED`. La tabla `cas_records` permanece en el esquema como legado, sin altas nuevas ni uso por la API.
- Errores: `400 VALIDATION_ERROR` (`asOfDate` inválido), `404 EMPLOYEE_NOT_FOUND`, `405 CAS_MANUAL_DISABLED`.

## 2. Escala de derechos anuales (versionada)

| Método | Ruta | Permiso | Respuesta |
| --- | --- | --- | --- |
| `GET` | `/api/vacation-rules/entitlements` | `vacation-rules.read` | `200 VacationEntitlementVersion[]` (vigencia descendente) |
| `POST` | `/api/vacation-rules/entitlements` | `vacation-rules.write` | `201 VacationEntitlementVersion` |
| `POST` | `/api/vacation-rules/entitlements/evaluate` | `vacation-rules.read` | `200 EntitlementEvaluation` |

- La migración `0003` registra la versión base v1 (`PENDING_RRHH`, vigente desde `2000-01-01`) con los tramos: `[1,2)` → 15 días, `[2,5)` → 20 días, `[5,10)` → 30 días y `[10, ∞)` → 30 días (sin bonos especiales).
- `POST /entitlements` (`CreateEntitlementVersionRequest`):
  - `effectiveFrom` no puede ser anterior a la fecha local actual (`400 RULE_EFFECTIVE_DATE_IN_PAST`); cada fecha de vigencia es única (`409 ENTITLEMENT_VERSION_EXISTS`).
  - `sourceReference` obligatoria (3–300 caracteres).
  - `ranges`: 1 a 10 tramos con `minYears` (0–100), `maxYears` opcional mayor que `minYears` o `null`, `annualDays` decimal entre `0.0001` y `60`; sin superposiciones (`400 ENTITLEMENT_RANGES_OVERLAP`).
  - Toda versión nueva se crea con estado `PENDING_RRHH`; no altera versiones ni movimientos pasados.
- `POST /entitlements/evaluate` acepta `{ "employeeId": "uuid", "asOfDate": "2026-12-31" }` o `{ "recognizedSeniorityDate": "2024-03-01", "asOfDate": "..." }`. `asOfDate` por defecto es hoy.
  - Devuelve `completedYears` y `entitlementDays` según la versión vigente a `asOfDate` (última `effectiveFrom <= asOfDate`).
  - Con antigüedad menor a 1 año: `entitlementDays = null` y `pendingReason` (pendiente #11); no otorga días.
  - Versiones `PENDING_RRHH` agregan advertencia en `warnings`.
  - Errores: `400 VALIDATION_ERROR`, `404 EMPLOYEE_NOT_FOUND`.

## 3. Tasas diarias y simulador de devengamiento

| Método | Ruta | Permiso | Respuesta |
| --- | --- | --- | --- |
| `GET` | `/api/vacation-rules/accrual` | `vacation-rules.read` | `200 AccrualRulesOverview` |
| `POST` | `/api/vacation-rules/accrual` | `vacation-rules.write` | `201 VacationAccrualVersion` |
| `POST` | `/api/vacation-rules/accrual/simulate` | `vacation-rules.read` | `200 AccrualSimulation` |

- La migración `0003` registra la versión base v1 (`PENDING_RRHH`, desde `2027-01-01`) con las tasas **propuestas**: 15 días → `0.0625`, 20 días → `0.0835`, 30 días → `0.1250`.
- `GET /accrual` devuelve `engineEnabled: false`, motivo pendiente #2, nota de precisión y advertencias matemáticas.
- `POST /accrual` (`CreateAccrualVersionRequest`):
  - `effectiveFrom` no puede ser pasada (`400 RULE_EFFECTIVE_DATE_IN_PAST`) y es única (`409 ACCRUAL_VERSION_EXISTS`); `sourceReference` obligatoria.
  - `rates`: 1 a 10 pares `{ annualEntitlementDays (0.01–60, 2 decimales), dailyRate (0.0000000001–0.9999999999, hasta 10 decimales) }`; no se repite el derecho anual (`400 ACCRUAL_RATES_DUPLICATED`).
  - Se crea siempre en `PENDING_RRHH`; **no modifica la vigencia de versiones anteriores** y no activa el motor.
- `POST /accrual/simulate` (`SimulateAccrualRequest`): `{ recognizedSeniorityDate, fromDate, toDate, versionId? }`. Rango máximo 731 días.
  - Calcula días L–V por mes (incluye años bisiestos y meses de distinta longitud), feriados del rango y dos escenarios: `accruedWeekdaysOnly` (todos los L–V) y `accruedExcludingHolidays` (L–V sin feriados). No aplica redondeo definitivo ni persiste datos.
  - Devuelve `simulationOnly: true`, `engineEnabled: false`, `months`, `appliedRates`, `holidaysUsed` y advertencias; incluye explícitamente `0.0835 × 240 = 20.04` y el riesgo de `0.0625 × 261 L–V`, además del pendiente #2 si hay feriados no oficiales.
  - Sin versión vigente o `versionId` inexistente: `400 ACCRUAL_VERSION_NOT_FOUND`. Rango inválido: `400 INVALID_DATE_RANGE`.

## 4. Auditoría y errores

- Acciones auditadas: `vacation_entitlement.create`, `vacation_accrual.create`. El historial CAS es derivado y no genera altas ni auditoría de escritura.
- Errores comunes: `400 VALIDATION_ERROR`, `401 TOKEN_*`, `403 FORBIDDEN`, `404 EMPLOYEE_NOT_FOUND`, `405 CAS_MANUAL_DISABLED`, `409 ENTITLEMENT_VERSION_EXISTS` / `ACCRUAL_VERSION_EXISTS`.
