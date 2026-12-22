# AGENTS.md
## Instrucciones obligatorias para todos los agentes de IA

Este archivo contiene reglas permanentes del proyecto. Todo agente debe leerlo completo antes de inspeccionar, planificar o modificar código.

**Proyecto:** Sistema de Gestión de Recursos Humanos – AGEMED  
**Stack:** Angular + PrimeNG, Express + Node.js, PostgreSQL  
**Organización:** Monorepo  
**Documento complementario:** `PLAN_DESARROLLO_AGENTES_IA.md`

---

## 1. Reglas no negociables de Git y colaboración

### PROHIBICIÓN ABSOLUTA DE PULL REQUESTS

**NINGÚN AGENTE PUEDE CREAR, ABRIR, PUBLICAR, ACTUALIZAR NI SOLICITAR UN PULL REQUEST. BAJO NINGUNA CIRCUNSTANCIA.**

Esto incluye:
- No usar `gh pr create`.
- No abrir PR desde GitHub, GitLab, Bitbucket u otra plataforma.
- No crear PR en borrador.
- No pedir a otro agente que cree un PR.
- No crear PR automáticamente como parte de un flujo de CI/CD.
- No convertir una rama de trabajo en una solicitud de revisión.
- Solo entorno local nativo: No crees archivos de Docker, docker-compose.yml, ni configuraciones de contenedores. Todo debe ejecutarse directamente en mi máquina local con comandos estándar (ej. npm run dev, python main.py).
- Cero sobreingeniería (KISS & YAGNI): Escribe la solución más simple, directa y mínima posible para que funcione ahora. No agregues abstracciones, patrones complejos ni dependencias innecesarias.
- Enfoque en el presente (MVP): No diseñes pensando en escalabilidad futura, microservicios ni etapas posteriores. Resuelve únicamente el requerimiento actual paso a paso.
-  Confirmación previa: Antes de crear archivos de infraestructura o instalar librerías nuevas, pregúntame.

La integración y revisión del trabajo se realizará mediante el procedimiento indicado por el responsable del proyecto, sin pull requests.

### Procedimiento Git

1. Antes de trabajar, ejecutar `git status` y revisar la rama actual.
2. No descartar cambios locales del usuario.
3. No ejecutar `git reset --hard`, `git clean -fd`, `git checkout -- .` ni comandos destructivos equivalentes.
4. No hacer `push`, `merge`, `rebase` ni cambiar de rama salvo instrucción explícita del responsable.
5. No modificar commits ajenos.
6. Crear commits solo si la tarea lo solicita o el responsable lo autoriza.
7. No integrar cambios de otro agente sin revisar el diff y ejecutar pruebas.
8. Nunca afirmar que una tarea fue integrada si solo se modificó localmente.
9. Si hay cambios no relacionados en el árbol de trabajo, preservarlos y reportarlos.
10. No desplegar ni modificar producción por iniciativa propia.

---

## 2. Stack y arquitectura obligatorios

- Frontend: Angular + TypeScript + PrimeNG.
- Backend: Node.js + Express + TypeScript.
- Base de datos: PostgreSQL.
- Repositorio: monorepo.
- Comunicación frontend/backend: API HTTP documentada.
- Arquitectura: aplicación modular; no crear microservicios para esta primera fase.
- El frontend nunca debe conectarse directamente a PostgreSQL.
- El backend es la autoridad de validación y autorización.
- Usar migraciones versionadas para cambios de esquema.
- Usar tipos decimales PostgreSQL (`NUMERIC`/`DECIMAL`) para tasas y saldos; nunca `float`/`real` para dinero o saldos administrativos.
- No incorporar otro framework frontend/backend ni otra base de datos sin autorización.
- Reutilizar estructura y dependencias existentes cuando sean adecuadas. No reconstruir el proyecto desde cero sin justificación y autorización.

---

## 3. Cómo debe trabajar cada agente

Antes de escribir código:

1. Leer este archivo.
2. Leer las secciones relevantes de `PLAN_DESARROLLO_AGENTES_IA.md`.
3. Inspeccionar estructura, archivos, dependencias, scripts, pruebas y estado Git.
4. Identificar las reglas de negocio afectadas.
5. Informar los archivos que pretende modificar.
6. Confirmar qué está dentro y fuera del alcance de la tarea.

Durante el trabajo:

- Realizar cambios pequeños y coherentes.
- Mantener separación de responsabilidades.
- No introducir reglas de negocio supuestas.
- Añadir pruebas para reglas nuevas o modificadas.
- Mantener documentación y contratos actualizados.
- No cambiar formatos o nombres públicos de API sin revisar consumidores.
- No borrar funcionalidad existente para simplificar una implementación.
- No añadir dependencias innecesarias.

