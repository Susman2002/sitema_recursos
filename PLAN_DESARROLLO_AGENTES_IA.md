# Plan de desarrollo por agentes de IA
## Sistema de Gestión de Recursos Humanos – Módulo de Boletas de Permiso y Vacaciones

**Institución:** AGEMED – Bolivia  
**Versión:** 1.1  
**Fecha:** 21 de diciembre de 2026  
**Cambios 1.1:** antigüedad, feriados, vacación a cuenta, rechazo automático, jerarquía y docencia. Ante una diferencia, prevalece `AGENTS.md`.  
**Stack obligatorio:** Angular + PrimeNG, Express + Node.js, PostgreSQL  
**Organización:** Monorepo  
**Modalidad:** Desarrollo incremental coordinado por agentes de IA

---

## 1. Propósito y alcance

Construir la primera fase del Sistema de Gestión de Recursos Humanos para administrar:

1. Permiso con goce de haberes.
2. Dos horas administrativas.
3. Vacación a cuenta.
4. Vacación programada.

El sistema debe permitir parametrización por Recursos Humanos (RR. HH.), administración de funcionarios, usuarios, departamentos, relaciones jerárquicas, horarios, antigüedad/CAS, saldos, solicitudes, aprobaciones, consolidación, reprogramaciones, QR de verificación y reportes administrativos.

### Fuera de alcance de esta fase

- Control de asistencia diaria.
- Generación de planillas de asistencia.
- Integración o cruce automático con relojes biométricos.
- Administración de marcaciones como sistema de reloj.
- Bonos especiales por antigüedad superior a diez años.

El sistema puede mostrar y aplicar reglas administrativas de tolerancia y marcados que correspondan a una boleta, pero no debe convertirse en un sistema de asistencia.

## 2. Principios de ejecución para agentes

1. Trabajar por etapas y fases pequeñas, verificables y con entregables.
2. Antes de modificar código, inspeccionar el repositorio, leer `AGENTS.md`, revisar scripts, dependencias, convenciones y pruebas existentes.
3. No reemplazar ni reescribir archivos completos cuando una modificación localizada sea suficiente.
4. No introducir reglas de negocio no confirmadas. Marcar las dudas como `PENDIENTE_RRHH` y hacerlas configurables cuando corresponda.
5. Toda regla de negocio debe implementarse en backend. Angular solo presenta información y mejora la experiencia; nunca es la autoridad de validación.
6. Las operaciones críticas deben ser transaccionales y seguras ante concurrencia.
7. Mantener auditoría de cambios administrativos y transiciones de estado.
8. Mantener documentación y pruebas actualizadas con cada fase.
9. No hacer pull requests bajo ninguna circunstancia. La prohibición y su procedimiento están detallados en `AGENTS.md`.
10. No desplegar en producción, ejecutar migraciones destructivas ni cargar datos reales sin autorización explícita.

---

## 3. Arquitectura y estructura del monorepo

### 3.1 Estructura propuesta

```text
rrhh-sistema/
├── AGENTS.md
├── README.md
├── PLAN_DESARROLLO_AGENTES_IA.md
├── package.json
├── pnpm-workspace.yaml
├── .gitignore
├── .editorconfig
├── .env.example
├── docker-compose.yml
├── infra/
│   ├── postgres/
│   ├── reverse-proxy/
│   └── scripts/
├── docs/
│   ├── requisitos/
│   ├── arquitectura/
│   ├── decisiones/
│   ├── modelo-datos/
│   ├── api/
│   ├── pruebas/
│   └── operacion/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── config/
│   │   │   ├── database/
│   │   │   ├── middlewares/
│   │   │   ├── modules/
│   │   │   ├── shared/
│   │   │   ├── app.ts
│   │   │   └── server.ts
│   │   ├── migrations/
│   │   ├── seeds/
│   │   ├── tests/
│   │   └── package.json
│   └── web/
│       ├── src/
│       ├── angular.json
│       └── package.json
└── packages/
    ├── contracts/
    └── config/
```

Se puede ajustar la estructura si el repositorio ya tiene una organización válida. No duplicar aplicaciones ni mover archivos sin necesidad.

### 3.2 Tecnologías

- **Frontend:** Angular, TypeScript, PrimeNG, PrimeIcons y formularios reactivos.
- **Backend:** Node.js, Express y TypeScript.
- **Base de datos:** PostgreSQL.
- **Acceso a datos:** seleccionar un ORM o query builder (por ejemplo Prisma o TypeORM) después de inspeccionar el repositorio. Documentar la decisión; no mezclar varios.
- **Autenticación:** JWT con estrategia segura de renovación o sesiones según decisión arquitectónica documentada. No almacenar contraseñas en texto plano.
- **Validación:** esquemas de validación compartidos o equivalentes en backend; validar siempre de nuevo en servidor.
- **Pruebas:** pruebas unitarias, integración API/BD y pruebas E2E del flujo crítico.
- **Contenedores:** Docker y Docker Compose para desarrollo y despliegue institucional.
- **Monorepo:** pnpm workspaces recomendado; npm workspaces es aceptable si el repositorio ya lo utiliza.

### 3.3 Límites de arquitectura

- Angular consume la API Express; no accede directamente a PostgreSQL.
- La API organiza la lógica por módulos y capas: rutas/controladores, servicios de aplicación, dominio/reglas y repositorios.
- Las reglas de vacaciones, permisos, saldos, reservas y estados deben vivir en servicios de dominio del backend.
- Los contratos HTTP y DTO deben estar documentados.
- No crear microservicios para esta primera fase: mantener un backend modular dentro del monolito lógico.
- No almacenar secretos en el repositorio.
- Los entornos deben separar configuración local, pruebas y producción.

---

## 4. Roles y permisos

### 4.1 Roles funcionales

| Rol | Responsabilidades |
|---|---|
| `ADMIN` | Jefe de RR. HH. y administración global autorizada. Gestiona usuarios, configuración, parámetros y permisos administrativos. |
| `RRHH` | Personal autorizado de RR. HH. Gestiona funcionarios, horarios, CAS, saldos, revisión y consolidación de boletas, reprogramaciones y reportes. Puede haber múltiples usuarios RR. HH. |
| `APROBADOR` | Inmediato superior asignado a una unidad o funcionario. Revisa y aprueba o rechaza boletas de sus subordinados. |
| `FUNCIONARIO` | Consulta su información y saldo; crea, edita y envía sus boletas; consulta su historial; solicita reprogramaciones. |

Un usuario puede tener más de una asignación funcional si la institución lo autoriza, pero las acciones deben quedar identificadas y auditadas. No asumir que todos los usuarios RR. HH. son administradores.

### 4.2 Reglas de autorización

