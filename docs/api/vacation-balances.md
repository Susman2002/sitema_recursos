# API — Saldos, libro de movimientos, ajustes y cierre anual (Etapa 4)

**Base:** `/api/vacation-balances`.
**Autenticación:** Bearer obligatorio.
**Contratos:** `VacationBalanceSummary`, `VacationLedgerMovement`, `VacationBalanceAdjustmentInput`, `VacationBalanceAdjustmentResult`, `VacationBalanceAdjustment`, `VacationReprogrammingObligation`, `CreateVacationYearClosureInput`, `VacationYearClosure`, `VacationYearClosureRow` en `packages/contracts/src/index.ts`.

## 1. Permisos y alcance

| Permiso | Endpoints | `ADMIN` | `RRHH` | `APROBADOR` | `FUNCIONARIO` |
| --- | --- | --- | --- | --- | --- |
| `vacation-balances.read` | Resumen, movimientos y obligaciones | ✓ | ✓ | ✓ (alcance) | ✓ (propio) |
| `vacation-balances.adjust` | `POST /adjustments` | ✓ | ✓ | — | — |
| `vacation-balances.carryover` | `POST/GET /year-closures` | ✓ | ✓ | — | — |

Alcance de lectura (`vacation-access.ts`):

- `ADMIN` y `RRHH` tienen alcance global (poseen permisos administrativos de saldos /
  consolidación).
- `FUNCIONARIO` solo consulta su propio funcionario vinculado.
- `APROBADOR` consulta lo propio y los funcionarios con relación vigente de subordinado
  (`employee_supervisors` con `valid_from <= hoy <= valid_to`).
- Cualquier otro funcionario responde `403 FORBIDDEN`.

## 2. Endpoints

| Método | Ruta | Permiso | Respuesta |
| --- | --- | --- | --- |
| `GET` | `/api/vacation-balances/employees/:employeeId/summary` | `vacation-balances.read` | `200 VacationBalanceSummary` |
| `GET` | `/api/vacation-balances/employees/:employeeId/movements` | `vacation-balances.read` | `200 VacationLedgerMovement[]` |
| `POST` | `/api/vacation-balances/adjustments` | `vacation-balances.adjust` | `201` nuevo / `200` idempotente |
| `POST` | `/api/vacation-balances/year-closures` | `vacation-balances.carryover` | `201` nuevo / `200` reutilizado |
| `GET` | `/api/vacation-balances/year-closures` | `vacation-balances.carryover` | `200 VacationYearClosure[]` |
| `GET` | `/api/vacation-balances/reprogramming-obligations` | `vacation-balances.read` | `200 VacationReprogrammingObligation[]` |

### 2.1 Resumen de saldo (`GET /employees/:employeeId/summary`)

**Query params:**

| Parámetro | Tipo | Valor por defecto | Límites |
| --- | --- | --- | --- |
| `year` | entero | año local actual | 2000–2200 |
| `asOfDate` | fecha `YYYY-MM-DD` | fecha local actual | válida |

El resumen se **reconstruye desde el libro** `vacation_ledger` (no existe un saldo agregado que
se actualice directamente):

- `recognizedDays` = `SALDO_INICIAL` + `ARRASTRE_INICIAL` + `ARRASTRE` + `AJUSTE` +
  `DEVENGAMIENTO` con `effectiveDate <= asOfDate`.
- `reservedDays` = reservas activas (`RESERVA` + `LIBERACION_RESERVA` con signo invertido).
- `consumedDays` = consumos consolidados (`CONSOLIDACION` con signo invertido).
- `availableDays` = `recognizedDays - reservedDays - consumedDays`.
- `futureAccrualDays` = `DEVENGAMIENTO` con `effectiveDate > asOfDate`; **nunca** se suma al
  disponible.
- `aCuentaUsedDays` = suma de solicitudes `VACACION_A_CUENTA` en estado `ELABORADO`, `APROBADO`
  o `CONSOLIDADO` de la gestión (borradores y rechazadas no cuentan).
- `aCuentaLimitDays` = `"5"` (AGENTS §8.3); `aCuentaAvailableDays` = máximo entre 0 y
  `5 - aCuentaUsedDays`.
- `pendingReprogrammingObligations` = obligaciones `PENDIENTE` de la gestión.
- `ledgerMovementCount` = cantidad de movimientos del libro en la gestión.
- `accrualEngineEnabled` = valor del parámetro `accrual_engine_enabled` (hoy `false`).
- `warnings`: advertencias de reglas pendientes (motor desactivado o activo sin fórmula #2,
  devengamiento futuro excluido, saldo reservado / pendiente #3, límite anual de a cuenta
  alcanzado).

