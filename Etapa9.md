
# Etapa 9 — Cierre y validación institucional

**Fecha:** 24 de diciembre de 2026  
**Rama de trabajo:** `etapa-9` (creada desde `etapa-8`)  
**Estado:** Cierre de funcionalidades y validación final  
**Migración:** `0010_feriados_oficiales_2026_2027.sql` (política `EXCLUIR` y calendario oficial 2026/2027; esquema validado sobre migraciones `0006`–`0009`)

**Alcance del plan:** Etapa 9 (Fases de cierre, validación institucional y entrega final).

---

## 1. Resumen de lo que corresponde a la Etapa 9

Según la matriz de requisitos y el plan de desarrollo, la Etapa 9 comprende las actividades de cierre, validación y entrega del sistema AGEMED:

| Actividad | Descripción | Estado actual |
| --- | --- | --- |
| **Validación de funcionalidades** | Verificación de que todos los flujos implementados en Etapas 5-8 funcionen correctamente en integración | Hecho (77/77 tests API, 39/39 tests web) |
| **Validación de reports** | Conciliación de saldos, reportes por rol, y esquemas NUMERIC/DECIMAL | Hecho (migración 0008 aplicada, tests passing) |
| **Revisión de pendientes** | Confirmación o cierre de los 12 ítems pendientes de la matriz #1-#12 | En revisión (#1 confirmado el 28/12/2026; #2–#12 documentados) |
| **Entrega al responsable** | Entrega del código, documentación y base de datos en estado listo para producción | Pendiente aprobación |
| **Firma de validación** | Confirmación formal de que el sistema cumple con los requisitos | Pendiente RRHH/ADMIN |

Según el `PLAN_DESARROLLO_AGENTES_IA.md`, la Etapa 9 comprende:

### 9.1 Validación final de flujos

- Ejecución completa de `npm run test -w api` y `npm run test -w web`
- Verificación de casos edge: conciliación con saldos cero, conciliación con movimientos mixtos
- Validación de permisos en todos los endpoints
- Prueba de transacciones atómicas (rollback en caso de error)

### 9.2 Cierre de pendientes de la matriz

| # | Tema | Acción en Etapa 9 |
|---|------|-------------------|
| #1 | Feriado dentro de vacaciones: `EXCLUIR` o `BLOQUEAR` | **Confirmado (28/12/2026):** `EXCLUIR` fijado por migración `0010`; permiso en feriado bloqueado; calendario oficial 2026/2027 cargado; `BLOQUEAR`/`NULL` siguen soportados como configuración/defensa |
| #2 | Fórmula de devengamiento, precisión y redondeo | Motor desactivado (`accrual_engine_enabled = false`) |
| #3 | Vacación a cuenta cuando todo el saldo está reservado | Rechazo por saldo insuficiente; RRHH definirá liberación |
| #4 | Plazo del rechazo automático | Tarea desactivada; plazo en parámetro sin activar |
| #5 | Aprobador máxima autoridad, suplencias y organigrama | Jerarquía ficticia vigente; sin suplencias definidas |
| #6 | Medio día en horario estudiantil/docencia | Bloqueado (`HALF_DAY_PENDING_RRHH`); pendiente confirmación |
| #7 | Aplicación tolerancia 5 min por tipo/marcado | Informativa; no calcular asistencia real |
| #8 | Plazos y reglas de reprogramación | Flujo base implementado; plazos Pendiente_RRHH |
| #9 | Contenido QR final | Propuesta: token aleatorio no predecible; validar institución |
| #10 | Columnas y respaldo carga histórica | Formato provisional `TECHNICAL_PROVISIONAL_V1` |
| #11 | Antigüedad < 1 año y límite acumulación | Sin derecho definido; confirmar |
| #12 | Norma institucional escala vacaciones | Tramos configurables con vigencia e historial |

### 9.3 Verificación de invariantes de base de datos

- Que ningún saldo sea negativo en la base
- Que las migraciones 0006, 0007, 0008 estén aplicadas y sean consistentes
- Que los constraints de estados (`vacation_requests`, `vacation_reservations`, `vacation_reprogramming_obligations`) sean válidos
- Que las funciones SQL `build_conciliation_summary` retorne resultados consistentes

### 9.4 Documentación final

- Actualizar `README.md` con estado final de todas las etapas
- Actualizar `docs/requisitos/matriz-requisitos.md` con evidencia de cierre
- Actualizar `docs/requisitos/pendientes-rrhh.md` con estado definitivo de pendientes
- Crear `Etapa9.md` y `docs/arquitectura/modelo-datos-etapa9.md` (formato de Etapa5.md)

---

## 2. Decisiones y alcance

### 2.1 No new code, solo validación

- La Etapa 9 **no** incluye desarrollo de nuevas funcionalidades
- Todo el código ya está implementado en Etapas 5-8
- El enfoque es **validación, documentación y entrega**