- Aplicar control de acceso en backend para cada endpoint y acción.
- Un funcionario solo consulta sus propios datos y boletas, salvo permisos administrativos explícitos.
- Un aprobador solo opera solicitudes de funcionarios que estén bajo su responsabilidad vigente.
- RR. HH. solo accede a operaciones propias del módulo y a los ámbitos autorizados.
- `ADMIN` debe ser un permiso privilegiado y auditado; no usarlo como sustituto de controles específicos.
- No confiar en el rol, ID de usuario o ID de funcionario enviados por el navegador.
- Registrar quién ejecutó cada acción, cuándo, desde qué entidad y el resultado.

---

## 5. Reglas de negocio consolidadas

### 5.1 Tipos de boleta

#### A. Permiso con goce de haberes

- Duración: medio día hábil o un día hábil completo.
- Máximo: 2 días por gestión anual.
- Requiere adjuntar nota o documento de respaldo digitalizado.
- La tolerancia institucional correcta indicada por el usuario es de 5 minutos. La aplicación exacta por tipo de marcado debe validarse con RR. HH./RIP.
- El sistema no registra asistencia ni reemplaza al reloj biométrico.

#### B. Dos horas administrativas

- Bloques permitidos: 30, 60, 90 o 120 minutos.
- Máximo: 120 minutos acumulados por mes.
- El límite mensual se calcula sobre boletas consolidadas por RR. HH.
- Trámite normal: la boleta debe elaborarse y aprobarse por el inmediato superior con al menos 24 horas de anticipación al uso.
- Menos de 24 horas: modalidad de emergencia y justificación obligatoria.
- Marcados según ubicación del permiso:
  - Inicio o final de jornada: un marcado según corresponda.
  - En medio de la jornada: marcado de salida y retorno/entrada.
- Tolerancia de 5 minutos; la aplicación exacta requiere validación normativa.
- No generar planillas ni calcular asistencia real.

#### C. Vacación a cuenta

- Consume el mismo saldo general de vacaciones que la vacación programada.
- Máximo: 5 días por gestión anual.
- No es préstamo de días futuros: solo puede utilizar saldo ya disponible.
- Se solicita con al menos 24 horas de anticipación; con menos no se acepta.
- Permite medio día o día completo según la jornada aplicable.
- Requiere justificación adecuada.
- Obliga a solicitar posteriormente una reprogramación de las vacaciones programadas afectadas.
- La reprogramación se solicita directamente a RR. HH., no al inmediato superior.
- RR. HH. aprueba o rechaza la reprogramación; el cambio solo se aplica después de su aprobación.

#### D. Vacación programada

- Consume el mismo saldo general de vacaciones.
- Puede utilizar desde un día hasta el total de saldo disponible y no comprometido, sujeto a las reglas de planificación institucional.
- La programación se realiza para la gestión siguiente, solo con días ya presentes en el saldo disponible.
- No se pueden comprometer días futuros que todavía no se hayan devengado.
- Requiere justificación adecuada.
- El funcionario puede solicitar modificaciones; RR. HH. debe aprobarlas para que surtan efecto.

### 5.2 Antigüedad y escala anual

| Antigüedad reconocida | Derecho anual |
|---|---:|
| Desde 1 año y menos de 2 | 15 días |
| Desde 2 años y menos de 5 | 20 días |
| Desde 5 años en adelante | 30 días |

- A partir de más de 10 años se mantienen 30 días anuales.
- Los bonos especiales posteriores a diez años no pertenecen al alcance de este sistema.
- La fecha base de antigüedad debe ser la registrada y validada por RR. HH.
- CAS y antigüedad deben conservar historial y evidencia documental.
- Los tramos y tasas deben poder configurarse sin cambiar código.
- Probar fronteras: día anterior, día exacto y siguiente a 1, 2 y 5 años. A los 2 exactos corresponden 20 días; a los 5 exactos, 30.

### 5.3 Acumulación diaria de vacaciones

Tasas indicadas por el responsable, configurables y con riesgo matemático por confirmar:

| Escala | Tasa diaria propuesta | Referencia mensual | Derecho anual |
|---|---:|---:|---:|
| 15 días | 0.0625 | 1.25 | 15 |
| 20 días | 0.0835 | 1.67 | 20 |
| 30 días | 0.1250 | 2.50 | 30 |

**Advertencia matemática obligatoria:** con 240 días laborables de referencia, `0.0835 × 240 = 20.04`, no 20 exactos. La tasa exacta para 20 días sobre 240 días sería aproximadamente `0.0833333333`. No cambiar silenciosamente el valor indicado por el usuario: RR. HH. debe confirmar la tasa oficial y el método de redondeo antes de activar el cálculo automático.

- La acumulación se ha planteado por días laborables de lunes a viernes, con una referencia aproximada de 20 días al mes.
- No asumir que todos los meses tienen exactamente 20 días laborables.
- Un año tiene cerca de 261 días L-V: 261 × 0.0625 = 16.3, más que 15. Confirmar si hay tope anual.
- El calendario laboral institucional y feriados deben formar parte del cálculo si RR. HH. confirma esa metodología.
- Utilizar precisión decimal suficiente en PostgreSQL; no usar `float`/`real` para saldos.
- Definir política de redondeo, precisión y momento de contabilización con RR. HH.
- El saldo arrastrado de una gestión a otra se conserva.
- Los días futuros no devengados no son saldo disponible.
- Mantener libro de movimientos de saldo; no modificar saldos históricos sin asiento compensatorio y auditoría.

### 5.4 Horarios

RR. HH. asigna y mantiene los horarios de cada funcionario, con vigencia desde/hasta e historial.

| Tipo | Regla conocida |
|---|---|
| Continuo | Intervalo de 8 horas. Incluye 60 minutos de refrigerio dentro del intervalo. Para medio día, el usuario confirmó 8 horas: 4 horas. |
| Discontinuo | 8 horas de trabajo en dos turnos, con descanso mínimo de 2 horas que no computa como trabajo. Medio día: 4 horas. |
| Estudiantil/docencia | 2 horas de tolerancia en franja establecida para clases, con reposición de 1 hora. Tolerancia de marcado de 5 min. Valores editables. Medio día pendiente. |
| Lactancia | 7 horas efectivas diarias. Medio día: 3,5 horas. |

Ejemplos informados:
- Continuo: 08:00–16:00 o 08:30–16:30.
- Discontinuo: 08:00–12:00 y 14:00–18:00; o 08:30–12:30 y 14:30–18:30.
- Docencia/clases 08:30–10:30: trabajo 10:30–12:30 y 14:30–19:30.
- Docencia/clases 16:30–18:30: trabajo 07:30–12:30 y 14:30–16:30.
- Lactancia: 09:30–12:30 y 14:30–18:30; o 08:30–12:30 y 14:30–17:30.