Al finalizar, informar:
- Resumen de implementación.
- Archivos modificados.
- Migraciones creadas.
- Pruebas ejecutadas y resultados.
- Riesgos y pendientes.
- Confirmación explícita: **“No se creó ningún pull request.”**

---

## 4. Contexto funcional del sistema

El sistema administra cuatro tipos de boleta:

1. Permiso con goce de haberes.
2. Dos horas administrativas.
3. Vacación a cuenta.
4. Vacación programada.

Fuera de alcance:
- Control de asistencia diaria.
- Planillas de asistencia.
- Integración con relojes biométricos.
- Cálculo de marcaciones reales.
- Bonos especiales por antigüedad superior a diez años.

El sistema puede mostrar reglas administrativas de tolerancia y marcados asociadas a boletas, pero **no es un sistema de asistencia**.

---

## 5. Roles y permisos

Roles funcionales:

- `ADMIN`: jefe de RR. HH. y administración global autorizada.
- `RRHH`: usuarios de Recursos Humanos; pueden existir varios.
- `APROBADOR`: inmediato superior asignado.
- `FUNCIONARIO`: solicitante.

Reglas obligatorias:
- Autorizar cada operación en el backend, no solo ocultar botones en Angular.
- Un funcionario solo accede a sus propios datos y solicitudes.
- Un aprobador solo opera solicitudes de sus subordinados asignados y vigentes.
- RR. HH. revisa y consolida solicitudes aprobadas y gestiona reprogramaciones.
- No asumir que `ADMIN` y `RRHH` son equivalentes.
- No confiar en IDs o roles enviados por el navegador.
- Auditar las acciones sensibles y administrativas.

---

## 6. Escala de vacaciones y antigüedad

Derecho anual:

| Antigüedad reconocida | Días por año |
|---|---:|
| Desde 1 año hasta 2 años exactos | 15 |
| Más de 2 años hasta 5 años exactos | 20 |
| Más de 5 años | 30 |

- Más de 10 años conserva 30 días anuales.
- Los bonos especiales posteriores a 10 años no pertenecen a este sistema.
- La antigüedad se determina con la fecha reconocida por RR. HH.
- Probar exactamente el día de cumplimiento de 2 años, el día siguiente, el día de cumplimiento de 5 años y el día siguiente.
- No hardcodear las escalas: deben ser parámetros administrables con vigencia e historial.

### Tasas de devengamiento: no asumir que están aprobadas

Valores propuestos por el responsable:

| Derecho anual | Tasa diaria propuesta | Referencia mensual |
|---|---:|---:|
| 15 días | 0.0625 | 1.25 |
| 20 días | 0.0835 | 1.67 |
| 30 días | 0.1250 | 2.50 |

**Atención:** `0.0835 × 240 = 20.04`. La tasa exacta sobre 240 días sería aproximadamente `0.0833333333`. No cambiar el valor de manera silenciosa ni activar devengamiento definitivo hasta que RR. HH. confirme fórmula, calendario y redondeo.

- La acumulación se plantea por días laborables, lunes a viernes.
- No asumir que todos los meses tienen 20 días laborables.
- Mantener precisión decimal suficiente.
- Conservar saldo arrastrado de una gestión a otra.
- No conceder días futuros no devengados.
- No modificar saldos históricos directamente: registrar movimientos compensatorios auditados.

---

## 7. Reglas de horarios

RR. HH. asigna horarios individuales y sus modificaciones. Guardar vigencia e historial.

| Tipo | Regla |
|---|---|
| Continuo | Intervalo de 8 horas, incluye 60 minutos de refrigerio dentro del intervalo. El responsable confirmó que para el cálculo de medio día se usan 8 horas: 4 horas. |
| Discontinuo | 8 horas en dos turnos; descanso mínimo de 2 horas no computable. Medio día: 4 horas. |
| Estudiantil/docencia | Dos horas en franja autorizada y reposición de una hora al inicio o final según el caso. El cálculo de medio día está pendiente de RR. HH. |
| Lactancia | 7 horas efectivas. Medio día: 3,5 horas. |

Ejemplos conocidos:
- Continuo: 08:00–16:00 o 08:30–16:30.
- Discontinuo: 08:00–12:00 y 14:00–18:00; o 08:30–12:30 y 14:30–18:30.
- Docencia mañana: clases 08:30–10:30; trabajo 10:30–12:30 y 14:30–19:30.
- Docencia tarde: trabajo 07:30–12:30 y 14:30–16:30; clases 16:30–18:30.
- Lactancia: 09:30–12:30 y 14:30–18:30; o 08:30–12:30 y 14:30–17:30.

