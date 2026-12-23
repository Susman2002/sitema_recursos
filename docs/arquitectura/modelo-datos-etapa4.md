# Modelo de datos – Etapa 4 (motor de saldos, devengamiento y reservas)

**Fecha:** 22 de diciembre de 2026
**Rama de trabajo:** `etapa-4`
**Migración:** `apps/api/migrations/0004_etapa4_motor_saldos.sql` (aplicada y verificada en `rrhh_sistema_dev`)
**Regla:** todos los días y saldos usan `NUMERIC(16,6)` y aritmética decimal escalada (`BigInt`);
nunca `float/real`.

## 1. Resumen de cambios

| Objeto | Tipo | Propósito | Claves y restricciones relevantes |
| --- | --- | --- | --- |
| `vacation_ledger` | Tabla extendida (Etapa 3) | Libro auditable de movimientos de saldo | `idempotency_key TEXT NOT NULL UNIQUE`; 8 tipos de movimiento; `CHECK` de signos por tipo; índices por referencia y por `(employee_id, calendar_year, effective_date)`; índice único parcial `(reference_id, movement_type)` para movimientos de solicitud (`RESERVA`, `LIBERACION_RESERVA`, `CONSOLIDACION`) |
| `vacation_requests` | Tabla nueva | Solicitudes mínimas de vacaciones (base de boletas de Etapa 5) | `vacation_type` en `VACACION_A_CUENTA`/`VACACION_PROGRAMADA`; `status` en los 6 estados oficiales; `days > 0`; `CHECK` de campos por estado; índice único parcial `(employee_id, vacation_type)` donde `status IN ('ELABORADO','APROBADO')` |
| `vacation_reservations` | Tabla nueva | Reserva de saldo ligada a una solicitud | `UNIQUE (request_id)`; `status` en `ACTIVA`/`LIBERADA`/`CONSUMIDA`; `CHECK` de campos por estado; índice por `(employee_id, calendar_year, status)` |
| `vacation_reprogramming_obligations` | Tabla nueva | Obligación de reprogramación originada por vacación a cuenta | `UNIQUE (request_id)`; `origin = 'VACACION_A_CUENTA'`; `status` en `PENDIENTE`/`CUMPLIDA`/`ANULADA`; `days > 0`; `CHECK` de campos por estado; índice por empleado/gestión/estado |
| `vacation_balance_adjustments` | Tabla nueva | Cabecera de ajustes auditados de saldo | `days <> 0`; `idempotency_key UNIQUE NOT NULL`; índice por `(employee_id, calendar_year, created_at DESC)` |
| `vacation_year_closures` | Tabla nueva | Cierre anual y arrastre entre gestiones | `to_year = from_year + 1`; `UNIQUE (from_year, to_year)`; `employee_count >= 0`; `total_carried_days >= 0`; `details JSONB` con filas y movimientos de salida/entrada |

## 2. `vacation_ledger` extendido

- `idempotency_key`: columna agregada `TEXT`; las filas existentes se backfillean con
  `legacy:<id>`; luego pasa a `NOT NULL` y `UNIQUE`. Evita procesar dos veces una acción.
- `movement_type` ahora admite:
  `SALDO_INICIAL`, `ARRASTRE_INICIAL`, `ARRASTRE`, `DEVENGAMIENTO`, `RESERVA`,
  `LIBERACION_RESERVA`, `CONSOLIDACION`, `AJUSTE`.
- **Convención de signos (`CHECK`):**

| Tipo | Signo permitido | Efecto |
| --- | --- | --- |
| `SALDO_INICIAL` | `>= 0` | Crédito |
| `ARRASTRE_INICIAL`, `DEVENGAMIENTO`, `LIBERACION_RESERVA` | `> 0` | Crédito / libera reserva |
| `ARRASTRE`, `AJUSTE` | `<> 0` | Crédito si positivo; débito/compensación si negativo |
| `RESERVA`, `CONSOLIDACION` | `< 0` | Débito de disponibilidad / consumo |