El sistema no administra hora real de llegada, salida, almuerzo ni refrigerio, y no se conecta a biométricos. Para horario estudiantil/docencia no implementar cálculo de medio día hasta recibir la definición de RR. HH.

### 5.5 Calendario laboral y feriados

- Debe existir calendario laboral institucional y lista oficial de feriados (RR. HH. la entregará).
- Solo cuentan días de lunes a viernes; sábados y domingos no descuentan.
- No se piden permisos ni vacaciones en un feriado, y un feriado nunca descuenta saldo.
- **Contradicción pendiente** para un feriado dentro de un rango de vacaciones: `EXCLUIR` (10 días L-V con 1 feriado = 9) o `BLOQUEAR` (no permitir el envío). Parámetro sin valor por defecto; mientras no se defina, no se envían rangos con feriados.
- Mostrar al usuario la razón de todo bloqueo.

### 5.6 Estados y flujo de boletas

Estados oficiales, sin añadir `AUTORIZADO`, `OBSERVADO` ni `ANULADO` (no existe anulación):

| Estado | Actor | Acción |
|---|---|---|
| `BORRADOR` | Funcionario | Puede modificar o eliminar. Sin correlativo oficial, QR oficial ni reserva de saldo. |
| `ELABORADO` | Funcionario | Envía. Se asigna correlativo anual y QR. Se bloquea edición/eliminación por funcionario. Se reserva el saldo si la boleta consume vacaciones. |
| `APROBADO` | Inmediato superior | Aprueba y deriva a RR. HH. La reserva continúa. |
| `RECHAZADO` | Inmediato superior | Termina el trámite; libera reserva; no descuenta saldo. |
| `CONSOLIDADO` | RR. HH. | Validación final; la reserva se convierte en descuento definitivo. |
| `RECHAZADO_RRHH` | RR. HH. | Rechazo con motivo obligatorio; libera reserva; no descuenta saldo. |

Reglas:
- Sin respuesta del superior, la boleta `ELABORADO` pasa a `RECHAZADO` (actor `SISTEMA`, con motivo) y libera la reserva una sola vez. Plazo configurable, pendiente; la tarea queda desactivada hasta definirlo.
- Todos dependen de un superior. Un aprobador emite sus boletas y decide las de sus subordinados, nunca las propias.
- La boleta no puede ser editada ni eliminada por el funcionario después de `ELABORADO`.
- El funcionario puede tener como máximo una boleta activa del mismo tipo desde `ELABORADO` hasta que tenga resolución terminal (`RECHAZADO`, `CONSOLIDADO` o `RECHAZADO_RRHH`). La restricción continúa mientras esté `APROBADO`.
- La reserva de vacaciones comienza en `ELABORADO`, no en `APROBADO`.
- Al consolidar, no volver a descontar un saldo que ya estaba reservado: convertir la reserva en consumo definitivo dentro de una transacción.
- Al rechazar, liberar la reserva una sola vez.
- Las boletas sin consumo de vacaciones no deben crear reservas de vacaciones.
- La regla de bloqueo por tipo y la reserva por saldo son controles diferentes. Una reserva debe considerar todas las solicitudes que consumen el mismo saldo, sin importar el tipo de boleta.

### 5.7 Correlativo anual y QR

- Número oficial: cuatro dígitos más gestión, por ejemplo `0001/2027`.
- Se asigna al enviar y pasar a `ELABORADO`, no durante el borrador.
- Reinicia cada gestión.
- La generación debe ser segura ante concurrencia y garantizar unicidad por gestión.
- Cada boleta enviada obtiene QR verificable.
- El documento institucional original propone incluir usuario, CI, fecha/hora, identificador y correlativo dentro del QR.
- **Recomendación de seguridad:** no exponer CI ni otros datos personales directamente en el QR. Preferir un token aleatorio no predecible que apunte a una página de verificación autenticada o pública con datos mínimos autorizados. Esta decisión debe validarse con la institución antes de producción.
- El identificador de verificación no debe permitir enumerar boletas ni alterar su contenido.
- La página de verificación debe indicar autenticidad/estado sin divulgar datos personales innecesarios.

### 5.8 Reprogramaciones

- La reprogramación es un trámite separado de la boleta original.
- El funcionario la presenta directamente a RR. HH.
- RR. HH. aprueba o rechaza.
- El cambio de fechas solo se aplica cuando RR. HH. aprueba.
- Conservar programación anterior, nueva propuesta, motivo, solicitante, revisor, fechas y decisión.
- No borrar ni sobrescribir el historial anterior.
- El sistema debe poder relacionar la reprogramación con la boleta a cuenta que la originó, cuando corresponda.
- Reglas de plazo, tratamiento de varias solicitudes pendientes y motivo obligatorio deben quedar configurables o pendientes de definición.

### 5.9 Saldos, reservas y movimientos

Mantener como mínimo:
- Saldo inicial cargado.
- Devengado.
- Saldo disponible.
- Saldo reservado.
- Saldo consumido/consolidado.
- Ajustes administrativos auditados.
- Arrastre entre gestiones.

Invariante conceptual:

`saldo_disponible = saldo_contabilizado - saldo_reservado - compromisos_vigentes`

La fórmula exacta debe documentar si el devengado se integra al saldo contabilizado o se representa por separado. No duplicar reservas ni consumos.

Todas las acciones que crean, liberan o convierten reservas deben ejecutarse con transacciones PostgreSQL, bloqueos o mecanismos equivalentes y restricciones de integridad. Probar solicitudes simultáneas.

---

## 6. Plan de desarrollo por etapas y fases

El orden de abajo es obligatorio salvo decisión documentada del responsable técnico. Cada fase debe terminar con pruebas, documentación y aceptación antes de iniciar la siguiente fase dependiente.

### ETAPA 0 — Preparación, descubrimiento y gobierno del proyecto

**Objetivo:** entender el repositorio, fijar decisiones técnicas y evitar que los agentes construyan sobre supuestos.

#### Fase 0.1 — Inspección del repositorio
Tareas:
- Revisar árbol de archivos, package manager, scripts, configuración, ramas y estado Git.
- Identificar código existente reutilizable y funcionalidades ya implementadas.
- Leer `AGENTS.md` y este plan.
- No borrar ni regenerar el proyecto por comodidad.
- Registrar riesgos, deuda técnica y dependencias.

Entregables:
- `docs/arquitectura/estado-inicial.md`
- Inventario de comandos y dependencias.
- Lista de funcionalidades existentes y faltantes.

Criterios de aceptación:
- Se conoce cómo instalar, ejecutar, probar y compilar cada aplicación.
- No se modificó código de producto durante la inspección.

