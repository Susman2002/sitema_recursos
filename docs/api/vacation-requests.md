# API — Solicitudes de vacaciones (reserva desde `ELABORADO` y transiciones)

**Base:** `/api/vacation-requests`.
**Autenticación:** Bearer obligatorio.
**Contratos:** `VacationRequest`, `VacationReservation`, `VacationReprogrammingObligation`, `VacationRequestType`, `VacationRequestStatus`, `CreateVacationRequestInput`, `UpdateVacationRequestInput`, `VacationDecisionInput` en `packages/contracts/src/index.ts`.
**Alcance Etapa 4:** modelo mínimo de solicitudes de vacaciones (`VACACION_A_CUENTA` y
`VACACION_PROGRAMADA`) para implementar el motor de saldos y reservas. Las fechas/rangos,
calendario, adjuntos, correlativo y QR se incorporan en etapas posteriores (5 y 7).

## 1. Permisos y alcance

| Permiso | Endpoints | `ADMIN` | `RRHH` | `APROBADOR` | `FUNCIONARIO` |
| --- | --- | --- | --- | --- | --- |
| `vacation-balances.read` | `GET /`, `GET /:id` | ✓ | ✓ | ✓ (alcance) | ✓ (propio) |
| `vacation-requests.write` | `POST /`, `PATCH /:id`, `DELETE /:id`, `POST /:id/submit` | ✓ | ✓ | ✓ (propio) | ✓ (propio) |
| `vacation-requests.approve` | `POST /:id/approve`, `POST /:id/reject` | ✓ (subordinados) | — | ✓ (subordinados) | — |
| `vacation-requests.consolidate` | `POST /:id/consolidate`, `POST /:id/reject-rrhh` | ✓ | ✓ | — | — |

- Crear, editar, eliminar y enviar: **solo sobre solicitudes propias** (`employee_id` del
  funcionario vinculado al usuario autenticado). El cuerpo de creación no puede indicar otro
  `employeeId` (`403 FORBIDDEN`).
- Aprobar o rechazar: solo un aprobador que sea **superior inmediato vigente** del funcionario
  solicitante (`isActiveSupervisorOf`), nunca la propia solicitud. Sin vínculo laboral →
  `403 EMPLOYEE_NOT_LINKED`; autoaprobación → `403 SELF_APPROVAL_NOT_ALLOWED`; sin relación
  vigente → `403 NOT_ACTIVE_SUPERVISOR`.
- Consolidar o rechazar desde RR. HH.: requiere `vacation-requests.consolidate`.
- Listado y detalle: `ADMIN`/`RRHH` ven todo (incluidos borradores); un usuario sin alcance
  global ve lo propio y, si tiene `vacation-requests.approve`, solo solicitudes **no borrador**
  de sus subordinados vigentes. Un borrador ajeno no es visible (`403` en detalle; excluido en
  listado).

## 2. Datos y validaciones

**Creación (`CreateVacationRequestInput`):**

```json
{
  "vacationType": "VACACION_A_CUENTA",
  "year": 2027,
  "days": "2",
  "justification": "Trámite personal con vacación a cuenta"
}
```

- `vacationType`: `VACACION_A_CUENTA` o `VACACION_PROGRAMADA`.
- `year`: entero 2000–2200; la gestión debe estar abierta (`409 YEAR_CLOSED`).
- `days`: decimal positivo, máximo 6 decimales, magnitud máxima `9999999999.999999`.
- `justification`: 3–1000 caracteres.
- `employeeId`: opcional; si se envía debe coincidir con el funcionario propio.

**Edición (`UpdateVacationRequestInput`):** `vacationType`, `year`, `days` y `justification`
opcionales; se permiten solo en estado `BORRADOR` (`409 REQUEST_NOT_DRAFT`) y con la gestión
resultante abierta (`409 YEAR_CLOSED`). No se puede cambiar el funcionario.