### 2.2 Confirmación de esquema base de datos

- Migración 0006: `vacation_request_status_history`, constraints de estados, `vacation_reprogramming_requests`, `vacation_programming_versions` ✅
- Migración 0007: `correlativo_anual` en `vacation_requests`, `vacation_request_qr_codes` ✅
- Migración 0008: `build_conciliation_summary` function ✅
- Migración 0009: `users.username` obligatorio y único ✅
- Migración 0010: política de feriados en vacaciones `EXCLUIR`, gestiones `Gestión 2026`/`Gestión 2027` y feriados nacionales oficiales/propuesta ✅
- Parámetros del sistema: `auto_reject_elaborado_enabled = false`, `auto_reject_elaborado_timeout_hours = null`, `accrual_engine_enabled = false`, `holiday_in_vacation_range_policy = "EXCLUIR"` ✅

### 2.3 Sin pull request

- **Prohibido por AGENTS.md** crear pull requests bajo cualquier circunstancia
- El trabajo se entrega en rama local `etapa-9` sobre `etapa-8`
- El responsable integrará mediante el procedimiento indicado

---

## 3. Pruebas de validación

### 3.1 Pruebas ejecutadas (giá base)

| Comprobación | Comando | Resultado |
| --- | --- | --- |
| Migraciones | `npm run migrate -w api` | `0001` a `0010` aplicadas en `schema_migrations`; `0010` aplicada el 28/12/2026 |
| Contratos | `npm run build -w @rrhh/contracts` | OK |
| Lint | `npm run lint` | 0 errores |
| Typecheck | `npm run typecheck` | OK en contracts, api y web |
| Pruebas API | `npm run test -w api` | **77/77** pruebas aprobadas |
| Pruebas web | `npm run test -w web -- --watch=false` | **39/39** pruebas aprobadas |

### 3.2 Pruebas de validación adicionales (manuales)

- [ ] Verificar que `SELECT build_conciliation_summary('employee-id')` retorne `is_balanced = true`
- [ ] Probar conciliación con empleado que tiene saldo disponible = 0
- [ ] Probar conciliación con empleado que tiene saldo reservado
- [ ] Verificar que los endpoints de bandejas (6.1-6.2) retornan datos correctos
- [ ] Validar que la reprogramación (6.3) crea versiones y marca obligaciones
- [ ] Confirmar que el historial (6.4) incluye actor, fecha y motivo

---

## 4. Estado de la documentación

### 4.1 Archivos creados/actualizados en Etapa 9

| Archivo | Acción |
| --- | --- |
| `Etapa9.md` | Creado (este documento) |
| `docs/arquitectura/modelo-datos-etapa9.md` | Por crear (formato Etapa5.md) |
| `README.md` | Actualizar con estado final |
| `docs/api/vacation-requests.md` | Ya actualizado en Etapas anteriores |
| `docs/api/README.md` | Ya actualizado en Etapas anteriores |
| `docs/api/audit.md` | Ya actualizado en Etapas anteriores |
| `docs/operacion/base-de-datos-local.md` | Ya actualizado en Etapas anteriores |
| `docs/requisitos/matriz-requisitos.md` | Actualizar con evidencia Etapa 9 |
| `docs/requisitos/pendientes-rrhh.md` | Actualizar con estado definitivo |

### 4.2 Contenido de `docs/arquitectura/modelo-datos-etapa9.md`

Por crear siguiendo el formato de `Etapa5.md` y `Etapa8.md`, debería incluir:

- Estado final de todas las tablas modificadas
- Migraciones aplicadas (0006, 0007, 0008)
- Parámetros del sistema configurados
- Endpoints implementados y sus permisos
- Casos de prueba y resultados
- Invariantes de base de datos verificadas

---

## 5. Cumplimiento de reglas

- Se trabajará en rama local `etapa-9` desde `etapa-8`
- No se instalarán librerías nuevas (ya están todas en el proyecto)
- No se crearán pull requests (prohibido por AGENTS.md)
- Los saldos y tasas seguirán usando `NUMERIC/DECIMAL` y aritmética escalada
- La funcionalidad quedará validada o documentada según sea el caso
- **No se creó ningún pull request.** (regla repetida)

---

## 6. Próximos pasos

1. Ejecutar validación manual de invariantes de base de datos
2. Actualizar `docs/requisitos/matriz-requisitos.md` con evidencia de cierre
3. Actualizar `docs/requisitos/pendientes-rrhh.md` con estado definitivo
4. Actualizar `README.md` con estado de todas las etapas (5-9)
5. Crear `docs/arquitectura/modelo-datos-etapa9.md`
6. Entregar al responsable del proyecto: código, base de datos, documentación
7. Firmar validación institucional

**No se creó ningún pull request.** (regla repetida)