#### Fase 0.2 — Matriz de requisitos y dudas
Tareas:
- Convertir las reglas de este documento y la nota interna en requisitos identificados (`RF-xxx`, `RN-xxx`, `RNF-xxx`).
- Marcar cada regla como `CONFIRMADA`, `CONFIGURABLE` o `PENDIENTE_RRHH`.
- Registrar diferencias entre documento institucional y aclaraciones posteriores del usuario.
- No resolver contradicciones con suposiciones.

Entregables:
- `docs/requisitos/matriz-requisitos.md`
- `docs/requisitos/pendientes-rrhh.md`
- Matriz de trazabilidad requisito → módulo → prueba.

Criterios:
- Cada regla crítica tiene fuente, estado y prueba prevista.
- Las dudas de vacaciones/feriados, tasa y docencia quedan explícitas.

#### Fase 0.3 — Decisiones de arquitectura
Tareas:
- Confirmar TypeScript en frontend y backend.
- Seleccionar ORM/query builder.
- Seleccionar estrategia de JWT, expiración y renovación.
- Definir convenciones de errores, logging, DTO y validación.
- Definir estrategia de migraciones.
- Definir política de ramas y commits sin PR.

Entregables:
- ADR en `docs/decisiones/`.
- Diagrama de arquitectura.
- Convenciones de código.

Criterios:
- Una sola solución por responsabilidad; no duplicar ORM ni validadores.
- Las decisiones están documentadas y aprobadas.

---

### ETAPA 1 — Fundaciones del monorepo e infraestructura local

**Objetivo:** obtener una base reproducible que todos los agentes puedan ejecutar.

#### Fase 1.1 — Monorepo
Tareas:
- Crear o adaptar workspaces.
- Crear `apps/api`, `apps/web`, `packages/contracts` y `infra`.
- Configurar TypeScript, lint, format y scripts raíz.
- Configurar variables de entorno y `.env.example`.
- Añadir `.gitignore` correcto.

Entregables:
- Monorepo instalable desde la raíz.
- Scripts `dev`, `build`, `lint`, `test` y `typecheck`.

Criterios:
- Instalación limpia en una máquina nueva siguiendo README.
- No hay secretos versionados.

#### Fase 1.2 — PostgreSQL y migraciones
Tareas:
- Configurar PostgreSQL local con Docker Compose.
- Crear conexión de backend por variables de entorno.
- Configurar migraciones y seeds solo de desarrollo.
- Añadir health checks.
- Definir backups/restauración para ambientes operativos.

Entregables:
- `docker-compose.yml`
- Primera migración vacía/base.
- Documentación de conexión y reset de base local.

Criterios:
- La API detecta la BD disponible/no disponible.
- Los cambios de esquema se aplican mediante migraciones reproducibles.

#### Fase 1.3 — Esqueleto Express y Angular
Tareas:
- Crear API Express con `/api/health`.
- Crear Angular con shell de aplicación, rutas, layout y PrimeNG.
- Configurar proxy local de Angular hacia API.
- Crear manejo global de errores y logging.
- Crear cliente HTTP tipado.

Entregables:
- API y frontend ejecutándose en paralelo.
- Pantalla inicial protegida aún no necesaria.
- Documentación de comandos.

Criterios:
- `GET /api/health` funciona.
- Angular carga y consume health check.
- Build de ambos proyectos funciona.

---

### ETAPA 2 — Modelo de datos, autenticación y control de acceso

**Objetivo:** establecer identidad, organización y configuración administrativa.

#### Fase 2.1 — Diseño de base de datos
Entidades candidatas (ajustar tras el modelo ER):
- `users`, `roles`, `permissions`, `user_roles`.
- `employees`/`funcionarios`.
- `departments`/unidades organizacionales.
- `employee_supervisors` o relación jerárquica con vigencia.
- `employment_records`/historial laboral.
- `cas_records`.
- `work_schedules`, `schedule_segments`, `employee_schedule_assignments`.
- `holiday_calendar`, `holidays`, `work_calendar_days`.
- `vacation_entitlements`/escalas configurables.
- `vacation_balances`, `vacation_ledger`, `vacation_reservations`.
- `requests`/boletas y tablas específicas por tipo o un modelo común bien tipado.
- `request_attachments`.
- `request_status_history`.
- `vacation_programs` y `reschedule_requests`.
- `annual_sequences`.
- `qr_verifications`.
- `audit_logs`, `system_parameters`.

Entregables:
- Diagrama ER.
- Diccionario de datos.
- Migraciones iniciales.

Criterios:
- Relaciones, claves foráneas, índices, restricciones y borrado lógico definidos.
- Decimales de saldos y tasas usan `NUMERIC/DECIMAL`, nunca flotantes.
- Fechas con zona horaria cuando representan instantes; fechas simples para días calendario.

#### Fase 2.2 — Usuarios y autenticación
Tareas:
- Login.
- Hash robusto de contraseñas.
- JWT con expiración y estrategia de renovación segura.
- Logout/invalidez de refresh token si se usa.
- Recuperación/cambio de contraseña conforme a política institucional.
- Middleware de autenticación.

Entregables:
- API de autenticación.
- Pantallas Angular de login.
- Pruebas de credenciales, expiración y acceso no autorizado.

Criterios:
- No se puede leer contraseña.
- Endpoints protegidos rechazan tokens ausentes, inválidos o expirados.
- No se almacenan tokens sensibles en almacenamiento inseguro sin evaluación de riesgo.

#### Fase 2.3 — Roles y permisos
Tareas:
- Implementar `ADMIN`, `RRHH`, `APROBADOR`, `FUNCIONARIO`.
- Proteger rutas de Angular como ayuda UX y endpoints en backend como control real.
- Crear asignación de inmediato superior.
- Soportar varios usuarios RR. HH.
- Definir alcance de acceso por unidad y subordinados.

Entregables:
- Matriz rol-permiso.
- Gestión de usuarios y roles.
- Pruebas negativas de autorización.

Criterios:
- Un funcionario no consulta datos ajenos.
- Un aprobador no revisa boletas fuera de su ámbito.
- RR. HH. y ADMIN tienen permisos diferenciados.

#### Fase 2.4 — Gestión de funcionarios y estructura institucional
Tareas:
- CRUD de funcionarios.
- CRUD de departamentos/unidades.
- Asignación de superior inmediato.
- Registro de fecha de ingreso y fecha reconocida de antigüedad.
- Historial de cambios y estado laboral.
- Importación controlada si se entrega planilla oficial.

Entregables:
- Pantallas de funcionarios, unidades y jerarquías.
- API y pruebas.
- Plantilla validada para importación.

Criterios:
- No hay duplicados por identificador institucional definido.
- Cambios jerárquicos conservan vigencia histórica.

---

### ETAPA 3 — Parametrización de RR. HH., horarios, CAS y calendario

**Objetivo:** permitir que RR. HH. administre las reglas que cambian sin despliegue.

