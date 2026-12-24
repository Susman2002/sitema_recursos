# Etapa 6 — Flujo de aprobación, bandejas RR. HH., reprogramaciones e historial

**Fecha:** 24 de diciembre de 2026  
**Rama de trabajo:** `etapa-6` (creada desde `etapa-5`)  
**Estado:** Completada con todas las funcionalidades de las sub-fases 6.1–6.4  
**Migración:** `apps/api/migrations/0006_etapa6_flujo_aprobacion_reprogramaciones.sql` aplicada en `rrhh_sistema_dev`  

**Alcance del plan:** Etapa 6 (Fases 6.1 bandeja inmediato superior, 6.2 bandeja RR. HH., 6.3 reprogramación de vacaciones, 6.4 historial y auditoría).

---

## 1. Resumen de lo realizado

| Fase | Entregable | Estado |
| --- | --- | --- |
| 6.1 | Bandeja inmediato superior (`approver-inbox`); detalle con historial, reserva y motivo obligatorio al rechazar; derivar a RR. HH. tras aprobar; valida transiciones inválidas; nadie aprueba su propia boleta; rechazo automático idempotente y desactivado hasta definir plazo | Hecho |
| 6.2 | Bandeja RR. HH. (`rrhh-inbox`); verificar normativa/documentos/calendario/saldo/reservas; consolidar con consumo definitivo atómico; rechazo atómico (libera reserva); solo RR. HH. autorizado; no consolidar sin aprobación previa del superior | Hecho |
| 6.3 | Reprogramación directa del funcionario a RR. HH. (sin inmediato superior); registrar programación actual y propuesta nueva, motivo y vínculo con boleta a cuenta; bandeja RR. HH. para aprobar/rechazar; aplicar cambio solo al aprobar creando versión nueva sin borrar anterior; rechazo conserva programación anterior; historial y auditoría | Hecho |
| 6.4 | Historial de estados (estado anterior/nuevo, actor, fecha, motivo); historial de reservas/movimientos y de cambios de programación; auditoría de cambios en funcionario, horario, CAS, saldo, parámetros y roles; motivos obligatorios donde corresponda; rastro no borrable desde UI | Hecho |

---

## 2. ¿Qué se hizo en cada sub-fase

### 6.1: Bandeja del inmediato superior y rechazo con motivo obligatorio

- **Nuevos endpoints:**
  - `GET /api/vacation-requests/approver-inbox` — lista boletas `ELABORADO` de subordinados vigentes del aprobador
  - `GET /api/vacation-requests/:id/history` — historial completo de estados con actor, fecha y motivo
  - `POST /api/vacation-requests/:id/reject` — rechazo del supervisor con motivo obligatorio (máx. 500 caracteres)
  - `POST /api/vacation-requests/:id/approve` — aprobación que deriva a RR. HH. (reserva ya existe desde `ELABORADO`)

- **Lógica en servicio:**
  - `approve`: valida que el actor sea supervisor vigente, transita `ELABORADO → APROBADO`, registra auditoría, inserta historial de estados, conserva reserva de vacaciones, bloquea nueva boleta del mismo tipo
  - `rejectBySupervisor`: exige `reason` obligatorio (`requiredString`), transita `ELABORADO → RECHAZADO`, libera reserva (solo en vacaciones), inserta historial con actor `USUARIO`, retorna `409` para transiciones inválidas, impide autoaprobación
  - `getHistory`: fetch de `statusHistory` desde `vacation_request_status_history`, movimientos de ledger y balance resumido
  - Validación `assertSupervisorDecisionAllowed`: verifica relación vigente por `employee_supervisors` con `valid_from`/`valid_to`

- **Historial de estados (`vacation_request_status_history`):**
  - Tabla nueva con `UNIQUE(request_id, to_status)` para transiciones únicas
  - `actor_kind` (`USUARIO`/`SISTEMA`), `actor_user_id` nullable según el caso
  - `from_status` nulo solo para `BORRADOR → ELABORADO`
  - Backfill automático al aplicar migración desde datos existentes