**Decisión:** `VacationDecisionInput = { reason?: string | null }`. `reason` es opcional en
aprobación y rechazo del jefe (máx. 500 caracteres), y **obligatorio** en el rechazo de RR. HH.
(`400 VALIDATION_ERROR` si falta).

Los campos de auditoría de estado (`submittedAt`, `supervisorDecision*`, `rrhhDecision*`) se
exponen en la respuesta; `reservation` y `reprogrammingObligation` son `null` cuando no
existen.

## 3. Endpoints

| Método | Ruta | Permiso | Respuesta |
| --- | --- | --- | --- |
| `GET` | `/api/vacation-requests` | `vacation-balances.read` | `200 VacationRequest[]` |
| `GET` | `/api/vacation-requests/:id` | `vacation-balances.read` | `200 VacationRequest` |
| `POST` | `/api/vacation-requests` | `vacation-requests.write` | `201 VacationRequest` (`BORRADOR`) |
| `PATCH` | `/api/vacation-requests/:id` | `vacation-requests.write` | `200 VacationRequest` |
| `DELETE` | `/api/vacation-requests/:id` | `vacation-requests.write` | `204` |
| `POST` | `/api/vacation-requests/:id/submit` | `vacation-requests.write` | `200 VacationRequest` (`ELABORADO`) |
| `POST` | `/api/vacation-requests/:id/approve` | `vacation-requests.approve` | `200 VacationRequest` (`APROBADO`) |
| `POST` | `/api/vacation-requests/:id/reject` | `vacation-requests.approve` | `200 VacationRequest` (`RECHAZADO`) |
| `POST` | `/api/vacation-requests/:id/consolidate` | `vacation-requests.consolidate` | `200 VacationRequest` (`CONSOLIDADO`) |
| `POST` | `/api/vacation-requests/:id/reject-rrhh` | `vacation-requests.consolidate` | `200 VacationRequest` (`RECHAZADO_RRHH`) |

### 3.1 Listado y detalle

- `GET /api/vacation-requests` admite filtros opcionales `employeeId`, `year`, `status`,
  `vacationType`; ordena por `createdAt` y `id` descendentes. Enviar un `employeeId` fuera del
  alcance responde `403`.
- `GET /api/vacation-requests/:id` responde `404 VACATION_REQUEST_NOT_FOUND` si no existe o
  `403 FORBIDDEN` si está fuera del alcance.

### 3.2 Borrador (`POST`, `PATCH`, `DELETE`)

- `POST` crea en `BORRADOR`; no reserva saldo, no genera movimientos, no asigna número oficial
  ni QR. Audita `vacation_request.create`.
- `PATCH` edita solo borradores propios y audita `vacation_request.update` (campos cambiados).
- `DELETE` elimina solo borradores propios y audita `vacation_request.delete`; un estado
  distinto responde `409 REQUEST_NOT_DRAFT`.

### 3.3 Envío (`POST /:id/submit`) — `BORRADOR → ELABORADO`

Se ejecuta en una transacción PostgreSQL con bloqueo de la fila de la solicitud
(`SELECT ... FOR UPDATE`), advisory lock por funcionario/gestión y verificación de gestión
abierta. En orden:

1. Si la solicitud ya está `ELABORADO`, devuelve `200` con el estado actual sin duplicar
   movimientos (idempotencia). Otro estado distinto de `BORRADOR` → `409
   INVALID_STATE_TRANSITION`.
2. Gestión cerrada → `409 YEAR_CLOSED`.
3. Duplicado de tipo activo: si existe otra solicitud del mismo `vacationType` en `ELABORADO`
   o `APROBADO` para el funcionario → `409 ACTIVE_REQUEST_OF_TYPE_EXISTS` (el índice único
   parcial `vacation_requests_active_type_unique` cubre carreras). El bloqueo por tipo es
   independiente del saldo.
