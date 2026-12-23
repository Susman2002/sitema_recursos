# Etapa 5 — Emisión de boletas y reglas por tipo

**Fecha:** 23 de diciembre de 2026
**Rama de trabajo:** `etapa-5` (creada desde `etapa-4`)
**Estado:** Completada con reglas pendientes de RR. HH. documentadas, bloqueadas o desactivadas
(ver sección 6). Migración `0005` aplicada y verificada en PostgreSQL local.
**Alcance del plan:** Etapa 5 (Fases 5.1 formularios y bandejas, 5.2 permiso con goce, 5.3 dos
horas administrativas, 5.4 vacación a cuenta, 5.5 vacación programada y 5.6 bloqueo de boleta
activa por tipo).

---

## 1. Resumen de lo realizado

| Fase | Entregable | Estado |
| --- | --- | --- |
| 5.1 Dashboard, bandejas y formularios | Pantallas `/solicitudes` (saldo, uso, reglas y boletas activas), `/solicitudes/lista` (borradores, enviadas e historial) y formularios reactivos por tipo con resumen, confirmación de envío, mensajes claros, adjuntos y bloqueo de edición/eliminación tras enviar | Hecho |
| 5.2 Permiso con goce de haberes | Medio día o día completo en fecha hábil; máximo 2 días por gestión; adjunto digitalizado obligatorio al enviar; validación de feriados/fines de semana; tolerancia de 5 min informativa | Hecho |
| 5.3 Dos horas administrativas | Bloques de 30/60/90/120 min; máximo 120 min por mes; modalidad `NORMAL` con ≥24 h o `EMERGENCIA` con justificación; marcados según momento; tolerancia informativa | Hecho |
| 5.4 Vacación a cuenta | Medio día o día completo; máximo 5 días por gestión; anticipación mínima de 24 h; solo saldo disponible; justificación; obligación de reprogramación | Hecho |
| 5.5 Vacación programada | Rango o fracción con días laborables calculados por calendario; saldo disponible; justificación; resumen previo; rango con feriado bloqueado hasta definir política | Hecho |
| 5.6 Boleta activa por tipo | Bloqueo backend y en UI cuando existe otra boleta del mismo tipo en `ELABORADO` o `APROBADO`, con indicación de la boleta que bloquea | Hecho |

**Alcance difereido:** el correlativo anual `NNNN/AAAA` y el QR oficial corresponden a las fases
7.1 y 7.2 del plan; no se implementaron en Etapa 5. Los adjuntos digitalizados sí se implementaron
porque el permiso con goce los exige desde el envío.

---

## 2. Cómo se hizo (paso a paso)

### 2.1 Base de datos y parámetros (migración `0005`)

- `apps/api/migrations/0005_etapa5_boletas.sql`:
  - Amplía el `CHECK` de `vacation_requests.vacation_type` a los cuatro tipos oficiales.
  - Hace opcionales `days` y `justification` (los tipos sin días usan minutos) y agrega
    `start_date`, `end_date`, `portion`, `minutes`, `day_moment`, `first_mark_time`,
    `second_mark_time`, `modality` y `rule_snapshot JSONB`.
  - Agrega `CHECK` estructurales por tipo: fecha única y porción en permiso; bloques, momento,
    marcados y modalidad en dos horas; rango/porción y justificación en vacaciones; el flujo
    legado de Etapa 4 (solo `days`, sin fechas) sigue permitido.
  - Crea `vacation_request_attachments` (`ON DELETE CASCADE` desde la solicitud, MIME
    PDF/PNG/JPEG, máximo 2 MB, `sha256` único por solicitud, contenido `BYTEA` privado).
  - Agrega índices para listados/límites y el parámetro `mark_tolerance_minutes = 5`.
  - **No** activa `accrual_engine_enabled` ni define `holiday_in_vacation_range_policy`.
- El índice único parcial `vacation_requests_active_type_unique` de Etapa 4 sigue cubriendo los
  cuatro tipos en `ELABORADO`/`APROBADO`.
- Todos los días usan `NUMERIC(16,6)`; la aritmética del backend usa enteros escalados (`BigInt`).
  Los minutos usan `INTEGER`; nunca se usa `float/real` para saldos.

### 2.2 Contratos y helpers