- Índice único parcial `vacation_ledger_request_movement_unique`:
  `(reference_id, movement_type) WHERE reference_type = 'VACATION_REQUEST' AND movement_type IN
  ('RESERVA','LIBERACION_RESERVA','CONSOLIDACION')`. Garantiza como máximo un movimiento de cada
  tipo por solicitud.
- Cada movimiento conserva actor (`created_by`), fecha/hora (`occurred_at`), fecha efectiva
  (`effective_date`), motivo (`description`), referencia (`reference_type`, `reference_id`),
  tipo, `metadata` y `idempotency_key`.
- Valores de `reference_type` usados por la aplicación: `INITIAL_BALANCE_IMPORT` (Etapa 3),
  `VACATION_REQUEST`, `BALANCE_ADJUSTMENT`, `YEAR_CLOSURE`.

## 3. Tablas de solicitudes, reservas y obligaciones

### `vacation_requests`

Columnas: `id`, `employee_id`, `vacation_type`, `calendar_year` (2000–2200), `days`, `justification`,
`status`, `created_by`, `created_at`, `updated_at`, `submitted_at`, `supervisor_decision_at/by/reason`,
`rrhh_decision_at/by/reason`.

- `CHECK vacation_requests_state_fields` asegura coherencia entre estado y campos de decisión:
  `BORRADOR` sin fechas; `ELABORADO` con `submitted_at`; `APROBADO`/`RECHAZADO` con decisión del
  jefe; `CONSOLIDADO`/`RECHAZADO_RRHH` con decisión del jefe y de RR. HH.; `RECHAZADO_RRHH`
  exige motivo no vacío.
- `vacation_requests_active_type_unique` implementa el bloqueo de una nueva boleta del mismo
  tipo mientras exista otra en `ELABORADO` o `APROBADO`. Es un control separado de la reserva
  de saldo (ambos tipos consumen el mismo saldo general).
- No incluye fechas/rango, adjuntos, correlativo ni QR; corresponden a etapas posteriores.

### `vacation_reservations`

- Una reserva por solicitud (`UNIQUE (request_id)`), con `reserved_days > 0`, `employee_id`,
  `calendar_year`, `created_by/at`.
- `status`: `ACTIVA` → `LIBERADA` (con `released_at/by/reason`) o `ACTIVA` → `CONSUMIDA` (con
  `consumed_at/by`). La reserva nace al pasar la solicitud a `ELABORADO`, permanece durante
  `APROBADO`, se libera al rechazar (jefe o RR. HH.) y se consume al consolidar.

### `vacation_reprogramming_obligations`

- Se crea con `origin = 'VACACION_A_CUENTA'` y `status = 'PENDIENTE'` al enviar una vacación a
  cuenta; referencia `request_id` y `reservation_id`, funcionario, gestión y días.
- Al rechazar la solicitud pasa a `ANULADA` con `resolved_at/by`; al consolidar permanece
  `PENDIENTE` hasta que exista el flujo de reprogramación (etapa posterior). `CUMPLIDA` queda
  reservado para ese flujo.

## 4. Ajustes y cierre anual

### `vacation_balance_adjustments`

- Registra cada ajuste positivo o negativo (`days <> 0`), con `reason`, `reference`,
  `effective_date` dentro de la gestión, `idempotency_key` única y `created_by/at`.
- En la misma transacción se inserta el movimiento `AJUSTE` del libro con el mismo
  `idempotency_key` (`adjustment:<clave>`) y `reference_type = 'BALANCE_ADJUSTMENT'`.
- No se actualiza directamente ningún saldo agregado ni se modifica el historial.

### `vacation_year_closures`

- Cierre de `from_year` hacia `to_year = from_year + 1`. Guarda `closed_by/at`,
  `employee_count`, `total_carried_days` y `details` (JSONB con `rows[]`: funcionario, días
  disponibles/arrastrados y `outMovementId`/`inMovementId`).
- El cierre genera movimientos `ARRASTRE` por el disponible de cada funcionario:
  salida `-availableDays` en `from_year` (fecha `from_year-12-31`, clave
  `year_closure:<from>:<to>:<employeeId>:out`) y entrada `+availableDays` en `to_year`
  (fecha `to_year-01-01`, clave `...:in`), ambos con `reference_type = 'YEAR_CLOSURE'` y
  `reference_id = closureId`.
