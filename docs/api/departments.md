# API — Unidades organizacionales (Etapa 2)

**Base:** `/api/departments`
**Autenticación:** Bearer obligatorio.
**Autorización:** `departments.read` para consultas (`ADMIN`, `RRHH`, `APROBADOR`); `departments.write` para altas y modificaciones (`ADMIN`, `RRHH`).
**Contrato:** `Department`, `CreateDepartmentRequest`, `UpdateDepartmentRequest` en `packages/contracts/src/index.ts`.

## 1. `GET /api/departments`

**Respuesta 200 (`Department[]`)**, ordenado por `code`:

```json
[
  {
    "id": "uuid",
    "code": "RRHH",
    "name": "Recursos Humanos",
    "parentId": null,
    "active": true,
    "createdAt": "2026-12-22T04:00:00.000Z",
    "updatedAt": "2026-12-22T04:00:00.000Z"
  }
]
```

## 2. `POST /api/departments`

**Cuerpo (`CreateDepartmentRequest`):**

```json
{ "code": "RRHH", "name": "Recursos Humanos", "parentId": null }
```

- `code`: obligatorio, máximo 30; se normaliza a mayúsculas y debe cumplir `^[A-Z0-9][A-Z0-9_-]{0,29}$`; único.
- `name`: obligatorio, 1–150 caracteres.
- `parentId`: UUID opcional o `null`; si se indica, la unidad padre debe existir (`400 DEPARTMENT_PARENT_NOT_FOUND`).
- Audita `department.create` dentro de la transacción.

**Respuesta 201 (`Department`)**.
**Errores:** `400 VALIDATION_ERROR`, `400 DEPARTMENT_PARENT_NOT_FOUND`, `409 DEPARTMENT_CODE_EXISTS`.

## 3. `PATCH /api/departments/:id`

**Cuerpo (`UpdateDepartmentRequest`)** — al menos un campo:

```json
{ "name": "Dirección de Recursos Humanos", "parentId": "uuid", "active": true }
```

- `parentId: null` deja la unidad sin padre.
- Se impide que una unidad sea su propio padre y que se forme un ciclo en la jerarquía (`400 DEPARTMENT_CYCLE`, verificado con consulta recursiva).
- La baja es lógica (`active: false`); no se borra físicamente.
- Audita `department.update` con los campos modificados.

**Respuesta 200 (`Department`)**.
**Errores:** `400 VALIDATION_ERROR`, `400 DEPARTMENT_PARENT_NOT_FOUND`, `400 DEPARTMENT_CYCLE`, `404 DEPARTMENT_NOT_FOUND`, `409 DEPARTMENT_CODE_EXISTS`.

## 4. Notas de integridad

- `departments.parent_id` referencia `departments(id)` con `ON DELETE RESTRICT`; los funcionarios referencian su unidad con `ON DELETE RESTRICT`.
- Los cambios de unidad de un funcionario se registran en `employment_records` (ver [`employees-hierarchy.md`](./employees-hierarchy.md)).
