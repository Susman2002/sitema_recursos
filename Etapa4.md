# Etapa 4 — Motor de saldos, devengamiento y reservas

**Fecha:** 22 de diciembre de 2026
**Rama de trabajo:** `etapa-4` (creada desde `etapa-3`)
**Estado:** Completada con reglas pendientes de RR. HH. documentadas y desactivadas (ver sección 6).
Migración `0004` aplicada y verificada en PostgreSQL local.
**Alcance del plan:** Etapa 4 (Fases 4.1 libro de movimientos, 4.2 disponibilidad, 4.3 reservas y
transiciones atómicas, 4.4 reglas de vacaciones y presentación de saldos).

---

## 1. Resumen de lo realizado

| Fase | Entregable | Estado |
| --- | --- | --- |
| 4.1 Libro de movimientos | `vacation_ledger` extendido con tipos de devengamiento, saldo inicial, arrastre, reserva, liberación, consolidación y ajuste; actor, fecha, motivo, referencia, tipo y clave idempotente; saldo reconstruible | Hecho |
| 4.2 Disponibilidad | Cálculo decimal determinista: total reconocido − reservas activas − consumos consolidados; devengamiento futuro excluido del disponible; sin saldo negativo; arrastre entre gestiones | Hecho |
| 4.3 Reservas y transiciones atómicas | Reserva al entrar en `ELABORADO`; activa en `BORRADOR` no; activa en `ELABORADO`/`APROBADO`; liberación única al rechazar; consolidación sin doble descuento; control de concurrencia e idempotencia | Hecho |
| 4.4 Reglas de vacaciones | Límite anual de 5 días para vacación a cuenta; programada hasta saldo disponible no comprometido; mismo saldo para ambos tipos; obligación de reprogramación por vacación a cuenta; rechazo por saldo insuficiente; resumen informativo | Hecho (backend/API) |

**Decisión de alcance sobre pantallas:** el plan asigna el dashboard, la bandeja y los formularios
de solicitudes a la Etapa 5.1. En Etapa 4 la presentación de saldos se cubre con el resumen
(`GET /api/vacation-balances/employees/:employeeId/summary`) y el libro de movimientos; no se
agregaron pantallas web nuevas.

---

## 2. Cómo se hizo (paso a paso)

### 2.1 Base de datos y permisos (migración `0004`)

- `apps/api/migrations/0004_etapa4_motor_saldos.sql`:
  - **Extiende `vacation_ledger`:** agrega `idempotency_key` (backfill `legacy:<id>`, luego
    `NOT NULL UNIQUE`), amplía `movement_type` a `SALDO_INICIAL`, `ARRASTRE_INICIAL`, `ARRASTRE`,
    `DEVENGAMIENTO`, `RESERVA`, `LIBERACION_RESERVA`, `CONSOLIDACION` y `AJUSTE`, con `CHECK` de
    signos por tipo e índice único parcial por `(reference_id, movement_type)` para movimientos de
    solicitud.
  - **Crea `vacation_requests`:** solicitudes mínimas de vacaciones (`VACACION_A_CUENTA`,
    `VACACION_PROGRAMADA`), días `NUMERIC(16,6) > 0`, justificación, los 6 estados oficiales,
    campos de decisión del jefe y de RR. HH. con `CHECK` por estado, e índice único parcial
    `vacation_requests_active_type_unique` por `(employee_id, vacation_type)` en `ELABORADO` o
    `APROBADO` (bloqueo independiente de la reserva de saldo).
  - **Crea `vacation_reservations`:** una por solicitud (`UNIQUE (request_id)`), `reserved_days > 0`,
    estados `ACTIVA`/`LIBERADA`/`CONSUMIDA` con campos de liberación o consumo controlados por
    `CHECK`.
  - **Crea `vacation_reprogramming_obligations`:** una por solicitud, origen
    `VACACION_A_CUENTA`, estados `PENDIENTE`/`CUMPLIDA`/`ANULADA` con `CHECK` de campos.
  - **Crea `vacation_balance_adjustments`:** ajustes auditados con `days <> 0`, motivo,
    referencia, fecha efectiva e `idempotency_key UNIQUE`.
  - **Crea `vacation_year_closures`:** cierre `(from_year, to_year = from_year + 1)` único, con
    `employee_count`, `total_carried_days` y `details JSONB` de filas y movimientos de arrastre.
  - **6 permisos nuevos:** `vacation-balances.read`, `.adjust`, `.carryover`,
    `vacation-requests.write`, `.approve`, `.consolidate`, asignados a los roles según la matriz
    de `docs/arquitectura/modelo-datos-etapa4.md`. `ADMIN` conserva todos; `RRHH` no recibe
    `vacation-requests.approve`.
