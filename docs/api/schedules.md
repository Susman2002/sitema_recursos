# API — Horarios y asignaciones (Etapa 3, Fase 3.1)

**Bases:** `/api/schedules` (catálogo de tipos de horario) y `/api/employees/:id/schedules` (asignaciones individuales con vigencia e historial).
**Autenticación:** Bearer obligatorio.
**Autorización:** `schedules.read` para lectura (`ADMIN` y `RRHH`); `schedules.write` para alta/modificación/baja y asignaciones (`ADMIN` y `RRHH`).
**Contratos:** `WorkSchedule`, `ScheduleSegment`, `CreateScheduleRequest`, `UpdateScheduleRequest`, `EmployeeScheduleAssignment`, `CreateScheduleAssignmentRequest`, `UpdateScheduleAssignmentRequest` en `packages/contracts/src/index.ts`.

El sistema **no controla asistencia real** (llegadas, salidas, refrigerios ni marcaciones). Solo administra la configuración del horario y los minutos de referencia.

## 1. Cálculo derivado del horario

- `workMinutes` = suma de la duración de los segmentos `JORNADA` (sin contar `CLASES` ni `DESCANSO`).
- `halfDayMinutes`:
  - `CONTINUO`, `DISCONTINUO` y `LACTANCIA`: `workMinutes / 2` (4 h para 8 h; 3,5 h para lactancia de 7 h).
  - `ESTUDIANTIL_DOCENCIA`: `null`; `halfDayEnabled = false` y `halfDayReason` indica el pendiente #6 de RR. HH.
- `durationMinutes` de cada segmento se calcula como `endTime - startTime`.

## 2. Catálogo `/api/schedules`

| Método | Ruta | Permiso | Respuesta |
| --- | --- | --- | --- |
| `GET` | `/api/schedules` | `schedules.read` | `200 WorkSchedule[]` ordenado por `code` |
| `GET` | `/api/schedules/:id` | `schedules.read` | `200 WorkSchedule` |
| `POST` | `/api/schedules` | `schedules.write` | `201 WorkSchedule` |
| `PATCH` | `/api/schedules/:id` | `schedules.write` | `200 WorkSchedule` |
| `DELETE` | `/api/schedules/:id` | `schedules.write` | `204` sin cuerpo |

### `POST /api/schedules`

Body (`CreateScheduleRequest`):

```json
{
  "code": "DOC-MANANA",
  "name": "Docencia mañana",
  "scheduleType": "ESTUDIANTIL_DOCENCIA",
  "description": "Franja de clases y jornada de trabajo",
  "classMinutes": 120,
  "replacementMinutes": 60,
  "markToleranceMinutes": 5,
  "active": true,
  "segments": [
    { "segmentType": "CLASES", "label": "Clases", "startTime": "08:30", "endTime": "10:30" },
    { "segmentType": "JORNADA", "label": "Trabajo mañana", "startTime": "10:30", "endTime": "12:30" },
    { "segmentType": "JORNADA", "label": "Trabajo tarde", "startTime": "14:30", "endTime": "19:30" }
  ]
}
```

Reglas de validación:

