# Matriz de requisitos y trazabilidad (Fase 0.2)

**Estados:** `CONFIRMADA` (regla aprobada), `CONFIGURABLE` (parámetro administrable), `PENDIENTE_RRHH` (no se implementa como norma definitiva).
**Fuentes:** `AGENTS.md` (prevalece) y `PLAN_DESARROLLO_AGENTES_IA.md` v1.1.
**Módulos:** API (`apps/api`) y Web (`apps/web`). Implementación de Etapas 2, 3, 4 y 5 en [`Etapa2.md`](../../Etapa2.md), [`Etapa3.md`](../../Etapa3.md), [`Etapa4.md`](../../Etapa4.md) y [`Etapa5.md`](../../Etapa5.md).

## Requisitos funcionales y reglas de negocio

| ID | Requisito / regla | Fuente | Estado | Módulo | Prueba prevista |
| --- | --- | --- | --- | --- | --- |
| RF-001 | Autenticación con contraseña hasheada y JWT con expiración/renovación segura | AGENTS §14; Plan 2.2 | CONFIRMADA | API auth | Login, expiración, token inválido |
| RF-002 | Roles `ADMIN`, `RRHH`, `APROBADOR`, `FUNCIONARIO`; varios usuarios RRHH; autorización backend por recurso | AGENTS §5 | CONFIRMADA | API auth/permisos | Pruebas negativas por rol y por objeto |
| RF-003 | Funcionarios, unidades, jerarquía con vigencia e historial; organigrama ficticio hasta entrega | AGENTS §5, §9 | CONFIGURABLE / PENDIENTE_RRHH (suplencias) | Funcionarios | CRUD, vigencias, acceso a subordinados |
| RF-004 | Historial CAS/antigüedad calculado automáticamente desde la fecha reconocida por RRHH y la escala vigente (sin registro manual) | AGENTS §6; Plan 3.2 | CONFIRMADA (escala PENDIENTE_RRHH #12) | RRHH/CAS | Fronteras 1, 2 y 5 años (día anterior/exacto/siguiente); registro manual `405` |
| RN-001 | Escala: ≥1 y <2 años = 15 días; ≥2 y <5 = 20 días; ≥5 (incluye >10) = 30 días | AGENTS §6 | CONFIGURABLE con historial | Escalas | Pruebas de frontera; cambio de tramo no altera pasado |
| RN-002 | Tramos y tasas administrables con vigencia; no hardcodear | AGENTS §6 | CONFIGURABLE | Parámetros | Cambio con vigencia futura |
| RN-003 | Devengamiento diario L–V; tasa y redondeo definidos por RRHH; `0.0835 × 240 = 20.04`; ~261 L–V × 0.0625 = 16.3 | AGENTS §6; Plan 5.3, 3.3 | PENDIENTE_RRHH (motor desactivado) | Saldos | No generar saldos definitivos sin aprobación; sin simulador |
| RN-004 | No conceder días futuros no devengados; conservar saldo arrastrado; no modificar historial (solo asientos compensatorios) | AGENTS §6 | CONFIRMADA | Saldos | Libro auditable y arrastre entre gestiones |
| RF-005 | Horarios individuales con vigencia e historial; continuo/discontinuo/lactancia/docencia | AGENTS §7 | CONFIRMADA | Horarios | CRUD con vigencias |
| RN-005 | Medio día: continuo 4 h (8 h), discontinuo 4 h (8 h), lactancia 3,5 h (7 h) | AGENTS §7 | CONFIRMADA | Horarios | Cálculo por parámetros vigentes |
| RN-006 | Estudiantil/docencia: franjas, reposición y tolerancia configurables; **medio día no implementado** | AGENTS §7 | PENDIENTE_RRHH | Horarios | Tolerancia en minutos configurable en todos los tipos (0–120, por defecto 5); medio día bloqueado hasta definición |
| RF-006 | Calendario laboral institucional y feriados oficiales editables, con historial | AGENTS §11; Plan 3.4 | CONFIRMADA | Calendario | CRUD y consulta por fecha |
| RN-007 | Solo cuentan días L–V; no se piden permisos/vacaciones en feriado; feriado nunca descuenta | AGENTS §11 | CONFIRMADA | Calendario/Boletas | Bloqueo en feriado y fin de semana |
| RN-008 | Feriado dentro de rango de vacaciones: `EXCLUIR` (confirmado 28/12/2026) o `BLOQUEAR` (configurable) | AGENTS §11 | CONFIRMADA (`EXCLUIR` vigente; parámetro auditable) | Calendario/Boletas | Rango con feriado descuenta solo días hábiles efectivos; permiso en feriado bloqueado; probar `EXCLUIR`, `BLOQUEAR` y `NULL` |
| RF-007 | Permiso con goce: medio día o día completo, máximo 2 días por gestión, adjunto obligatorio, tolerancia 5 min | AGENTS §8.1 | CONFIRMADA (aplicación de tolerancia PENDIENTE_RRHH) | Boletas | Límite 2 días, adjunto obligatorio, feriados |
| RF-008 | Dos horas administrativas: bloques 30/60/90/120, máximo 120 min/mes consolidados, 24 h de anticipación; si es menor, emergencia con justificación | AGENTS §8.2 | CONFIRMADA | Boletas | Límite mensual, normal/emergencia, marcados |
| RN-009 | Límite mensual de dos horas se calcula sobre boletas consolidadas por RRHH | AGENTS §8.2 | CONFIRMADA | Boletas/Saldos | Rechazadas y borradores no consumen límite |
| RF-009 | Vacación a cuenta: máximo 5 días por gestión, solo saldo disponible, anticipación mínima 24 h, justificación, medio día o día completo | AGENTS §8.3 | CONFIRMADA | Boletas | Rechazo <24 h, límite 5 días, sin saldo futuro |
| RN-010 | Vacación a cuenta obliga a reprogramación de vacaciones programadas afectadas, directo a RRHH | AGENTS §8.3, §12 | CONFIRMADA (plazos PENDIENTE_RRHH) | Reprogramaciones | Pendiente de reprogramación asociado |
| RF-010 | Vacación programada: misma bolsa de saldo, 1 día hasta saldo disponible no comprometido, gestión siguiente, justificación; cambios aprobados por RRHH | AGENTS §8.4 | CONFIRMADA | Boletas/Reprogramaciones | Consumo de saldo disponible; feriado intermedio excluido del saldo (`EXCLUIR`) |
| RN-011 | Estados oficiales únicos: `BORRADOR`, `ELABORADO`, `APROBADO`, `RECHAZADO`, `CONSOLIDADO`, `RECHAZADO_RRHH`; sin `ANULADO`, `AUTORIZADO` ni `OBSERVADO` | AGENTS §9 | CONFIRMADA | Boletas | Solo transiciones permitidas; resto rechazado |
| RN-012 | Transiciones: BORRADOR→ELABORADO (funcionario); ELABORADO→APROBADO/RECHAZADO (superior); APROBADO→CONSOLIDADO/RECHAZADO_RRHH (RRHH) | AGENTS §9 | CONFIRMADA | Boletas | Pruebas de flujo y transiciones inválidas |
| RN-013 | Rechazo automático desde `ELABORADO` por actor `SISTEMA`, libera reserva una vez; plazo configurable | AGENTS §9 | PENDIENTE_RRHH (desactivado) | Boletas/Scheduler | Tarea desactivada hasta definir plazo; idempotencia |
| RN-014 | Nadie aprueba su propia boleta; aprobador solo subordinados vigentes | AGENTS §5, §9 | CONFIRMADA | Auth/Boletas | Pruebas negativas de autorización |
| RN-015 | Borrador editable/eliminable, sin correlativo, sin QR, sin reserva | AGENTS §9 | CONFIRMADA | Boletas | Borrador no consume saldo ni correlativo |
| RN-016 | Al pasar a `ELABORADO`: correlativo `NNNN/AAAA`, QR, bloqueo de edición/eliminación, reserva de vacaciones, bloqueo de nueva boleta del mismo tipo | AGENTS §9, §13 | CONFIRMADA | Boletas/Saldos/QR | Envío, correlativo, reserva y bloqueo |
| RN-017 | Bloqueo de boleta activa por tipo mientras exista otra en `ELABORADO` o `APROBADO` hasta resolución terminal | AGENTS §9 | CONFIRMADA | Boletas | No duplicados activos; se libera al rechazar/consolidar |
| RN-018 | La reserva empieza en `ELABORADO` (no en borrador) y sigue en `APROBADO`; rechazo libera una vez; consolidación convierte reserva en consumo sin doble descuento | AGENTS §10 | CONFIRMADA | Saldos | Concurrencia, transición duplicada, consolidación atómica |
| RN-019 | Sin saldo negativo; disponibilidad descuenta consumos y reservas activas de cualquier tipo; devengamiento futuro no disponible | AGENTS §10 | CONFIRMADA | Saldos | Solicitudes simultáneas de varios tipos |
| RN-020 | Libro de movimientos auditable con actor, fecha, motivo, referencia y tipo | AGENTS §6, §10 | CONFIRMADA | Saldos | Reconstrucción de saldo desde movimientos |
| RF-011 | Reprogramación directa a RRHH, sin pasar por el inmediato superior; aprobación aplica cambio; rechazo conserva programación; historial no se sobrescribe | AGENTS §12 | CONFIRMADA (plazo PENDIENTE_RRHH) | Reprogramaciones | Flujo directo a RRHH, historial y auditoría |
| RN-021 | Correlativo único `NNNN/AAAA` por gestión, asignado al pasar a `ELABORADO`, seguro ante concurrencia | AGENTS §13 | CONFIRMADA | Correlativos | Prueba de concurrencia y reinicio anual |
| RN-022 | QR con token aleatorio no predecible, sin CI ni datos personales en claro; verificación con datos mínimos | AGENTS §13 | CONFIRMADA (contenido final PENDIENTE_RRHH) | QR/Verificación | Token único, no enumerable, sin datos sensibles |
| RF-012 | Adjuntos digitales validados (MIME real, extensión, tamaño), almacenamiento privado y acceso autorizado | AGENTS §8, §14 | CONFIRMADA | Adjuntos | Acceso cruzado denegado; archivo inválido rechazado |
| RF-013 | Auditoría de acciones sensibles y administrativas; logs sin contraseñas, tokens, CI ni datos sensibles | AGENTS §5, §14 | CONFIRMADA | Auditoría | Registro de actor/fecha/motivo; revisión de logs |
| RF-014 | Reportes administrativos (no de asistencia diaria) y conciliación de saldos | Plan Etapa 8 | CONFIRMADA | Reportes | Reportes respetan permisos y cuadran con movimientos |
| RNF-001 | Frontend no accede a PostgreSQL; backend es autoridad de validación y autorización | AGENTS §2, §5 | CONFIRMADA | Arquitectura | Revisión de código y pruebas API |
| RNF-002 | Saldos, tasas y montos con `NUMERIC/DECIMAL` en PostgreSQL, nunca `float/real` | AGENTS §2, §6 | CONFIRMADA | Base de datos | Revisión de migraciones |
| RNF-003 | Migraciones versionadas y reproducibles; sin operaciones destructivas en producción | AGENTS §2, §14 | CONFIRMADA | Base de datos | Migración desde base vacía |
| RNF-004 | Monorepo Angular + PrimeNG, Express + TypeScript, PostgreSQL; sin microservicios ni otras tecnologías | AGENTS §2 | CONFIRMADA | Todo | Revisión de dependencias |
| RNF-005 | Entorno local nativo, sin Docker ni contenedores | AGENTS §1 | CONFIRMADA | Operación | Revisión de archivos de infraestructura |

## Diferencias entre el plan y `AGENTS.md` (prevalece AGENTS.md)

| Tema | Plan v1.1 | AGENTS.md (vigente) |
| --- | --- | --- |
| Contenedores | Docker y Docker Compose | Prohibido Docker; entorno local nativo |
| Escala de vacaciones | “Desde 2 años y menos de 5”; “desde 5 en adelante” | Al cumplir exactamente 2 años = 20; exactamente 5 años = 30 |
| Vacación a cuenta | Requiere 24 h de anticipación (solo en plan) | Se mantiene en AGENTS.md §8.3 |
| Rechazo automático | Mencionado como tarea programada | Actor `SISTEMA`, desde `ELABORADO`, plazo configurable, desactivado hasta definición |
| Feriado en rango de vacaciones | Parámetro sin valor por defecto | Confirmado 28/12/2026: `EXCLUIR` (el feriado no descuenta saldo); permiso en feriado bloqueado |

## Trazabilidad requisito → módulo → prueba (plan de etapas)

| Etapa | Requisitos principales | Módulos | Pruebas |
| --- | --- | --- | --- |
| 1 (completada) | RNF-001..005, base de RNF-003 | Monorepo, API health, Web shell, contracts | Health API (6), Angular (4), build/typecheck/lint |
| 2 (completada) | RF-001..003, RNF-001..005 (implementación); ver avance abajo | Auth, usuarios/roles, departamentos, funcionarios/jerarquía, auditoría | Unitarias de seguridad, integración API/BD (22), permisos negativos, pruebas web (16) |
| 3 (completada) | RN-001..008 (reglas pendientes quedan configurables/desactivadas; #1 confirmado 28/12/2026) | Horarios, escalas/CAS, parámetros, calendario, saldos iniciales | Fronteras, importación Excel/CSV, políticas `EXCLUIR`/`BLOQUEAR`/`null`, calendario oficial 2026/2027, tolerancia configurable |
| 4 (completada) | RN-004, RN-018..020 | Libro de movimientos, disponibilidad, reservas, transiciones, límites, ajustes y cierre anual | Integración PostgreSQL (12 subtests), unitarias (5), concurrencia e idempotencia |
| 5 (completada) | RF-007..010, RN-009, RN-015..017, RF-012 (adjuntos) | Boletas de los cuatro tipos, dashboard/bandejas/formularios web, adjuntos y bloqueo activo | Unitarias por tipo, límites, anticipación, bloqueos, adjuntos y pruebas web |
| 6 | RF-011, RN-012..014 (flujo completo) | Aprobaciones, bandeja RRHH, reprogramaciones | Flujo completo, auditoría |
| 7 | RN-021..022 | Correlativo, QR, notificaciones | Concurrencia, privacidad |
| 8 | RF-014 | Paneles y reportes | Conciliación y permisos |
| 9 | Todos | Seguridad, E2E, UAT | E2E de escenarios 1–14 del plan |
| 10 | RNF-003 | Producción, migración y operación | Backup/restauración, piloto |

**Ver también:** [`pendientes-rrhh.md`](./pendientes-rrhh.md).

## Avance de implementación — Etapa 2 (22/12/2026)

Alcance implementado y verificado en `Etapa2.md` (rama `etapa-2`). **No** se implementaron reglas
pendientes de RR. HH. ni funcionalidades de etapas posteriores.

| Requisito / regla | Estado en Etapa 2 | Evidencia |
| --- | --- | --- |
| RF-001 Autenticación con hash y JWT con expiración/renovación | Implementado | `scrypt` nativo; JWT HS256; refresh opaco rotado en cookie `HttpOnly`; revocación por reutilización; `docs/api/auth.md` |
| RF-002 Roles y autorización backend por recurso | Implementado | Catálogo de 4 roles y matriz de permisos en BD; `requirePermission` y validación de alcance; `ADMIN` ≠ `RRHH`; pruebas negativas |
| RF-003 Funcionarios, unidades, jerarquía con vigencia e historial | Implementado (datos ficticios) | CRUD funcionarios/unidades; `employment_records`; `employee_supervisors` con vigencia, solapamiento y cierre; organigrama real y suplencias siguen `PENDIENTE_RRHH` |
| RF-013 Auditoría de acciones sensibles | Implementado | `audit_logs` y `GET /api/audit-logs` (solo `audit.read`); sin contraseñas, tokens ni CI |
| RNF-001 Frontend sin acceso a BD; backend autoridad | Implementado | Angular consume solo API HTTP; validación y autorización en API |
| RNF-002 `NUMERIC/DECIMAL` para saldos/tasas | No aplica aún | Etapa 2 no crea tablas de saldos ni tasas; se mantiene la regla para Etapas 3–4 |
| RNF-003 Migraciones versionadas | Implementado | `0002_etapa2_identidad_organizacion.sql` aplicada y verificada; runner con `schema_migrations` |
| RNF-004 Stack obligatorio | Implementado | Angular 21 + PrimeNG 21, Express 5 + TypeScript, PostgreSQL 17; sin dependencias nuevas |
| RNF-005 Entorno local nativo | Implementado | Sin Docker ni contenedores |

**Fuera de alcance de Etapa 2:** boletas (RF-004..012 en su mayoría), saldos/devengamiento,
horarios, calendario/feriados, QR, adjuntos, reprogramaciones, correlativos y reportes. Las reglas
`RN-*` de esas etapas no se activaron.

## Avance de implementación — Etapa 3 (22/12/2026)

Alcance implementado y verificado en `Etapa3.md` (rama `etapa-3`), migración
`0003_etapa3_parametrizacion.sql` aplicada en `rrhh_sistema_dev`. Las reglas pendientes de
RR. HH. **no** se resolvieron por inferencia: quedaron configurables, bloqueadas o desactivadas.

| Requisito / regla | Estado en Etapa 3 | Evidencia |
| --- | --- | --- |
| RF-004 Historial CAS automático desde la antigüedad reconocida | Implementado | `GET /api/employees/:id/cas-records` (con `asOfDate` opcional) calcula los tramos alcanzados desde `recognized_seniority_date` y la escala vigente; `POST` responde `405 CAS_MANUAL_DISABLED`; la ficha web muestra el historial sin formulario manual |
| RN-001 Escala 15/20/30 con fronteras exactas | Implementado como `CONFIGURABLE` con estado `PENDING_RRHH` | Versión base v1 vigente desde `2000-01-01`; pruebas de fronteras de 1, 2 y 5 años (día anterior/exacto/siguiente); `<1` sin derecho (pendiente #11); `>10` sigue 30 sin bonos |
| RN-002 Tramos/tasas administrables con vigencia e historial | Implementado | `POST /api/vacation-rules/entitlements` y `/accrual` con vigencia no pasada, unicidad y nuevas versiones `PENDING_RRHH`; no alteran el pasado |
| RN-003 Devengamiento diario L–V; tasa y redondeo definidos por RRHH | `PENDIENTE_RRHH`; motor desactivado | `accrual_engine_enabled = false`; tasas propuestas registradas; sin simulador ni generación de saldos; advertencias `0.0835 × 240 = 20.04` y `0.0625 × 261` |
| RN-004 No conceder días futuros; conservar arrastre; libro auditable | Implementado base en carga inicial | `vacation_initial_balances` y `vacation_ledger` (`SALDO_INICIAL` + `ARRASTRE_INICIAL`); no se implementan consumos/reservas hasta Etapas 4–5 |
| RF-005 Horarios individuales con vigencia e historial | Implementado | CRUD `/api/schedules`; asignaciones `/api/employees/:id/schedules` con vigencia, solapamiento y bloqueo de cambios estructurales en uso; `replaceOverlapping` permite el cambio de horario cerrando asignaciones anteriores en transacción; ficha web |
| RN-005 Medio día continuo/discontinuo/lactancia desde parámetros | Implementado | `halfDayMinutes = workMinutes / 2`; 4 h para 8 h y 3,5 h para lactancia de 7 h; validado en unitarias e integración |
| RN-006 Estudiantil/docencia: franjas, reposición y tolerancia configurables; medio día no implementado | Implementado / `PENDIENTE_RRHH` (#6) | Segmentos `CLASES` + `JORNADA`, `classMinutes` y `replacementMinutes` (60 por defecto); `markToleranceMinutes` en minutos para todos los tipos (0–120, por defecto 5); `halfDayEnabled: false`, `halfDayMinutes: null` y motivo pendiente |
| RF-006 Calendario laboral y feriados editables | Implementado | CRUD `/api/calendar/years` y `/holidays`, importación `/holidays/import`, consulta `/day`, `/range-check`, `/settings`; auditoría |
| RN-007 Solo L–V; feriado no descuenta; bloqueo de permisos en feriados/fines de semana | Implementado | `range-check` con `PERMISO` bloquea sábados, domingos y feriados; feriado nunca resta en `EXCLUIR` |
| RN-008 Feriado dentro de rango de vacaciones (`EXCLUIR`/`BLOQUEAR`) | Implementado como parámetro sin valor por defecto (`PENDIENTE_RRHH` #1) | `holiday_in_vacation_range_policy = NULL`; `NULL` bloquea rangos con feriados hábiles (`HOLIDAY_POLICY_UNDEFINED`); integración prueba `EXCLUIR`, `BLOQUEAR` y restaura `NULL` |
| RNF-002 `NUMERIC/DECIMAL` para saldos y tasas | Implementado | Migración `0003` usa `NUMERIC(8,4)`, `NUMERIC(16,10)` y `NUMERIC(16,6)`; aritmética backend con `BigInt` escalado; sin `float/real` |
| RNF-003 Migraciones versionadas | Implementado | `0003_etapa3_parametrizacion.sql` aplicada; runner `schema_migrations` |
| RNF-005 Entorno local nativo | Implementado | Sin Docker ni dependencias nuevas |

**Fuera de alcance de Etapa 3:** boletas, reservas/consumos de saldo, devengamiento automático,
reprogramaciones, correlativos, QR, adjuntos y reportes de asistencia. No hay simulador ni
generación de saldos definitivos. Los pendientes #1, #2, #6 y #10 permanecen abiertos y
documentados en [`pendientes-rrhh.md`](./pendientes-rrhh.md).

**Revisión funcional (28/12/2026):** se configuró la tolerancia de marcado en minutos para todos
los tipos de horario, se retiró el simulador de devengamiento (el motor sigue desactivado, #2) y
se agregó carga masiva de saldos iniciales por plantilla Excel/CSV con validación opcional de
unidad institucional (formato aún provisional, #10). El panel `/solicitudes` se simplificó y
muestra las dos horas administrativas restantes del mes (2 h/mes, no acumulables); la plantilla
Excel/CSV incluye esa regla como información sin convertirla en saldo importable.

## Avance de implementación — Etapa 4 (22/12/2026)

Alcance implementado y verificado en `Etapa4.md` (rama `etapa-4`), migración
`0004_etapa4_motor_saldos.sql` aplicada en `rrhh_sistema_dev`. Las reglas pendientes de RR. HH.
**no** se resolvieron por inferencia: el motor de devengamiento sigue desactivado, la política de
feriados en rangos sigue `NULL` y el formato histórico sigue provisional. No se agregaron
pantallas web (las pantallas de solicitudes y saldo del funcionario corresponden a Etapa 5).

| Requisito / regla | Estado en Etapa 4 | Evidencia |
| --- | --- | --- |
| RN-004 No conceder días futuros; conservar arrastre; libro auditable | Implementado | `GET /api/vacation-balances/employees/:id/summary` reconstruye reconocido, reservado, consumido y disponible desde `vacation_ledger`; `DEVENGAMIENTO` con fecha efectiva futura se separa en `futureAccrualDays` y nunca suma al disponible; cierre anual `POST /year-closures` genera `ARRASTRE` de salida/entrada |
| RN-003 Devengamiento diario L–V; condiciones definidas por RRHH | `PENDIENTE_RRHH`; motor desactivado | `accrual_engine_enabled = false`; no existe generador automático ni endpoint que cree `DEVENGAMIENTO`; el cálculo solo considera movimientos ya registrados con fecha efectiva no futura; tasa, tope y redondeo siguen pendientes (#2) |
| RN-018 Reserva desde `ELABORADO`, activa en `APROBADO`; liberación única al rechazar; consolidación sin doble descuento | Implementado | `POST /api/vacation-requests` (`BORRADOR` sin reserva), `/:id/submit` (reserva atómica + `RESERVA`), `/:id/approve`, `/:id/reject` y `/:id/reject-rrhh` (`LIBERACION_RESERVA` única), `/:id/consolidate` (`RESERVA`→`CONSUMIDA` + `LIBERACION_RESERVA` + `CONSOLIDACION` en una transacción); pruebas de idempotencia y transición repetida |
| RN-019 Sin saldo negativo; disponibilidad descuenta reservas y consumos de cualquier tipo; devengamiento futuro no disponible | Implementado | Cálculo decimal (`NUMERIC(16,6)`/`BigInt`) con `availableDays = recognizedDays - reservedDays - consumedDays`; envío rechaza `422 INSUFFICIENT_VACATION_BALANCE`; pruebas de reservas simultáneas de varios tipos y gestión cerrada |
| RN-020 Libro de movimientos auditable con actor, fecha, motivo, referencia, tipo e idempotencia | Implementado | `vacation_ledger` extendido con `idempotency_key UNIQUE`, 8 tipos, referencias e índice único parcial por solicitud; `GET /employees/:id/movements`; ajustes `POST /adjustments` (`BALANCE_ADJUSTMENT`) idempotentes y auditados |
| RN-016/RN-017 Base de bloqueo de boleta activa por tipo | Implementado el control backend de Etapa 4 | Índice único parcial `vacation_requests_active_type_unique` (`ELABORADO`/`APROBADO`) y `409 ACTIVE_REQUEST_OF_TYPE_EXISTS`; sin correlativo ni QR todavía (Etapa 7) |
| RF-009 Vacación a cuenta: máximo 5 días por gestión, solo saldo disponible, justificación | Implementado el límite y la reserva en Etapa 4 | `422 A_CUENTA_ANNUAL_LIMIT_EXCEEDED` (cuenta `ELABORADO`/`APROBADO`/`CONSOLIDADO`); justificación obligatoria 3–1000; anticipación de 24 h y fechas/rango quedan para Etapa 5 |
| RN-010 Obligación de reprogramación por vacación a cuenta | Implementado el registro base | `vacation_reprogramming_obligations` en `PENDIENTE` al enviar la solicitud, `ANULADA` al rechazar; el flujo de reprogramación directo a RR. HH. corresponde a etapa posterior (#8) |
| RF-013 Auditoría de acciones sensibles | Implementado | Acciones `vacation_balance.adjustment.create`, `vacation_year.close`, `vacation_request.create/update/delete/submit/approve/reject/consolidate/reject_rrhh`; sin contraseñas, tokens ni CI |
| RNF-002 `NUMERIC/DECIMAL` para saldos y tasas | Implementado | Límite `NUMERIC(16,6)` en libro, reservas, obligaciones y ajustes; aritmética escalada en `vacation-balance-calculator.ts`; sin `float/real` |
| RNF-003 Migraciones versionadas | Implementado | `0004_etapa4_motor_saldos.sql` aplicada y verificada en `rrhh_sistema_dev` |
| RNF-004 Stack obligatorio | Implementado | Express 5 + TypeScript y PostgreSQL 17; sin dependencias nuevas |
| RNF-005 Entorno local nativo | Implementado | Sin Docker ni contenedores |

**Fuera de alcance de Etapa 4:** pantallas web nuevas, fechas/rango de solicitudes, calendario y
feriados aplicados a solicitudes, anticipación de 24 h, correlativos, QR, adjuntos, rechazo
automático por plazo (#4), suplencias/delegaciones (#5), flujo de reprogramación (#8), reportes
administrativos y control de asistencia. Los pendientes #1, #2, #3, #10 y el resto siguen abiertos
en [`pendientes-rrhh.md`](./pendientes-rrhh.md).

## Avance de implementación — Etapa 5 (23/12/2026)

Alcance implementado y verificado en `Etapa5.md` (rama `etapa-5`), migración
`0005_etapa5_boletas.sql` aplicada en `rrhh_sistema_dev`. Las reglas pendientes de RR. HH. **no**
se resolvieron por inferencia: la política de feriados sigue `NULL`, el motor de devengamiento
sigue desactivado, el medio día en docencia sigue bloqueado y el rechazo automático sigue sin
plazo activo.

| Requisito / regla | Estado en Etapa 5 | Evidencia |
| --- | --- | --- |
| RF-007 Permiso con goce: medio día/día completo, máximo 2 días, adjunto obligatorio | Implementado | Fecha única hábil con calendario `PERMISO`; `portion` 1/0.5; `422 PERMISO_ANNUAL_LIMIT_EXCEEDED`; `422 PERMISO_EVIDENCE_REQUIRED`; adjunto PDF/PNG/JPEG validado; tolerancia de 5 min informativa |
| RF-008 Dos horas: bloques 30/60/90/120, máximo 120 min/mes, 24 h o emergencia | Implementado | `INVALID_TWO_HOURS_BLOCK`; `422 TWO_HOURS_MONTHLY_LIMIT_EXCEEDED`; modalidad derivada en servidor; `EMERGENCIA` con justificación; marcados por momento |
| RN-009 Límite mensual de dos horas sobre boletas consolidadas | Implementado | Cuenta `ELABORADO`/`APROBADO`/`CONSOLIDADO` del año-mes; excluye borradores y rechazadas |
| RF-009 Vacación a cuenta: 5 días, saldo disponible, 24 h, justificación, medio día/día | Implementado | `422 INSUFFICIENT_ANTICIPATION`, `422 A_CUENTA_ANNUAL_LIMIT_EXCEEDED`, `422 INSUFFICIENT_VACATION_BALANCE`; medio día valida horario; obligación de reprogramación al reservar |
| RF-010 Vacación programada: misma bolsa, días laborables, saldo no comprometido, justificación | Implementado con pendiente #1 | Días desde `effectiveDays` del calendario; `NO_BUSINESS_DAYS`; saldo disponible; rango con feriado bloqueado mientras la política sea `NULL`; no se fuerza por código solo la gestión siguiente |
| RN-015 Borrador editable/eliminable, sin reserva, sin correlativo ni QR | Implementado | `BORRADOR` sin movimientos; adjuntos solo en borrador; edición/eliminación bloqueadas tras enviar (`REQUEST_NOT_DRAFT`) |
| RN-016/RN-017 Bloqueo de boleta activa por tipo | Implementado backend y UI | `GET /active-blocks` y `preview.blockingActiveRequest`; `409 ACTIVE_REQUEST_OF_TYPE_EXISTS`; índice único parcial; correlativo y QR quedan para Etapa 7 |
| RF-012 Adjuntos validados, privados y con acceso autorizado | Implementado para boletas | MIME/extensión/firma/tamaño/`sha256`; máximo 2 MB; descarga con autorización y `nosniff`; auditoría de carga/descarga/eliminación |
| RN-006 Medio día en docencia | `PENDIENTE_RRHH` (#6) | `422 HALF_DAY_PENDING_RRHH` para `ESTUDIANTIL_DOCENCIA` |
| RN-008 Feriado en rango de vacaciones | `PENDIENTE_RRHH` (#1) | `holiday_in_vacation_range_policy = NULL`; rango con feriado hábil bloqueado (`HOLIDAY_POLICY_UNDEFINED`) |
| RN-013 Rechazo automático | `PENDIENTE_RRHH` (#4) | Sin tarea ni plazo activo |
| RN-021/RN-022 Correlativo y QR | Fuera de alcance de Etapa 5 | Corresponden a las fases 7.1/7.2; no se asignan al enviar |
| RF-013 Auditoría | Implementado | Acciones de boletas y adjuntos sin contraseñas, tokens, CI ni contenido de archivos |
| RNF-002 `NUMERIC/DECIMAL` | Implementado | Días `NUMERIC(16,6)` y `BigInt` escalado; minutos `INTEGER`; sin `float/real` |
| RNF-003 Migraciones versionadas | Implementado | `0005_etapa5_boletas.sql` aplicada y verificada |
| RNF-004 Stack obligatorio | Implementado | Angular 21 + PrimeNG 21, Express 5 + TypeScript, PostgreSQL 17; sin dependencias nuevas |
| RNF-005 Entorno local nativo | Implementado | Sin Docker ni contenedores |

**Fuera de alcance de Etapa 5:** correlativo anual y QR oficial (Etapa 7), rechazo automático por
plazo (#4), suplencias/delegaciones (#5), flujo de reprogramación directo a RR. HH. (#8), reportes
administrativos (Etapa 8) y control de asistencia. Los pendientes #1, #2, #3, #4, #5, #6, #7, #8,
#9, #10, #11 y #12 siguen abiertos en [`pendientes-rrhh.md`](./pendientes-rrhh.md).

## Actualización — Pendiente #1 confirmado (28/12/2026)

El responsable confirmó la regla de feriados: un permiso no se permite en día feriado y un feriado
intermedio incluido en un rango de vacaciones no descuenta saldo (`EXCLUIR`). La migración
`0010_feriados_oficiales_2026_2027.sql` fijó `holiday_in_vacation_range_policy = EXCLUIR`, cargó
los feriados nacionales oficiales/propuesta de `Gestión 2026` (14 fechas) y `Gestión 2027` (11
fechas), y reemplazó los feriados demo no oficiales. La semilla de desarrollo usa la misma lista y
las gestiones renombradas. La API expone `holidayPolicyPending = false` cuando la política está
definida y conserva el bloqueo defensivo (`HOLIDAY_POLICY_UNDEFINED`) si se vuelve a `NULL`. Las
pruebas de integración de Etapas 3 y 5 se actualizaron para la política vigente. Los demás
pendientes (#2–#12) continúan abiertos.