- La gestión origen queda cerrada (`from_year` en `vacation_year_closures`): el backend rechaza
  nuevas solicitudes, ediciones, ajustes e importaciones de saldos iniciales en ella con `409
  YEAR_CLOSED`.

## 5. Permisos nuevos y asignación por rol

La migración inserta 6 permisos y los asigna a los roles existentes:

| Permiso | Descripción | `ADMIN` | `RRHH` | `APROBADOR` | `FUNCIONARIO` |
| --- | --- | --- | --- | --- | --- |
| `vacation-balances.read` | Consultar saldos, movimientos, reservas y obligaciones | ✓ | ✓ | ✓ (alcance) | ✓ (propio) |
| `vacation-balances.adjust` | Registrar ajustes auditados | ✓ | ✓ | — | — |
| `vacation-balances.carryover` | Cerrar gestión y arrastrar saldos | ✓ | ✓ | — | — |
| `vacation-requests.write` | Crear/editar/eliminar/enviar solicitudes propias | ✓ | ✓ | ✓ | ✓ |
| `vacation-requests.approve` | Aprobar/rechazar solicitudes de subordinados vigentes | ✓ | — | ✓ | — |
| `vacation-requests.consolidate` | Consolidar o rechazar solicitudes aprobadas | ✓ | ✓ | — | — |

- `ADMIN` conserva todos los permisos del sistema; `ADMIN` ≠ `RRHH` se mantiene.
- `vacation-requests.approve` no basta por sí solo: el servicio exige relación vigente de
  superior inmediato y prohíbe la autoaprobación.
- `ADMIN`/`RRHH` obtienen alcance global de lectura/operación administrativa por sus permisos
  administrativos (`vacation-balances.adjust`, `.carryover` o `vacation-requests.consolidate`).

## 6. Relaciones principales

```text
employees 1──N vacation_ledger (por employee_id, calendar_year)
employees 1──N vacation_requests
vacation_requests 1──0..1 vacation_reservations (UNIQUE request_id)
vacation_requests 1──0..1 vacation_reprogramming_obligations (UNIQUE request_id)
vacation_reservations 1──0..1 vacation_reprogramming_obligations (reservation_id)
employees 1──N vacation_balance_adjustments
vacation_year_closures 1──N vacation_ledger (reference_type = 'YEAR_CLOSURE')
vacation_ledger 0..1──1 vacation_requests (reference_type = 'VACATION_REQUEST')
vacation_ledger 0..1──1 vacation_balance_adjustments (reference_type = 'BALANCE_ADJUSTMENT')
```

## 7. Datos base y reglas pendientes

- La migración **no** activa ningún parámetro nuevo: `accrual_engine_enabled` sigue `false` y
  `holiday_in_vacation_range_policy` sigue `NULL`. No inserta tasas, escalas ni saldos.
- **#1 Feriado en rango de vacaciones:** las solicitudes aún no tienen fechas/rango; la política
  se aplica cuando se incorporen en Etapa 5.
- **#2 Devengamiento:** el tipo `DEVENGAMIENTO` existe en el libro, pero no hay generador
  automático ni endpoint que lo cree; solo se contabilizan filas registradas con fecha efectiva
  no futura. Fórmula, tope, redondeo y feriados siguen pendientes.
- **#3 Vacación a cuenta con saldo totalmente reservado:** se rechaza por saldo insuficiente.
- **#4 Rechazo automático:** sin tarea programada ni plazo activo.
- **#10 Carga histórica:** se mantiene `TECHNICAL_PROVISIONAL_V1`; se agregó detección de
  arrastre existente (`YEAR_CARRYOVER_EXISTS`) y bloqueo de importación en gestión cerrada.
- No se modificaron las semillas demo (`seed.ts`); los permisos nuevos llegan a los usuarios
  demo por la asignación de permisos a sus roles en la migración `0004`.
