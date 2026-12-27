# Etapa 8 — Reportes administrativos y conciliación de saldos

**Fecha:** 24 de diciembre de 2026  
**Rama de trabajo:** `etapa-8` (creada desde `etapa-7`)  
**Estado:** Iniciada, enfoque en reportes y conciliación  
**Migración:** Pendiente (definir según requerimientos)  

**Alcance del plan:** Etapa 8 (RF-014 reportes administrativos y conciliación de saldos).

---

## 1. Resumen de lo que corresponde a la Etapa 8

Según la matriz de requisitos y el plan de desarrollo, la Etapa 8 se enfoca en:

| Requisito | Descripción | Estado actual |
| --- | --- | --- |
| **RF-014** | Reportes administrativos (no de asistencia diaria) y conciliación de saldos | Pendiente de implementación |
| **RNF-002** | Saldos, tasas y montos con `NUMERIC/DECIMAL` en PostgreSQL, nunca `float/real` | Confirmado (giá base) |
| **RNF-003** | Migraciones versionadas y reproducibles | Confirmado (giá base) |

Según el `PLAN_DESARROLLO_AGENTES_IA.md` y la matriz de requisitos, la Etapa 8 comprende:

### 8.1 Reportes administrativos

Reportes que no son de control de asistencia diaria, sino.conciliaciones y resúmenes administrativos:

- **Conciliación de saldos:** Reconciliación entre el libro de movimientos (`vacation_ledger`) y los saldos reportados por el funcionario
- **Reportes por rol:** `ADMIN`, `RRHH`, `APROBADOR`, `FUNCIONARIO` tienen vistas y alcances diferentes
- **Conciliación entre gestiones:** Arrastre de saldos entre gestiones anuales
- **Reportes de consumo vs reserva:** Distinción entre saldo consumido y reservado

### 8.2 Endpoints propuestos

| Módulo | Endpoint | Método | Permiso | Descripción |
| --- | --- | --- | --- | --- |
| Saldos | `GET /api/vacation-balances/employees/:employeeId/conciliation` | GET | `vacation-balances.read` | Conciliación de saldo para un funcionario |
| Reportes | `GET /api/vacation-balances/employees/:employeeId/summary-conciliation` | GET | `vacation-balances.read` | Resumen conciliado: reconocido, reservado, consumido, disponible |
| Reportes | `GET /api/vacation-balances/year-closures/:year/conciliation` | GET | `vacation-balances.read` | Conciliación a nivel de gestión/año |
| Reportes | `GET /api/audit-logs` con filtros | GET | `audit.read` | Logs de auditoría para conciliación |

### 8.3 Lógica de conciliación

La conciliación considera:

1. **Saldo reconocido:** Suma de todos los movimientos `DEVENGAMIENTO` con fecha efectiva ≤ hoy
2. **Saldo reservado:** Suma de movimientos `RESERVA` aún no consumidas (`status = 'ACTIVA'` o `'LIBERADA'` pero no `'CONSUMIDA'`)
3. **Saldo consumido:** Suma de movimientos `CONSOLIDACION` (definitivo)
4. **Saldo disponible:** ` Reconocido - Reservado - Consumido`
5. **Verificación:** Que `Disponible >= 0` y que no haya saldos negativos

### 8.4 Reportes por rol

- **FUNCIONARIO:** Ve solo su propio resumen y movimientos
- **APROBADOR:** Ve resúmenes de sus subordinados vigentes
- **RRHH:** Ve resúmenes de todos los funcionarios, con filtros por año, tipo de boleta, rango de fechas
- **ADMIN:** Ve todos los reportes, con exportación y filtros avanzados

---

## 2. Decisiones y alcance

### 2.1 No es control de asistencia

- Los reportes **no** incluyen llegada, salida, almuerzo, refrigerio ni marcaciones reales
- **No** se generan reportes de asistencia diaria (fuera de alcance del proyecto)
- Los reportes se enfocan en **saldos, consumos, reservas y conciliaciones**

### 2.2 Siguen usando NUMERIC/DECIMAL

- Todos los saldos, días y tasas usan `NUMERIC(16,6)` en PostgreSQL
- Nunca `float/real` para dinero o saldos administrativos
- Aritmética escalada con `BigInt` en el backend

### 2.3 Conciliación atómica

- Los reportes de conciliación se calculan en transacciones PostgreSQL
- Se bloquea la fila del empleado (`SELECT ... FOR UPDATE`) para lecturas consistentes
- Se verifica la invariante: `disponible >= 0` nunca

### 2.4 Feature flag opcional

- Los endpoints de conciliación pueden estar detrás de un parámetro `conciliation_enabled`
- Permite activar/desactivar según definición institucional