Ejemplo:

```json
{
  "employeeId": "uuid",
  "institutionalId": "SIS-002",
  "employeeName": "María José Flores Gutiérrez",
  "year": 2027,
  "asOfDate": "2026-12-22",
  "recognizedDays": "22.5",
  "reservedDays": "8",
  "consumedDays": "6",
  "availableDays": "8.5",
  "futureAccrualDays": "0",
  "accrualEngineEnabled": false,
  "aCuentaUsedDays": "4",
  "aCuentaLimitDays": "5",
  "aCuentaAvailableDays": "1",
  "pendingReprogrammingObligations": 1,
  "ledgerMovementCount": 7,
  "warnings": [
    "El motor automático de devengamiento está desactivado (pendiente #2); los días DEVENGAMIENTO solo se consideran si fueron registrados y su fecha efectiva ya llegó."
  ]
}
```

**Determinismo e invariantes:** los mismos movimientos y `asOfDate` producen el mismo resultado.
Si el libro arrojara un componente negativo (datos corruptos), responde `500` controlado sin
filtrar detalles internos. El devengamiento futuro no genera saldo disponible.

**Errores:** `400 VALIDATION_ERROR` (`year` / `asOfDate` inválidos), `401 TOKEN_*`,
`403 FORBIDDEN`, `404 EMPLOYEE_NOT_FOUND`.

### 2.2 Libro de movimientos (`GET /employees/:employeeId/movements`)

**Query params:** `year` (opcional, año local actual, 2000–2200).

Devuelve los movimientos del funcionario y gestión ordenados por `occurredAt` e `id`
ascendentes. Cada movimiento incluye:

| Campo | Descripción |
| --- | --- |
| `id` | Identificador secuencial del libro |
| `movementType` | `SALDO_INICIAL`, `ARRASTRE_INICIAL`, `ARRASTRE`, `DEVENGAMIENTO`, `RESERVA`, `LIBERACION_RESERVA`, `CONSOLIDACION`, `AJUSTE` |
| `amountDays` | Días en `NUMERIC(16,6)`, con la convención de signos de la sección 3 |
| `reason` | Motivo / descripción (`description` en BD) |
| `effectiveDate` | Fecha efectiva `YYYY-MM-DD` |
| `occurredAt` | Fecha/hora del registro |
| `actorUserId`, `actorName` | Actor que registró el movimiento |
| `referenceType`, `referenceId` | Referencia (`INITIAL_BALANCE_IMPORT`, `VACATION_REQUEST`, `BALANCE_ADJUSTMENT`, `YEAR_CLOSURE`) |
| `idempotencyKey` | Clave idempotente única del movimiento |
| `metadata` | Metadatos de trazabilidad (JSON) |

**Errores:** `400 VALIDATION_ERROR`, `401 TOKEN_*`, `403 FORBIDDEN`, `404 EMPLOYEE_NOT_FOUND`.

### 2.3 Ajustes auditados (`POST /adjustments`)

**Solicitud (`VacationBalanceAdjustmentInput`):**

```json
{
  "employeeId": "uuid",
  "year": 2027,
  "days": "2.5",
  "reason": "Reconocimiento de saldo por convenio",
  "reference": "Informe RR. HH. 012/2026",
  "effectiveDate": "2027-02-10",
  "idempotencyKey": "ajuste-convenio-001"
}
```

- `days`: decimal distinto de cero, hasta 6 decimales y magnitud máxima `9999999999.999999`;
  positivo aumenta y negativo compensa/disminuye (no se modifica el historial).
- `reason`: 3–500 caracteres; `reference`: 3–300 caracteres.
- `effectiveDate`: opcional (hoy local); debe estar dentro de `year`
  (`400 EFFECTIVE_DATE_OUTSIDE_YEAR`).
- `idempotencyKey`: opcional (máx. 150 caracteres). La clave interna es
  `adjustment:<idempotencyKey>`; si se omite se genera `adjustment:auto:<uuid>`.