4. Límite anual de vacación a cuenta: si `vacationType = VACACION_A_CUENTA`, la suma de días de
   solicitudes `VACACION_A_CUENTA` en `ELABORADO`, `APROBADO` o `CONSOLIDADO` más los días
   solicitados no puede superar **5 días por gestión** → `422 A_CUENTA_ANNUAL_LIMIT_EXCEEDED`
   (el mensaje informa usados y solicitados).
5. Saldo disponible: reconstruye el saldo con `asOfDate = hoy local`; si
   `disponible < días solicitados` → `422 INSUFFICIENT_VACATION_BALANCE`. El mensaje informa
   total reconocido, reservado, consumido, disponible y solicitado. Nunca permite saldo
   negativo. La disponibilidad descuenta todas las reservas activas (de cualquier tipo).
6. Crea `vacation_reservations` en `ACTIVA` por los días solicitados, inserta el movimiento
   `RESERVA` con `-days` (`referenceType = VACATION_REQUEST`, `referenceId = id`, clave
   `vacation_request:<id>:RESERVA`), actualiza la solicitud a `ELABORADO` con `submitted_at` y,
   si es `VACACION_A_CUENTA`, crea `vacation_reprogramming_obligations` en `PENDIENTE` con los
   mismos días.
7. Audita `vacation_request.submit` en la misma transacción.

**Nota de alcance:** AGENTS §9 asigna correlativo y QR al pasar a `ELABORADO`; en el plan esos
requisitos corresponden a la Etapa 7 y no se implementaron en Etapa 4. Tampoco hay aún fechas,
anticipación de 24 h ni validación de calendario/feriados (Etapa 5).

### 3.4 Aprobación y rechazo del jefe (`approve` / `reject`)

- `approve`: `ELABORADO → APROBADO`; conserva la reserva `ACTIVA`. Registra
  `supervisorDecisionAt/By/Reason`. Repetir con la solicitud ya `APROBADO` devuelve `200` sin
  cambios; otro estado → `409 INVALID_STATE_TRANSITION`. Audita `vacation_request.approve`.
- `reject`: `ELABORADO → RECHAZADO`; libera la reserva **una sola vez**
  (`ACTIVA → LIBERADA`, con `released_at/by/reason`) e inserta `LIBERACION_RESERVA` con
  `+days` y clave `vacation_request:<id>:LIBERACION_RESERVA`; si es vacación a cuenta, la
  obligación `PENDIENTE` pasa a `ANULADA`. No consume saldo. Repetir con estado `RECHAZADO`
  devuelve `200` sin nuevos movimientos; otro estado → `409 INVALID_STATE_TRANSITION`. Audita
  `vacation_request.reject`.

### 3.5 Consolidación (`consolidate`) — `APROBADO → CONSOLIDADO`

Transacción con bloqueo de solicitud, saldo y reserva (`FOR UPDATE`):

- Reserva `ACTIVA → CONSUMIDA` (`consumed_at/by`).
- Inserta en el libro, con claves determinísticas:
  - `LIBERACION_RESERVA` con `+days` (`vacation_request:<id>:LIBERACION_RESERVA`);
  - `CONSOLIDACION` con `-days` (`vacation_request:<id>:CONSOLIDACION`).
- Efecto neto: la reserva deja de estar reservada y pasa a consumo definitivo **sin doble
  descuento** (`reservado -days`, `consumido +days`, `disponible` no cambia).
- La obligación de reprogramación, si existe, permanece `PENDIENTE`.
- Repetir con estado `CONSOLIDADO` devuelve `200` sin nuevos movimientos; otro estado → `409
  INVALID_STATE_TRANSITION`. Audita `vacation_request.consolidate`.

### 3.6 Rechazo de RR. HH. (`reject-rrhh`) — `APROBADO → RECHAZADO_RRHH`

- Exige `reason` no vacío (máx. 500; `400 VALIDATION_ERROR` si falta).
- Libera la reserva una sola vez y registra `LIBERACION_RESERVA` con `+days` y clave
  `vacation_request:<id>:LIBERACION_RESERVA`; no consume saldo.