**No implementar cálculo de medio día para horario estudiantil/docencia hasta recibir confirmación de RR. HH.**

El sistema no controla la llegada, salida, almuerzo, refrigerio ni asistencia real.

---

## 8. Reglas por tipo de boleta

### 8.1 Permiso con goce de haberes

- Medio día hábil o día hábil completo.
- Máximo 2 días por gestión anual.
- Documento de respaldo digitalizado obligatorio.
- Tolerancia correcta informada por el responsable: 5 minutos.
- La aplicación exacta de tolerancia según marcado debe validarse con RR. HH./RIP.

### 8.2 Dos horas administrativas

- Solo bloques de 30, 60, 90 o 120 minutos.
- Máximo 120 minutos acumulados por mes.
- El límite mensual se calcula sobre boletas consolidadas por RR. HH.
- Trámite normal: elaborar y obtener aprobación del inmediato superior con al menos 24 horas de anticipación.
- Menos de 24 horas: modalidad emergencia y justificación obligatoria.
- Inicio/final de jornada: un marcado según corresponda.
- En medio de jornada: salida y retorno/entrada.
- No generar reportes de asistencia diaria.

### 8.3 Vacación a cuenta

- Consume el mismo saldo general que la vacación programada.
- Máximo 5 días por gestión anual.
- No es préstamo de días futuros: solo utilizar saldo ya disponible.
- Medio día o día completo según horario aplicable.
- Requiere justificación.
- Obliga a reprogramar las vacaciones programadas afectadas.
- La reprogramación se solicita directamente a RR. HH., no al inmediato superior.

### 8.4 Vacación programada

- Consume el mismo saldo general que vacación a cuenta.
- Puede usar desde un día hasta el saldo disponible y no comprometido.
- No comprometer días futuros que aún no se devengaron.
- La planificación se realiza para la gestión siguiente según el proceso institucional.
- Requiere justificación.
- Las modificaciones deben ser solicitadas por el funcionario y aprobadas por RR. HH.

---

## 9. Estados y flujo de trabajo de boletas

Usar únicamente estos estados oficiales:

- `BORRADOR`
- `ELABORADO`
- `APROBADO`
- `RECHAZADO`
- `CONSOLIDADO`
- `RECHAZADO_RRHH`

No crear estados `AUTORIZADO` ni `OBSERVADO`.

### Transiciones

1. `BORRADOR` → `ELABORADO`: el funcionario envía.
2. `ELABORADO` → `APROBADO`: inmediato superior aprueba.
3. `ELABORADO` → `RECHAZADO`: inmediato superior rechaza.
4. `APROBADO` → `CONSOLIDADO`: RR. HH. valida y consolida.
5. `APROBADO` → `RECHAZADO_RRHH`: RR. HH. rechaza con motivo obligatorio.

No permitir otras transiciones sin autorización formal y documentación.

### Borrador

- Funcionario puede editar y eliminar.
- No tiene número oficial.
- No tiene QR oficial.
- No reserva saldo.

### Elaborado

Al enviar:
- Asignar correlativo anual de cuatro dígitos y gestión: `0001/2027`.
- Generar QR de verificación.
- Bloquear edición y eliminación por funcionario.
- Reservar saldo de vacaciones si la boleta consume vacaciones.
- Bloquear una nueva boleta del mismo tipo para el mismo funcionario.

### Aprobado

- El inmediato superior aprueba y deriva a RR. HH.
- La reserva de saldo continúa activa.
- La restricción de una boleta activa del mismo tipo continúa.

### Rechazos y consolidación

- Rechazo del jefe: termina trámite, libera reserva, no consume saldo.
- Rechazo de RR. HH.: motivo obligatorio, libera reserva, no consume saldo.
- Consolidación RR. HH.: convierte reserva en consumo definitivo dentro de una transacción.
- No descontar dos veces el saldo al consolidar.

### Restricción de boletas duplicadas

Un funcionario no puede generar otra boleta del mismo tipo mientras exista una boleta en `ELABORADO` o `APROBADO`. El bloqueo empieza en `ELABORADO` y permanece hasta una resolución terminal (`RECHAZADO`, `CONSOLIDADO` o `RECHAZADO_RRHH`).

La reserva de saldo y el bloqueo por tipo son controles separados. La disponibilidad debe considerar todas las reservas de solicitudes que consumen el mismo saldo, sin importar el tipo.

---

## 10. Reservas y consistencia de saldos: regla crítica

**La reserva empieza al entrar en `ELABORADO`, no en `APROBADO`.**

