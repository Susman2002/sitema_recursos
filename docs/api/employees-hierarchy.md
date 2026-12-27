# API — Funcionarios, historial y jerarquía (Etapa 2)

**Base:** `/api/employees`
**Autenticación:** Bearer obligatorio en todos los endpoints.
**Contratos:** `Employee`, `EmploymentRecord`, `SupervisorAssignment`, `CreateEmployeeRequest`, `UpdateEmployeeRequest`, `CreateSupervisorAssignmentRequest`, `UpdateSupervisorAssignmentRequest` en `packages/contracts/src/index.ts`.

## 1. Autorización y alcance de lectura

| Endpoint | Permiso / regla |
| --- | --- |
| `GET /api/employees` | `employees.read` (`ADMIN`, `RRHH`) |
| `GET /api/employees/me` | Cualquier usuario autenticado con funcionario vinculado a su `user_id` |
| `GET /api/employees/mine/subordinates` | `employees.read.scope` (`APROBADOR`) o `employees.read` |
| `GET /api/employees/:id`, `/:id/history`, `/:id/supervisors` | `employees.read`, o el propio funcionario (`employee.userId === auth.id`), o `employees.read.scope` con subordinación vigente hoy |
| `POST /api/employees`, `PATCH /api/employees/:id` | `employees.write` (`ADMIN`, `RRHH`) |
| `POST /api/employees/:id/supervisors`, `PATCH /api/employees/:id/supervisors/:assignmentId` | `hierarchy.write` (`ADMIN`, `RRHH`) |

- Una subordinación está vigente si `valid_from <= CURRENT_DATE` y (`valid_to IS NULL` o `valid_to >= CURRENT_DATE`).
- Un `APROBADOR` sin vínculo laboral (`employeeId` nulo) recibe `[]` en `/mine/subordinates`.
- Un `FUNCIONARIO` sin permisos administrativos obtiene `403 FORBIDDEN` en listados y en fichas ajenas; puede leer su propia ficha (`/me`, `/:id` propio, historial y superiores propios).
- `GET /:id` de un funcionario inexistente devuelve `404 EMPLOYEE_NOT_FOUND` antes de evaluar alcance (no revela datos).

## 2. `GET /api/employees`

**Respuesta 200 (`Employee[]`)**, ordenado por apellido y nombre. Cada elemento incluye `currentSupervisor` (asignación vigente hoy) o `null`.

```json
[
  {
    "id": "uuid",
    "userId": "uuid",
    "institutionalId": "FUN-0001",
    "firstName": "María José",
    "lastName": "Flores Gutiérrez",
    "email": "funcionario@agemed.test",
    "phone": "70000001",
    "departmentId": "uuid",
    "departmentName": "Recursos Humanos",
    "position": "Analista de RR. HH.",
    "hireDate": "2021-03-01",
    "recognizedSeniorityDate": "2021-03-01",
    "employmentStatus": "ACTIVO",
    "currentSupervisor": {
      "id": "uuid",
      "employeeId": "uuid",
      "supervisorId": "uuid",
      "supervisorName": "Carla Patricia Vargas Soliz",
      "validFrom": "2025-01-02",
      "validTo": null,
      "notes": null,
      "createdAt": "2026-12-22T04:00:00.000Z"
    },
    "createdAt": "2026-12-22T04:00:00.000Z",
    "updatedAt": "2026-12-22T04:00:00.000Z"
  }
]
```

## 3. `GET /api/employees/me`

**Respuesta 200 (`Employee`)** del funcionario vinculado al usuario autenticado.
**Errores:** `404 EMPLOYEE_NOT_LINKED` si el usuario no tiene funcionario vinculado.

## 4. `GET /api/employees/mine/subordinates`

**Respuesta 200 (`Employee[]`)**: funcionarios con asignación de superior vigente hoy cuyo `supervisor_id` es el funcionario del usuario autenticado.
**Errores:** `403 FORBIDDEN` si el usuario no tiene `employees.read.scope` ni `employees.read`.

## 5. `GET /api/employees/:id`, `/:id/history`, `/:id/supervisors`