---

## 3. Esquema de base de datos propuesto (migración `0008`)

### 3.1 Función de conciliación

No se añade nueva tabla, sino se crean funciones/queries para la conciliación:

```sql
-- Función para obtener resumen conciliado de un empleado
CREATE OR REPLACE FUNCTION build_conciliation_summary(
  p_employee_id UUID,
  p_year INTEGER DEFAULT NULL
)
RETURNS TABLE (
  employee_id UUID,
  year INTEGER,
  recognized_days NUMERIC(16,6),
  reserved_days NUMERIC(16,6),
  consumed_days NUMERIC(16,6),
  available_days NUMERIC(16,6),
  recognized_scaled BIGINT,
  reserved_scaled BIGINT,
  consumed_scaled BIGINT,
  available_scaled BIGINT
) LANGUAGE plpgsql AS
$$
BEGIN
  RETURN QUERY
  SELECT
    e.id AS employee_id,
    v.calendar_year AS year,
    -- Reconocido: movimientos DEVENGAMIENTO con fecha efectiva no futura
    COALESCE(SUM(CASE WHEN l.movement_type = 'DEVENGAMIENTO' AND l.effective_date <= CURRENT_DATE THEN l.amount_days ELSE 0 END), 0)::NUMERIC(16,6) AS recognized_days,
    COALESCE(SUM(CASE WHEN l.movement_type = 'RESERVA' AND l.status != 'CONSUMIDA' THEN l.amount_days ELSE 0 END), 0)::NUMERIC(16,6) AS reserved_days,
    COALESCE(SUM(CASE WHEN l.movement_type = 'CONSOLIDACION' THEN l.amount_days ELSE 0 END), 0)::NUMERIC(16,6) AS consumed_days,
    -- Disponible = Reconocido - Reservado - Consumido
    (COALESCE(SUM(CASE WHEN l.movement_type = 'DEVENGAMIENTO' AND l.effective_date <= CURRENT_DATE THEN l.amount_days ELSE 0 END), 0)::NUMERIC(16,6)
     - COALESCE(SUM(CASE WHEN l.movement_type = 'RESERVA' AND l.status != 'CONSUMIDA' THEN l.amount_days ELSE 0 END), 0)::NUMERIC(16,6)
     - COALESCE(SUM(CASE WHEN l.movement_type = 'CONSOLIDACION' THEN l.amount_days ELSE 0 END), 0)::NUMERIC(16,6)) AS available_days,
    -- Escalados para precisión
    ROUND(
      (COALESCE(SUM(CASE WHEN l.movement_type = 'DEVENGAMIENTO' AND l.effective_date <= CURRENT_DATE THEN l.amount_days ELSE 0 END), 0)::NUMERIC(16,6)
       - COALESCE(SUM(CASE WHEN l.movement_type = 'RESERVA' AND l.status != 'CONSUMIDA' THEN l.amount_days ELSE 0 END), 0)::NUMERIC(16,6)
       - COALESCE(SUM(CASE WHEN l.movement_type = 'CONSOLIDACION' THEN l.amount_days ELSE 0 END), 0)::NUMERIC(16,6))
      * 1000000
    )::BIGINT AS available_scaled,
    -- ... más campos escalados
  FROM vacation_requests r
  JOIN employees e ON e.id = r.employee_id
  JOIN vacation_ledger l ON l.reference_id = r.id AND l.reference_type = 'VACATION_REQUEST'
  WHERE e.id = p_employee_id
    AND (p_year IS NULL OR r.calendar_year = p_year)
  GROUP BY e.id, v.calendar_year;
END;
$$;
```

### 3.2 Endpoints en routes

Nuevos endpoints en `vacation-balances.routes.ts`:

```typescript
router.get(
  '/:employeeId/conciliation',
  requirePermission('vacation-balances.read'),
  asyncHandler(async (req, res) => {
    const summary = await new VacationBalancesService(pool).buildConciliationSummary(
      req.params.employeeId,
      parseOptionalYear(req.query.year)
    );
    res.status(200).json(summary);
  }),
);

router.get(
  '/:employeeId/summary-conciliation',
  requirePermission('vacation-balances.read'),
  asyncHandler(async (req, res) => {
    const summary = await new VacationBalancesService(pool).getConciliationSummary(
      req.params.employeeId,
      parseOptionalYear(req.query.year)
    );
    res.status(200).json(summary);
  }),
);
```

### 3.3 Lógica en service

En `vacation-balances.service.ts`:

```typescript
async buildConciliationSummary(
  employeeId: string,
  year?: number,
): Promise<ConciliationSummary> {
  // Query conciliado usando la función SQL o query directo
  // Retorna: reconocido, reservado, consumido, disponible, escalado
}
```

