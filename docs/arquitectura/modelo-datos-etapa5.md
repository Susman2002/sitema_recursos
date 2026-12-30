# Modelo de datos – Etapa 5 (boletas por tipo y adjuntos)

**Fecha:** 23 de diciembre de 2026
**Rama de trabajo:** `etapa-5`
**Migración:** `apps/api/migrations/0005_etapa5_boletas.sql` (aplicada y verificada en `rrhh_sistema_dev`)
**Regla:** los días y saldos siguen usando `NUMERIC(16,6)` y aritmética decimal escalada
(`BigInt`); nunca `float/real`. Los minutos se guardan como `INTEGER` y las horas de marcado como
texto `HH:MM`.

## 1. Resumen de cambios

| Objeto | Tipo | Propósito | Claves y restricciones relevantes |
| --- | --- | --- | --- |
| `vacation_requests` | Tabla ampliada | Boletas de los cuatro tipos con fecha, porción, minutos, momento y marcados | `vacation_type` amplía su `CHECK` a `PERMISO_CON_GOCE`, `DOS_HORAS_ADMINISTRATIVAS`, `VACACION_A_CUENTA` y `VACACION_PROGRAMADA`; `days` y `justification` pasan a ser opcionales; nuevas columnas `start_date`, `end_date`, `portion`, `minutes`, `day_moment`, `first_mark_time`, `second_mark_time`, `modality`, `rule_snapshot`; `CHECK` estructural por tipo |
| `vacation_request_attachments` | Tabla nueva | Documento de respaldo digitalizado de una boleta | `request_id` con `ON DELETE CASCADE`; `employee_id` y `created_by` con `ON DELETE RESTRICT`; MIME permitido PDF/PNG/JPEG; `size_bytes` entre 1 y 2 097 152; `sha256` de 64 caracteres; `UNIQUE (request_id, sha256)`; `content BYTEA` privado |
| `system_parameters` | Fila nueva | Tolerancia de marcado informativa | `mark_tolerance_minutes = 5` (regla informativa; aplicación exacta pendiente #7) |

La migración es **aditiva** y mantiene el flujo histórico de Etapa 4 basado en `days` cuando una
solicitud de vacaciones no trae fechas.

## 2. `vacation_requests` ampliada

### 2.1 Columnas nuevas

| Columna | Tipo | Uso |
| --- | --- | --- |
| `start_date` | `DATE` | Fecha única (permiso y dos horas) o inicio del rango de vacaciones |
| `end_date` | `DATE` | Fin del rango; igual a `start_date` en permiso y dos horas |
| `portion` | `TEXT` | `DIA_COMPLETO` o `MEDIO_DIA` en permiso y vacaciones |
| `minutes` | `INTEGER` | Bloque de dos horas administrativas: 30, 60, 90 o 120 |
| `day_moment` | `TEXT` | `INICIO_JORNADA`, `MEDIO_JORNADA` o `FINAL_JORNADA` |
| `first_mark_time` | `TEXT` | Primer marcado `HH:MM` (24 horas) |
| `second_mark_time` | `TEXT` | Segundo marcado `HH:MM`; obligatorio y posterior solo en `MEDIO_JORNADA` |
| `modality` | `TEXT` | `NORMAL` o `EMERGENCIA`; se deriva en el servidor según la anticipación |
| `rule_snapshot` | `JSONB` | Copia de las reglas y del calendario aplicados al crear/enviar (`ETAPA5_V1`) |

### 2.2 Restricciones

- `vacation_requests_vacation_type_check`: solo los cuatro tipos oficiales.
- `vacation_requests_days_check`: `days IS NULL OR days > 0`.
- `vacation_requests_dates_range_check`: ambas fechas nulas o ambas presentes con
  `end_date >= start_date`.
- `vacation_requests_type_fields_check`: coherencia por tipo:
  - **Permiso con goce:** fecha única, `portion` completa/medio día, `days` 1 o 0.5, sin minutos,
    momento, marcados ni modalidad.
  - **Dos horas administrativas:** fecha única, `days`/`portion` nulos, `minutes` en
    30/60/90/120, momento válido, modalidad `NORMAL`/`EMERGENCIA`, primer marcado obligatorio,
    segundo marcado solo en `MEDIO_JORNADA` y posterior al primero; en `EMERGENCIA` la
    justificación no puede estar vacía.
  - **Vacaciones (a cuenta y programada):** `days > 0`, justificación no vacía, sin minutos,
    momento, marcados ni modalidad; fechas y `portion` pueden ser nulas (legado Etapa 4) o ambas
    presentes; medio día exige fecha única y `days = 0.5`.
- `vacation_requests_state_fields` (creada en Etapa 4) sigue vigente: coherencia entre estado y
  campos de decisión del jefe/RR. HH.
- `vacation_requests_active_type_unique` (Etapa 4) sigue cubriendo
  `(employee_id, vacation_type) WHERE status IN ('ELABORADO','APROBADO')`, ahora para los cuatro
  tipos.

### 2.3 Índices

- `vacation_requests_employee_type_year_idx`:
  `(employee_id, vacation_type, calendar_year, status)` para listados, límites y bloqueos.
- `vacation_requests_two_hours_month_idx`: `(employee_id, start_date)` parcial para
  `DOS_HORAS_ADMINISTRATIVAS`, usado por el tope mensual.

## 3. `vacation_request_attachments`

- `id UUID` con `gen_random_uuid()`.
- `request_id UUID NOT NULL REFERENCES vacation_requests(id) ON DELETE CASCADE`: al eliminar un
  borrador se eliminan sus adjuntos.
- `employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT` y
  `created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT`: conservan trazabilidad.
- `file_name TEXT NOT NULL` (máximo 180 caracteres validado en backend).
- `mime_type TEXT NOT NULL CHECK (... IN ('application/pdf','image/png','image/jpeg'))`.
- `size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 2097152)` (2 MB).
- `sha256 TEXT NOT NULL CHECK (length(sha256) = 64)`: huella hexadecimal del contenido.
- `content BYTEA NOT NULL`: el archivo se almacena en la base de datos, no en una carpeta pública.
- `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`.
- `UNIQUE (request_id, sha256)`: impide duplicar el mismo archivo en una solicitud.
- Índice `(request_id, created_at)` para listar los adjuntos de una boleta.

La API valida además extensión, MIME declarado, firma binaria (magic bytes), tamaño y nombre; el
`Content-Type` del request debe ser PDF, PNG o JPEG y el cuerpo se envía como binario.

## 4. Parámetro nuevo

| Clave | Valor inicial | Descripción |
| --- | --- | --- |
| `mark_tolerance_minutes` | `5` (`JSONB`) | Tolerancia de marcado informativa para boletas. No se aplica a asistencia real; la regla exacta por tipo/marcado sigue pendiente (#7). |

`accrual_engine_enabled` sigue `false` y `holiday_in_vacation_range_policy` sigue `NULL`. La
migración **no** activa el devengamiento ni define la política de feriados.

## 4.1 Cabecera del funcionario en boletas y vista previa

La respuesta de boletas (`VacationRequest`) y de previsualización (`VacationRequestPreview`)
incluye la cabecera del funcionario con `institutionalId` (identificador institucional/de acceso),
`ci` (CI real; agregado por `0012_ci_funcionario.sql` a `employees`, `null` en registros legados
sin CI cargado), `employeeName`, `departmentName`, `position` y la relación laboral. La UI muestra
`ci` en la cabecera, el resumen previo y la vista previa como aprobador; nunca presenta
`institutionalId` como CI.

## 5. Relaciones principales

```text
vacation_requests 1──N vacation_request_attachments (ON DELETE CASCADE)
employees 1──N vacation_request_attachments (employee_id, ON DELETE RESTRICT)
users 1──N vacation_request_attachments (created_by, ON DELETE RESTRICT)
vacation_requests 1──0..1 vacation_reservations (Etapa 4)
vacation_requests 1──0..1 vacation_reprogramming_obligations (Etapa 4)
```

## 6. Reglas pendientes que condicionan el esquema

- **#1 Feriado dentro de vacaciones:** **confirmado (28/12/2026)** como `EXCLUIR` mediante la
  migración `0010`: el feriado intermedio no descuenta saldo. Con `BLOQUEAR` se rechaza el rango
  (`HOLIDAY_IN_RANGE_BLOCKED`); con `NULL` se mantiene el bloqueo defensivo
  (`HOLIDAY_POLICY_UNDEFINED`).
- **#6 Medio día en docencia:** el esquema admite `MEDIO_DIA`, pero el servicio bloquea ese caso
  para horarios `ESTUDIANTIL_DOCENCIA` (`HALF_DAY_PENDING_RRHH`).
- **#7 Tolerancia:** se guarda como parámetro y en `rule_snapshot`; no se calcula asistencia ni se
  aplica automáticamente.
- **#9 QR y correlativo:** no forman parte de la migración `0005`; corresponden a la Etapa 7.
- **#2, #3, #4, #5, #8, #10, #11 y #12:** sin cambios de esquema en esta etapa; se mantienen
  desactivados, bloqueados o documentados en `docs/requisitos/pendientes-rrhh.md`.