En una transacción PostgreSQL: valida funcionario existente, toma
`pg_advisory_xact_lock` por funcionario/gestión, verifica gestión abierta
(`409 YEAR_CLOSED`), reconstruye el saldo actual, rechaza si el ajuste dejaría el disponible
negativo (`422 ADJUSTMENT_WOULD_NEGATIVE_BALANCE`), inserta `vacation_balance_adjustments` y el
movimiento `AJUSTE` (`referenceType = BALANCE_ADJUSTMENT`, `referenceId = adjustmentId`), y
audita `vacation_balance.adjustment.create`.

- Primera aplicación: `201` con `idempotent: false`.
- Repetición con la misma clave y mismo contenido (`employeeId`, `year`, `days`, `reason`,
  `reference`, `effectiveDate`): `200` con `idempotent: true` y los mismos registros; no inserta
  movimientos nuevos.
- Misma clave con contenido distinto: `409 IDEMPOTENCY_KEY_REUSED`.

**Respuesta (`VacationBalanceAdjustmentResult`):** `{ adjustment, movement, balanceAfter,
idempotent }`. `balanceAfter` es el resumen del funcionario a la fecha local.

**Errores:** `400 VALIDATION_ERROR` / `EFFECTIVE_DATE_OUTSIDE_YEAR`, `401 TOKEN_*`,
`403 FORBIDDEN`, `404 EMPLOYEE_NOT_FOUND`, `409 YEAR_CLOSED` / `IDEMPOTENCY_KEY_REUSED`,
`422 ADJUSTMENT_WOULD_NEGATIVE_BALANCE`.

### 2.4 Cierre anual y arrastre (`POST /year-closures`)

**Solicitud (`CreateVacationYearClosureInput`):**

```json
{ "fromYear": 2085, "toYear": 2086 }
```

- `fromYear` entre 2000 y 2199; `toYear` debe ser exactamente `fromYear + 1`
  (`400 INVALID_CLOSURE_YEARS`).
- Toma un advisory lock global `vacation_year_closure`, serializando cierres y bloqueando
  también la importación de saldos iniciales.
- Si el cierre `(fromYear, toYear)` ya existe, devuelve `200` con `reused: true` y los mismos
  `rows`; no duplica movimientos.
- Si la gestión destino ya fue cerrada como origen (`from_year = toYear`): `409
  TARGET_YEAR_CLOSED`.
- Por cada funcionario con movimientos en `fromYear`, toma lock de saldo y recalcula con
  `asOfDate = hoy local` (excluye devengamiento futuro):
  - Si tiene `reservedDays > 0`: `409 ACTIVE_RESERVATIONS_EXIST` y se revierte todo el cierre.
  - Si la gestión destino ya tiene `SALDO_INICIAL` o `ARRASTRE_INICIAL` para el funcionario:
    `409 TARGET_YEAR_HAS_INITIAL_BALANCE`.
  - Si `availableDays > 0`: inserta dos movimientos `ARRASTRE` con referencia `YEAR_CLOSURE`:
    salida `-availableDays` en `fromYear` con fecha efectiva `fromYear-12-31` y entrada
    `+availableDays` en `toYear` con fecha efectiva `toYear-01-01`. Claves idempotentes
    determinísticas `year_closure:<from>:<to>:<employeeId>:out|in`.
  - Si `availableDays = 0`: no genera movimientos de arrastre para ese funcionario.
- Guarda en `vacation_year_closures` la cabecera (`employee_count`, `total_carried_days`,
  `details` con filas y movimiento de salida/entrada) y audita `vacation_year.close` en la misma
  transacción.
- Respuesta `201` (nuevo) o `200` (`reused: true`) con `VacationYearClosure`:
  `id`, `fromYear`, `toYear`, `closedBy`, `closedByName`, `closedAt`, `employeeCount`,
  `totalCarriedDays`, `rows[]` (`employeeId`, `institutionalId`, `employeeName`, `availableDays`,
  `carriedDays`, `outMovementId`, `inMovementId`) y `reused`.
- Efecto en el saldo: la gestión origen queda con disponible `0` y la destino recibe el saldo
  arrastrado como reconocido. La gestión origen queda cerrada: nuevas solicitudes, ajustes e
  importaciones en ella responden `409 YEAR_CLOSED`.

**Errores:** `400 VALIDATION_ERROR` / `INVALID_CLOSURE_YEARS`, `401 TOKEN_*`,
`403 FORBIDDEN`, `409 YEAR_CLOSED` (al operar en gestión cerrada),
`TARGET_YEAR_CLOSED`, `ACTIVE_RESERVATIONS_EXIST`, `TARGET_YEAR_HAS_INITIAL_BALANCE`.