#### Fase 3.1 — Administración de horarios
Tareas:
- CRUD de tipos de horario.
- Definir segmentos de jornada y descansos.
- Asignar horario a funcionario con fechas de vigencia.
- Implementar continuo, discontinuo y lactancia según reglas confirmadas.
- Configurar estudiantil/docencia con franjas, reposición y tolerancia editables; medio día pendiente.
- Guardar historial de asignaciones.
- No implementar asistencia real.

Criterios:
- Medio día: continuo 4 h; discontinuo 4 h; lactancia 3,5 h.
- Estudiantil/docencia no habilita cálculo de medio día sin definición aprobada.
- Las horas se calculan desde parámetros vigentes, no por texto fijo.

#### Fase 3.2 — Escalas CAS y derechos de vacaciones
Tareas:
- Configurar tramos de antigüedad y días anuales.
- Registrar CAS y evidencia.
- Implementar fronteras de §5.2 con pruebas.
- Configurar tramo superior a 10 años con 30 días, sin bonos especiales.
- Registrar versión/vigencia de reglas.

Criterios:
- Desde 1 año y menos de 2 = 15 días.
- 2 años exactos y menos de 5 = 20 días.
- 5 años exactos o más = 30 días, incluso después de 10.

#### Fase 3.3 — Parámetros de acumulación
Tareas:
- Crear administración de tasas diarias.
- Registrar los valores iniciales propuestos como configuración pendiente, no activarlos como norma definitiva sin validación.
- Definir precisión decimal y redondeo.
- Crear simulador de cálculo para RR. HH. con datos ficticios.
- Comparar resultado mensual/anual y documentar diferencia de `0.0835`.
- Activar motor solo cuando fórmula y calendario estén aprobados.

Criterios:
- No se generan saldos definitivos con fórmula no aprobada.
- Se puede cambiar la tasa con vigencia futura sin alterar movimientos pasados.
- Hay pruebas para año bisiesto, meses de distinta duración, feriados y fronteras de antigüedad una vez definida la fórmula.

#### Fase 3.4 — Calendario laboral y feriados
Tareas:
- CRUD de gestión/año laboral.
- CRUD de feriados oficiales.
- Definir días laborables.
- Bloquear solicitudes de permisos en feriados.
- Implementar el parámetro `EXCLUIR`/`BLOQUEAR` para feriados dentro de vacaciones, sin valor por defecto, con pruebas de ambas opciones.
- Permitir importación/edición auditada.

Criterios:
- El calendario se puede consultar por fecha.
- La validación de feriados se ejecuta en backend.
- Las reglas no confirmadas quedan bloqueadas o pendientes, no inventadas.

#### Fase 3.5 — Saldos iniciales
Tareas:
- Definir formato oficial de carga.
- Validar funcionario, gestión, saldo, saldo arrastrado y respaldo.
- Importar en modo de previsualización.
- Mostrar errores antes de confirmar.
- Crear movimientos iniciales trazables.
- Generar reporte de conciliación.

Criterios:
- No se modifica el saldo con una importación fallida.
- Cada saldo inicial tiene origen, fecha, usuario que carga y aprobación/autorización.
- Los saldos históricos cuadran con la planilla validada por RR. HH.

---

### ETAPA 4 — Motor de saldos, devengamiento y reservas

**Objetivo:** construir el núcleo financiero-administrativo de vacaciones con consistencia transaccional.

#### Fase 4.1 — Libro de movimientos
Tareas:
- Modelar devengamiento, saldo inicial, reserva, liberación, consolidación y ajustes.
- Evitar actualización directa e inexplicada de un saldo agregado.
- Registrar cada movimiento con referencia a boleta/ajuste.
- Diseñar idempotencia para evitar procesar dos veces una acción.

Criterios:
- Se puede reconstruir saldo desde movimientos.
- Cada movimiento tiene actor, fecha, motivo, referencia y tipo.
- Los saldos no usan tipos de punto flotante.

#### Fase 4.2 — Cálculo de disponibilidad
Tareas:
- Calcular saldo total reconocido.
- Restar reservas activas y consumos consolidados.
- Excluir días futuros no devengados.
- Considerar compromisos de programación según regla aprobada.
- Definir saldo disponible de manera consistente para vacaciones programadas y a cuenta.

Criterios:
- Nunca se puede comprometer saldo negativo.
- La misma operación produce el mismo resultado con los mismos movimientos y parámetros.
- Hay pruebas de arrastre entre gestiones.

#### Fase 4.3 — Reserva desde ELABORADO
Tareas:
- Al enviar una boleta que consume vacaciones, verificar saldo y crear reserva atómica.
- La reserva queda activa durante `ELABORADO` y `APROBADO`.
- Al rechazar por jefe o RR. HH., liberar reserva una sola vez.
- Al consolidar, convertir reserva en consumo sin doble descuento.
- Mantener una reserva asociada a una solicitud específica.
- Resolver concurrencia con transacción, bloqueo de fila o mecanismo equivalente.

Criterios:
- Dos solicitudes simultáneas no pueden reservar el mismo saldo.
- La transición repetida no duplica reserva, liberación ni consumo.
- Una boleta rechazada no consume saldo.
- Una boleta consolidada convierte exactamente la reserva en consumo.

#### Fase 4.4 — Límites y compromisos de vacaciones
Tareas:
- Vacación a cuenta: máximo 5 días por gestión anual.
- Vacación programada: hasta saldo disponible no comprometido.
- Ambas modalidades consumen mismo saldo.
- La vacación a cuenta debe originar obligación de reprogramación.
- Validar que una solicitud no consuma saldo ya reservado por otra.

Criterios:
- Los límites se aplican en backend.
- Se rechazan solicitudes sin saldo.
- Se informa claramente saldo total, reservado, consumido y disponible.

---

### ETAPA 5 — Emisión de boletas y reglas por tipo

**Objetivo:** permitir que funcionarios creen solicitudes correctas y que el backend las valide.

#### Fase 5.1 — Experiencia del funcionario
Tareas:
- Dashboard con saldo y estado de solicitudes.
- Bandeja de borradores y solicitudes enviadas.
- Historial.
- Formularios reactivos por tipo.
- Mensajes de validación claros.
- Adjuntar documentos con validación de tamaño, tipo y seguridad.
- No permitir editar/eliminar una boleta enviada.

Criterios:
- El usuario ve su saldo y compromisos sin acceder a datos ajenos.
- Borradores se pueden editar/eliminar.
- Enviar es una acción explícita con confirmación.

#### Fase 5.2 — Permiso con goce de haberes
Tareas:
- Medio día o día hábil completo.
- Contador anual de máximo 2 días consolidados.
- Documento obligatorio.
- Validar feriados y calendario aprobado.
- Mostrar regla de tolerancia de 5 minutos sin gestionar asistencia real.