- `packages/contracts/src/index.ts`:
  - Cuatro tipos de boleta, porciones (`DIA_COMPLETO`/`MEDIO_DIA`), momentos
    (`INICIO_JORNADA`/`MEDIO_JORNADA`/`FINAL_JORNADA`) y modalidades (`NORMAL`/`EMERGENCIA`).
  - Constantes de límites: 2 días de permiso, 120 minutos mensuales, bloques 30/60/90/120, 5 días
    de vacación a cuenta, 24 h de anticipación, 2 MB de adjunto y MIME permitidos.
  - `VacationRequest` ampliado con fechas, porción, minutos, marcados, modalidad, `ruleSnapshot` y
    `attachments`; contratos de reglas, uso, boletas activas, previsualización y contenido de
    adjuntos.
- `apps/api/src/modules/balances/vacation-request-rules.ts`:
  - Parseos y validaciones puras de tiempos `HH:MM`, bloques, porciones, meses y años.
  - Cálculo de anticipación contra la medianoche local del día solicitado y derivación de
    modalidad.
  - Validación de adjuntos: nombre (máx. 180, sin rutas/caracteres reservados), extensión
    coincidente, MIME permitido, tamaño, firma binaria (`%PDF-`, PNG, JPEG) y `sha256`.
  - Carga de reglas desde parámetros y calendario (`loadVacationRequestRules`).

### 2.3 Reglas backend por tipo

`apps/api/src/modules/balances/vacation-requests.service.ts` resuelve las reglas de forma unificada
para crear borrador, previsualizar y enviar:

- **Permiso con goce de haberes**
  - `startDate` obligatoria; `endDate` debe coincidir; `portion` obligatoria.
  - Días: 1 (día completo) o 0.5 (medio día).
  - Calendario `PERMISO`: bloquea fines de semana y feriados (`WEEKEND_NOT_ALLOWED`,
    `HOLIDAY_NOT_ALLOWED`, `CALENDAR_*`).
  - Límite anual: 2 días por gestión, contando `ELABORADO`, `APROBADO` y `CONSOLIDADO`
    (`PERMISO_ANNUAL_LIMIT_EXCEEDED`).
  - Al enviar exige al menos un adjunto (`PERMISO_EVIDENCE_REQUIRED`).
  - No reserva saldo de vacaciones.
- **Dos horas administrativas**
  - Fecha única hábil validada con calendario `PERMISO`; sin reserva de saldo.
  - `minutes` en 30/60/90/120 (`INVALID_TWO_HOURS_BLOCK`); `dayMoment` válido.
  - `firstMarkTime` obligatorio; `secondMarkTime` obligatorio y posterior solo en
    `MEDIO_JORNADA` (`INVALID_MARK_ORDER`, `UNEXPECTED_SECOND_MARK`).
  - Modalidad derivada en el servidor: con menos de 24 h de anticipación es `EMERGENCIA` y exige
    justificación (`EMERGENCY_JUSTIFICATION_REQUIRED`).
  - Límite mensual: 120 minutos por año-mes de la fecha, contando estados activos y consolidados
    (`TWO_HOURS_MONTHLY_LIMIT_EXCEEDED`).