### 2.5 Listado de cierres (`GET /year-closures`)

**Query params:** `fromYear` opcional (2000–2200). Devuelve `VacationYearClosure[]` ordenados
por `fromYear` y `toYear` descendentes; `reused` siempre `false` en el listado.

### 2.6 Obligaciones de reprogramación (`GET /reprogramming-obligations`)

**Query params:** `employeeId` (uuid, opcional), `year` (opcional), `status` (opcional:
`PENDIENTE`, `CUMPLIDA`, `ANULADA`).

- Las obligaciones se crean al enviar una `VACACION_A_CUENTA` (`PENDIENTE`, con días y
  referencia a la solicitud y su reserva).
- Al rechazar la solicitud (jefe o RR. HH.) la obligación pasa a `ANULADA` con `resolvedAt` y
  `resolvedBy`.
- Al consolidar la vacación a cuenta la obligación permanece `PENDIENTE`; el flujo de
  reprogramación que la cumple corresponde a etapas posteriores (AGENTS §12).
- Visibilidad: alcance global para `ADMIN`/`RRHH`; `FUNCIONARIO` solo las propias;
  `APROBADOR` propias y de subordinados vigentes. Sin `employeeId`, un usuario sin alcance
  global ve solo las propias.

**Errores:** `400 VALIDATION_ERROR` (filtros inválidos), `401 TOKEN_*`, `403 FORBIDDEN`.

## 3. Convención de signos y libro `vacation_ledger`

| `movementType` | Signo | `referenceType` | Origen |
| --- | --- | --- | --- |
| `SALDO_INICIAL` | `>= 0` | `INITIAL_BALANCE_IMPORT` | Importación de saldo inicial (Etapa 3) |
| `ARRASTRE_INICIAL` | `> 0` | `INITIAL_BALANCE_IMPORT` | Saldo arrastrado informado en importación (Etapa 3) |
| `ARRASTRE` | `<> 0` (negativo salida / positivo entrada) | `YEAR_CLOSURE` | Cierre anual |
| `DEVENGAMIENTO` | `> 0` | — | Reservado para devengamiento (sin generador automático activo) |
| `RESERVA` | `< 0` | `VACATION_REQUEST` | Envío de solicitud (`BORRADOR → ELABORADO`) |
| `LIBERACION_RESERVA` | `> 0` | `VACATION_REQUEST` | Rechazo o paso previo a consolidación |
| `CONSOLIDACION` | `< 0` | `VACATION_REQUEST` | Consolidación definitiva |
| `AJUSTE` | `<> 0` | `BALANCE_ADJUSTMENT` | Ajuste auditado |

Restricciones de base de datos:

- `idempotency_key TEXT NOT NULL UNIQUE` en todos los movimientos; los movimientos históricos
  anteriores a la migración `0004` se backfillean como `legacy:<id>`.
- Índice único parcial para que una solicitud genere como máximo una `RESERVA`, una
  `LIBERACION_RESERVA` y una `CONSOLIDACION` con `reference_type = 'VACATION_REQUEST'`.
- `CHECK` de signos por tipo según la tabla anterior.
- Todos los montos son `NUMERIC(16,6)`; la aritmética del backend usa enteros escalados
  (`BigInt`), sin `float`/`real`.

## 4. Reglas pendientes de RR. HH. en esta API

- **#1 Feriado en rango de vacaciones:** desde la Etapa 5 las boletas registran fechas y rango; con
  `holiday_in_vacation_range_policy` en `NULL` el envío de vacaciones con feriados hábiles se
  bloquea (`HOLIDAY_POLICY_UNDEFINED`). El parámetro sigue `NULL`.
- **#2 Devengamiento:** `accrual_engine_enabled = false`; no existe endpoint que genere
  `DEVENGAMIENTO`. El cálculo solo considera filas `DEVENGAMIENTO` ya registradas cuya fecha
  efectiva no sea futura. Las tasas siguen `PENDING_RRHH`.
- **#3 Vacación a cuenta con saldo totalmente reservado:** el envío se rechaza por saldo
  insuficiente y el resumen lo advierte; RR. HH. debe definir cómo se libera saldo.
- **#10 Formato de carga histórica:** se mantiene `TECHNICAL_PROVISIONAL_V1`; la importación
  ahora rechaza gestiones cerradas (`409 YEAR_CLOSED`) y detecta arrastres existentes en el
  preview (`YEAR_CARRYOVER_EXISTS`).