Criterios:
- Bloquea al superar 2 días por gestión.
- No permite envío sin respaldo.
- Las boletas rechazadas no consumen el límite consolidado.

#### Fase 5.3 — Dos horas administrativas
Tareas:
- Selector 30/60/90/120 minutos.
- Contador mensual de boletas consolidadas.
- Normal/emergencia según anticipación.
- Justificación obligatoria en emergencia.
- Campos de marcado requeridos según momento de la jornada.
- Tolerancia de 5 minutos según parámetro.

Criterios:
- No excede 120 minutos consolidados por mes.
- Menos de 24 h requiere emergencia y justificación.
- El límite se calcula sobre boletas consolidadas, no borradores/rechazadas.

#### Fase 5.4 — Vacación a cuenta
Tareas:
- Medio día o día completo según horario.
- Validar máximo 5 días por gestión.
- Exigir 24 horas de anticipación.
- Validar saldo disponible y reservas.
- Capturar justificación.
- Crear obligación/pendiente de reprogramación asociada.
- Aplicar calendario laboral aprobado.

Criterios:
- No utiliza días futuros.
- Rechaza solicitudes con menos de 24 horas.
- No supera 5 días por gestión.
- Se puede rastrear la reprogramación que debe resolver la afectación al rol programado.

#### Fase 5.5 — Vacación programada
Tareas:
- Selección de rango o fracción autorizada.
- Calcular días laborables solo con calendario aprobado.
- Validar saldo disponible y compromisos.
- Permitir planificación para siguiente gestión según política confirmada.
- Capturar justificación.
- Presentar resumen antes de enviar.

Criterios:
- No compromete días no devengados.
- No supera saldo disponible no comprometido.
- Un rango con feriado no se puede enviar hasta definir `EXCLUIR` o `BLOQUEAR`.

#### Fase 5.6 — Restricción de una boleta activa por tipo
Tareas:
- Impedir nueva boleta del mismo tipo cuando existe otra en `ELABORADO` o `APROBADO`.
- Mantener el bloqueo hasta una resolución terminal.
- Aplicar en backend con restricción transaccional/índice parcial cuando sea viable.
- Mostrar al funcionario cuál es la boleta que bloquea la creación.

Criterios:
- No hay duplicados activos por funcionario y tipo.
- El bloqueo se mantiene al pasar de `ELABORADO` a `APROBADO`.
- Tras rechazo o consolidación se permite una nueva boleta del mismo tipo.

---

### ETAPA 6 — Flujo de aprobación, RR. HH. y reprogramaciones

**Objetivo:** cerrar el ciclo administrativo y asegurar trazabilidad.

#### Fase 6.1 — Bandeja de inmediato superior
Tareas:
- Listar boletas pendientes de sus subordinados.
- Ver detalle, adjuntos, saldo/reserva y validaciones.
- Aprobar o rechazar.
- Exigir motivo de rechazo.
- Tarea programada de rechazo automático, idempotente y desactivada hasta definir el plazo.
- Registrar actor y fecha.
- Al aprobar, derivar a RR. HH.; la reserva ya existe desde ELABORADO.

Criterios:
- El aprobador solo actúa sobre solicitudes de su ámbito.
- No puede editar datos del solicitante.
- Las transiciones inválidas se rechazan en backend.
- Nadie aprueba su propia boleta.
- Si la aprobación y el rechazo automático coinciden, solo se aplica una transición.

#### Fase 6.2 — Bandeja de RR. HH.
Tareas:
- Listar boletas aprobadas.
- Verificar normativa, documentos, calendario, saldo y reservas.
- Consolidar o rechazar con motivo obligatorio.
- Consolidar de forma atómica: cambiar estado y convertir reserva en consumo.
- Rechazar de forma atómica y liberar reserva.
- Soportar varios usuarios RR. HH. con permisos.

Criterios:
- Solo RR. HH. autorizado consolida.
- No se consolida una boleta sin aprobación del inmediato superior.
- La consolidación no duplica descuento.
- Rechazo exige motivo y libera reserva.

#### Fase 6.3 — Reprogramación de vacaciones
Tareas:
- Formulario del funcionario dirigido directamente a RR. HH.
- Registrar programación actual y propuesta nueva.
- Asociar motivo y boleta a cuenta cuando aplique.
- Bandeja de RR. HH. para aprobar/rechazar.
- Aplicar cambio solo tras aprobación.
- Guardar historial y auditoría.

Criterios:
- No pasa por inmediato superior.
- Rechazo conserva la programación anterior.
- Aprobación crea versión nueva sin borrar la anterior.
- La reprogramación pendiente no altera el calendario vigente.

#### Fase 6.4 — Historial y auditoría
Tareas:
- Historial de estados.
- Historial de reservas y movimientos.
- Historial de cambios de programación.
- Auditoría de cambios en funcionario, horario, CAS, saldo, parámetros y roles.
- Motivos obligatorios donde corresponda.

Criterios:
- No se puede borrar el rastro administrativo desde la UI.
- Cada transición registra estado anterior/nuevo, actor, fecha y motivo.

---

### ETAPA 7 — Correlativo, QR, documentos y notificaciones

**Objetivo:** dar autenticidad y trazabilidad a la boleta.

#### Fase 7.1 — Correlativo anual
Tareas:
- Secuencia independiente por gestión.
- Formato `NNNN/AAAA`.
- Asignación al entrar en `ELABORADO`.
- Garantizar unicidad en concurrencia mediante tabla de secuencias y transacción.

Criterios:
- No hay números repetidos en una gestión.
- Borradores no consumen correlativo.
- Una boleta enviada conserva su número incluso si luego es rechazada.

#### Fase 7.2 — QR verificable
Tareas:
- Crear token aleatorio/seguro de verificación.
- Asociarlo a boleta y correlativo.
- Crear endpoint de verificación con divulgación mínima.
- Renderizar QR en boleta descargable/imprimible.
- Documentar la decisión institucional sobre datos incluidos.

Criterios:
- No contiene CI en claro por defecto.
- No permite alterar la boleta ni enumerar identificadores.
- Verificación responde autenticidad y estado permitido sin exponer datos innecesarios.

#### Fase 7.3 — Adjuntos y documentos
Tareas:
- Almacenamiento privado de archivos.
- Validación MIME real, extensión, tamaño y nombre.
- Control de acceso al descargar.
- Evitar ejecución de archivos subidos.
- Política de retención y backup.

Criterios:
- Un funcionario no accede a adjuntos de otro funcionario.
- Los adjuntos se mantienen vinculados a la versión de la solicitud.