- Anula la obligación de reprogramación `PENDIENTE`; guarda `rrhhDecisionAt/By/Reason`.
- Repetir con estado `RECHAZADO_RRHH` (enviando un motivo válido) devuelve `200` sin nuevos
  movimientos; otro estado → `409 INVALID_STATE_TRANSITION`. Audita
  `vacation_request.reject_rrhh`.

## 4. Flujo de estados y reserva

```text
BORRADOR ──submit──▶ ELABORADO ──approve──▶ APROBADO ──consolidate──▶ CONSOLIDADO
   │                    │                      │
   │                    ├─reject──▶ RECHAZADO  └─reject-rrhh──▶ RECHAZADO_RRHH
   └─ edit/delete       │
                        └─ reserva activa durante ELABORADO y APROBADO
```

| Estado | Reserva | Movimientos de la solicitud | ¿Consume saldo? |
| --- | --- | --- | --- |
| `BORRADOR` | No existe | Ninguno | No |
| `ELABORADO` | `ACTIVA` | `RESERVA` (`-days`) | Reservado |
| `APROBADO` | `ACTIVA` | `RESERVA` | Reservado |
| `RECHAZADO` | `LIBERADA` | `RESERVA`, `LIBERACION_RESERVA` | No |
| `RECHAZADO_RRHH` | `LIBERADA` | `RESERVA`, `LIBERACION_RESERVA` | No |
| `CONSOLIDADO` | `CONSUMIDA` | `RESERVA`, `LIBERACION_RESERVA`, `CONSOLIDACION` (`-days`) | Sí (consumo definitivo) |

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
- `409 RESERVATION_NOT_ACTIVE` si la reserva existe pero ya no está activa; una solicitud sin
  reserva asociada indica inconsistencia interna.

## 5. Errores y auditoría

**Errores comunes:** `400 VALIDATION_ERROR`, `401 TOKEN_*`, `403 FORBIDDEN` /
`EMPLOYEE_NOT_LINKED` / `SELF_APPROVAL_NOT_ALLOWED` / `NOT_ACTIVE_SUPERVISOR`, `404
VACATION_REQUEST_NOT_FOUND`, `409 REQUEST_NOT_DRAFT` / `YEAR_CLOSED` /
`INVALID_STATE_TRANSITION` / `ACTIVE_REQUEST_OF_TYPE_EXISTS` /
`DUPLICATE_VACATION_REQUEST_OPERATION` / `RESERVATION_NOT_ACTIVE`, `422
INSUFFICIENT_VACATION_BALANCE` / `A_CUENTA_ANNUAL_LIMIT_EXCEEDED`.

**Acciones auditadas (en la misma transacción, sin contraseñas, tokens ni CI):**
`vacation_request.create`, `vacation_request.update`, `vacation_request.delete`,
`vacation_request.submit`, `vacation_request.approve`, `vacation_request.reject`,
`vacation_request.consolidate`, `vacation_request.reject_rrhh`.

## 6. Reglas pendientes de RR. HH.

- **#3 Saldo totalmente reservado por una vacación programada:** el envío de una vacación a
  cuenta se rechaza por saldo insuficiente; RR. HH. debe definir cómo se libera saldo.
- **#4 Rechazo automático desde `ELABORADO`:** no hay tarea automática ni estado adicional;
  solo existen las transiciones manuales descritas.
- **#5 Suplencias/delegaciones:** la aprobación exige relación vigente en
  `employee_supervisors` (datos ficticios de desarrollo).
- **#8 Reprogramaciones:** solo se registra la obligación de reprogramación asociada a la
  vacación a cuenta; el flujo de solicitud/aprobación por RR. HH. (AGENTS §12) queda para una
  etapa posterior.
- **#1 y Etapa 5:** las solicitudes no tienen fechas/rango todavía; la anticipación de 24 h,
  calendario y feriados se validarán al incorporarlos.
