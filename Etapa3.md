# Etapa 3 — Parametrización de RR. HH., horarios, CAS, calendario y saldos iniciales

**Fecha:** 22 de diciembre de 2026
**Rama de trabajo:** `etapa-3` (creada desde `etapa-2`)
**Estado:** Completada con reglas pendientes de RR. HH. documentadas y desactivadas/configurables
(ver sección 6). Migración `0003` aplicada y verificada en PostgreSQL local; semillas demo
actualizadas en desarrollo.
**Alcance del plan:** Etapa 3 (Fases 3.1 horarios, 3.2 escalas/CAS, 3.3 tasas/simulador,
3.4 calendario/feriados, 3.5 saldos iniciales).

---

## 1. Resumen de lo realizado

| Fase | Entregable | Estado |
| --- | --- | --- |
| 3.1 Horarios | CRUD de tipos de horario y segmentos, asignaciones individuales con vigencia e historial, medio día desde parámetros (docencia bloqueada) | Hecho |
| 3.2 Escalas y CAS | Tramos de antigüedad/derecho anual versionados con vigencia e historial; registro CAS con evidencia e historial laboral | Hecho |
| 3.3 Tasas y devengamiento | Tasas diarias versionadas con vigencia futura (`PENDING_RRHH`) y motor desactivado; simulador retirado el 28/12/2026 | Hecho (sin activar el motor ni generar saldos) |
| 3.4 Calendario | CRUD de gestión/año y feriados, importación auditada, consulta por día/rango, bloqueos y parámetro `EXCLUIR`/`BLOQUEAR` (inicialmente sin valor por defecto; `EXCLUIR` fijado por migración `0010` el 28/12/2026) | Hecho |
| 3.5 Saldos iniciales | Previsualización con errores por fila, commit atómico, libro inicial trazable, conciliación y reporte | Hecho (formato técnico provisional) |

---

## 2. Cómo se hizo (paso a paso)

### 2.1 Base de datos y permisos (migración `0003`)

- `apps/api/migrations/0003_etapa3_parametrizacion.sql` crea:
  - **Horarios:** `work_schedules`, `schedule_segments`, `employee_schedule_assignments`
    (solapamientos controlados en transacción, `ON DELETE RESTRICT` desde asignaciones).
  - **CAS:** `cas_records` (único por funcionario, fecha efectiva y antigüedad reconocida).
  - **Reglas versionadas:** `vacation_entitlement_versions`, `vacation_entitlement_ranges`,
    `vacation_accrual_versions`, `vacation_accrual_rates`.
  - **Calendario:** `work_calendars`, `holidays`, `system_parameters`.
  - **Saldos iniciales:** `initial_balance_imports`, `vacation_initial_balances`,
    `vacation_ledger`.
- Tipos decimales PostgreSQL (`NUMERIC`): `annual_days NUMERIC(8,4)`, `daily_rate NUMERIC(16,10)`,
  saldos/totales `NUMERIC(16,6)`; nunca `float/real`.
- Datos base insertados:
  - Escala v1 (`PENDING_RRHH`, desde `2000-01-01`): `[1,2)` 15 días, `[2,5)` 20 días,
    `[5,10)` 30 días, `[10,∞)` 30 días (sin bonos especiales).
  - Tasas v1 (`PENDING_RRHH`, desde `2027-01-01`): 15 → `0.0625`, 20 → `0.0835`,
    30 → `0.1250`.
  - Parámetros: `holiday_in_vacation_range_policy = NULL` y `accrual_engine_enabled = false`.
  - 8 permisos nuevos: `schedules.read/write`, `vacation-rules.read/write`,
    `calendar.read/write`, `initial-balances.read/write`.
- Matriz de permisos: `ADMIN` todos; `RRHH` los 8 nuevos; `APROBADOR` y `FUNCIONARIO` solo
  `calendar.read` como permiso nuevo. `ADMIN` ≠ `RRHH` se mantiene (`users.manage` y `audit.read`
  solo para `ADMIN`).
- Verificación: `npm run migrate -w api` respondió «Sin migraciones pendientes».

### 2.2 Horarios y asignaciones (Fase 3.1)