#### Fase 7.4 — Notificaciones
Tareas:
- Notificaciones dentro del sistema para envío, aprobación, rechazo, consolidación y reprogramación.
- Correo solo si se habilita y configura institucionalmente.
- Evitar enviar datos sensibles innecesarios.

Criterios:
- Las notificaciones no reemplazan el estado oficial almacenado.
- Fallos de notificación no revierten una transición válida.

---

### ETAPA 8 — Reportes, consultas y paneles

**Objetivo:** ofrecer visibilidad administrativa sin incluir asistencia diaria.

#### Fase 8.1 — Panel del funcionario
- Saldo inicial, devengado, reservado, consumido y disponible.
- Boletas por estado.
- Reprogramaciones pendientes.
- Historial y descarga de boletas autorizadas.

#### Fase 8.2 — Panel de aprobador
- Pendientes de revisión.
- Historial de decisiones.
- Filtros por funcionario, tipo y periodo dentro de su ámbito.

#### Fase 8.3 — Panel RR. HH.
- Boletas por tipo, estado, unidad y periodo.
- Saldos y extractos por funcionario.
- Vacaciones programadas y reprogramaciones.
- Uso mensual de horas administrativas.
- Uso anual de permisos con goce.
- Exportaciones CSV/XLSX/PDF si se aprueba el formato.

#### Fase 8.4 — Auditoría y conciliación
- Reporte de movimientos de saldo.
- Reporte de reservas pendientes.
- Reporte de boletas sin resolver.
- Conciliación de saldos con planilla oficial.
- Reporte de cambios de parámetros.

Criterios generales:
- Los reportes respetan permisos.
- Los datos agregados concuerdan con movimientos y estados.
- No crear reportes de asistencia diaria.

---

### ETAPA 9 — Pruebas integrales, seguridad y aceptación

**Objetivo:** verificar que el sistema cumple reglas reales antes de su uso institucional.

#### Fase 9.1 — Pruebas unitarias
Cubrir:
- Escalas y fronteras de antigüedad.
- Devengamiento y redondeo.
- Medio día por horario.
- Límites de permisos.
- Anticipación y emergencia.
- Rechazo automático y liberación única de reserva.
- Feriados (ambas opciones) y fines de semana.
- Reserva/liberación/consolidación.
- Restricción de boletas activas.
- Reprogramaciones.
- Correlativo anual.

#### Fase 9.2 — Pruebas de integración
- API + PostgreSQL.
- Transacciones de reserva y consolidación.
- Subida/descarga de adjuntos.
- Autenticación y permisos.
- Migraciones desde base vacía.
- Carga inicial de saldos.

#### Fase 9.3 — Pruebas E2E
Escenarios completos:
1. Funcionario crea borrador, edita, envía y obtiene correlativo/QR.
2. La reserva se crea al entrar en ELABORADO.
3. El jefe aprueba y la reserva permanece.
4. RR. HH. consolida y la reserva se convierte en descuento.
5. El jefe rechaza y se libera reserva.
6. RR. HH. rechaza con motivo y se libera reserva.
7. Se impide segunda boleta activa del mismo tipo.
8. Se impide gastar dos veces el mismo saldo en solicitudes de tipos diferentes.
9. Solicitud de dos horas normal y de emergencia.
10. Permiso con goce sin adjunto es rechazado.
11. Vacación a cuenta genera pendiente de reprogramación.
12. Reprogramación va directamente a RR. HH. y solo se aplica al aprobar.
13. Funcionario no puede ver datos ajenos.
14. Aprobador no puede operar fuera de su jerarquía.

#### Fase 9.4 — Seguridad
- Revisar autorización por objeto (IDOR).
- Validar entradas y archivos.
- Proteger contra SQL injection, XSS, CSRF según estrategia de autenticación y dependencias.
- Rate limiting de login.
- Política de CORS y cabeceras seguras.
- Gestión de secretos.
- Logs sin contraseñas, tokens ni datos sensibles.
- Revisión de dependencias y vulnerabilidades.
- Backups y restauración probada.

#### Fase 9.5 — UAT con RR. HH.
- Preparar datos ficticios.
- Ejecutar casos aprobados con RR. HH.
- Registrar observaciones y severidad.
- No cambiar reglas por comentarios informales sin confirmación del responsable.
- Obtener conformidad funcional antes de migrar datos reales.

Entregables:
- Plan y resultados de pruebas.
- Registro de incidencias.
- Acta de aceptación funcional.
- Lista de pendientes autorizados.

---

### ETAPA 10 — Despliegue, migración y operación

**Objetivo:** desplegar de forma controlada en infraestructura institucional.

#### Fase 10.1 — Preparación de producción
- Dockerfiles de API y Angular.
- Docker Compose de producción o configuración compatible con infraestructura institucional.
- Reverse proxy HTTPS.
- Variables y secretos externos al repositorio.
- Volúmenes persistentes para PostgreSQL y archivos.
- Health checks, logs y monitoreo básico.

#### Fase 10.2 — Migración y piloto
- Backup de base previa si aplica.
- Cargar usuarios, funcionarios, CAS, horarios, jerarquías y saldos desde fuentes validadas.
- Validar conteos y sumas.
- Ejecutar piloto con Sistemas y RR. HH.
- Corregir defectos críticos antes de ampliar acceso.

#### Fase 10.3 — Puesta en marcha
- Capacitación por rol.
- Manuales breves.
- Procedimiento de soporte.
- Plan de reversión.
- Confirmar backups y restauración.
- Habilitar usuarios por grupos.

#### Fase 10.4 — Operación y mantenimiento
- Monitorear errores, rendimiento y almacenamiento.
- Revisar reservas atascadas y boletas pendientes.
- Aplicar actualizaciones con migraciones.
- Revisar permisos periódicamente.
- Documentar incidentes y cambios de reglas.

Criterios:
- Hay backup y restauración probada.
- Hay plan de reversión.
- RR. HH. acepta el sistema.
- No se usa producción con reglas críticas sin confirmar.

---

## 7. División de trabajo entre agentes de IA

Los agentes trabajan bajo un agente coordinador (Lead Agent). No deben trabajar simultáneamente sobre los mismos archivos sin coordinación.

| Agente | Responsabilidad | Archivos/áreas principales |
|---|---|---|
| Agente coordinador | Descomponer tareas, asignar fases, revisar integración, hacer cumplir `AGENTS.md` | Todo el repositorio, documentación y control de calidad |
| Agente de arquitectura | ADR, modelo ER, contratos, decisiones técnicas | `docs/arquitectura`, `docs/decisiones`, `packages/contracts` |
| Agente backend | API Express, servicios de dominio, autorización, transacciones | `apps/api` |
| Agente frontend | Angular, PrimeNG, formularios, bandejas y paneles | `apps/web` |
| Agente de base de datos | Migraciones, índices, restricciones, seeds y consultas | `apps/api/migrations`, `apps/api/src/database` |
| Agente QA | Pruebas unitarias, integración, E2E y regresión | `apps/*/tests`, `docs/pruebas` |
| Agente DevOps | Docker, configuración de entornos, backups, despliegue | `infra`, Dockerfiles, documentación operativa |
| Agente de seguridad | Revisión de permisos, archivos, QR, secretos y vulnerabilidades | Revisión transversal, sin cambios no coordinados |