- `GET /:id` → `200 Employee`.
- `GET /:id/history` → `200 EmploymentRecord[]` ordenado por `effectiveDate` y `createdAt` descendentes. Cada registro guarda fecha efectiva, estado, unidad, cargo y antigüedad reconocida al momento; el historial no se sobrescribe.
- `GET /:id/supervisors` → `200 SupervisorAssignment[]` ordenado por `validFrom` y `createdAt` descendentes.

**Errores:** `400 VALIDATION_ERROR`, `401 TOKEN_*`, `403 FORBIDDEN`, `404 EMPLOYEE_NOT_FOUND`.

## 6. `POST /api/employees`

**Cuerpo (`CreateEmployeeRequest`):**

```json
{
  "institutionalId": "FUN-0006",
  "firstName": "Nuevo",
  "lastName": "Funcionario",
  "email": "nuevo.funcionario@agemed.test",
  "phone": "70000006",
  "departmentId": "uuid",
  "position": "Técnico",
  "recognizedSeniorityDate": "2026-01-15",
  "employmentStatus": "ACTIVO",
  "userId": null,
  "role": "FUNCIONARIO",
  "temporaryPassword": "Temporal-2026!"
}
```

- `institutionalId`: obligatorio, máximo 50, normalizado a mayúsculas; único (`409 EMPLOYEE_EXISTS`). Si se crea acceso (`role` + `temporaryPassword`), debe cumplir el formato de `username` (`^[a-z0-9][a-z0-9._-]{1,49}$` tras pasarlo a minúsculas) y se usa como nombre de usuario para iniciar sesión.
- `firstName` / `lastName`: 1–100 caracteres, solo letras y espacios (sin números ni caracteres especiales).
- `email`: opcional, formato válido, máximo 254, normalizado a minúsculas; `phone`: opcional, solo dígitos, máximo 8.
- `departmentId`: UUID de unidad existente (`400 DEPARTMENT_NOT_FOUND`).
- `position`: obligatorio, 1–150 caracteres.
- `recognizedSeniorityDate`: fecha `YYYY-MM-DD` real obligatoria y estrictamente anterior al día actual (`400 INVALID_SENIORITY_DATE` si es hoy o futura).
- `hireDate`: fecha `YYYY-MM-DD` real opcional, conservada por compatibilidad; si se omite se inicializa con `recognizedSeniorityDate`. La interfaz web no solicita este campo.
- `employmentStatus`: `ACTIVO` (por defecto) o `INACTIVO`.
- `userId`: UUID opcional de usuario existente (`400 USER_NOT_FOUND`); único por funcionario (`409 EMPLOYEE_EXISTS`). No puede combinarse con `role`/`temporaryPassword`.
- `role` y `temporaryPassword`: opcionales, pero deben enviarse juntos. `role` solo admite `RRHH`, `APROBADOR` o `FUNCIONARIO` (`ADMIN` se rechaza con `400 VALIDATION_ERROR`). `temporaryPassword` exige 8–128 caracteres y se almacena como hash `scrypt`; nunca se devuelve ni se registra en auditoría. Al enviarlos se crea en la misma transacción un usuario activo vinculado a `employees.user_id`, con `username = institutionalId` en minúsculas (el funcionario inicia sesión con su Identificador institucional, sin distinguir mayúsculas) y el rol indicado. Si `email` está ausente, el usuario recibe el correo técnico `<username>@sin-correo.invalid`; si el correo o el username ya existen se responde `409 EMAIL_EXISTS` o `409 USERNAME_EXISTS`. Si no se envían `role` ni `temporaryPassword`, el funcionario se crea sin usuario de acceso.
- En una transacción crea el funcionario, inserta el registro inicial en `employment_records` (fecha efectiva = `hireDate` derivado, nota «Registro inicial»), crea el usuario/rol cuando corresponde y audita `user.create` y `employee.create` (sin contraseñas). El historial CAS se calcula automáticamente desde `recognizedSeniorityDate` (`GET /api/employees/:id/cas-records`).

**Respuesta 201 (`Employee`)**.
**Errores:** `400 VALIDATION_ERROR`, `400 INVALID_SENIORITY_DATE`, `400 DEPARTMENT_NOT_FOUND`, `400 USER_NOT_FOUND`, `409 EMPLOYEE_EXISTS`, `409 EMAIL_EXISTS`, `409 USERNAME_EXISTS`.

## 7. `PATCH /api/employees/:id`