- `apps/api/src/modules/organization/schedules.service.ts` y `schedules.routes.ts`:
  - Validación de códigos, segmentos `HH:MM` sin superposición, ordenados por inicio.
  - `CONTINUO`: único segmento `JORNADA` de 480 min (refrigerio incluido).
  - `DISCONTINUO`: al menos dos `JORNADA` que suman 480 min; `DESCANSO` opcional; hueco mínimo
    `breakMinutes` (120 por defecto).
  - `LACTANCIA`: solo `JORNADA`, suma 420 min (7 h).
  - `ESTUDIANTIL_DOCENCIA`: al menos un `CLASES` y un `JORNADA`; `classMinutes` coincide con los
    segmentos de clase; `replacementMinutes` (60 por defecto).
  - `markToleranceMinutes` (tolerancia en minutos, entero 0–120, 5 si se omite) aplica a todos los
    tipos de horario y es editable por el administrador (revisión 28/12/2026).
  - Medio día calculado como `workMinutes / 2` para continuo, discontinuo y lactancia; en docencia
    `halfDayMinutes = null`, `halfDayEnabled = false` y motivo de pendiente #6.
  - No se puede cambiar estructura ni eliminar un horario con asignaciones (`409 SCHEDULE_IN_USE`).
  - Asignaciones individuales con vigencia `[validFrom, validTo]`, sin solapamiento, con cierre y
    notas; historial conservado.
- Semilla demo: `CONT-0800`, `DISC-0800`, `LACT-0930`, `DOC-MANANA` y asignaciones para
  `DIR-001`, `RRHH-001`, `SIS-001`, `SIS-002` (docencia) y `SIS-003`.

### 2.3 CAS y escalas/tasas versionadas (Fases 3.2 y 3.3)

- `cas.service.ts` + endpoints `/api/employees/:id/cas-records`: el historial se calcula
  automáticamente desde `employees.recognized_seniority_date` y los tramos vigentes; el alta manual
  responde `405 CAS_MANUAL_DISABLED` (revisión 27/12/2026). `cas_records` queda como legado.
- `vacation-rules.service.ts` y `vacation-rules.routes.ts`:
  - `GET/POST /api/vacation-rules/entitlements` y `POST /entitlements/evaluate`: versiones con
    vigencia no pasada, unicidad de fecha, tramos sin superposición, estado `PENDING_RRHH`;
    evaluación por `employeeId` o fecha reconocida; fronteras exactas de 1, 2 y 5 años; menos de
    1 año sin derecho (pendiente #11).
  - `GET/POST /api/vacation-rules/accrual`: versiones de tasas `PENDING_RRHH`; `GET` informa
    `engineEnabled: false`, motivo pendiente #2 y advertencias matemáticas (`0.0835 × 240 = 20.04`;
    riesgo `0.0625 × 261`). El simulador fue retirado el 28/12/2026; no existe cálculo ni
    generación de saldos por devengamiento.
- Aritmética decimal nativa: `apps/api/src/shared/decimal.ts` (enteros escalados con `BigInt`,
  parseo/formateo y límites, sin `float` para cálculos) y `apps/api/src/shared/dates.ts`
  (validación de fechas ISO, días de semana, feriados/bisiestos y enumeración de rangos).

### 2.4 Calendario, feriados y política de rangos (Fase 3.4)

- `calendar.service.ts` y `calendar.routes.ts`:
  - CRUD de gestiones/años (`work_calendars`) y feriados (`holidays`) con unicidad global de fecha
    y pertenencia al año.
  - Importación de hasta 500 feriados con `sourceReference` y `replaceExisting` transaccional.
  - Consulta `/api/calendar/day` con advertencia si el año no existe o está inactivo.
  - `range-check`: exige años registrados y activos; `PERMISO` bloquea fines de semana y feriados;
    `VACACION` resta feriados con `EXCLUIR`, rechaza con `BLOQUEAR` y **bloquea con `NULL`**
    (`HOLIDAY_POLICY_UNDEFINED`).
  - `GET/PATCH /api/calendar/settings`: política sin valor por defecto en `0003`, cambiable y
    auditada; `holidayPolicyPending` refleja si es `NULL`. La migración
    `0010_feriados_oficiales_2026_2027.sql` fijó `EXCLUIR` (confirmado el 28/12/2026).