### Reglas de coordinación

1. El coordinador asigna una fase y define archivos que puede tocar cada agente.
2. Antes de editar, cada agente informa qué archivos piensa modificar.
3. No asignar dos agentes al mismo módulo/archivo en paralelo.
4. El agente que termina entrega: resumen, archivos modificados, pruebas ejecutadas, resultados, riesgos y pendientes.
5. El coordinador revisa diff, ejecuta pruebas y acepta o devuelve el trabajo.
6. No integrar código que no compile o no tenga pruebas pertinentes.
7. Ningún agente debe inventar una respuesta de RR. HH.
8. Los agentes pueden proponer cambios a reglas, pero no implementarlos hasta que el responsable los confirme.
9. La coordinación se hace mediante tareas y commits; **nunca mediante pull requests**.

---

## 8. Plantilla de tarea para cada agente

```text
TAREA:
[ID y nombre de la fase]

CONTEXTO:
Lee AGENTS.md y las secciones relevantes de PLAN_DESARROLLO_AGENTES_IA.md.
Inspecciona el código existente antes de modificarlo.

OBJETIVO:
[Resultado concreto y verificable]

ALCANCE:
- [Archivo/módulo permitido]
- [Funcionalidades incluidas]

FUERA DE ALCANCE:
- [Qué no debe modificar]
- No implementar reglas PENDIENTE_RRHH.

REGLAS:
- Respetar arquitectura y reglas de negocio.
- Backend es la autoridad de validación.
- Añadir/actualizar pruebas.
- No crear pull request.
- No desplegar ni modificar datos reales.

ENTREGABLES:
- Código.
- Pruebas.
- Documentación.
- Resumen de cambios.

CRITERIOS DE ACEPTACIÓN:
- [Lista verificable]

AL FINAL INFORMAR:
1. Qué implementó.
2. Archivos modificados.
3. Comandos ejecutados.
4. Pruebas y resultados.
5. Riesgos/pendientes.
6. Confirmación de que no creó PR.
```

---

## 9. Definition of Done (DoD)

Una fase solo se considera terminada cuando:

- Cumple sus criterios de aceptación.
- Compila y pasa lint/typecheck.
- Tiene pruebas apropiadas y estas pasan.
- No introduce secretos ni datos reales de prueba.
- Respeta roles y reglas de negocio.
- Documenta cambios de API, BD o configuración.
- Incluye migraciones reversibles o un procedimiento seguro cuando aplique.
- No rompe funcionalidades previas.
- El coordinador revisó el diff.
- No se creó pull request.

---

## 10. Cronograma orientativo

El documento institucional estima siete semanas para la primera fase. Con agentes de IA se puede paralelizar parte del trabajo, pero no se debe reducir el tiempo de validación de RR. HH., pruebas y migración.

| Periodo orientativo | Trabajo |
|---|---|
| Semana 1 | Etapa 0 y Etapa 1: descubrimiento, requisitos, arquitectura, monorepo y PostgreSQL |
| Semana 2 | Etapa 2: modelo de datos, autenticación, roles, funcionarios y jerarquía |
| Semana 3 | Etapa 3: horarios, CAS, parámetros, calendario y saldos iniciales |
| Semana 4 | Etapa 4: libro de movimientos, disponibilidad y reservas |
| Semana 5 | Etapa 5: formularios y reglas de los cuatro tipos de boleta |
| Semana 6 | Etapa 6 y 7: aprobaciones, RR. HH., reprogramaciones, correlativo y QR |
| Semana 7 | Etapa 8, 9 y 10 inicial: reportes, pruebas UAT, piloto y salida controlada |

**Condición de la ruta crítica:** RR. HH. debe validar oportunamente las reglas de acumulación, calendario/feriados, horario de docencia, tolerancias y documentos de respaldo. Si no se confirman, las funciones dependientes deben permanecer desactivadas o en estado pendiente; no se debe inventar la regla para cumplir el calendario.

---

## 11. Puertas de aprobación

No avanzar a la siguiente etapa sin estas aprobaciones:

| Puerta | Requisito para continuar |
|---|---|
| G0 | Repositorio inspeccionado y requisitos trazables |
| G1 | Monorepo, API, Angular y PostgreSQL ejecutan reproduciblemente |
| G2 | Modelo ER, autenticación y permisos aprobados |
| G3 | RR. HH. valida horarios, CAS, calendario y fórmula de devengamiento |
| G4 | Libro de saldos y reservas supera pruebas de concurrencia |
| G5 | Cuatro tipos de boleta cumplen sus reglas |
| G6 | Flujo de aprobación y reprogramación funciona de extremo a extremo |
| G7 | Correlativo y QR verificados |
| G8 | UAT aprobada por RR. HH. |
| G9 | Backup, restauración, piloto y reversión preparados |

---

## 12. Pendientes que no deben resolverse por inferencia

1. Feriado dentro de vacaciones: `EXCLUIR` o `BLOQUEAR`.
2. Tope anual, redondeo y devengamiento en feriados.
3. Vacación a cuenta cuando todo el saldo está reservado.
4. Plazo del rechazo automático.
5. Aprobador de la máxima autoridad, suplencias y organigrama.
6. Medio día en horario estudiantil/docencia.
7. Aplicación de la tolerancia de 5 minutos por tipo de boleta y marcado.
8. Plazos y reglas de reprogramación.
9. Contenido del QR.
10. Columnas y respaldo de la carga histórica (saldos numéricos).
11. Antigüedad menor a 1 año y límite de acumulación.
12. Norma que respalda la escala de vacaciones.

---

## 13. Fuentes funcionales de referencia

- Nota interna institucional `MSyD/AGEMED/AUAF/NI/568/2026`, de 9 de diciembre de 2026: alcance, tipos de boleta, estados, controles, QR, administración y cronograma de primera fase.
- Aclaraciones funcionales entregadas por el responsable del proyecto durante las sesiones de análisis: escalas de vacaciones, horarios, reservas desde `ELABORADO`, bloqueo de boletas activas, reprogramaciones directas a RR. HH. y stack tecnológico.
- `AGENTS.md`: instrucciones permanentes y reglas no negociables para todos los agentes.

Este plan guía la implementación. Si una regla institucional cambia, debe registrarse la fuente, fecha, responsable y versión del parámetro o requisito antes de modificar el comportamiento del sistema.
