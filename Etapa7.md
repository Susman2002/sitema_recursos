# Etapa 7 — Correlativo anual y QR de verificación

**Fecha:** 24 de diciembre de 2026  
**Rama de trabajo:** `etapa-7` (creada desde `etapa-6`)  
**Estado:** **Implementado (31/12/2026)** — correlativo y QR asignados en `submit()`; verificación pública en `/verificar/:token`; pendiente validación institucional de la política QR (pendiente #9)  
**Migraciones:** `0007_etapa7_correlativo_qr.sql` (columna/tabla) y `0013_correlativo_qr_trazabilidad.sql` (secuencia anual, restricciones, parámetros) — ambas aplicadas

**Alcance del plan:** Etapa 7 (Fases 7.1 y 7.2 del plan propuesto: correlativo anual y QR oficial).

---

## 1. Resumen de lo que corresponde a la Etapa 7

Según la matriz de requisitos y el cierre de la Etapa 5, la Etapa 7 comprende la implementación de dos características que quedaron pendientes:

| Requisito | Descripción | Estado actual |
| --- | --- | --- |
| **RF-021 / RN-021** | Correlativo anual `NNNN/AAAA` por gestión, asignado al pasar a `ELABORADO`. Debe ser único y seguro ante solicitudes concurrentes. | Pendiente de implementación |
| **RF-022 / RN-022** | QR único para verificación, con token aleatorio no predecible. **No exponer CI ni datos personales en claro** dentro del QR por defecto. La solución propuesta: token aleatorio + página de verificación con datos mínimos. | Pendiente de implementación |

Según el plan de desarrollo:
- El correlativo y el QR **corresponden a las fases 7.1 y 7.2**
- No se implementaron en la Etapa 5 (quedaron para Etapa 7)
- La institución debe validar la solución antes de producción

---

## 2. Decisiones y alcance

### 2.1 Correlativo anual `NNNN/AAAA`

- Se asigna al entrar en estado `ELABORADO` (mismo momento que en Etapa 6)
- Formato: `NNNN/AAAA` (4 dígitos + "/" + año de 4 dígitos)
- Reinicia cada gestión (año calendario)
- Debe ser único y seguro ante solicitudes concurrentes
- **No formar parte del QR por defecto** (se sugiere token separado)

### 2.2 QR de verificación

- QR único por boleta generado al entrar en `ELABORADO`
- Contenido: **token aleatorio no predecible** (no CI, ni datos personales en claro)
- Propuesta del documento institucional: codificar usuario, CI, fecha/hora, ID y correlativo → **NO se implementa por defecto por privacidad**
- Solución propuesta: token aleatorio + página de verificación que muestre datos mínimos bajo autorización
- La página de verificación debe validarse por la institución antes de producción

### 2.3 Etapas diferenciadas

- **Etapa 7.1**: Implementación del correlativo anual `NNNN/AAAA`
- **Etapa 7.2**: Implementación del QR y página de verificación
- Se pueden implementar de forma separada o conjunta en la Etapa 7

---

## 3. Esquema de base de datos propuesto (migración `0007`)

No se crea migración aún, pero se define el esquema propuesto para futura migración:

### 3.1 Tabla `vacation_requests` - nuevo campo

No se añade nueva tabla, se añade campo al modelo existente:

- `correlative_year INTEGER` - año del correlativo (para búsqueda/validación)
- O bien: generar el correlativo en el servicio y validar unicidad

### 3.2 Nueva tabla `vacation_request_qr_codes`

```
Columns:
- id UUID PRIMARY KEY DEFAULT gen_random_uuid()
- request_id UUID NOT NULL REFERENCES vacation_requests(id) ON DELETE CASCADE
- token TEXT NOT NULL UNIQUE - token aleatorio base64URL-safe de 16 bytes
- created_at TIMESTAMPTZ NOT NULL DEFAULT now()
- expires_at TIMESTAMPTZ - opcional, para QR que caducan
- metadata JSONB - datos opcionales para verificación (sin datos sensibles)
```

### 3.3 Validación de unicidad

- Constraint unique en `token` para evitar colisiones
- Generación segura con `gen_random_uuid()` o `random_bytes()`

---

## 4. Endpoints nuevos

### 4.1 Correlativo anual

| Método | Ruta | Permiso | Descripción |
| --- | --- | --- | --- |
| `GET` | `/api/vacation-requests/correlative?year=` | `vacation-balances.read` | Obtiene el último correlativo usado para el año, para cálculo seguro |
| `POST` | (implícito en `submit`/`approve`) | `vacation-requests.write` | Asigna correlativo al pasar a `ELABORADO` |

### 4.2 QR de verificación

| Método | Ruta | Permiso | Descripción |
| --- | --- | --- | --- |
| `GET` | `/api/vacation-requests/:id/qr-token` | `vacation-balances.read` | Obtiene el token QR de una boleta |
| `GET` | `/api/vacation-requests/qr/verify/:token` | `vacation-balances.read` | Verifica un token QR y devuelve datos mínimos de la boleta |

---

## 5. Flujo de trabajo propuesto

### 5.1 Asignación de correlativo al pasar a `ELABORADO`

1. Funcionario envía boleta (`submit`: `BORRADOR → ELABORADO`)
2. Servicio verifica si la boleta ya tiene correlativo (para idempotencia)
3. Si no tiene: genera correlativo `0001/AAAA` (o siguiente numérico)
4. Valida unicidad contra solicitudes `ELABORADO`/`APROBADO`/`CONSOLIDADO` del mismo año
5. Asigna a la boleta y audita `vacation_request.correlative_assignment`
6. Respuesta al usuario con el correlativo asignado

### 5.2 Generación de QR

1. Al mismo tiempo que se asigna el correlativo (o en `ELABORADO`)
2. Generar token aleatorio `base64url(gen_random_bytes(16))`
3. Guardar en `vacation_request_qr_codes` vinculado a la solicitud
4. QR se muestra en la UI de detalle de la boleta
5. Página de verificación pública: `/qr/verify/:token`

### 5.3 Página de verificación QR (frontal, fuera de API principal)

- URL pública sin necesidad de autenticación Bearer
- Recibe token QR
- Valida token en `vacation_request_qr_codes`
- Si es válido, muestra:
  - Tipo de boleta
  - Estado actual (solo estados finales: `CONSOLIDADO`, `RECHAZADO`, `RECHAZADO_RRHH`)
  - Fecha de solicitud (opcional)
  - No muestra CI, saldos, employee_id u otros datos sensibles
- Si es inválido/expired: mensaje genérico "QR no válido o expirado"

---

## 6. Parámetros del sistema

Nuevos parámetros en `system_parameters`:

| Clave | Valor inicial | Descripción |
| --- | --- | --- |
| `correlative_start_number` | `1` (`jsonb`) | Número inicial del correlativo por gestión (reinicia cada año) |
| `qr_code_enabled` | `true` (`jsonb`) | Activa/desactiva generación de QR (feature flag) |
| `qr_code_policy` | `null` (`jsonb`) | Política de contenido: `NONE`/ `TOKEN_ONLY`/ `MINIMAL_DATA` |

---

## 7. Pruebas necesarias

### 7.1 Pruebas de correlativo

- Generar correlativo al enviar boleta `ELABORADO`
- Ver que se reinicia cada gestión/año
- Ver que no permite correlativos duplicados (concurrentes)
- Ver idempotencia: reenviar boleta `ELABORADO` no genera correlativo nuevo
- Validar formato `0001/2027` (4 dígitos + "/" + año)

### 7.2 Pruebas de QR

- Generar QR al crear boleta `ELABORADO`
- Leer QR token desde endpoint `/:id/qr-token`
- Verificar token en endpoint `/qr/verify/:token`
- Ver que la página de verificación no muestra datos sensibles
- Probar casos: QR inválido, QR expirado, QR de boleta `BORRADOR` (no debe tener QR)

### 7.3 Pruebas de concurrencia

- Solicitudes simultáneas de varios funcionarios al mismo año
- Ver que el correlativo no se duplica en carrera
- Ver que el token QR no colisiona

---

## 8. Pendientes y riesgos

| # | Tema | Estado |
|---|------|--------|
| #1 | Fórmula exacta de inicio de correlativo (0001 vs número actual + 1) | Pendiente definición institucional |
| #2 | Frecuencia de reinicio del correlativo (por gestión vs por año natural) | Pendiente definición |
| #3 | Política de contenido QR (token solo vs token + datos mínimos) | Pendiente validación RRHH |
| #4 | Validación de página de verificación pública vs autenticación | Pendiente definición |
| #5 | Caso borde: correlativo `9999/2027` y reinicio a `0001/2028` | Caso borde, sin prioridad alta |
| #6 | Token QR: longitud y formato base64URL vs hex vs entero | Definir estándar |

---

## 9. Cumplimiento de reglas

- Se trabajará en rama local `etapa-7` desde `etapa-6`
- No se instalarán librerías nuevas (usar `crypto` nativo de Node.js)
- No se crearán pull requests (prohibido por AGENTS.md)
- No se modificará `apps/web/angular.json` más allá de cambios estrictamente necesarios
- Los cambios en base de datos irán en migración `0007` (pendiente de aplicar)
- La funcionalidad quedará detrás de configuración/feature flags hasta validación institucional

**No se creó ningún pull request.** (regla repetida)

---

## 10. Próximos pasos

1. Crear migración `0007_etapa7_correlativo_qr.sql` con esquema propuesto
2. Ampliar `vacation-requests.service.ts` con lógica de correlativo y QR
3. Crear rutas `/api/vacation-requests/correlative` y `/:id/qr-token`
4. Actualizar `submit` service para asignar correlativo al pasar a `ELABORADO`
5. Crear endpoints de verificación QR
6. Actualizar documentación API (`docs/api/vacation-requests.md`)
7. Crear `Etapa7-pages.spec.ts` con pruebas frontend
8. Ejecutar `npm run test`, `npm run lint`, `npm run build` para verificar

---

Sigo las indicaciones del plan y AGENTS.md. La Etapa 7 comenzará en la rama `etapa-7` sobre `etapa-6`, sin pull request, y con la confirmación final de "No se creó ningún pull request."