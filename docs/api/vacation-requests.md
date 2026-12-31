# API — Boletas de permiso y vacaciones (Etapa 5)

**Base:** `/api/vacation-requests`.
**Autenticación:** Bearer obligatorio.
**Contratos:** `VacationRequest`, `VacationRequestType`, `VacationRequestStatus`, `VacationDayPortion`,
`TwoHoursDayMoment`, `TwoHoursModality`, `VacationRequestRules`, `VacationRequestUsage`,
`VacationRequestActiveBlock`, `VacationRequestPreview`, `VacationRequestAttachment`,
`CreateVacationRequestInput`, `UpdateVacationRequestInput`, `VacationDecisionInput` en
`packages/contracts/src/index.ts`.
**Alcance Etapa 5:** boletas de los cuatro tipos (`PERMISO_CON_GOCE`,
`DOS_HORAS_ADMINISTRATIVAS`, `VACACION_A_CUENTA`, `VACACION_PROGRAMADA`), fechas/rangos,
calendario, anticipación, límites, previsualización, bloqueo de boleta activa y adjuntos
digitalizados. El correlativo anual y el QR oficial corresponden a la Etapa 7.

## 1. Permisos y alcance

| Permiso | Endpoints | `ADMIN` | `RRHH` | `APROBADOR` | `FUNCIONARIO` |
| --- | --- | --- | --- | --- | --- |
| `vacation-balances.read` | `GET /`, `GET /:id`, `GET /rules`, `GET /active-blocks`, `GET /usage`, `GET /:id/attachments/:attachmentId` | ✓ | ✓ | ✓ (alcance) | ✓ (propio) |
| `vacation-requests.write` | `POST /`, `PATCH /:id`, `DELETE /:id`, `POST /:id/submit`, `POST /preview`, adjuntos (carga/eliminación) | ✓ | ✓ | ✓ (propio) | ✓ (propio) |
| `vacation-requests.approve` | `POST /:id/approve`, `POST /:id/reject` | ✓ (subordinados) | — | ✓ (subordinados) | — |
| `vacation-requests.consolidate` | `POST /:id/consolidate`, `POST /:id/reject-rrhh` | ✓ | ✓ | — | — |

- Crear, editar, eliminar, previsualizar, enviar y adjuntar: **solo sobre solicitudes propias**
  (`employee_id` del funcionario vinculado al usuario). El cuerpo no puede indicar otro
  `employeeId` (`403 FORBIDDEN`).
- Aprobar o rechazar: solo un aprobador que sea **superior inmediato vigente** del funcionario
  solicitante (`isActiveSupervisorOf`), nunca la propia solicitud. Sin vínculo laboral →
  `403 EMPLOYEE_NOT_LINKED`; autoaprobación → `403 SELF_APPROVAL_NOT_ALLOWED`; sin relación
  vigente → `403 NOT_ACTIVE_SUPERVISOR`.
- Consolidar o rechazar desde RR. HH.: requiere `vacation-requests.consolidate`.
- Listado, detalle, reglas, uso y bloqueos: `ADMIN`/`RRHH` ven todo; un usuario sin alcance global
  ve lo propio y, si tiene `vacation-requests.approve`, solo solicitudes **no borrador** de sus
  subordinados vigentes. Un borrador ajeno no es visible (`403` en detalle; excluido en listado).
- Descarga de adjuntos: propietario siempre; supervisor solo si la solicitud no es `BORRADOR`;
  `ADMIN`/`RRHH` siempre.

## 2. Datos y validaciones

### 2.1 Campos comunes

- `vacationType`: uno de los cuatro tipos.
- `year`: entero 2000–2200; debe estar abierto (`409 YEAR_CLOSED`).
- `employeeId`: opcional; si se envía debe coincidir con el funcionario propio.
- Las fechas deben pertenecer a `year` (`REQUEST_YEAR_MISMATCH`).
- Los campos no aplicables a un tipo se rechazan (`INVALID_FIELD_FOR_TYPE`).

### 2.2 Permiso con goce de haberes

```json
{
  "vacationType": "PERMISO_CON_GOCE",
  "year": 2026,
  "startDate": "2026-12-28",
  "endDate": "2026-12-28",
  "portion": "DIA_COMPLETO",
  "justification": "Trámite personal"
}
```