---

## 4. Endpoints nuevos y rutas

### 4.1 Rutas en `vacation-balances.routes.ts`

```typescript
router.get(
  '/employees/:employeeId/conciliation',
  requirePermission('vacation-balances.read'),
  asyncHandler(async (req, res) => {
    const summary = await new VacationBalancesService(pool).buildConciliationSummary(
      req.params.employeeId,
      parseOptionalYear(req.query.year)
    );
    res.status(200).json(summary);
  }),
);

router.get(
  '/employees/:employeeId/summary-conciliation',
  requirePermission('vacation-balances.read'),
  asyncHandler(async (req, res) => {
    const summary = await new VacationBalancesService(pool).getConciliationSummary(
      req.params.employeeId,
      parseOptionalYear(req.query.year)
    );
    res.status(200).json(summary);
  }),
);

router.get(
  '/year-closures/:year/conciliation',
  requirePermission('vacation-balances.read'),
  asyncHandler(async (req, res) => {
    const summary = await new VacationBalancesService(pool).buildYearConciliationSummary(
      parseYear(req.params.year)
    );
    res.status(200).json(summary);
  }),
);
```

### 4.2 Rutas en `audit-logs` (ya existen, solo agregar filtros)

Los filtros adicionales para conciliación en `GET /api/audit-logs`:

- `employeeId` filtro por funcionario
- `movementType` filtro por tipo de movimiento (SALDO_INICIAL, RESERVA, CONSOLIDACION, DEVENGAMIENTO, AJUSTE)
- `startDate` / `endDate` rango de fechas

---

## 5. Pruebas necesarias

### 5.1 Pruebas de conciliación

- `buildConciliationSummary` retorna valores correctos para empleado con saldos normales
- `buildConciliationSummary` retorna `available_days = 0` cuando todo está consumido
- `buildConciliationSummary` detecta saldos negativos (error)
- Conciliación por año específico filtra correctamente
- Conciliación sin año (todos los años) retorna registro por cada año

### 5.2 Pruebas de reportes por rol

- FUNCIONARIO ve solo su propio resumen (403 para ajeno)
- APROBADOR ve resúmenes de subordinados vigentes
- RRHH ve todos los funcionarios (con filtro opcional)
- ADMIN ve todos sin restricciones

### 5.3 Pruebas de integridad

- Conciliación idempotente (mismo resultado en llamadas repetidas)
- Consistencia con `GET /api/vacation-balances/employees/:id/summary` tradicional
- No hay saldo negativo en ningún caso de prueba

---

## 6. Pendientes y riesgos

| # | Tema | Estado |
|---|------|--------|
| #1 | Fórmula exacta de conciliación (considerar arrastre entre gestiones) | Pendiente definición |
| #2 | Política de qué cuenta como "consumido" vs "reservado" en rangos de fecha | Pendiente RRHH |
| #3 | Formato de reporte (PDF, Excel, CSV, pantalla) | Pendiente definición institucional |
| #4 | Exportación de reportes | Pendiente definición |
| #5 | Filtros avanzados en audit-logs (movementType, ranges) | Pendiente implementación |
| #6 | Feature flag `conciliation_enabled` | Pendiente parámetro sistema |

---

## 7. Cumplimiento de reglas

- Se trabajará en rama local `etapa-8` desde `etapa-7`
- No se instalarán librerías nuevas (usar `pg` nativo y SQL)
- No se crearán pull requests (prohibido por AGENTS.md)
- Los saldos y tasas seguirán usando `NUMERIC/DECIMAL` y aritmética escalada
- La conciliación no entrará en control de asistencia real (fuera de alcance)
- La funcionalidad quedará detrás de permisos y optionally feature flags

**No se creó ningún pull request.** (regla repetida)

---

## 8. Próximos pasos

1. Crear migración `0008_etapa8_conciliacion.sql` con funciones de conciliación
2. Ampliar `vacation-balances.service.ts` con `buildConciliationSummary` y `getConciliationSummary`
3. Crear rutas en `vacation-balances.routes.ts` nuevos endpoints
4. Actualizar `vacation-balances.md` documentación API
5. Crear `Etapa8-pages.spec.ts` con pruebas frontend (si corresponde)
6. Ejecutar `npm run test`, `npm run lint`, `npm run build` para verificar
7. Hacer push y entregar informe final

---

Siguiendo las indicaciones del plan y AGENTS.md. La Etapa 8 comenzará en la rama `etapa-8` sobre `etapa-7`, sin pull request, y con la confirmación final de "No se creó ningún pull request."