- Semilla de desarrollo actualizada: gestiones `Gestión 2026` y `Gestión 2027` con la lista nacional
  de feriados oficiales/propuesta (14 fechas 2026 y 11 fechas 2027), sin feriados demo ficticios;
  reemplazó la semilla demo original descrita en el cierre del 22/12/2026.

### 2.5 Saldos iniciales (Fase 3.5)

- `initial-balances.service.ts` y `initial-balances.routes.ts`:
  - `GET /api/initial-balances` (importaciones y saldos, filtro opcional por año).
  - `POST /preview`: valida año, referencias, filas, montos `NUMERIC`, funcionario existente y
    saldo previo; devuelve errores por fila/totales sin tocar la base.
  - `POST /commit`: exige `authorizationReference` (≥ 3 caracteres), toma advisory lock por
    gestión, revalida y si existe cualquier error responde `422 INITIAL_BALANCE_INVALID` sin
    modificar nada. Si todo es válido inserta cabecera, saldos y movimientos
    `SALDO_INICIAL`/`ARRASTRE_INICIAL` en `vacation_ledger`, y audita `initial_balance.commit`.
  - `GET /reconciliation`: compara planilla vs libro y devuelve diferencias, conteos y advertencias
    del formato provisional (`TECHNICAL_PROVISIONAL_V1`, pendiente #10).
  - Carga masiva (revisión 28/12/2026): `GET /template?format=xlsx|csv` descarga la plantilla y
    `POST /file/preview` / `POST /file/commit` reciben el archivo binario (máximo 5 MB, 2000
    filas), validan columnas obligatorias/alias, soportan CSV con coma decimal y XLSX nativo, y
    validan opcionalmente `departmentCode`/`departmentName` contra la unidad actual del funcionario
    (`DEPARTMENT_MISMATCH`). La plantilla XLSX agrega la hoja informativa `Dos horas
    administrativas` (120 min/2 h al mes, no acumulables; no se importa) y el CSV una línea `#`
    equivalente que el parser ignora. Se reutilizan el preview y el commit atómico existentes.
- La semilla no precarga saldos iniciales.

### 2.6 Frontend Angular y contratos

- `packages/contracts/src/index.ts`: permisos nuevos y todos los contratos de Etapa 3 (horarios,
  asignaciones, CAS, escalas, tasas, calendario, feriados, saldos iniciales y carga de archivos).
- `api-client.ts`: método `delete<T>`.
- Rutas lazy con `permissionGuard`: `/horarios`, `/parametros`, `/calendario`,
  `/saldos-iniciales`. Navegación del `Shell` filtrada por permisos.
- Pantallas nuevas:
  - `/horarios`: catálogo de horarios, creación/edición (estructura/estado) y asignaciones a
    funcionarios.
  - `/parametros`: escalas, evaluación, tasas y avisos de pendientes (sin simulador).
  - `/calendario`: gestiones, feriados, importación, consulta de día/rango y política.
  - `/saldos-iniciales`: listado, descarga de plantilla XLSX/CSV, carga por archivo con
    preview/commit, detalle de unidad informada vs. actual, errores por fila y conciliación.
- Ficha de funcionario ampliada con historial CAS y horarios asignados, con acciones condicionadas
  por `schedules.write` / `vacation-rules.write` y lecturas por permisos.
- Pruebas web nuevas en `apps/web/src/app/pages/etapa3-pages.spec.ts` y actualización de
  `shell.spec.ts`.

### 2.7 Documentación y auditoría

- Documentos API nuevos: `docs/api/schedules.md`, `docs/api/cas-vacation-rules.md`,
  `docs/api/calendar.md`, `docs/api/initial-balances.md`.
- Actualizados: `docs/api/README.md` (módulos y matriz de acceso), `docs/api/audit.md`,
  `docs/arquitectura/modelo-datos-etapa3.md`, `docs/operacion/base-de-datos-local.md`,
  `docs/requisitos/matriz-requisitos.md`, `docs/requisitos/pendientes-rrhh.md` y `README.md`.
- Acciones auditadas nuevas: `schedule.create/update/delete`, `employee.schedule.assign/update`,
  `cas.create`, `vacation_entitlement.create`, `vacation_accrual.create`,
  `calendar.year.create/update`, `holiday.create/update/delete/import`,
  `calendar.settings.update` e `initial_balance.commit`; sin contraseñas, tokens ni CI.

---

## 3. Archivos creados / modificados

### Documentación

- Creados: `Etapa3.md`, `docs/arquitectura/modelo-datos-etapa3.md`, `docs/api/schedules.md`,
  `docs/api/cas-vacation-rules.md`, `docs/api/calendar.md`, `docs/api/initial-balances.md`.
- Modificados: `README.md`, `docs/api/README.md`, `docs/api/audit.md`,
  `docs/operacion/base-de-datos-local.md`, `docs/requisitos/matriz-requisitos.md`,
  `docs/requisitos/pendientes-rrhh.md`.

### Contratos

- `packages/contracts/src/index.ts`

### API (`apps/api`)

- Modificados: `package.json` (script `test` con pruebas de Etapa 3), `src/app.ts` (montaje de
  routers y fallback 503), `src/database/seed.ts` (semillas Etapa 3),
  `src/modules/organization/employees.routes.ts` (asignaciones y CAS).
- Creados:
  - `migrations/0003_etapa3_parametrizacion.sql`
  - `src/shared/dates.ts`, `src/shared/decimal.ts`
  - `src/modules/organization/schedules.service.ts`, `schedules.routes.ts`, `cas.service.ts`
  - `src/modules/vacation/seniority.ts`, `vacation-rules.service.ts`, `vacation-rules.routes.ts`
  - `src/modules/calendar/calendar.service.ts`, `calendar.routes.ts`
  - `src/modules/balances/initial-balances.service.ts`, `initial-balances.routes.ts`
  - `tests/etapa3.unit.test.ts`, `tests/etapa3.integration.test.ts`

### Web (`apps/web`)

- Modificados: `src/app/app.routes.ts`, `src/app/core/api-client.ts`,
  `src/app/layout/shell/shell.html`, `shell.spec.ts`,
  `src/app/pages/employees/employees.ts`, `employees.html`.
- Creados: `src/app/pages/schedules/schedules.{ts,html}`,
  `src/app/pages/parameters/parameters.{ts,html}`,
  `src/app/pages/calendar/calendar.{ts,html}`,
  `src/app/pages/initial-balances/initial-balances.{ts,html}` y
  `src/app/pages/etapa3-pages.spec.ts`.

---

## 4. Dependencias y migraciones

- **Dependencias nuevas:** ninguna. Se reutilizan Angular 21 + PrimeNG 21, Express 5 + TypeScript,
  `pg` directo y módulos nativos de Node.js.
- **Migraciones creadas:** `apps/api/migrations/0003_etapa3_parametrizacion.sql`.
- **Migraciones aplicadas en `rrhh_sistema_dev`:** `0001`, `0002` y `0003`; sin migraciones
  pendientes.
- **Semillas:** `npm run seed:dev -w api` ejecutado en local (idempotente; sin contraseñas en
  salida).

---

## 5. Verificación ejecutada y resultados

| Comprobación | Comando / acción | Resultado |
| --- | --- | --- |
| Migraciones | `npm run migrate -w api` | «Sin migraciones pendientes» (`0003` aplicada) |
| Semillas | `npm run seed:dev -w api` | Idempotente; sin contraseñas en salida |
| Lint | `npm run lint` | 0 errores |
| Typecheck | `npm run typecheck` | OK en `@rrhh/contracts`, `api` y `web` |
| Pruebas API | `npm run test -w api` | **33/33** pruebas aprobadas, 0 fallidas (health, migrate, security, unitarias Etapa 3, integración Etapa 2, integración Etapa 3) |
| Pruebas web | `npm run test -w web -- --watch=false` | **7 archivos, 21/21** pruebas aprobadas |
| Build raíz | `npm run build` | OK: contracts, API y web; bundle inicial 450.84 kB con chunks lazy por pantalla |

**Revisión 28/12/2026:** `npm run typecheck` y `npm run lint` sin errores; `npm run build` OK (contracts, API y web); `npm run test -w api` **77/77** pruebas aprobadas; `npm run test -w web -- --watch=false` **10 archivos, 39/39** pruebas aprobadas.

**Actualización 28/12/2026 — pendiente #1 confirmado:** el responsable definió `EXCLUIR` para
feriados dentro de rangos de vacaciones (el feriado no descuenta saldo) y el bloqueo de permisos en
feriados/fines de semana. La migración `0010_feriados_oficiales_2026_2027.sql` fijó
`holiday_in_vacation_range_policy = EXCLUIR`, renombró las gestiones a `Gestión 2026`/`Gestión 2027`
y cargó los feriados nacionales oficiales/propuesta (14 en 2026 y 11 en 2027, con `is_official=true`
y referencia normativa; lista 2027 pendiente del DS anual). Los feriados departamentales o
adicionales quedan para alta manual/importación por `ADMIN`/`RRHH` desde `/calendario`.

Las pruebas de integración de Etapa 3 cubren, sobre PostgreSQL local:
- permisos negativos (funcionario/aprobador sin escritura; RRHH sin usuarios/auditoría) y catálogo
  base;
- horarios, validaciones de estructura/duración, cambios bloqueados con asignaciones, asignaciones
  y cierre de vigencia;
- CAS automático y evaluaciones en fronteras 1, 2 y 5 años; versión nueva con vigencia futura sin
  alterar evaluación pasada; tasas versionadas y advertencias del motor desactivado;
- calendario, importación/reemplazo de feriados, consulta por día, `range-check` en `PERMISO` y en
  `VACACION` con política `NULL` (bloquea), `EXCLUIR` y `BLOQUEAR`, restauración de la política
  inicial;
- saldos iniciales: preview sin modificar datos, commit rechazado (`400 AUTHORIZATION_REQUIRED` y
  `422 INITIAL_BALANCE_INVALID`) sin cambios, commit válido atómico, libro y conciliación, y
  rechazo de saldo duplicado;
- auditoría de acciones de Etapa 3 sin datos sensibles.

---

## 6. Pendientes y riesgos

1. **Reglas pendientes de RR. HH.:** al cierre de la etapa no se resolvió ni activó como norma
   definitiva ninguno de los 12 pendientes de `docs/requisitos/pendientes-rrhh.md`; el pendiente
   #1 fue confirmado el 28/12/2026 (`EXCLUIR`). En particular:
   - #1: `holiday_in_vacation_range_policy = EXCLUIR` desde la migración `0010`; un feriado
     intermedio no descuenta saldo y un permiso en feriado se bloquea.
   - #2: motor de devengamiento desactivado (`accrual_engine_enabled = false`); tasas solo como
     propuesta y sin simulador (retirado el 28/12/2026).
   - #6: medio día de docencia no implementado (`halfDayEnabled = false`).
   - #10: formato de saldos iniciales es técnico provisional (`TECHNICAL_PROVISIONAL_V1`),
     incluida la plantilla Excel/CSV.
2. **Sin boletas ni consumos reales:** no existen aún boletas, reservas, consumos, reprogramaciones,
   correlativos, QR, adjuntos ni reportes de asistencia (Etapas 4–8).
3. **Semillas demo:** horarios, asignaciones, CAS y feriados son ficticios y de desarrollo; los
   feriados están marcados como no oficiales. No usar en producción.
4. **Saldos decimales:** la base y la API usan `NUMERIC`/enteros escalados; no hay cálculo de
   devengamiento ni redondeo definitivo. Cualquier cambio de fórmula/redondeo requiere definición
   formal y nueva versión.
5. **Pruebas de integración:** usan la base de `.env` y limpian datos con sufijo aleatorio; no
   ejecutar en producción. La prueba de política restaura el valor previo del parámetro.
6. **Git:** trabajo local en rama `etapa-3`; **no se hizo push, merge, rebase ni cambio de rama**.
   Se requiere autorización explícita del responsable para push. El archivo
   `apps/web/angular.json` tenía un cambio local preexistente (`"analytics": false`) que se
   preservó y **no** se incluyó en el commit de Etapa 3.

---

## 7. Cumplimiento de reglas

- Se trabajó únicamente en la rama local `etapa-3`; no se descartaron cambios locales ni se usaron
  comandos destructivos.
- No se instalaron librerías nuevas; no se crearon archivos Docker ni configuraciones de
  contenedores.
- No se versionaron secretos ni datos sensibles.
- La autorización se valida en backend en cada endpoint y por recurso; los guards/rutas Angular son
  solo experiencia de usuario.
- Todos los saldos, tasas y días anuales usan `NUMERIC/DECIMAL`; nunca `float/real`.
- No se implementaron reglas pendientes de RR. HH. ni control de asistencia real.
- **No se creó ningún pull request.**