Ciclo:
- Borrador: no reserva.
- Elaborado: reserva saldo.
- Aprobado: conserva reserva.
- Consolidado: convierte reserva en consumo definitivo.
- Rechazado: libera reserva.
- Rechazado por RR. HH.: libera reserva.

Invariantes:
- No permitir saldo negativo.
- No reservar el mismo saldo dos veces.
- No liberar una reserva más de una vez.
- No convertir una reserva más de una vez.
- No permitir que una transición duplicada duplique movimientos.
- Crear, liberar y convertir reservas dentro de transacciones PostgreSQL.
- Probar solicitudes simultáneas de varios tipos.
- La disponibilidad debe descontar consumos y reservas activas.
- El devengamiento futuro no se considera disponible.
- Mantener libro de movimientos auditable.

---

## 11. Calendario, feriados y días laborables

- Debe existir calendario laboral institucional y lista oficial de feriados.
- Las solicitudes de permisos deben bloquearse en días feriados.
- La regla exacta de descuento de feriados en rangos de vacaciones sigue pendiente de confirmación.
- También debe confirmarse el tratamiento de sábados y domingos y posibles calendarios especiales.
- No inventar estas reglas ni habilitar cálculo definitivo que dependa de ellas.

---

## 12. Reprogramaciones de vacaciones

La reprogramación no sigue el flujo de aprobación de boletas:

1. Funcionario crea solicitud de reprogramación.
2. La solicitud llega directamente a RR. HH.
3. RR. HH. aprueba o rechaza.
4. Solo al aprobar se aplica el cambio.
5. Al rechazar, se conserva la programación anterior.

- No enviar al inmediato superior.
- Mantener historial de programación anterior y propuesta nueva.
- Registrar motivo, solicitante, revisor, fecha y decisión.
- Relacionar con vacación a cuenta cuando aplique.
- No sobrescribir el historial.

---

## 13. Correlativo, QR y privacidad

- Correlativo anual: `NNNN/AAAA`.
- Se asigna al entrar en `ELABORADO`.
- Reinicia cada gestión.
- Debe ser único y seguro ante solicitudes concurrentes.
- QR único para verificación.

El documento institucional propone codificar usuario, CI, fecha/hora, ID y correlativo. **No exponer CI ni datos personales en claro dentro del QR por defecto.** Proponer un token aleatorio no predecible y una página de verificación con datos mínimos. La solución debe ser validada por la institución antes de producción.

---

## 14. Seguridad, privacidad y calidad

- Hash de contraseñas con algoritmo robusto.
- JWT con expiración y renovación segura.
- Validar autorización por recurso en cada endpoint.
- Validar entradas en backend.
- Evitar SQL injection, XSS, CSRF según estrategia de autenticación, y ataques de fuerza bruta.
- Proteger adjuntos; validar MIME, extensión, tamaño y permisos de descarga.
- No guardar secretos en Git.
- No registrar contraseñas, tokens, CI ni datos sensibles innecesarios.
- Usar HTTPS en producción.
- Mantener logs de auditoría.
- Backups de PostgreSQL y archivos; probar restauración.
- No ejecutar migraciones destructivas en producción sin autorización y backup verificado.

---

## 15. Dudas que deben permanecer pendientes

No asumir ni implementar como norma definitiva hasta recibir confirmación:

1. Fórmula exacta de devengamiento, precisión y redondeo.
2. Tratamiento de feriados dentro de vacaciones.
3. Calendario laboral oficial y tratamiento de fines de semana.
4. Medio día para horario estudiantil/docencia.
5. Aplicación exacta de tolerancia de 5 minutos por tipo de boleta/marcado.
6. Plazos y reglas adicionales de reprogramación.
7. Política institucional final del contenido QR.
8. Suplencias/delegaciones de aprobadores y jerarquía.
9. Formato oficial de carga histórica de saldos y documentación de respaldo.

Si una tarea depende de una duda pendiente:
- No inventar la respuesta.
- No ocultar la duda.
- Dejar la funcionalidad detrás de configuración o deshabilitada.
- Registrar la pregunta en `docs/requisitos/pendientes-rrhh.md`.
- Informar al coordinador.

---

## 16. Criterios de finalización de cada tarea

Una tarea no está terminada solo porque “funciona en pantalla”. Debe:

- Cumplir criterios de aceptación.
- Compilar y pasar lint/typecheck.
- Tener pruebas relevantes.
- Mantener permisos en backend.
- Mantener integridad transaccional de BD.
- Documentar migraciones y contratos.
- No romper funcionalidades existentes.
- Ser revisada por el agente coordinador.
- No haber creado pull request.

**Repetición obligatoria: está terminantemente prohibido crear pull requests.**