- `startDate` obligatoria; `endDate` debe coincidir (`SINGLE_DAY_REQUIRES_SAME_DATE`).
- `portion`: `DIA_COMPLETO` (1 día) o `MEDIO_DIA` (0.5); el servidor calcula `days`.
- Fecha hábil: el calendario `PERMISO` bloquea sábados, domingos y feriados.
- Límite: 2 días por gestión, contando `ELABORADO`, `APROBADO` y `CONSOLIDADO`
  (`422 PERMISO_ANNUAL_LIMIT_EXCEEDED`).
- Al enviar exige al menos un adjunto (`422 PERMISO_EVIDENCE_REQUIRED`).
- No reserva saldo de vacaciones.

### 2.3 Dos horas administrativas

```json
{
  "vacationType": "DOS_HORAS_ADMINISTRATIVAS",
  "year": 2026,
  "startDate": "2026-12-29",
  "endDate": "2026-12-29",
  "minutes": 60,
  "dayMoment": "MEDIO_JORNADA",
  "firstMarkTime": "10:30",
  "secondMarkTime": "11:30",
  "justification": "Trámite institucional"
}
```

- `startDate` obligatoria y única; `minutes` en 30/60/90/120 (`INVALID_TWO_HOURS_BLOCK`).
- `dayMoment`: `INICIO_JORNADA`, `MEDIO_JORNADA` o `FINAL_JORNADA`.
- `firstMarkTime` obligatorio (`HH:MM`, 24 h); `secondMarkTime` obligatorio y posterior solo en
  `MEDIO_JORNADA` (`INVALID_MARK_ORDER`); en inicio/final no se admite (`UNEXPECTED_SECOND_MARK`).
- La modalidad **no se envía**: el servidor la deriva contra la medianoche local de `startDate`.
  Con menos de 24 h → `EMERGENCIA` y justificación obligatoria
  (`422 EMERGENCY_JUSTIFICATION_REQUIRED`); con 24 h o más → `NORMAL`.
- Límite: 120 minutos por año-mes de `startDate`, contando estados activos y consolidados
  (`422 TWO_HOURS_MONTHLY_LIMIT_EXCEEDED`).
- Fecha hábil con calendario `PERMISO`; no reserva saldo.

### 2.4 Vacaciones (a cuenta y programada)

**Con fechas (flujo Etapa 5):**

```json
{
  "vacationType": "VACACION_PROGRAMADA",
  "year": 2027,
  "startDate": "2027-01-04",
  "endDate": "2027-01-08",
  "portion": "DIA_COMPLETO",
  "justification": "Planificación de vacaciones"
}
```

- `startDate` y `endDate` obligatorias; `endDate >= startDate` (`INVALID_DATE_RANGE`); si falta una,
  `INCOMPLETE_DATE_RANGE`.
- `portion`: `DIA_COMPLETO` (por defecto) o `MEDIO_DIA`; medio día exige fecha única
  (`HALF_DAY_REQUIRES_SINGLE_DATE`) y calcula 0.5 días.
- Días: se calculan con el calendario `VACACION` (`effectiveDays`). Un rango sin días laborables
  efectivos se rechaza (`422 NO_BUSINESS_DAYS`).
- **Feriados:** la política vigente es `EXCLUIR` (confirmada 28/12/2026): un feriado hábil dentro del
  rango no descuenta saldo y los días se calculan sobre los días hábiles efectivos. Si el parámetro
  se configura en `BLOQUEAR`, el rango con feriado hábil se rechaza (`422 HOLIDAY_IN_RANGE_BLOCKED`);
  si queda `NULL`, se bloquea defensivamente (`422 HOLIDAY_POLICY_UNDEFINED`). El permiso en feriado
  se rechaza con `HOLIDAY_NOT_ALLOWED`.
