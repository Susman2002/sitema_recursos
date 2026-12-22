# API — Auditoría (Etapa 2)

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

- `detail` contiene solo metadatos (campos modificados, roles, motivo, banderas como `sessionsRevoked`). **Nunca** incluye contraseñas, hashes, tokens, secretos ni identificadores sensibles completos.
- Las acciones de negocio registran la auditoría dentro de la misma transacción que el cambio; si la transacción falla, no queda registro de éxito.
- Si el registro de auditoría fallara fuera de transacción, se registra el error técnico en consola sin datos sensibles.