**Cuerpo (`UpdateEmployeeRequest`)** — al menos uno de: `firstName`, `lastName`, `email`, `phone`, `departmentId`, `position`, `hireDate`, `recognizedSeniorityDate`, `employmentStatus`. No permite cambiar `institutionalId` ni `userId`.

- `firstName`, `lastName`, `email` y `phone` aplican las mismas validaciones del alta (letras y espacios; correo válido; teléfono de hasta 8 dígitos).
- Si se envía `recognizedSeniorityDate`, debe ser una fecha real estrictamente anterior al día actual (`400 INVALID_SENIORITY_DATE`). `hireDate` se mantiene opcional por compatibilidad.
- Si cambia `departmentId`, `position`, `recognizedSeniorityDate` o `employmentStatus`, en la misma transacción inserta un nuevo registro en `employment_records` con `effective_date = CURRENT_DATE` y nota «Actualización administrativa».
- Si no hay cambios efectivos, devuelve el funcionario actual sin auditar.
- Audita `employee.update` con los campos modificados.

**Respuesta 200 (`Employee`)**.
**Errores:** `400 VALIDATION_ERROR`, `400 INVALID_SENIORITY_DATE`, `400 DEPARTMENT_NOT_FOUND`, `404 EMPLOYEE_NOT_FOUND`.

## 8. `POST /api/employees/:id/supervisors`

**Cuerpo (`CreateSupervisorAssignmentRequest`):**

```json
{
  "supervisorId": "uuid",
  "validFrom": "2026-01-01",
  "validTo": null,
  "notes": "Asignación de superior"
}
```

Reglas validadas en backend:

- `validTo` (opcional/null) no puede ser anterior a `validFrom` (`400 VALIDATION_ERROR`).
- Un funcionario no puede ser su propio superior (`400 SELF_SUPERVISION`).
- El superior debe existir (`400 SUPERVISOR_NOT_FOUND`) y estar `ACTIVO` (`400 SUPERVISOR_INACTIVE`).
- No se permiten vigencias superpuestas para el mismo funcionario, considerando rangos inclusivos `[validFrom, validTo]` (`409 SUPERVISOR_OVERLAP`); también protegido por restricción única sobre `(employee_id, valid_from)`.
- Crea la asignación y audita `employee.supervisor.assign` en una transacción. No sobrescribe asignaciones previas.

**Respuesta 201 (`SupervisorAssignment`)**.
**Errores:** `400 VALIDATION_ERROR`, `400 SELF_SUPERVISION`, `400 SUPERVISOR_NOT_FOUND`, `400 SUPERVISOR_INACTIVE`, `404 EMPLOYEE_NOT_FOUND`, `409 SUPERVISOR_OVERLAP`.

## 9. `PATCH /api/employees/:id/supervisors/:assignmentId`

**Cuerpo (`UpdateSupervisorAssignmentRequest`):**

```json
{ "validTo": "2026-06-30", "notes": "Fin de vigencia" }
```

- `validTo` es obligatorio en el cuerpo (puede ser `null` para reabrir la vigencia).
- `validTo` no puede ser anterior a `validFrom` (`400 VALIDATION_ERROR`) ni superponerse con otra asignación del mismo funcionario (`409 SUPERVISOR_OVERLAP`).
- `notes` opcional; si no se envía, se conserva la nota anterior.
- Audita `employee.supervisor.update` en transacción.

**Respuesta 200 (`SupervisorAssignment`)**.
**Errores:** `400 VALIDATION_ERROR`, `404 EMPLOYEE_NOT_FOUND`, `404 SUPERVISOR_ASSIGNMENT_NOT_FOUND`, `409 SUPERVISOR_OVERLAP`.

## 10. Tipos de datos

- Fechas calendario (`hireDate`, `recognizedSeniorityDate`, `validFrom`, `validTo`, `effectiveDate`): `DATE` en PostgreSQL, serializadas como `YYYY-MM-DD`.
- Instantes (`createdAt`, `updatedAt`): `TIMESTAMPTZ` en PostgreSQL, serializados ISO 8601 UTC.
- No hay tablas de saldos, boletas, horarios ni calendario en esta etapa; la antigüedad reconocida es un dato administrativo y no dispara cálculo de devengamiento.