- **Medio día:** valida el horario vigente del funcionario; `ESTUDIANTIL_DOCENCIA` se bloquea
  (`422 HALF_DAY_PENDING_RRHH`, pendiente #6); sin horario vigente, `422 SCHEDULE_NOT_ASSIGNED`.
- **Vacación a cuenta:** anticipación mínima de 24 h (`422 INSUFFICIENT_ANTICIPATION`), máximo 5
  días por gestión (`422 A_CUENTA_ANNUAL_LIMIT_EXCEEDED`) y justificación obligatoria.
- **Ambas:** justificación obligatoria (3–1000), saldo disponible no comprometido
  (`422 INSUFFICIENT_VACATION_BALANCE`) y reserva desde `ELABORADO`.
- La vacación programada no se restringe por código a la gestión siguiente: no hay política
  institucional confirmada; el campo `year` y las fechas deben ser coherentes.

**Flujo legado de Etapa 4 (solo `days`, sin fechas):** si `startDate` y `endDate` están ausentes,
se aceptan `days > 0` y `justification` como en Etapa 4. La UI nueva siempre envía fechas. Enviar
`portion` sin fechas responde `DATES_REQUIRED_FOR_PORTION`.

### 2.5 Edición

`UpdateVacationRequestInput` acepta los mismos campos de forma parcial. Solo en `BORRADOR`
(`409 REQUEST_NOT_DRAFT`), solo el propietario, con la gestión resultante abierta. Si se cambia
`vacationType`, los campos no enviados se limpian y se validan de nuevo para el tipo nuevo. No se
puede cambiar el funcionario.

### 2.6 Decisión

`VacationDecisionInput = { reason?: string | null }`. `reason` es opcional en aprobación y rechazo
del jefe (máx. 500), y **obligatorio** en el rechazo de RR. HH. (`400 VALIDATION_ERROR` si falta).

## 3. Endpoints

| Método | Ruta | Permiso | Respuesta |
| --- | --- | --- | --- |
| `GET` | `/api/vacation-requests` | `vacation-balances.read` | `200 VacationRequest[]` |
| `GET` | `/api/vacation-requests/rules` | `vacation-balances.read` | `200 VacationRequestRules` |
| `GET` | `/api/vacation-requests/active-blocks` | `vacation-balances.read` | `200 VacationRequestActiveBlock[]` |
| `GET` | `/api/vacation-requests/usage` | `vacation-balances.read` | `200 VacationRequestUsage` |
| `GET` | `/api/vacation-requests/:id` | `vacation-balances.read` | `200 VacationRequest` |
| `POST` | `/api/vacation-requests` | `vacation-requests.write` | `201 VacationRequest` (`BORRADOR`) |
| `PATCH` | `/api/vacation-requests/:id` | `vacation-requests.write` | `200 VacationRequest` |
| `DELETE` | `/api/vacation-requests/:id` | `vacation-requests.write` | `204` |
| `POST` | `/api/vacation-requests/preview` | `vacation-requests.write` | `200 VacationRequestPreview` |
| `POST` | `/api/vacation-requests/:id/submit` | `vacation-requests.write` | `200 VacationRequest` (`ELABORADO`) |
| `POST` | `/api/vacation-requests/:id/attachments?filename=` | `vacation-requests.write` | `201 VacationRequestAttachment` |
| `GET` | `/api/vacation-requests/:id/attachments/:attachmentId` | `vacation-balances.read` | `200` binario |
| `DELETE` | `/api/vacation-requests/:id/attachments/:attachmentId` | `vacation-requests.write` | `204` |
| `POST` | `/api/vacation-requests/:id/approve` | `vacation-requests.approve` | `200 VacationRequest` (`APROBADO`) |
| `POST` | `/api/vacation-requests/:id/reject` | `vacation-requests.approve` | `200 VacationRequest` (`RECHAZADO`) |
| `POST` | `/api/vacation-requests/:id/consolidate` | `vacation-requests.consolidate` | `200 VacationRequest` (`CONSOLIDADO`) |
| `POST` | `/api/vacation-requests/:id/reject-rrhh` | `vacation-requests.consolidate` | `200 VacationRequest` (`RECHAZADO_RRHH`) |
| `GET` | `/api/vacation-requests/verify/:token` | **pública** | `200 VacationRequestVerification` |
| `GET` | `/api/vacation-requests/approver-decisions` | `vacation-requests.approve` | `200 VacationRequest[]` |

Las rutas estáticas (`/rules`, `/active-blocks`, `/usage`, `/preview`) se declaran antes de `/:id`.
La verificación pública (`/verify/:token`) se declara **antes** del middleware de autenticación.

### 3.1 Listado y detalle

- `GET /api/vacation-requests` admite filtros opcionales `employeeId`, `year`, `status`,
  `vacationType`; ordena por `createdAt` e `id` descendentes. Enviar un `employeeId` fuera del
  alcance responde `403`.
- `GET /api/vacation-requests/:id` responde `404 VACATION_REQUEST_NOT_FOUND` si no existe o
  `403 FORBIDDEN` si está fuera del alcance.
- La respuesta incluye `attachments[]` (metadatos, sin contenido), `reservation` y
  `reprogrammingObligation` cuando existen, además de `correlativoAnual` y `qrToken`
  (`null` en borradores; asignados al enviar, ver §3.7 y §3.11).
- **Cabecera del funcionario:** tanto `VacationRequest` como `VacationRequestPreview` incluyen
  `employeeId`, `institutionalId` (identificador institucional/de acceso, **no** es el CI), `ci`
  (CI real del funcionario; `null` en registros legados sin CI cargado), `employeeName`,
  `departmentName`, `position` y la relación laboral (`laborRelationType`, `itemNumber`,
  `eventualMonths`, `contractRelationType`). La UI de la boleta muestra `ci` como CI y nunca usa
  `institutionalId` con esa etiqueta.

### 3.2 Reglas (`GET /rules`)

Devuelve `VacationRequestRules`:

- `permitAnnualLimitDays` (`"2"`), `twoHoursMonthlyLimitMinutes` (120),
  `twoHoursAllowedMinutes` ([30, 60, 90, 120]), `twoHoursMinimumAnticipationHours` (24),
  `aCuentaAnnualLimitDays` (`"5"`), `aCuentaMinimumAnticipationHours` (24).
- `markToleranceMinutes` (5, informativo), `attachmentMaxBytes` (2 097 152),
  `attachmentMimeTypes`, `halfDayPendingScheduleTypes` (`ESTUDIANTIL_DOCENCIA`),
  `holidayInVacationRangePolicy` (`null` mientras no se defina) y `notes[]` con las reglas
  pendientes.

### 3.3 Boletas activas (`GET /active-blocks`)

- `employeeId` opcional; sin él usa el funcionario propio (`403 EMPLOYEE_NOT_LINKED` si no hay
  vínculo). Con `employeeId` exige alcance sobre ese funcionario.
- Devuelve las solicitudes en `ELABORADO` o `APROBADO` con `requestId`, `vacationType`, `status`,
  `days`, `startDate`, `endDate`, `minutes` y `submittedAt`.
- La UI lo usa para mostrar qué boleta bloquea una nueva del mismo tipo.

### 3.4 Uso (`GET /usage`)

- `employeeId` opcional (por defecto el propio), `year` (por defecto el año local) y `month`
  (`YYYY-MM`, por defecto el mes local).
- Devuelve límites y consumos: permiso (días usados/límite/disponible), vacación a cuenta
  (días usados/límite/disponible), dos horas (minutos usados/límite/disponible), conteo por estado
  y `activeRequests[]`.
- Los límites cuentan `ELABORADO`, `APROBADO` y `CONSOLIDADO`; excluyen `BORRADOR` y rechazados.

### 3.5 Previsualización (`POST /preview`)

- Solo para el funcionario propio.
- Acepta los mismos campos que la creación (sin `employeeId` ajeno) y devuelve
  `VacationRequestPreview`: cabecera del funcionario (incluido `ci`), fechas normalizadas,
  `computedDays`, minutos/momento/modalidad, `justificationRequired`, `attachmentRequired`
  (permiso), tolerancia, política y feriados del rango, `blockingActiveRequest`, `warnings[]`,
  `valid` y `errors[]`.
- Es una vista previa: **no** crea ni modifica la solicitud. Devuelve `200` con `valid: false` y
  los códigos de error cuando corresponde.

### 3.6 Borrador (`POST`, `PATCH`, `DELETE`)

- `POST` crea en `BORRADOR`; no reserva saldo, no genera movimientos, no asigna número oficial ni
  QR. Puede existir más de un borrador del mismo tipo; el bloqueo por tipo se aplica al enviar.
  Audita `vacation_request.create`.
- `PATCH` edita solo borradores propios y audita `vacation_request.update` (campos cambiados).
- `DELETE` elimina solo borradores propios (los adjuntos se eliminan en cascada) y audita
  `vacation_request.delete`; un estado distinto responde `409 REQUEST_NOT_DRAFT`.

### 3.7 Envío (`POST /:id/submit`) — `BORRADOR → ELABORADO`

Se ejecuta en una transacción PostgreSQL con bloqueo de la fila de la solicitud
(`SELECT ... FOR UPDATE`), advisory lock por funcionario/gestión y verificación de gestión
abierta. En orden:

1. Si la solicitud ya está `ELABORADO`, devuelve `200` con el estado actual sin duplicar
   movimientos (idempotencia). Para vacaciones exige que exista la reserva; otro estado distinto
   de `BORRADOR` → `409 INVALID_STATE_TRANSITION`.
2. Sin superior inmediato vigente asignado por RR. HH. para el funcionario
   (`employee_supervisors` con vigencia a la fecha) → `422 NO_ACTIVE_SUPERVISOR`. El borrador
   puede crearse, editarse y guardarse, pero no enviarse hasta contar con superior vigente.
3. Gestión cerrada → `409 YEAR_CLOSED`.
4. Revalida todas las reglas del tipo con el reloj actual (fechas, calendario, anticipación,
   modalidad, marcados, medio día, límites).
5. Duplicado de tipo activo: si existe otra solicitud del mismo `vacationType` en `ELABORADO` o
   `APROBADO` → `409 ACTIVE_REQUEST_OF_TYPE_EXISTS` (el índice único parcial
   `vacation_requests_active_type_unique` cubre carreras).
6. **Permiso:** límite anual de 2 días (`422 PERMISO_ANNUAL_LIMIT_EXCEEDED`) y al menos un
   adjunto (`422 PERMISO_EVIDENCE_REQUIRED`).
7. **Dos horas:** límite mensual de 120 minutos (`422 TWO_HOURS_MONTHLY_LIMIT_EXCEEDED`).
8. **Vacación a cuenta:** límite anual de 5 días (`422 A_CUENTA_ANNUAL_LIMIT_EXCEEDED`).
9. **Vacaciones:** reconstruye el saldo con `asOfDate = hoy local`; si
   `disponible < días` → `422 INSUFFICIENT_VACATION_BALANCE`. Crea la reserva `ACTIVA`, inserta
   `RESERVA` con `-days` (clave `vacation_request:<id>:RESERVA`) y, si es a cuenta, crea la
   obligación de reprogramación `PENDIENTE`.
10. Asigna el **correlativo anual** `NNNN/AAAA` incrementando la secuencia de la gestión
    (`vacation_request_correlative_sequences`, bloqueo de fila dentro de la misma transacción,
    seguro ante concurrencia) y, si `qr_code_enabled` está activo, genera un **token de QR**
    opaco aleatorio (48 caracteres hexadecimales) que guarda en `vacation_request_qr_codes`
    con política `TOKEN_ONLY`. Luego actualiza la solicitud a `ELABORADO` con `submitted_at`,
    `correlativo_anual`, `rule_snapshot` y los campos resueltos; audita
    `vacation_request.submit` (incluye `correlativo`) en la misma transacción.
    **Los borradores nunca reciben correlativo ni QR.**

**Permiso y dos horas no crean reserva ni movimientos de saldo.**

**Nota:** AGENTS §13 exige no exponer CI ni datos personales en claro dentro del QR; por eso el
QR solo codifica el enlace de verificación con token (`TOKEN_ONLY`) y los datos completos se
muestran en la página pública §3.11 (pendiente institucional #9).

### 3.8 Aprobación y rechazo del jefe (`approve` / `reject`)

- `approve`: `ELABORADO → APROBADO`; para vacaciones conserva la reserva `ACTIVA`. Registra
  `supervisorDecisionAt/By/Reason`. Repetir con la solicitud ya `APROBADO` devuelve `200` sin
  cambios; otro estado → `409 INVALID_STATE_TRANSITION`. Audita `vacation_request.approve`.
- `reject`: `ELABORADO → RECHAZADO`; para vacaciones libera la reserva **una sola vez**
  (`ACTIVA → LIBERADA` + `LIBERACION_RESERVA` con `+days`) y anula la obligación `PENDIENTE`. Para
  permiso/dos horas no hay reserva ni movimientos. No consume saldo. Repetir con estado
  `RECHAZADO` devuelve `200`; otro estado → `409 INVALID_STATE_TRANSITION`. Audita
  `vacation_request.reject`.

### 3.9 Consolidación (`consolidate`) — `APROBADO → CONSOLIDADO`

Transacción con bloqueo de solicitud; para vacaciones bloquea saldo y reserva (`FOR UPDATE`):

- Vacaciones: reserva `ACTIVA → CONSUMIDA` e inserción de `LIBERACION_RESERVA` (`+days`) y
  `CONSOLIDACION` (`-days`) con claves determinísticas. Efecto neto: de reservado a consumido sin
  doble descuento. La obligación de reprogramación permanece `PENDIENTE`.
- Permiso/dos horas: consolida directamente, sin reserva ni movimientos de saldo.
- Repetir con estado `CONSOLIDADO` devuelve `200` sin nuevos movimientos; otro estado → `409
  INVALID_STATE_TRANSITION`. Audita `vacation_request.consolidate`.

### 3.10 Rechazo de RR. HH. (`reject-rrhh`) — `APROBADO → RECHAZADO_RRHH`

- Exige `reason` no vacío (máx. 500; `400 VALIDATION_ERROR` si falta).
- Para vacaciones libera la reserva una sola vez y registra `LIBERACION_RESERVA` con `+days`;
  anula la obligación `PENDIENTE`. Para permiso/dos horas no hay movimientos de saldo.
- Guarda `rrhhDecisionAt/By/Reason`. Repetir con estado `RECHAZADO_RRHH` (con motivo válido)
  devuelve `200`; otro estado → `409 INVALID_STATE_TRANSITION`. Audita
  `vacation_request.reject_rrhh`.

### 3.11 Verificación pública de QR (`GET /verify/:token`)

- **Sin autenticación** (se declara antes del middleware de sesión): cualquier persona con el
  código escaneado puede verificar la boleta.
- El token es opaco y aleatorio (48 caracteres hexadecimales, generado con `crypto.randomBytes`);
  longitud fuera de 16–128 o token desconocido → `404 VERIFICATION_NOT_FOUND`.
- Respuesta `200 VacationRequestVerification` con divulgación mínima: `correlativoAnual`,
  `vacationType`, `year`, `status`, `employeeName`, `departmentName`, fechas/cantidad,
  `submittedAt` (envío al superior inmediato) y las decisiones de jefe inmediato y RR. HH.
  (fecha, responsable y motivo). **No expone CI, identificadores internos ni datos de más.**
- La UI pública es `/verificar/:token` (ruta sin guardia de sesión); el QR de la boleta codifica
  ese enlace con la política `TOKEN_ONLY` (`qr_code_policy`), pendiente institucional #9.

### 3.12 Decisiones del aprobador (`GET /approver-decisions`)

- Requiere `vacation-requests.approve` (`403 FORBIDDEN` sin el permiso).
- Devuelve hasta **10** boletas decididas por el propio usuario
  (`supervisor_decision_by` = usuario autenticado y `supervisor_decision_at` no nulo), ordenadas
  por fecha de decisión descendente; incluye el estado actual y `supervisorDecisionReason`.
- La usa el panel de inicio del aprobador para mostrar su historial de aprobaciones y rechazos.

## 4. Adjuntos digitalizados

### 4.1 Carga

`POST /api/vacation-requests/:id/attachments?filename=respaldo.pdf`

- `Content-Type`: `application/pdf`, `image/png` o `image/jpeg` (otro → `415
  UNSUPPORTED_MEDIA_TYPE`).
- Cuerpo: binario crudo (no `multipart/form-data`), máximo **2 MB** (`413 PAYLOAD_TOO_LARGE` o
  `413 ATTACHMENT_TOO_LARGE`).
- Solo el propietario y solo en `BORRADOR` (`409 REQUEST_NOT_DRAFT`).
- Validaciones: nombre (máx. 180, sin rutas ni caracteres reservados), extensión coincidente con el
  MIME, archivo no vacío, firma binaria (`%PDF-`, PNG o JPEG), tamaño y duplicado por `sha256` en
  la misma solicitud.
- Errores: `INVALID_ATTACHMENT_NAME`, `INVALID_ATTACHMENT_TYPE`, `INVALID_ATTACHMENT_BODY`,
  `EMPTY_ATTACHMENT`, `ATTACHMENT_TOO_LARGE`, `ATTACHMENT_CONTENT_MISMATCH`,
  `DUPLICATE_ATTACHMENT`.
- Audita `vacation_request.attachment.upload` con metadatos (nombre, MIME, tamaño y hash), nunca
  con el contenido.

### 4.2 Descarga

`GET /api/vacation-requests/:id/attachments/:attachmentId`

- Autorización por recurso: propietario siempre; supervisor solo si la solicitud no es
  `BORRADOR`; `ADMIN`/`RRHH` siempre.
- Responde el binario con `Content-Type` original, `Content-Length`,
  `Content-Disposition: attachment` (con nombre UTF-8), `X-Content-Type-Options: nosniff` y
  `Cache-Control: private, no-store`.
- `404 ATTACHMENT_NOT_FOUND` si no existe o no pertenece a la solicitud. Audita
  `vacation_request.attachment.download`.

### 4.3 Eliminación

`DELETE /api/vacation-requests/:id/attachments/:attachmentId`

- Solo el propietario y solo en `BORRADOR`; `404 ATTACHMENT_NOT_FOUND` si no existe. Audita
  `vacation_request.attachment.delete`.

## 5. Flujo de estados y reserva

```text
BORRADOR ──submit──▶ ELABORADO ──approve──▶ APROBADO ──consolidate──▶ CONSOLIDADO
   │                    │                      │
   │                    ├─reject──▶ RECHAZADO  └─reject-rrhh──▶ RECHAZADO_RRHH
   └─ edit/delete       │
                        └─ vacaciones: reserva activa durante ELABORADO y APROBADO
```

| Tipo | Reserva | ¿Consume saldo de vacaciones? | Límite propio |
| --- | --- | --- | --- |
| `PERMISO_CON_GOCE` | No | No | 2 días por gestión |
| `DOS_HORAS_ADMINISTRATIVAS` | No | No | 120 minutos por mes |
| `VACACION_A_CUENTA` | Sí, desde `ELABORADO` | Sí, al consolidar | 5 días por gestión |
| `VACACION_PROGRAMADA` | Sí, desde `ELABORADO` | Sí, al consolidar | Saldo disponible |

**Concurrencia e idempotencia:**

- Bloqueo de fila de la solicitud y advisory lock por `vacation_balance:<employeeId>:<year>`
  serializan envíos, aprobaciones/rechazos y consolidaciones concurrentes del mismo funcionario
  y gestión.
- Índices únicos parciales y claves determinísticas impiden duplicar reservas, liberaciones o
  consolidaciones; si una carrera produjera una violación única no controlada, se traduce a
  `409 ACTIVE_REQUEST_OF_TYPE_EXISTS` o `409 DUPLICATE_VACATION_REQUEST_OPERATION`.
- Las repeticiones de `submit`, `approve`, `reject`, `consolidate` y `reject-rrhh` sobre el
  estado destino devuelven el estado actual sin duplicar movimientos. Cualquier otra transición
  no permitida responde `409 INVALID_STATE_TRANSITION`.
- `409 RESERVATION_NOT_ACTIVE` si la reserva de una vacación existe pero ya no está activa.

## 6. Errores y auditoría

**Errores comunes:** `400 VALIDATION_ERROR`, `401 TOKEN_*`, `403 FORBIDDEN` /
`EMPLOYEE_NOT_LINKED` / `SELF_APPROVAL_NOT_ALLOWED` / `NOT_ACTIVE_SUPERVISOR`, `404
VACATION_REQUEST_NOT_FOUND` / `ATTACHMENT_NOT_FOUND`, `409 REQUEST_NOT_DRAFT` / `YEAR_CLOSED` /
`INVALID_STATE_TRANSITION` / `ACTIVE_REQUEST_OF_TYPE_EXISTS` /
`DUPLICATE_VACATION_REQUEST_OPERATION` / `RESERVATION_NOT_ACTIVE`, `413 PAYLOAD_TOO_LARGE` /
`ATTACHMENT_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`, `422` con los códigos de reglas:
`NO_ACTIVE_SUPERVISOR`, `INSUFFICIENT_VACATION_BALANCE`, `A_CUENTA_ANNUAL_LIMIT_EXCEEDED`,
`PERMISO_ANNUAL_LIMIT_EXCEEDED`, `TWO_HOURS_MONTHLY_LIMIT_EXCEEDED`,
`PERMISO_EVIDENCE_REQUIRED`, `HALF_DAY_PENDING_RRHH`, `INSUFFICIENT_ANTICIPATION`,
`EMERGENCY_JUSTIFICATION_REQUIRED`, `NO_BUSINESS_DAYS`, `INVALID_TWO_HOURS_BLOCK`,
`INVALID_MARK_TIME`, `INVALID_MARK_ORDER`, `UNEXPECTED_SECOND_MARK`, `REQUEST_YEAR_MISMATCH`,
`SCHEDULE_NOT_ASSIGNED`, `INVALID_FIELD_FOR_TYPE`, `SINGLE_DAY_REQUIRES_SAME_DATE`,
`HALF_DAY_REQUIRES_SINGLE_DATE`, `INCOMPLETE_DATE_RANGE`, `INVALID_DATE_RANGE`,
`DATES_REQUIRED_FOR_PORTION`, `INVALID_ATTACHMENT_*`, `EMPTY_ATTACHMENT`,
`ATTACHMENT_CONTENT_MISMATCH`, `DUPLICATE_ATTACHMENT`, y los del calendario
(`CALENDAR_YEAR_NOT_CONFIGURED`, `CALENDAR_YEAR_INACTIVE`, `WEEKEND_NOT_ALLOWED`,
`HOLIDAY_NOT_ALLOWED`, `HOLIDAY_POLICY_UNDEFINED`, `HOLIDAY_IN_RANGE_BLOCKED`).

**Acciones auditadas (en la misma transacción, sin contraseñas, tokens, CI ni contenido de
archivos):** `vacation_request.create`, `vacation_request.update`, `vacation_request.delete`,
`vacation_request.submit`, `vacation_request.approve`, `vacation_request.reject`,
`vacation_request.consolidate`, `vacation_request.reject_rrhh`,
`vacation_request.attachment.upload`, `vacation_request.attachment.download` y
`vacation_request.attachment.delete`.

## 7. Reglas pendientes de RR. HH. y alcance

- **#1 Feriados en rango de vacaciones:** **confirmado (28/12/2026)** como `EXCLUIR` (el feriado no
  descuenta saldo); permiso en feriado bloqueado. `BLOQUEAR` y `NULL` siguen soportados como
  configuración/defensa.
- **#2 Devengamiento:** motor desactivado; no hay generador automático de `DEVENGAMIENTO`.
- **#3 Saldo totalmente reservado:** la vacación a cuenta se rechaza por saldo insuficiente; no se
  implementó una liberación supuesta.
- **#4 Rechazo automático desde `ELABORADO`:** sin tarea ni plazo activo.
- **#5 Suplencias/delegaciones:** solo relación vigente en `employee_supervisors` (datos ficticios).
- **#6 Medio día en docencia:** bloqueado (`HALF_DAY_PENDING_RRHH`).
- **#7 Tolerancia de 5 minutos:** informativa; no se calcula asistencia real.
- **#8 Reprogramaciones:** se registra la obligación de vacación a cuenta; el flujo directo a
  RR. HH. queda para una etapa posterior.
- **#9 QR:** no implementado; se definirá antes de producción.
- **#10 Carga histórica:** se mantiene `TECHNICAL_PROVISIONAL_V1`.
- **#11 y #12:** antigüedad menor a 1 año, tope de acumulación y norma institucional siguen
  abiertos.
- **Etapa 7:** correlativo anual `NNNN/AAAA` y QR oficial; no se asignan en Etapa 5.
