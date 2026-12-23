# API — Auditoría (Etapas 3–5)

**Base:** `/api/audit-logs`
**Autenticación:** Bearer obligatorio.
**Autorización:** `audit.read`. En el catálogo base solo `ADMIN` posee este permiso (`RRHH` no lee auditoría).
**Contrato:** `AuditLogEntry`, `AuditOutcome` en `packages/contracts/src/index.ts`.

## 1. `GET /api/audit-logs`

**Query params:**

| Parámetro | Tipo | Valor por defecto | Límites |
| --- | --- | --- | --- |
| `limit` | entero | 100 | 1–200 |

**Respuesta 200 (`AuditLogEntry[]`)**, ordenado por `createdAt` y `id` descendentes:

```json
[
  {
    "id": 101,
    "actorUserId": "uuid-o-null",
    "action": "employee.update",
    "entityType": "employee",
    "entityId": "uuid",
    "outcome": "SUCCESS",
    "detail": { "fields": ["position"] },
    "createdAt": "2026-12-22T04:35:00.000Z"
  }
]
```

**Errores:** `400 VALIDATION_ERROR` (limit inválido), `401 TOKEN_*`, `403 FORBIDDEN`.

## 2. Acciones registradas

| Acción | Entidad | Cuándo |
| --- | --- | --- |
| `auth.login` | `user` | Éxito, credenciales inválidas, usuario inactivo o bloqueo por intentos |
| `auth.refresh` | `user` | Reutilización de refresh token (`DENIED`) |
| `auth.logout` | `user` | Logout con token activo |
| `auth.change_password` | `user` | Éxito o contraseña actual incorrecta |
| `user.create`, `user.update` | `user` | Alta y modificación de usuarios/roles/estado |
| `department.create`, `department.update` | `department` | Alta y modificación de unidades |
| `employee.create`, `employee.update` | `employee` | Alta y modificación de funcionarios |
| `employee.supervisor.assign`, `employee.supervisor.update` | `employee` | Asignación y cierre/ajuste de vigencia de superior |
| `schedule.create`, `schedule.update`, `schedule.delete` | `work_schedule` | Alta, cambio de configuración/estado y baja de tipos de horario |
| `employee.schedule.assign`, `employee.schedule.update` | `employee_schedule_assignment` | Asignación y cierre/ajuste de vigencia de horario individual |
| `cas.create` | `cas_record` | Registro CAS de antigüedad reconocida con evidencia (actualiza antigüedad e historial laboral) |
| `vacation_entitlement.create` | `vacation_entitlement_version` | Nueva versión de escala de derechos anuales (`PENDING_RRHH`) |
| `vacation_accrual.create` | `vacation_accrual_version` | Nueva versión de tasas diarias propuestas (`PENDING_RRHH`) |
| `calendar.year.create`, `calendar.year.update` | `work_calendar` | Gestión/año laboral |
| `holiday.create`, `holiday.update`, `holiday.delete` | `holiday` | Feriado individual |
| `holiday.import` | `work_calendar` | Importación/reemplazo de feriados de una gestión con referencia de fuente |
| `calendar.settings.update` | `system_parameter` | Política de feriado en rangos de vacaciones (`EXCLUIR`/`BLOQUEAR`/`null`) |
| `initial_balance.commit` | `initial_balance_import` | Confirmación atómica de importación de saldos iniciales (año, formato, filas, totales, `hasAuthorization`, `sourceReference`) |
| `vacation_balance.adjustment.create` | `vacation_balance_adjustment` | Ajuste auditado de saldo (funcionario, gestión, días, fecha efectiva; motivo y referencia en el registro del ajuste) |
| `vacation_request.create` | `vacation_request` | Alta de boleta en borrador (funcionario, gestión, tipo, fechas, días o minutos) |
| `vacation_request.update` | `vacation_request` | Edición de borrador (campos modificados) |
| `vacation_request.delete` | `vacation_request` | Eliminación de borrador |
| `vacation_request.submit` | `vacation_request` | Envío a `ELABORADO` (tipo, fechas, días, minutos, modalidad y `reservationId` solo para vacaciones) |
| `vacation_request.approve` | `vacation_request` | Aprobación del inmediato superior |
| `vacation_request.reject` | `vacation_request` | Rechazo del inmediato superior (libera reserva solo en vacaciones) |
| `vacation_request.consolidate` | `vacation_request` | Consolidación RR. HH. (consumo definitivo solo en vacaciones) |
| `vacation_request.reject_rrhh` | `vacation_request` | Rechazo RR. HH. con motivo obligatorio (libera reserva solo en vacaciones) |
| `vacation_request.attachment.upload` | `vacation_request` | Carga de documento de respaldo (nombre, MIME, tamaño y `sha256`; nunca el contenido) |
| `vacation_request.attachment.download` | `vacation_request` | Descarga autorizada de un adjunto (metadatos; nunca el contenido) |
| `vacation_request.attachment.delete` | `vacation_request` | Eliminación de un adjunto de un borrador |
| `vacation_year.close` | `vacation_year_closure` | Cierre anual y arrastre entre gestiones (`fromYear`, `toYear`, `employeeCount`, `totalCarriedDays`) |

- `detail` contiene solo metadatos (campos modificados, roles, motivo, banderas como `sessionsRevoked`). **Nunca** incluye contraseñas, hashes, tokens, secretos ni identificadores sensibles completos.
- Las acciones de negocio registran la auditoría dentro de la misma transacción que el cambio; si la transacción falla, no queda registro de éxito.
- Si el registro de auditoría fallara fuera de transacción, se registra el error técnico en consola sin datos sensibles.