- **Vacación a cuenta**
  - Fechas/rango y `portion`; medio día exige fecha única.
  - Calendario `VACACION`; con política de feriados `NULL`, un rango con feriado hábil se bloquea
    (`HOLIDAY_POLICY_UNDEFINED`); un rango sin días efectivos se rechaza (`NO_BUSINESS_DAYS`).
  - Medio día valida horario vigente del funcionario; `ESTUDIANTIL_DOCENCIA` se bloquea
    (`HALF_DAY_PENDING_RRHH`, pendiente #6); sin horario vigente, `SCHEDULE_NOT_ASSIGNED`.
  - Anticipación mínima de 24 h (`INSUFFICIENT_ANTICIPATION`).
  - Límite de 5 días por gestión (`A_CUENTA_ANNUAL_LIMIT_EXCEEDED`) y saldo disponible
    (`INSUFFICIENT_VACATION_BALANCE`).
  - Al enviar reserva saldo y crea obligación de reprogramación `PENDIENTE`.
- **Vacación programada**
  - Rango/porción con días calculados desde el calendario (`effectiveDays`); medio día = 0.5 en
    día hábil.
  - Gestión abierta y coherente con las fechas (`REQUEST_YEAR_MISMATCH`).
  - Saldo disponible no comprometido; reserva desde `ELABORADO`.
  - No se fuerza por código que la planificación sea únicamente de la gestión siguiente: no hay
    política institucional confirmada; la UI y la documentación lo señalan como pendiente de
    parametrización.
  - Justificación obligatoria.
- **Comunes**
  - `year` 2000–2200; gestión abierta (`YEAR_CLOSED`).
  - Fechas dentro de la gestión; rango válido; campos no aplicables rechazados
    (`INVALID_FIELD_FOR_TYPE`).
  - `ruleSnapshot` guarda versión `ETAPA5_V1`, reglas, calendario, feriados, días efectivos y
    horario aplicado; no se sobrescribe el historial.

### 2.4 Adjuntos digitalizados

- `POST /api/vacation-requests/:id/attachments?filename=...` recibe binario (`express.raw`) con
  `Content-Type` PDF, PNG o JPEG; límite 2 MB. Solo el propietario y solo en `BORRADOR`.
- Valida MIME, extensión, nombre, tamaño, firma binaria y duplicado por `sha256`
  (`INVALID_ATTACHMENT_*`, `EMPTY_ATTACHMENT`, `ATTACHMENT_TOO_LARGE`,
  `ATTACHMENT_CONTENT_MISMATCH`, `DUPLICATE_ATTACHMENT`).
- `GET /api/vacation-requests/:id/attachments/:attachmentId` descarga con autorización por
  recurso, `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` y
  `Cache-Control: private, no-store`.
- `DELETE` solo para el propietario en `BORRADOR`.
- Se auditan carga, descarga y eliminación; el contenido no se expone en listados.

### 2.5 Endpoints nuevos

| Método | Ruta | Permiso | Uso |
| --- | --- | --- | --- |
| `GET` | `/api/vacation-requests/rules` | `vacation-balances.read` | Límites, tolerancia, MIME/tamaño de adjuntos y política de feriados |
| `GET` | `/api/vacation-requests/active-blocks?employeeId=` | `vacation-balances.read` | Boletas `ELABORADO`/`APROBADO` que bloquean un tipo |
| `GET` | `/api/vacation-requests/usage?employeeId=&year=&month=` | `vacation-balances.read` | Uso de permiso, vacación a cuenta, dos horas y conteo por estado |
| `POST` | `/api/vacation-requests/preview` | `vacation-requests.write` | Previsualiza días, modalidad, feriados, bloqueos y errores antes de enviar |
| `POST` | `/api/vacation-requests/:id/attachments` | `vacation-requests.write` | Carga de respaldo |
| `GET` | `/api/vacation-requests/:id/attachments/:attachmentId` | `vacation-balances.read` | Descarga autorizada |
| `DELETE` | `/api/vacation-requests/:id/attachments/:attachmentId` | `vacation-requests.write` | Elimina respaldo de un borrador |

Las rutas estáticas se declararon antes de `/:id` para evitar colisiones. Se mantienen los
endpoints de Etapa 4 (`GET /`, `GET /:id`, CRUD de borrador, `submit`, `approve`, `reject`,
`consolidate`, `reject-rrhh`).

### 2.6 Flujo de estados y reservas

- **Permiso y dos horas:** no reservan saldo; `approve` funciona; los rechazos no liberan
  movimientos; `consolidate` consolida directamente sin insertar movimientos de reserva.
- **Vacaciones:** reserva al entrar en `ELABORADO`, activa en `APROBADO`, liberación única al
  rechazar y consolidación sin doble descuento (comportamiento de Etapa 4).
- `submit` sigue siendo idempotente en `ELABORADO`; para vacaciones exige reserva asociada.
- El bloqueo por tipo activo se valida en `submit` con consulta y con el índice único parcial; la
  UI lo muestra antes de enviar mediante `active-blocks` y `preview`.

### 2.7 Web Angular

- Rutas lazy con guardas de permiso:
  - `/solicitudes` — dashboard de saldos, uso, reglas y boletas activas
    (`vacation-balances.read`).
  - `/solicitudes/lista` — bandejas de borradores, enviadas e historial
    (`vacation-balances.read`).
  - `/solicitudes/nueva` y `/solicitudes/:id/editar` — formulario por tipo
    (`vacation-requests.write`).
  - `/solicitudes/:id` — detalle, adjuntos y decisiones (`vacation-balances.read`).
- Enlaces visibles solo con permiso en el shell.
- Formularios reactivos con validaciones por tipo, resumen antes de enviar, confirmación explícita,
  mensajes de error del backend, aviso de boleta activa bloqueante y reglas informativas.
- Edición/eliminación solo en `BORRADOR`; tras enviar se bloquean en la UI y en el backend.
- Carga/descarga de adjuntos creando primero el borrador; el permiso exige al menos uno antes de
  enviar.
- `ApiClient` ampliado con subida binaria y descarga de `Blob`; `VacationRequestsApi` centraliza
  reglas, uso, saldo, bloqueos, CRUD, decisiones, previsualización y adjuntos.

### 2.8 Pruebas

- `apps/api/tests/etapa5.unit.test.ts` (4 pruebas): anticipación/modalidad, bloques/marcados y
  tolerancia, tipos/años/porciones y validación de adjuntos PDF/PNG/JPEG con magic bytes, nombre,
  MIME, tamaño y errores.
- `apps/api/tests/etapa5.integration.test.ts` (9 subtests sobre PostgreSQL local): preparación
  aislada; reglas/uso/alcance por rol; previsualización por tipo, feriados y año incoherente;
  permiso con adjunto obligatorio, MIME/magic/tamaño, duplicado, permisos de descarga, bloqueo de
  edición/eliminación, límite anual y consolidación sin movimientos; dos horas con bloques,
  marcados, emergencia, tope mensual y rechazo sin reserva; vacación a cuenta con reserva,
  obligación de reprogramación, medio día, límite, anticipación, rechazo de RR. HH. y docencia
  bloqueada; vacación programada con reserva, rechazo, consolidación y bloqueo activo;
  permisos/auditoría; limpieza transaccional.
- `apps/web/src/app/pages/etapa5-pages.spec.ts` (5 pruebas): dashboard, lista, formulario de
  permiso con adjunto/bloqueo/confirmación, decisión del superior y rechazo/consolidación de
  RR. HH. con `HttpTestingController`.

---

## 3. Archivos creados / modificados

### Documentación

- Creados: `Etapa5.md`, `docs/arquitectura/modelo-datos-etapa5.md`.
- Modificados: `README.md`, `docs/api/README.md`, `docs/api/vacation-requests.md`,
  `docs/api/audit.md`, `docs/operacion/base-de-datos-local.md`,
  `docs/requisitos/matriz-requisitos.md`, `docs/requisitos/pendientes-rrhh.md`.

### Contratos

- `packages/contracts/src/index.ts`.

### API (`apps/api`)

- Modificados: `package.json` (pruebas de Etapa 5), `src/app.ts` (reloj inyectable en el router),
  `src/middlewares/errors.ts` (`413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`),
  `src/modules/calendar/calendar.service.ts` (helpers `loadCalendarSettings`/`checkRangeWithDb`),
  `src/modules/organization/schedules.service.ts` (`findEffectiveScheduleForEmployee`),
  `src/modules/balances/vacation-requests.routes.ts` y
  `src/modules/balances/vacation-requests.service.ts`.
- Creados:
  - `migrations/0005_etapa5_boletas.sql`
  - `src/modules/balances/vacation-request-rules.ts`
  - `tests/etapa5.unit.test.ts`
  - `tests/etapa5.integration.test.ts`

### Web (`apps/web`)

- Modificados: `src/app/app.routes.ts`, `src/app/core/api-client.ts`,
  `src/app/layout/shell/shell.html`, `src/styles.css`.
- Creados:
  - `src/app/core/vacation-requests.api.ts`
  - `src/app/pages/requests/request-labels.ts`
  - `src/app/pages/requests/request-attachments.ts`
  - `src/app/pages/requests/request-dashboard.ts` / `.html`
  - `src/app/pages/requests/request-list.ts` / `.html`
  - `src/app/pages/requests/request-form.ts` / `.html`
  - `src/app/pages/requests/request-detail.ts` / `.html`
  - `src/app/pages/etapa5-pages.spec.ts`

---

## 4. Dependencias y migraciones

- **Dependencias nuevas:** ninguna. Se reutilizan Express 5, TypeScript, `pg`, PostgreSQL 17,
  Angular 21 + PrimeNG 21 y los helpers existentes.
- **Migraciones creadas:** `apps/api/migrations/0005_etapa5_boletas.sql`.
- **Migraciones aplicadas en `rrhh_sistema_dev`:** `0001` a `0005`; sin migraciones pendientes.
- **Semillas:** no se modificaron las semillas demo. La migración agrega el parámetro
  `mark_tolerance_minutes` y no precarga solicitudes, adjuntos ni movimientos.

---

## 5. Verificación ejecutada y resultados

| Comprobación | Comando / acción | Resultado |
| --- | --- | --- |
| Migraciones | `npm run migrate -w api` | `0005` aplicada; segunda ejecución «Sin migraciones pendientes» |
| Contratos | `npm run build -w @rrhh/contracts` | OK |
| Lint | `npm run lint` | 0 errores |
| Typecheck | `npm run typecheck` | OK en `@rrhh/contracts`, `api` y `web` |
| Pruebas API | `npm run test -w api` | **64/64** pruebas aprobadas, 0 fallidas (incluye `etapa5.unit` 4/4 y `etapa5.integration` 9 subtests) |
| Build raíz | `npm run build` | OK: contracts, API y web |
| Pruebas web | `npm run test -w web -- --watch=false` | **8 archivos, 26/26** pruebas aprobadas |

Las pruebas de Etapa 5 cubren, además de lo indicado en 2.8, los límites de permiso (2 días),
dos horas (120 min/mes), vacación a cuenta (5 días), anticipación de 24 h, emergencia con
justificación, bloqueo de medio día en docencia, feriados sin política definida, bloqueo de boleta
activa por tipo, consolidación de boletas sin reserva, autorización por recurso, descarga de
adjuntos y auditoría sin datos sensibles. La suite de Etapa 4 se mantiene en verde.

---

## 6. Pendientes y riesgos

1. **Reglas pendientes de RR. HH. (`docs/requisitos/pendientes-rrhh.md`):** no se resolvió ni
   activó como norma definitiva ninguno de los pendientes:
   - **#1 Feriados en rango de vacaciones:** `holiday_in_vacation_range_policy = NULL`; los rangos
     con feriados hábiles se bloquean. No se asumió `EXCLUIR` ni `BLOQUEAR`.
   - **#2 Devengamiento:** `accrual_engine_enabled = false`; no hay generador automático de
     `DEVENGAMIENTO`.
   - **#3 Saldo totalmente reservado:** la vacación a cuenta se rechaza por saldo insuficiente; no
     se inventó una liberación automática.
   - **#4 Rechazo automático:** no hay tarea ni plazo activo.
   - **#5 Suplencias/organigrama:** se usa la jerarquía ficticia vigente.
   - **#6 Medio día en docencia:** bloqueado (`HALF_DAY_PENDING_RRHH`).
   - **#7 Tolerancia de 5 minutos:** solo informativa y guardada en parámetro/`rule_snapshot`; no
     se calcula asistencia real.
   - **#8 Reprogramaciones:** se registra la obligación; el flujo directo a RR. HH. sigue pendiente.
   - **#9 QR:** no implementado; contenido y política se definirán antes de producción.
   - **#10 Carga histórica:** se mantiene el formato provisional.
   - **#11 y #12:** antigüedad menor a 1 año, tope de acumulación y norma institucional siguen
     abiertos.
2. **Alcance Etapa 5 vs Etapa 7:** el correlativo anual y el QR oficial no se asignan en esta
   etapa; se implementarán en las fases 7.1/7.2. Los adjuntos digitalizados sí están disponibles.
3. **Vacación programada:** no se fuerza por código que corresponda solo a la gestión siguiente,
   porque la política institucional no está confirmada; queda documentado y parametrizable.
4. **Semillas demo:** datos ficticios; no usar en producción. Las pruebas de integración usan la
   base de `.env`, limpian con sufijos aleatorios y no deben ejecutarse en producción.
5. **Git:** trabajo local en rama `etapa-5`; **no se hizo push, merge, rebase ni cambio de rama.**
   El cambio preexistente en `apps/web/angular.json` (`"analytics": false`) se preservó y no se
   incluyó en ningún commit.
6. **Archivos temporales:** se eliminaron los logs de ejecución de pruebas; no se versionan.

---

## 7. Cumplimiento de reglas

- Se trabajó únicamente en la rama local `etapa-5`; no se descartaron cambios locales ni se usaron
  comandos destructivos.
- No se instalaron librerías nuevas; no se crearon archivos Docker ni configuraciones de
  contenedores.
- No se versionaron secretos ni datos sensibles; la auditoría no registra contraseñas, tokens, CI
  ni contenido de adjuntos.
- La autorización se valida en backend en cada endpoint y por recurso; no se confía en IDs o roles
  enviados por el navegador.
- Todos los saldos y días usan `NUMERIC/DECIMAL` y aritmética escalada; nunca `float/real`.
- No se resolvieron por inferencia reglas pendientes de RR. HH.; quedaron desactivadas, bloqueadas
  o configurables.
- No se implementó control de asistencia real; la tolerancia es informativa.
- **No se creó ningún pull request.**