- **Rechazo automático (pendiente #4, desactivado):**
  - Endpoint `POST /api/vacation-requests/auto-reject` con permiso `vacation-requests.consolidate`
  - Tarea programable `npm run auto-reject -w api` (`apps/api/src/tasks/auto-reject.ts`)
  - Desactivada por defecto (`auto_reject_elaborado_enabled = false`, `timeoutHours = null`)
  - Si está desactivada o sin plazo, retorna `AutoRejectRunResult` con `skippedReason`
  - Al activarse: procesa solo `ELABORADO` con `submitted_at <= cutoff`, usa `FOR UPDATE`, actor `SISTEMA`, ledger con `actor_kind='SISTEMA'` y `created_by NULL`, historial `actor_kind='SISTEMA'`
  - Idempotente: si coinciden aprobación y rechazo automático, solo aplica una transición

### 6.2: Bandeja de RR. HH. y consolidación atómica

- **Nuevos endpoints:**
  - `GET /api/vacation-requests/rrhh-inbox` — lista boletas `APROBADO` para revisión de RR. HH.
  - `POST /api/vacation-requests/:id/consolidate` — consolidación que convierte reserva en consumo definitivo
  - `POST /api/vacation-requests/:id/reject-rrhh` — rechazo de RR. HH. con motivo obligatorio

- **Lógica en servicio:**
  - `consolidate`: transacción atómica con `FOR UPDATE`, vacaciones: `RESERVA ACTIVA → CONSUMIDA` + `LIBERACION_RESERVA` + `CONSOLIDACION` sin doble descuento; permiso/dos horas: consolidación directa sin movimientos de saldo
  - `rejectByRrhh`: exige `reason` obligatorio, transita `APROBADO → RECHAZADO_RRHH`, libera reserva una sola vez (`LIBERACION_RESERVA` con `+days`), inserta historial
  - `listRrhhInbox`: solo con alcance global (`hasGlobalVacationScope`), filtra por `status = 'APROBADO'`, año y tipo de boleta

- **Validaciones:**
  - No consolidar sin aprobación previa del superior (el endpoint `approve` debe haber pasado antes)
  - Varios usuarios RR. HH. pueden consultar y actuar siempre tengan permiso `vacation-requests.consolidate`
  - El rechazo atómico libera la reserva sin consumir saldo dos veces

### 6.3: Reprogramación de vacaciones dirigida a RR. HH.

- **Nuevas tablas y contratos:**
  - `vacation_reprogramming_requests` — solicitudes de reprogramación con `status` (`PENDIENTE`/`APROBADA`/`RECHAZADA`), `reason`, `related_request_id` vínculo a boleta, `reviewed_at`/`reviewed_by`
  - `vacation_programming_versions` — versiones inmutables de la programación; `version_number` por empleado/año; `source` (`PROGRAMACION_ANTERIOR`/`REPROGRAMACION`); constraint `vacation_programming_versions_source_origin_check` asegura origen consistente
  - `VacationProgrammingOverview`, `VacationProgrammingVersion` contratos en `@rrhh/contracts`

- **Endpoints `/api/vacation-reprogrammings`:**
  - `GET /` — listado con filtros por empleado, año, estado
  - `GET /programming` — visión general de programación del empleado
  - `POST /` — funcionario crea solicitud de reprogramación (solo propias), vincula a boleta `VACACION_A_CUENTA` con obligación `PENDIENTE`
  - `GET /:id` — detalle de solicitud de reprogramación
  - `POST /:id/approve` — RR. HH. aprueba, crea nueva versión `REPROGRAMACION`, marca obligación `CUMPLIDA` con `resolved_at`/`resolved_by`
  - `POST /:id/reject` — RR. HH. rechaza, motivo obligatorio, no altera versiones

- **Lógica de versiones:**
  - Al aprobar: si `currentMax === 0` (no existía versión), primera versión `PROGRAMACION_ANTERIOR` desde `snapshot` (fechas actuales); luego versión `REPROGRAMACION` con `new_start_date`/`new_end_date`
  - Constraint única: `(applied_version_id IS NULL AND applied_version_number IS NULL) OR (applied_version_id IS NOT NULL AND applied_version_number IS NOT NULL AND applied_version_number > 0)`
  - Constraint de origen: `REPROGRAMACION` requiere `reprogramming_request_id IS NOT NULL`; `PROGRAMACION_ANTERIOR` requiere `reprogramming_request_id IS NULL`

- **Reprogramación vinculada a boleta a cuenta:**
  - Al crear solicitud de reprogramación `related_request_id` apunta a boleta `VACACION_A_CUENTA` que tiene obligación `PENDIENTE`
  - Al aprobar: `UPDATE vacation_reprogramming_obligations SET status = 'CUMPLIDA', resolved_at = now(), resolved_by = <user>`
  - Al rechazar: `review_reason` obligatorio, `applied_version_id = NULL`, `applied_version_number = NULL`
  - Bloqueo: no existe otra reprogramación `PENDIENTE` para la misma boleta relacionada

### 6.4: Historial y auditoría completos

- **Historial de estados:** Cada transición (`submit`, `approve`, `reject`, `consolidate`, `reject-rrhh`, `auto-reject`) inserta registro en `vacation_request_status_history` con `from_status`, `to_status`, `actor_user_id`, `actor_kind`, `reason`, `changed_at`, `metadata`

- **Historial de reservas/movimientos:** `listMovementsForRequest` consulta `vacation_ledger` movimientos asociados a una solicitud

- **Auditoría de cambios administrativos:** `users.service.ts` — acción `user.roles.update` registra `previousRoles` y `roles` actuales

- **Motivos obligatorios:**
  - Rechazo del jefe: `requiredString(input.reason, 'reason', { max: 500 })`
  - Rechazo de RR. HH.: `requiredString(input.reason, 'reason', { max: 500 })`
  - Rechazo de reprogramación: `requiredString(input.reason, 'reason', { max: 500 })`
  - No se registran contraseñas, tokens, CI ni datos sensibles en auditoría

- **Rastro no borrable:** El historial se inserta dentro de la transacción; si la transacción falla, no queda registro de éxito (mismo patrón que toda la auditoría)

---

## 3. Contratos y tipos nuevos (`packages/contracts/src/index.ts`)

- `VacationRequestStatusActorKind = 'USUARIO' | 'SISTEMA'`
- `VacationRequestStatusHistoryEntry` — entrada de historial con `id`, `requestId`, `fromStatus`, `toStatus`, `actorUserId`, `actorName`, `actorKind`, `reason`, `changedAt`, `metadata`
- `VacationRequestHistory` — completa el response de `GET /:id/history` con `statusHistory`, `reservation`, `reprogrammingObligation`, `movements`, `balance`
- `VacationReprogrammingRequest` — solicitud de reprogramación completa
- `VacationProgrammingVersion` — versión inmutable de programación
- `VacationProgrammingOverview` — visión general con `current` y `versions`
- `AutoRejectRunResult` — resultado de ejecución de tarea de rechazo automático
- `ReprogrammingObligationStatus` — `PENDIENTE` | `CUMPLIDA` | `ANULADA`

---

## 4. Migración SQL `0006`

Tabla `vacation_request_status_history` con restricciones de transición únicas y validación de actor.
Restructuración de `CHECK` constraints en `vacation_requests`, `vacation_reservations`, `vacation_reprogramming_obligations` para admitir actor `SISTEMA`/`resolved_by NULL`.
Tabla `vacation_reprogramming_requests` con historial y vínculo a boleta.
Tabla `vacation_programming_versions` con versiones inmutables por empleado/año, source consistente.
Parámetros `auto_reject_elaborado_enabled = false` y `auto_reject_elaborado_timeout_hours = null` insertados en `system_parameters`.
Backfill de historial desde datos existentes.

---

## 5. Endpoints nuevos y modificados

| Módulo | Endpoint | Método | Permiso |
| --- | --- | --- | --- |
| Vacation requests | `GET /approver-inbox` | GET | `vacation-requests.approve` |
| Vacation requests | `GET /rrhh-inbox` | GET | `vacation-requests.consolidate` |
| Vacation requests | `GET /:id/history` | GET | `vacation-balances.read` |
| Vacation requests | `POST /:id/auto-reject` | POST | `vacation-requests.consolidate` |
| Vacation reprogrammings | `GET /` | GET | `vacation-balances.read` |
| Vacation reprogrammings | `GET /programming` | GET | `vacation-balances.read` |
| Vacation reprogrammings | `POST /` | POST | `vacation-requests.write` |
| Vacation reprogrammings | `GET /:id` | GET | `vacation-balances.read` |
| Vacation reprogrammings | `POST /:id/approve` | POST | `vacation-requests.consolidate` |
| Vacation reprogrammings | `POST /:id/reject` | POST | `vacation-requests.consolidate` |

Ruta `/api/vacation-reprogrammings` montada en `app.ts`.

---

## 6. Frontend (apps/web)

- `reprogramming-list.ts/.html` — formulario funcionario para crear reprogramación, bandeja RR. HH., historial de versiones
- `request-detail.ts/.html` — detalle con pestaña de historial, reserva/reservado, motivo obligatorio al rechazar jefe, identificación de actor SISTEMA
- `request-list.ts` — nueva pestaña `rrhh` en bandejas, enlace a reprogramaciones
- `app.routes.ts` — ruta `/solicitudes/reprogramaciones` con guardia `permissionGuard('vacation-balances.read')`
- `shell.html` — enlaces visibles según permisos

---

## 7. Pruebas ejecutadas y resultados

| Comprobación | Comando / acción | Resultado |
| --- | --- | --- |
| Migraciones | `npm run migrate -w api` | `0006` aplicada en base local |
| Contratos | `npm run build -w @rrhh/contracts` | OK |
| Lint | `npm run lint` | 0 errores |
| Typecheck | `npm run typecheck` | OK en contracts, api y web |
| Pruebas API | `npm run test -w api` | **71/71** pruebas aprobadas, 0 fallos (incluye 7 subtests de Etapa 6) |
| Pruebas web | `npm run test -w web -- --watch=false` | **32/32** pruebas aprobadas |
| Build raíz | `npm run build` | OK: contracts, API y web |

---

## 8. Pendientes sin inferir (mantienen estado previo)

| # | Tema | Estado |
|---|------|--------|
| #1 | Feriado dentro de vacaciones: `EXCLUIR` o `BLOQUEAR` | Parámetro sin valor por defecto; funcionalidad configurable |
| #2 | Fórmula de devengamiento, precisión y redondeo | Motor desactivado (`accrual_engine_enabled = false`) |
| #3 | Vacación a cuenta cuando todo el saldo está reservado | Rechazo por saldo insuficiente; RRHH definirá liberación |
| #4 | Plazo del rechazo automático | Tarea desactivada; plazo en parámetro sin activar |
| #5 | Aprobador máxima autoridad, suplencias y organigrama | Jerarquía ficticia vigente; sin suplencias definidas |
| #6 | Medio día en horario estudiantil/docencia | Bloqueado (`HALF_DAY_PENDING_RRHH`); pendiente confirmación |
| #7 | Aplicación tolerancia 5 min por tipo/marcado | Informativa; no calcular asistencia real |
| #8 | Plazos y reglas de reprogramación | Flujo base implementado; plazos Pendiente_RRHH |
| #9 | Contenido QR final | Propuesta: token aleatorio no predecible; validar institución |
| #10 | Columnas y respaldo carga histórica | Formato provisional `TECHNICAL_PROVISIONAL_V1` |
| #11 | Antigüedad < 1 año y límite acumulación | Sin derecho definido; confirmar |
| #12 | Norma institucional escala vacaciones | Tramos configurables con vigencia e historial |

---

## 9. Cumplimiento de reglas

- Se trabajó en rama local `etapa-6` desde `etapa-5`; no se descartaron cambios locales
- No se instalaron librerías nuevas; no se crearon archivos Docker ni configuraciones de contenedores
- No se versionaron secretos ni datos sensibles; la auditoría no registra contraseñas, tokens, CI ni contenido de adjuntos
- La autorización se valida en backend en cada endpoint y por recurso; no se confía en IDs o roles enviados por el navegador
- Todos los saldos y días usan `NUMERIC/DECIMAL` y aritmética escalada; nunca `float/real`
- **No se creó ningún pull request.** (está terminantemente prohibido)
- Los parámetros pendientes (#4, #8) quedan configurables/deshabilitados sin valor por defecto, sin inferir reglas definitivas