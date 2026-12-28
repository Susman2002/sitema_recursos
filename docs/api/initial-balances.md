# API — Saldos iniciales (Etapa 3, Fase 3.5)

**Base:** `/api/initial-balances`.
**Autenticación:** Bearer obligatorio.
**Autorización:** `initial-balances.read` para consultas/conciliación y `initial-balances.write` para previsualización/commit (`ADMIN` y `RRHH`).
**Contratos:** `InitialBalanceImportRequest`, `InitialBalanceRowInput`, `InitialBalancePreview`, `InitialBalancePreviewRow`, `InitialBalanceCommitResult`, `InitialBalanceOverview`, `InitialBalanceReconciliation` y constantes `INITIAL_BALANCE_FILE_*` en `packages/contracts/src/index.ts`.

> **Formato provisional:** la carga usa `TECHNICAL_PROVISIONAL_V1` (`formatPending: true`). El formato oficial de planilla y respaldo histórico está pendiente de RR. HH. (#10); no debe usarse como formato definitivo de producción sin esa definición. La plantilla Excel/CSV descargable es técnica y provisional. Todos los montos se almacenan como `NUMERIC(16,6)` y se validan con aritmética decimal escalada; nunca `float/real`.

## 1. Estructura de la solicitud

```json
{
  "year": 2027,
  "sourceReference": "Planilla histórica de saldos RR. HH. 2026",
  "authorizationReference": "Informe RR. HH. 012/2026",
  "notes": "Carga inicial de prueba",
  "rows": [
    {
      "institutionalId": "SIS-002",
      "balanceDays": "15.0000",
      "carriedOverDays": "5.0000",
      "evidenceReference": "Respaldo digitalizado 2026-12",
      "notes": "Saldo arrastrado de gestión anterior",
      "departmentCode": "SIS",
      "departmentName": "Sistema de Información"
    }
  ]
}
```

- `year`: entero 2000–2200.
- `sourceReference`: obligatoria (3–300 caracteres).
- `rows`: 1 a 2000 filas; cada una requiere `institutionalId`, `balanceDays` (≥ 0), `carriedOverDays` (≥ 0 y ≤ `balanceDays`) y `evidenceReference` (3–300 caracteres). `institutionalId` no puede repetirse dentro de la importación.
- `departmentCode` (≤ 50) y `departmentName` (≤ 200) son opcionales. Si se informan, el backend valida que coincidan con la unidad institucional actual del funcionario (`departments.code` / `departments.name`); la comparación de código es sin distinguir mayúsculas y la de nombre ignora acentos, mayúsculas y espacios repetidos. Si no coinciden, la fila falla con `DEPARTMENT_MISMATCH`. La unidad informada no se persiste: la fuente de verdad es la unidad vigente del funcionario.
- `authorizationReference`: opcional para previsualizar; **obligatoria** al confirmar (mínimo 3 caracteres; si falta → `400 AUTHORIZATION_REQUIRED`).

## 2. Endpoints

| Método | Ruta | Permiso | Respuesta |
| --- | --- | --- | --- |
| `GET` | `/api/initial-balances?year=2027` | `initial-balances.read` | `200 InitialBalanceOverview` |
| `GET` | `/api/initial-balances/template?format=xlsx\|csv` | `initial-balances.read` | `200` plantilla XLSX (por defecto) o CSV con `Content-Disposition` |
| `POST` | `/api/initial-balances/preview` | `initial-balances.write` | `200 InitialBalancePreview` |
| `POST` | `/api/initial-balances/commit` | `initial-balances.write` | `201 InitialBalanceCommitResult` |
| `POST` | `/api/initial-balances/file/preview?...` | `initial-balances.write` | `200 InitialBalancePreview` |
| `POST` | `/api/initial-balances/file/commit?...` | `initial-balances.write` | `201 InitialBalanceCommitResult` |
| `GET` | `/api/initial-balances/reconciliation?year=2027` | `initial-balances.read` | `200 InitialBalanceReconciliation` |

### Previsualización (`POST /preview`)

- No modifica la base de datos.
- Valida estructura, montos, funcionario existente, ausencia de saldo inicial previo para la misma gestión y ausencia de arrastre por cierre en la gestión destino para el funcionario. Devuelve `rows[]` con `valid` y `errors[]` con `{ rowIndex, institutionalId, field, code, message }`.
- Códigos de error por fila: `INVALID_ROW`, `INSTITUTIONAL_ID_REQUIRED`, `INVALID_INSTITUTIONAL_ID`, `BALANCE_REQUIRED`, `INVALID_BALANCE`, `CARRIED_OVER_REQUIRED`, `INVALID_CARRIED_OVER`, `CARRIED_EXCEEDS_BALANCE`, `EVIDENCE_REQUIRED`, `INVALID_NOTES`, `INVALID_DEPARTMENT`, `DUPLICATE_INSTITUTIONAL_ID`, `EMPLOYEE_NOT_FOUND`, `INITIAL_BALANCE_EXISTS`, `YEAR_CARRYOVER_EXISTS` (ya existe un movimiento `ARRASTRE` de cierre para el funcionario en esa gestión) y `DEPARTMENT_MISMATCH` (código o nombre de unidad informado no coincide con la unidad actual del funcionario).
- Cada fila de `rows[]` incluye la unidad actual del funcionario (`departmentCode`, `departmentName`) y los valores informados en la planilla (`reportedDepartmentCode`, `reportedDepartmentName`).
- Incluye totales `totalBalanceDays`, `totalCarriedOverDays`, `computedNewDays` y advertencia del formato provisional.

### Carga masiva por archivo Excel/CSV

- `GET /template?format=xlsx|csv` descarga la plantilla técnica con los encabezados `institutionalId,balanceDays,carriedOverDays,evidenceReference,notes,departmentCode,departmentName` y el nombre `plantilla-saldos-iniciales.<formato>`. El CSV incluye BOM UTF-8 para Excel; el XLSX se genera de forma nativa sin dependencias externas. Formato inválido → `400 VALIDATION_ERROR`.
- **Dos horas administrativas en la plantilla:** el XLSX incluye una segunda hoja informativa `Dos horas administrativas` (límite de 120 minutos / 2 horas por mes, no acumulable; el saldo restante se calcula automáticamente por mes y no se importa). Es solo informativa: la carga lee la primera hoja `Saldos`. El CSV incluye una línea inicial `#` con la misma nota; el parser ignora las filas que comienzan con `#`.
- `POST /file/preview` y `POST /file/commit` reciben el archivo binario en el cuerpo (`Content-Type` permitido: XLSX, `text/csv`, `application/csv` o `application/vnd.ms-excel`; otro tipo → `415 UNSUPPORTED_MEDIA_TYPE`). Límite de cuerpo: 5 MB (`413 PAYLOAD_TOO_LARGE`).
- Los metadatos de la importación viajan por query string: `year`, `sourceReference`, `authorizationReference` (obligatoria solo en commit), `notes` y `filename` (nombre original, usado para detectar `.xlsx`/`.csv`; si falta se usa el `Content-Type`).
- El servicio convierte el archivo a `rows` (`InitialBalanceRowInput[]`) y reutiliza exactamente el mismo `preview`/`commit` JSON: mismas validaciones, confirmación atómica, movimientos del libro, auditoría y errores.
- **Formatos admitidos:** `.xlsx` (Excel OOXML) y `.csv`; `.xls` antiguo se rechaza con `400 UNSUPPORTED_FILE_TYPE`.
- **Columnas:** las cuatro primeras son obligatorias (`institutionalId`, `balanceDays`, `carriedOverDays`, `evidenceReference`); `notes`, `departmentCode` y `departmentName` son opcionales. Se reconocen alias en español/inglés sin distinguir mayúsculas, acentos ni signos (p. ej. `Código funcionario`, `Saldo total`, `Saldo arrastre`, `Referencia de respaldo`, `Notas`, `Código unidad`, `Unidad institucional`).
- **CSV:** delimitador `,`, `;` o tabulador; campos entre comillas con `""` escapado; saltos CRLF/LF; BOM UTF-8 y respaldo latin1; se acepta coma decimal (`15,5`) en los campos de días.
- **Validaciones del archivo:** vacío → `EMPTY_FILE`; extensión/tipo no soportado → `UNSUPPORTED_FILE_TYPE`; contenido ilegible o XLSX corrupto → `INVALID_FILE_CONTENT`; encabezado con dos alias de la misma columna → `DUPLICATED_COLUMN`; falta una obligatoria → `MISSING_COLUMNS`; sin filas de datos → `NO_DATA_ROWS`; más de 2000 filas → `TOO_MANY_ROWS`.
- Las filas con errores de validación se informan en `errors[]` y `rows[]`; el commit no inserta nada si existe cualquier error.

### Confirmación atómica (`POST /commit`)

- Toma un `pg_advisory_xact_lock` por gestión, el lock global de cierre anual (`vacation_year_closure`) y ejecuta todo dentro de una única transacción PostgreSQL.
- Si la gestión ya está cerrada (`vacation_year_closures.from_year = year`), responde `409 YEAR_CLOSED` sin modificar nada.
- Vuelve a validar contra la base; si existe cualquier error responde `422 INITIAL_BALANCE_INVALID` y **no inserta ni modifica nada**.
- Si todo es válido: crea la cabecera `initial_balance_imports`, inserta un `vacation_initial_balances` por fila y registra los movimientos del libro `vacation_ledger` con claves idempotentes determinísticas (`initial_balance:<importId>:<employeeId>:SALDO_INICIAL` y `...:ARRASTRE_INICIAL`):
  - `SALDO_INICIAL` por `balanceDays - carriedOverDays` (se registra también en 0 si ambos son 0).
  - `ARRASTRE_INICIAL` por `carriedOverDays` cuando es mayor que 0.
- Duplicado en carrera para la misma gestión/funcionario: `409 INITIAL_BALANCE_EXISTS`.
- El resultado `InitialBalanceCommitResult` incluye la cabecera, totales, `importedBy`, `importedAt` y las filas creadas.
- Auditoría `initial_balance.commit` en la misma transacción (año, formato, cantidad, totales, `hasAuthorization`, `sourceReference`; sin incluir datos sensibles de respaldo).

### Consulta y conciliación

- `GET /api/initial-balances`: `imports[]` y `balances[]`; filtro opcional `year`.
- `GET /api/initial-balances/reconciliation?year=AAAA`: compara cada saldo de la planilla (`vacation_initial_balances`) contra la suma del libro (`SALDO_INICIAL` + `ARRASTRE_INICIAL`), devuelve `rows[]` con `ledgerDays`, `differenceDays`, `reconciled`, totales de planilla/libro y `reconciled` global. Si no hay importaciones o hay diferencias lo informa en `warnings`.

## 3. Semillas y alcance

- `npm run seed:dev -w api` **no precarga saldos iniciales**; solo datos demo de horarios, asignaciones y calendario. El historial CAS se calcula automáticamente desde la antigüedad reconocida de los funcionarios demo.
- Esta fase implementa la carga de saldos; el cálculo de disponibilidad, devengamiento, reservas y consumos de boletas se documenta en [`vacation-balances.md`](./vacation-balances.md) y [`vacation-requests.md`](./vacation-requests.md) (Etapa 4).
- Errores comunes: `400 VALIDATION_ERROR` / `AUTHORIZATION_REQUIRED` / códigos de archivo (`EMPTY_FILE`, `UNSUPPORTED_FILE_TYPE`, `INVALID_FILE_CONTENT`, `DUPLICATED_COLUMN`, `MISSING_COLUMNS`, `NO_DATA_ROWS`, `TOO_MANY_ROWS`), `401 TOKEN_*`, `403 FORBIDDEN`, `409 INITIAL_BALANCE_EXISTS` / `YEAR_CLOSED`, `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`, `422 INITIAL_BALANCE_INVALID`.