- Todos los montos usan `NUMERIC(16,6)`; la aritmética del backend usa enteros escalados
  (`BigInt`), nunca `float`/`real`.
- **No** se activa ningún parámetro pendiente: `accrual_engine_enabled` sigue `false` y
  `holiday_in_vacation_range_policy` sigue `NULL`. La migración no inserta tasas, escalas ni saldos.

### 2.2 Libro, cálculo y resumen de saldos (Fases 4.1 y 4.2)

- `vacation-balance-calculator.ts`:
  - `computeVacationBalance(movements, asOfDate)` determinista y decimal:
    - `recognized = SALDO_INICIAL + ARRASTRE_INICIAL + ARRASTRE + AJUSTE + DEVENGAMIENTO` con
      `effectiveDate <= asOfDate`.
    - `reserved = -(RESERVA + LIBERACION_RESERVA)` (solo reservas activas).
    - `consumed = -CONSOLIDACION`.
    - `available = recognized - reserved - consumed`.
    - `futureAccrual = DEVENGAMIENTO` con `effectiveDate > asOfDate`; **nunca** suma al disponible.
  - `aCuentaAvailableScaled(used)` calcula el remanente del límite anual de 5 días sin negativos.
- `vacation-balances.service.ts` y `vacation-balances.routes.ts`:
  - `GET /api/vacation-balances/employees/:employeeId/summary?year=&asOfDate=`: reconstruye el
    saldo desde el libro; devuelve `recognizedDays`, `reservedDays`, `consumedDays`,
    `availableDays`, `futureAccrualDays`, `accrualEngineEnabled`, `aCuentaUsedDays`,
    `aCuentaLimitDays` (`"5"`), `aCuentaAvailableDays`, `pendingReprogrammingObligations`,
    `ledgerMovementCount` y `warnings[]` (motor desactivado, devengamiento futuro excluido, saldo
    totalmente reservado / pendiente #3, límite anual alcanzado). Si el libro produjera un
    componente negativo responde `500` controlado sin filtrar detalles internos.
  - `GET /api/vacation-balances/employees/:employeeId/movements?year=`: libro ordenado por
    `occurredAt` e `id`.
  - `POST /api/vacation-balances/adjustments`: ajuste auditado en transacción con advisory lock por
    funcionario/gestión, gestión abierta (`409 YEAR_CLOSED`), rechazo si dejaría el disponible
    negativo (`422 ADJUSTMENT_WOULD_NEGATIVE_BALANCE`), fecha efectiva dentro de la gestión,
    idempotencia por `adjustment:<clave>` (`201` nuevo / `200` repetido /
    `409 IDEMPOTENCY_KEY_REUSED`).
  - `POST/GET /api/vacation-balances/year-closures`: cierre anual con advisory lock global
    `vacation_year_closure`, bloqueo de gestiones cerradas, rechazo con reservas activas
    (`409 ACTIVE_RESERVATIONS_EXIST`) o saldo inicial en destino
    (`409 TARGET_YEAR_HAS_INITIAL_BALANCE`), generación de `ARRASTRE` de salida (`fromYear`) y
    entrada (`toYear`) con claves determinísticas y respuesta idempotente (`201`/`200 reused`).
  - `GET /api/vacation-balances/reprogramming-obligations`: consulta de obligaciones por
    funcionario, gestión y estado, con alcance por rol.
- `vacation-access.ts`: autorización y alcance por recurso:
  - `ADMIN`/`RRHH` alcance global (permisos administrativos de saldos/consolidación).
  - `FUNCIONARIO` solo su propio funcionario vinculado.
  - `APROBADOR` lo propio y sus subordinados vigentes (`employee_supervisors`).
  - `requireOwnEmployee` para operaciones propias; `isActiveSupervisorOf` para aprobación.
- `initial-balances.service.ts`: alineado a Etapa 4 — claves idempotentes determinísticas
  (`initial_balance:<importId>:<employeeId>:SALDO_INICIAL|ARRASTRE_INICIAL`), advisory lock global
  de cierre, rechazo de importación en gestión cerrada (`409 YEAR_CLOSED`) y detección de arrastre
  por cierre existente (`YEAR_CARRYOVER_EXISTS`).

### 2.3 Solicitudes, reservas y transiciones atómicas (Fases 4.3 y 4.4)

- `vacation-requests.service.ts` y `vacation-requests.routes.ts`:
  - CRUD de borradores propios (`POST`, `PATCH`, `DELETE`); solo se edita/elimina en `BORRADOR`
    (`409 REQUEST_NOT_DRAFT`); gestión cerrada → `409 YEAR_CLOSED`; nunca se acepta `employeeId`
    ajeno.
  - `POST /:id/submit` (`BORRADOR → ELABORADO`) en transacción con `FOR UPDATE` de la solicitud y
    advisory lock `vacation_balance:<employeeId>:<year>`:
    1. Idempotencia: si ya está `ELABORADO`, devuelve `200` sin duplicar movimientos; otro estado
       → `409 INVALID_STATE_TRANSITION`.
    2. Gestión abierta (`409 YEAR_CLOSED`).
    3. Bloqueo por tipo activo (`409 ACTIVE_REQUEST_OF_TYPE_EXISTS`).
    4. Límite anual de vacación a cuenta: suma de solicitudes `VACACION_A_CUENTA` en `ELABORADO`,
       `APROBADO` o `CONSOLIDADO` más los días pedidos ≤ 5 (`422 A_CUENTA_ANNUAL_LIMIT_EXCEEDED`).
    5. Saldo disponible reconstruido a hoy: si `available < days` →
       `422 INSUFFICIENT_VACATION_BALANCE` (mensaje con reconocido, reservado, consumido,
       disponible y solicitado).
    6. Crea reserva `ACTIVA`, inserta movimiento `RESERVA` con `-days` (clave
       `vacation_request:<id>:RESERVA`), cambia a `ELABORADO` con `submitted_at` y, si es vacación a
       cuenta, crea obligación `PENDIENTE`.
    7. Audita `vacation_request.submit` en la misma transacción.
  - `POST /:id/approve` (`ELABORADO → APROBADO`): exige ser superior inmediato vigente y prohíbe
    autoaprobación; conserva la reserva `ACTIVA`; registra decisión; idempotente si ya está
    `APROBADO`; audita `vacation_request.approve`.
  - `POST /:id/reject` (`ELABORADO → RECHAZADO`): libera la reserva una sola vez
    (`ACTIVA → LIBERADA` y movimiento `LIBERACION_RESERVA` con `+days`, clave
    `vacation_request:<id>:LIBERACION_RESERVA`), anula la obligación `PENDIENTE`, no consume saldo;
    idempotente si ya está `RECHAZADO`; audita `vacation_request.reject`.
  - `POST /:id/consolidate` (`APROBADO → CONSOLIDADO`): en la misma transacción convierte la
    reserva `ACTIVA → CONSUMIDA` y registra `LIBERACION_RESERVA` (`+days`) y `CONSOLIDACION`
    (`-days`, clave `vacation_request:<id>:CONSOLIDACION`), de modo que el neto pasa de reservado a
    consumido sin doble descuento; la obligación permanece `PENDIENTE`; idempotente si ya está
    `CONSOLIDADO`; audita `vacation_request.consolidate`.
  - `POST /:id/reject-rrhh` (`APROBADO → RECHAZADO_RRHH`): motivo obligatorio, libera la reserva
    una sola vez, anula la obligación y audita `vacation_request.reject_rrhh`; idempotente si ya
    está `RECHAZADO_RRHH`.
  - Listado/detalle con alcance por rol; un aprobador no ve borradores ajenos; RR. HH./ADMIN ven
    todo; se auditan creación, edición y eliminación de borradores.
- Pruebas de integración cubren concurrencia, transiciones repetidas, rechazo y consolidación sin
  duplicar movimientos, solicitudes simultáneas de varios tipos, límite de 5 días, gestión cerrada,
  auditoría sin datos sensibles y limpieza transaccional.

### 2.4 Contratos, documentación y auditoría

- `packages/contracts/src/index.ts`: contratos de Etapa 4 (`VacationBalanceSummary`,
  `VacationLedgerMovement`, `VacationBalanceAdjustmentInput/Result`, `VacationYearClosure`,
  `VacationRequest`, `VacationReservation`, `VacationReprogrammingObligation`, estados, tipos y
  constantes de límite) y los 6 permisos nuevos.
- Documentos nuevos: `docs/api/vacation-balances.md`, `docs/api/vacation-requests.md`,
  `docs/arquitectura/modelo-datos-etapa4.md`.
- Actualizados: `README.md`, `docs/api/README.md` (módulos y matriz de acceso),
  `docs/api/audit.md` (acciones nuevas), `docs/api/initial-balances.md` (claves idempotentes,
  `YEAR_CLOSED` y `YEAR_CARRYOVER_EXISTS`), `docs/operacion/base-de-datos-local.md` (migración
  `0004` aplicada), `docs/requisitos/matriz-requisitos.md`,
  `docs/requisitos/pendientes-rrhh.md` (#1, #2, #3 y #10).
- Acciones auditadas nuevas (sin contraseñas, tokens ni CI):
  `vacation_balance.adjustment.create`, `vacation_year.close`, `vacation_request.create`,
  `vacation_request.update`, `vacation_request.delete`, `vacation_request.submit`,
  `vacation_request.approve`, `vacation_request.reject`, `vacation_request.consolidate` y
  `vacation_request.reject_rrhh`.

---

## 3. Archivos creados / modificados

### Documentación

- Creados: `Etapa4.md`, `docs/arquitectura/modelo-datos-etapa4.md`,
  `docs/api/vacation-balances.md`, `docs/api/vacation-requests.md`.
- Modificados: `README.md`, `docs/api/README.md`, `docs/api/audit.md`,
  `docs/api/initial-balances.md`, `docs/operacion/base-de-datos-local.md`,
  `docs/requisitos/matriz-requisitos.md`, `docs/requisitos/pendientes-rrhh.md`.

### Contratos

- `packages/contracts/src/index.ts`

### API (`apps/api`)

- Modificados: `package.json` (scripts `test` con pruebas de Etapa 4), `src/app.ts` (montaje de
  `/api/vacation-balances` y `/api/vacation-requests` con fallback 503),
  `src/modules/balances/initial-balances.service.ts`.
- Creados:
  - `migrations/0004_etapa4_motor_saldos.sql`
  - `src/modules/balances/vacation-access.ts`
  - `src/modules/balances/vacation-balance-calculator.ts`
  - `src/modules/balances/vacation-balances.service.ts`
  - `src/modules/balances/vacation-balances.routes.ts`
  - `src/modules/balances/vacation-requests.service.ts`
  - `src/modules/balances/vacation-requests.routes.ts`
  - `tests/etapa4.unit.test.ts`
  - `tests/etapa4.integration.test.ts`

### Web (`apps/web`)

- Sin cambios propios de Etapa 4. El cambio local preexistente en `apps/web/angular.json`
  (`"analytics": false`) se preservó y no se incluyó en el commit de Etapa 4.

---

## 4. Dependencias y migraciones

- **Dependencias nuevas:** ninguna. Se reutilizan Express 5, TypeScript, `pg`, PostgreSQL 17 y los
  helpers existentes (`shared/decimal.ts`, `shared/dates.ts`, `shared/errors.ts`, `audit.service.ts`).
- **Migraciones creadas:** `apps/api/migrations/0004_etapa4_motor_saldos.sql`.
- **Migraciones aplicadas en `rrhh_sistema_dev`:** `0001`, `0002`, `0003` y `0004`; sin migraciones
  pendientes.
- **Semillas:** no se modificaron las semillas demo. Los permisos de Etapa 4 quedan asignados a los
  roles existentes por la migración `0004`.

---

## 5. Verificación ejecutada y resultados

| Comprobación | Comando / acción | Resultado |
| --- | --- | --- |
| Migraciones | `npm run migrate -w api` | `0004` aplicada; segunda ejecución «Sin migraciones pendientes» |
| Esquema PostgreSQL | Consultas a `information_schema` / catálogo | Tablas, `CHECK`, índices únicos y permisos de Etapa 4 verificados |
| Contratos | `npm run build -w @rrhh/contracts` | OK |
| Lint | `npm run lint` | 0 errores |
| Typecheck | `npm run typecheck` | OK en `@rrhh/contracts`, `api` y `web` |
| Pruebas API | `npm run test -w api` | **51/51** pruebas aprobadas, 0 fallidas (incluye `etapa4.unit.test.ts` 5/5 y `etapa4.integration.test.ts` 12 subtests) |
| Build raíz | `npm run build` | OK: contracts, API y web (bundle inicial web 450.84 kB con chunks lazy) |
| Pruebas web | `npm run test -w web -- --watch=false` | **7 archivos, 21/21** pruebas aprobadas |

Las pruebas de Etapa 4 cubren:
- Unitarias (5): reconstrucción determinista desde movimientos; reserva/liberación/consolidación
  sin doble descuento; ajustes, arrastre entre gestiones y suma de reservas de distintos tipos;
  límite anual de 5 días; validaciones decimales y de gestión.
- Integración (12 subtests sobre PostgreSQL local): permisos y alcance por rol; resumen y libro de
  movimientos; reconstrucción tras ajustes; solicitud `VACACION_A_CUENTA` y `VACACION_PROGRAMADA`
  con reserva desde `ELABORADO`; rechazo del jefe y de RR. HH. liberando una sola vez;
  consolidación sin doble descuento; transiciones repetidas idempotentes y transiciones inválidas;
  bloqueo de boleta activa del mismo tipo; reservas simultáneas de varios tipos; límite anual de 5
  días; devengamiento futuro excluido del disponible; cierre anual y arrastre entre gestiones;
  gestión cerrada (`YEAR_CLOSED`); importación de saldos en gestión cerrada y detección
  `YEAR_CARRYOVER_EXISTS`; auditoría de las acciones nuevas sin datos sensibles; limpieza final
  completa en `finally`.

---

## 6. Pendientes y riesgos

1. **Reglas pendientes de RR. HH. (`docs/requisitos/pendientes-rrhh.md`):** no se resolvió ni
   activó como norma definitiva ninguno de los pendientes. En particular:
   - **#1 Feriados en rango de vacaciones:** `holiday_in_vacation_range_policy = NULL`. Las
     solicitudes de Etapa 4 aún no registran fechas/rango; la validación de calendario/feriados se
     aplicará en Etapa 5. No se asumió `EXCLUIR` ni `BLOQUEAR`.
   - **#2 Devengamiento:** motor desactivado (`accrual_engine_enabled = false`). No existe generador
     automático ni endpoint que cree `DEVENGAMIENTO`; solo se contabilizan movimientos ya
     registrados con fecha efectiva no futura. Fórmula, tope anual, redondeo y feriados siguen
     pendientes.
   - **#3 Vacación a cuenta con saldo totalmente reservado:** se rechaza por saldo insuficiente
     (`422 INSUFFICIENT_VACATION_BALANCE`) y el resumen lo advierte. RR. HH. debe definir cómo se
     libera saldo; no se implementó una regla supuesta.
   - **#10 Formato de carga histórica:** se mantiene `TECHNICAL_PROVISIONAL_V1`; la importación
     ahora rechaza gestiones cerradas y detecta arrastres por cierre existentes.
2. **Fuera de alcance de Etapa 4:** fechas/rango de solicitudes, calendario/feriados aplicados a
   solicitudes, anticipación mínima de 24 h, adjuntos, correlativo y QR, rechazo automático por
   plazo (#4), suplencias/delegaciones (#5), flujo de reprogramación directo a RR. HH. (#8),
   pantallas web (Etapa 5.1) y reportes administrativos.
3. **Solicitudes mínimas:** `vacation_requests` no incluye todavía fechas, rango ni adjuntos; la
   obligación de reprogramación queda registrada pero el flujo que la cumple corresponde a una
   etapa posterior.
4. **Semillas demo:** los datos de desarrollo son ficticios; no usar en producción.
5. **Pruebas de integración:** usan la base de `.env` y limpian datos con sufijo aleatorio; no
   ejecutar en producción. La limpieza se ejecuta en `finally`.
6. **Git:** trabajo local en rama `etapa-4`; `origin/etapa-3` ya estaba publicado en `f1fbe8b`.
   **No se hizo push de Etapa 4, merge, rebase ni cambio de rama.** Se requiere autorización
   explícita del responsable para publicar la etapa. El cambio preexistente en
   `apps/web/angular.json` se preservó y no se incluyó en el commit.

---

## 7. Cumplimiento de reglas

- Se trabajó únicamente en la rama local `etapa-4`; no se descartaron cambios locales ni se usaron
  comandos destructivos.
- No se instalaron librerías nuevas; no se crearon archivos Docker ni configuraciones de
  contenedores.
- No se versionaron secretos ni datos sensibles; la auditoría no registra contraseñas, tokens ni CI.
- La autorización se valida en backend en cada endpoint y por recurso; no se confía en IDs o roles
  enviados por el navegador.
- Todos los saldos y días usan `NUMERIC/DECIMAL` y aritmética escalada; nunca `float/real`.
- No se resolvieron por inferencia reglas pendientes de RR. HH.; quedaron desactivadas o
  configurables.
- No se implementó control de asistencia real.
- **No se creó ningún pull request.**