- `code`: solo mayúsculas, números, `_` o `-`, máximo 30; se normaliza a mayúsculas; único (`409 SCHEDULE_CODE_EXISTS`).
- `segments`: 1 a 12 segmentos; `startTime`/`endTime` en `HH:MM`; `endTime > startTime`; no se permiten superposiciones (`400 SCHEDULE_SEGMENT_OVERLAP`). Se guardan ordenados por hora de inicio.
- `CONTINUO`: exactamente un segmento `JORNADA` que suma 480 minutos (8 h; el refrigerio de 60 min está incluido en el intervalo). `breakMinutes`, `classMinutes` y `replacementMinutes` quedan `null`.
- `DISCONTINUO`: al menos dos segmentos `JORNADA` que suman 480 minutos, con segmentos `DESCANSO` opcionales; el hueco entre jornadas consecutivas debe ser al menos `breakMinutes` (por defecto 120 min) (`400 SCHEDULE_BREAK_TOO_SHORT`).
- `LACTANCIA`: solo segmentos `JORNADA` que suman 420 minutos (7 h efectivas).
- `markToleranceMinutes` (tolerancia de marcado en minutos): aplica a **todos** los tipos de horario; entero entre 0 y 120; si se omite o es `null` toma 5. El valor lo define el administrador y no implica aplicación automática sobre marcaciones (regla exacta pendiente #7).
- `ESTUDIANTIL_DOCENCIA`: al menos un segmento `CLASES` y uno `JORNADA`; `classMinutes` (si se envía) debe coincidir con la suma de los segmentos `CLASES` (`400 SCHEDULE_CLASS_MINUTES_MISMATCH`); `replacementMinutes` por defecto 60. El medio día queda bloqueado (`halfDayEnabled = false`) hasta que RR. HH. defina el cálculo (pendiente #6).
- Errores de estructura/duración: `400 SCHEDULE_INVALID_STRUCTURE`, `400 SCHEDULE_INVALID_DURATION`.

### `PATCH /api/schedules/:id`

Acepta `UpdateScheduleRequest` (no permite cambiar `code`). Debe indicar al menos un campo.

- `name`, `description` y `active` pueden modificarse aunque el horario esté asignado.
- Cualquier cambio estructural (`scheduleType`, `breakMinutes`, `classMinutes`, `replacementMinutes`, `markToleranceMinutes` o `segments`) se rechaza con `409 SCHEDULE_IN_USE` si existen asignaciones registradas.
- Si se envía `segments` o cambia el tipo, se revalida la configuración completa; en docencia, si no se envía `classMinutes`, se recalcula desde los segmentos `CLASES`.

### `DELETE /api/schedules/:id`

Elimina físicamente un horario **solo si no tiene asignaciones**; si las tiene responde `409 SCHEDULE_IN_USE` (para retirarlo del uso, desactivarlo con `PATCH active=false`). El borrado elimina en cascada sus segmentos.

## 3. Asignaciones individuales `/api/employees/:id/schedules`

| Método | Ruta | Permiso | Respuesta |
| --- | --- | --- | --- |
| `GET` | `/api/employees/:id/schedules` | `schedules.read` | `200 EmployeeScheduleAssignment[]` ordenado por `validFrom` descendente |
| `POST` | `/api/employees/:id/schedules` | `schedules.write` | `201 EmployeeScheduleAssignment` |
| `PATCH` | `/api/employees/:id/schedules/:assignmentId` | `schedules.write` | `200 EmployeeScheduleAssignment` |

- `POST`: body `{ "scheduleId": "uuid", "validFrom": "2026-01-01", "validTo": null, "notes": "...", "replaceOverlapping": false }`.
  - Funcionario existente (`404 EMPLOYEE_NOT_FOUND`), horario existente (`400 SCHEDULE_NOT_FOUND`) y activo (`400 SCHEDULE_INACTIVE`).
  - `validTo` debe ser `null` o mayor/igual a `validFrom`.
  - `replaceOverlapping` es booleano opcional (`false` por defecto). La comprobación de superposición se realiza con bloqueo `FOR UPDATE` del funcionario dentro de la transacción.
  - Con `replaceOverlapping = false`, cualquier superposición con una asignación existente del mismo funcionario responde `409 SCHEDULE_ASSIGNMENT_OVERLAP`.
  - Con `replaceOverlapping = true` (cambio de horario autorizado para `ADMIN`/`RRHH`):
    - Las asignaciones superpuestas que inician antes de `validFrom` se cierran con `valid_to = validFrom - 1` en la misma transacción y se audita `employee.schedule.update` por cada cierre.
    - Si existe una asignación superpuesta que inicia el mismo día (`valid_from = validFrom`), se reemplaza en sitio (conserva su `id` y actualiza `schedule_id`, `valid_to` y `notes`) para respetar la unicidad por `(employee_id, valid_from)`.
    - Si existe una asignación superpuesta que inicia después de `validFrom`, se rechaza con `409 SCHEDULE_ASSIGNMENT_OVERLAP` (no se altera historial futuro).
    - El alta/reemplazo se audita con `employee.schedule.assign` e incluye `replaceOverlapping` en el detalle.
- `PATCH`: body `{ "validTo": "2026-06-30", "notes": "..." }` (al menos un campo). Permite cerrar o ajustar la vigencia (`null` la deja abierta), validando que no se superponga con otra asignación. No sobrescribe el historial de asignaciones previas.
- Las asignaciones son historial administrativo; no generan marcaciones ni asistencia.

## 4. Auditoría y errores

- Acciones auditadas: `schedule.create`, `schedule.update`, `schedule.delete`, `employee.schedule.assign`, `employee.schedule.update` (con campos modificados; incluye cierres por reemplazo de horario; sin datos personales innecesarios).
- Errores comunes: `400 VALIDATION_ERROR`, `401 TOKEN_*`, `403 FORBIDDEN`, `404 SCHEDULE_NOT_FOUND` / `EMPLOYEE_NOT_FOUND` / `SCHEDULE_ASSIGNMENT_NOT_FOUND`, `409 SCHEDULE_CODE_EXISTS` / `SCHEDULE_IN_USE` / `SCHEDULE_ASSIGNMENT_OVERLAP`.
