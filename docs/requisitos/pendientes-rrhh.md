# Pendientes de confirmación por RR. HH.

Ninguna regla de esta lista debe implementarse como norma definitiva ni resolverse por inferencia.
Mientras estén pendientes, la funcionalidad dependiente queda **desactivada, bloqueada o configurable sin valor por defecto**.

**Última actualización:** 28 de diciembre de 2026 (tolerancia configurable, retiro de simulador, carga Excel/CSV, panel de saldos, política de feriados `EXCLUIR` y calendario oficial 2026/2027)

| # | Tema pendiente | Fuente | Efecto si no se confirma | Manejo actual / previsto |
| --- | --- | --- | --- | --- |
| 1 | Feriado dentro de un rango de vacaciones: **CONFIRMADO (28/12/2026)** — `EXCLUIR` (el feriado no descuenta saldo); permiso en feriado bloqueado | AGENTS §11; Plan §12.1 | Ya no aplica: regla definida por el responsable | **Definido por el responsable (28/12/2026):** si un rango de vacaciones incluye un feriado intermedio, el feriado no descuenta saldo (`holiday_in_vacation_range_policy = EXCLUIR`, fijado por la migración `0010`); un permiso en feriado o fin de semana se bloquea (`HOLIDAY_NOT_ALLOWED` / `WEEKEND_NOT_ALLOWED`). `GET /api/calendar/range-check` implementa y prueba `EXCLUIR`, `BLOQUEAR` y `NULL` (bloqueo defensivo si el parámetro se deja sin definir). `PATCH /api/calendar/settings` mantiene la configuración auditable; `holidayPolicyPending` refleja si la política es `NULL`. La migración `0010` también carga los feriados nacionales oficiales/propuesta 2026 (14 fechas) y 2027 (11 fechas) y renombra las gestiones a `Gestión 2026` y `Gestión 2027`; ADMIN/RRHH pueden importar listas o agregar feriados manualmente. |
| 2 | Fórmula de devengamiento: tope anual, redondeo, precisión y si se devenga en feriados. Tasas propuestas `0.0625` / `0.0835` / `0.1250` | AGENTS §6, §15.1; Plan §5.3, §12.2 | Riesgo de saldos incorrectos (`0.0835 × 240 = 20.04`; ~261 L–V × 0.0625 = 16.3) | **Motor de devengamiento automático desactivado** (`accrual_engine_enabled = false`). Tasas propuestas registradas como versión `PENDING_RRHH` con vigencia `2027-01-01`. **Revisión (28/12/2026):** se retiró el simulador de cálculo (`POST /accrual/simulate` eliminado); `GET /api/vacation-rules/accrual` mantiene `engineEnabled: false`, el motivo pendiente y las advertencias `0.0835 × 240 = 20.04` y `0.0625 × 261 = 16.3125`. No existe generador automático ni endpoint que cree `DEVENGAMIENTO`; el motor de saldos solo reconstruye movimientos registrados en `vacation_ledger` y las fechas efectivas futuras quedan en `futureAccrualDays` (nunca disponibles). Tasa exacta aproximada a confirmar (~`0.0833333333` para 20 días en 240 días). |
| 3 | Vacación a cuenta cuando todo el saldo está reservado por una vacación programada | AGENTS §15.3; Plan §12.3 | Hoy no se permite enviar (saldo disponible = 0) | **Etapa 4:** el envío (`ELABORADO`) se rechaza con `422 INSUFFICIENT_VACATION_BALANCE` (el mensaje informa reconocido, reservado, consumido, disponible y solicitado); el resumen advierte cuando todo el saldo está reservado. El límite anual de 5 días se controla con `422 A_CUENTA_ANNUAL_LIMIT_EXCEEDED`. RRHH debe definir cómo se libera saldo; no se implementó regla supuesta. **Etapa 5:** se mantiene el rechazo por saldo insuficiente al enviar una vacación a cuenta; la previsualización informa el mismo error antes de enviar. |
| 4 | Plazo del rechazo automático de boletas `ELABORADO` sin respuesta del superior | AGENTS §9; Plan §12.4 | No se puede programar el vencimiento | Tarea de rechazo automático **desactivada**; plazo en parámetro sin activar. Actor `SISTEMA`, liberación única de reserva al activarse. |
| 5 | Aprobador de la máxima autoridad, suplencias/delegaciones y organigrama oficial | AGENTS §9; Plan §12.5 | No hay jerarquía real | Usar jerarquía y datos ficticios; modelar relaciones con vigencia e historial. |
| 6 | Cálculo de medio día para horario estudiantil/docencia | AGENTS §7, §15.4; Plan §12.6 | No se puede calcular medio día en docencia | **No se implementó** medio día para docencia: `halfDayEnabled = false`, `halfDayMinutes = null` y motivo pendiente en la API. Franjas `CLASES`/`JORNADA`, `replacementMinutes` (60 por defecto) y `markToleranceMinutes` en minutos para **todos los tipos de horario** (0–120, por defecto 5 al omitir) son configurables por el administrador. **Etapa 5:** el medio día de vacaciones para horarios `ESTUDIANTIL_DOCENCIA` se bloquea con `422 HALF_DAY_PENDING_RRHH`; no se calcula ni se asume 3,5 h. |
| 7 | Aplicación exacta de la tolerancia por tipo de boleta y tipo de marcado | AGENTS §8, §15.5; Plan §12.7 | No se sabe a qué marca aplica | Mostrar la regla de tolerancia como dato administrativo; no calcular asistencia real ni activar aplicación automática. Validar con RRHH/RIP. **Revisión (28/12/2026):** cada horario guarda `markToleranceMinutes` (entero 0–120, por defecto 5) editable en «Nuevo horario» para todos los tipos; es un parámetro administrativo y no se aplica a marcados reales. **Etapa 5:** el parámetro global `mark_tolerance_minutes = 5` se expone en `GET /api/vacation-requests/rules`, advertencias y `rule_snapshot`; sigue siendo informativo. |
| 8 | Plazos y reglas adicionales de reprogramación (varias pendientes, motivos, límites) | AGENTS §12, §15.6; Plan §12.8 | Faltan validaciones de plazo | Flujo base directo a RRHH con motivo obligatorio y parámetros configurables cuando se definan. **Etapa 5:** al reservar una vacación a cuenta se crea la obligación `PENDIENTE`; todavía no existe el flujo de solicitud/aprobación de reprogramación ni sus plazos. |
| 9 | Contenido y política institucional final del QR | AGENTS §13, §15.7; Plan §5.7, §12.9 | No se puede emitir el QR definitivo | Propuesta: token aleatorio no predecible + página de verificación con datos mínimos, sin CI ni datos personales en claro. No emitir datos personales por defecto; validar antes de producción. **Etapa 7 (31/12/2026):** implementado el **correlativo anual `NNNN/AAAA`** (secuencia por gestión segura ante concurrencia, solo al pasar a `ELABORADO`, borradores sin correlativo) y el **QR `TOKEN_ONLY`**: el código solo codifica el enlace público `/verificar/<token>` (token opaco de 48 hex, generado en `submit()`); al escanear, la página pública muestra los datos mínimos de trazabilidad pedidos (funcionario, unidad, fecha de envío al superior y decisiones con motivo). Endpoint público `GET /api/vacation-requests/verify/:token` (`404 VERIFICATION_NOT_FOUND`). **La institución aún debe validar la política antes de producción**; si exige datos personales dentro de la matriz del QR, deberá habilitarse una política distinta de `qr_code_policy`. |
| 10 | Columnas, formato y documentación de respaldo para la carga histórica de saldos iniciales | AGENTS §15.9; Plan §12.10 | No se puede importar saldos reales | **Preview + commit atómico** implementados con formato técnico provisional `TECHNICAL_PROVISIONAL_V1` (`formatPending: true`) y validaciones de funcionario, gestión, saldo, arrastre y evidencia. El commit exige `authorizationReference` y falla completo (`422`) ante cualquier error; el formato oficial sigue pendiente y no se cargan saldos reales hasta recibir la planilla oficial. **Revisión (28/12/2026):** carga masiva por plantilla `.xlsx`/`.csv` descargable (`GET /api/initial-balances/template?format=xlsx|csv`), preview/commit por archivo con límite 5 MB y 2000 filas; columnas opcionales `departmentCode`/`departmentName` validadas contra la unidad institucional actual del funcionario (`DEPARTMENT_MISMATCH`). El formato y las columnas siguen siendo provisionales hasta confirmación de RR. HH. **Etapa 4:** la importación rechaza gestiones cerradas (`409 YEAR_CLOSED`), el preview detecta arrastres de cierre existentes (`YEAR_CARRYOVER_EXISTS`) y los movimientos usan claves idempotentes determinísticas (`initial_balance:<importId>:<employeeId>:SALDO_INICIAL|ARRASTRE_INICIAL`). |
| 11 | Antigüedad menor a 1 año (sin derecho definido) y límite de acumulación entre gestiones | AGENTS §6; Plan §12.11 | No se puede asignar derecho a funcionarios nuevos ni topar acumulación | No otorgar días a antigüedad < 1 año sin confirmación; conservar arrastre sin tope automático. **Revisión (27/12/2026):** el historial CAS calculado devuelve `[]` mientras la antigüedad cumplida sea menor a 1 año. |
| 12 | Norma institucional que respalda la escala de vacaciones (15 / 20 / 30 días) | Plan §12.12 | Falta respaldo formal | Tramos configurables con vigencia e historial; registrar fuente, fecha y responsable al aprobar. **Revisión (27/12/2026):** el historial CAS se calcula automáticamente con los tramos vigentes y advierte cuando la versión está `PENDING_RRHH`; la aprobación formal de la escala sigue pendiente. |

## Notas de seguimiento

- Cualquier cambio de regla debe registrar fuente, fecha, responsable y versión del parámetro o requisito.
- Las pruebas de reglas pendientes se escribirán cuando exista definición formal o como pruebas de bloqueo/desactivación.
- Este archivo debe actualizarse en cada etapa y comunicarse al coordinador.
- **Cierre de Etapa 2 (22/12/2026):** la Etapa 2 (identidad, roles/permisos, usuarios, unidades,
  funcionarios y jerarquía con vigencia e historial) se completó **sin resolver ni implementar
  como norma definitiva ninguno de los 12 pendientes**. No se crearon tablas de saldos, tasas,
  boletas, horarios, calendario, QR ni reprogramaciones; `recognized_seniority_date` es solo un
  dato administrativo y no dispara devengamiento.
- **Cierre de Etapa 3 (22/12/2026):** se implementaron horarios y asignaciones, CAS, escalas y
  tasas versionadas (`PENDING_RRHH`), simulador de devengamiento **sin persistir saldos** (retirado
  el 28/12/2026), calendario
  y feriados editables, política de feriados en rangos parametrizable (sin valor por defecto) y
  saldos iniciales con preview y commit atómico (`TECHNICAL_PROVISIONAL_V1`). Se mantienen sin
  resolver ni activar como norma definitiva los pendientes #1, #2, #3, #4, #5, #6, #7, #8, #9,
  #10, #11 y #12. No se implementaron boletas, reservas/consumos de saldo, devengamiento
  automático, reprogramaciones, correlativos, QR, adjuntos ni control de asistencia.
- **Cierre de Etapa 4 (22/12/2026):** se implementó el motor de saldos sobre el libro
  `vacation_ledger` (reconstrucción decimal, disponibilidad sin saldo negativo ni devengamiento
  futuro), transiciones de solicitudes con reserva atómica desde `ELABORADO`, liberación única al
  rechazar, consolidación sin doble descuento, límite anual de 5 días de vacación a cuenta,
  obligación de reprogramación, ajustes auditados y cierre anual con arrastre. Se mantienen sin
  resolver ni activar como norma definitiva los pendientes #1, #2, #3, #10 y el resto de la lista:
  `accrual_engine_enabled = false` (sin generador automático de `DEVENGAMIENTO`),
  `holiday_in_vacation_range_policy = NULL` (solicitudes aún sin fechas/rango),
  `TECHNICAL_PROVISIONAL_V1` para saldos históricos y rechazo por saldo insuficiente cuando todo
  está reservado. No se implementaron pantallas web, fechas/rango, correlativos, QR, adjuntos,
  rechazo automático por plazo, suplencias ni flujo de reprogramación.
- **Cierre de Etapa 5 (23/12/2026):** se implementaron las boletas de los cuatro tipos, las
  pantallas de dashboard/bandejas/formularios/detalle, fechas y rangos, calendario aplicado,
  anticipación de 24 h, modalidad de emergencia, límites de permiso (2 días), dos horas
  (120 min/mes) y vacación a cuenta (5 días), previsualización, bloqueo de boleta activa por tipo
  y adjuntos digitalizados validados. Se mantienen sin resolver ni activar los 12 pendientes:
  política de feriados en rangos `NULL` (#1), motor de devengamiento desactivado (#2), rechazo por
  saldo totalmente reservado (#3), rechazo automático sin plazo (#4), jerarquía/suplencias
  ficticias (#5), medio día de docencia bloqueado (#6), tolerancia solo informativa (#7),
  obligación de reprogramación sin flujo completo (#8), QR no emitido (#9), formato histórico
  provisional (#10), antigüedad < 1 año/tope de acumulación (#11) y norma institucional pendiente
  (#12). Tampoco se implementaron correlativo ni QR (Etapa 7).
- **Revisión funcional (27/12/2026):** el historial CAS pasó a calcularse automáticamente desde la
  antigüedad reconocida y la escala vigente (el registro manual quedó deshabilitado con `405
  CAS_MANUAL_DISABLED`); no se resolvió ni activó ninguno de los 12 pendientes. La advertencia de
  escala `PENDING_RRHH` (#12) se mantiene visible en el historial CAS.
- **Revisión funcional (28/12/2026):** se mantienen pendientes #2, #7 y #10 sin activar como norma
  definitiva: el motor de devengamiento sigue desactivado y se retiró el simulador; la tolerancia
  de marcado en minutos (0–120) es configurable por horario pero no se aplica automáticamente; la
  carga masiva Excel/CSV de saldos iniciales continúa marcada como formato técnico provisional.
  El panel «Mis saldos y boletas» (simplificado) muestra el saldo de vacaciones, las dos horas
  administrativas restantes del mes (2 h/mes, no acumulables, calculadas por el backend) y el cupo
  de permiso/vacación a cuenta; junto con el formulario bloquean envíos sin saldo/cupo usando los
  datos del backend, sin devengar días futuros. La plantilla Excel/CSV de saldos iniciales incluye
  una hoja/nota informativa de dos horas administrativas sin cambiar el formato provisional (#10).
- **Resolución del pendiente #1 (28/12/2026):** el responsable confirmó que un permiso no se permite
  en feriado y que un feriado intermedio dentro de un rango de vacaciones no descuenta saldo. La
  migración `0010_feriados_oficiales_2026_2027.sql` fijó `holiday_in_vacation_range_policy =
  EXCLUIR`, cargó el calendario nacional 2026/2027 y renombró las gestiones; los feriados
  adicionales departamentales/institucionales quedan pendientes de confirmación y se incorporan por
  alta manual o importación desde `/calendario`. El resto de los pendientes (#2–#12) sigue abierto.
- **Pendiente #5 (organigrama, máxima autoridad y suplencias):** la jerarquía se modeló con
  vigencias e historial y se cargaron datos **ficticios** de desarrollo; no se implementaron
  suplencias, delegaciones ni aprobador de la máxima autoridad. La definición oficial del
  organigrama sigue pendiente de RR. HH.
- **Observaciones operativas a definir por RR. HH. (no bloquean Etapa 2):**
  - Si todo usuario debe tener un funcionario vinculado o puede existir un usuario
    administrativo sin vínculo; hoy el vínculo es opcional y la ficha propia responde
    `404 EMPLOYEE_NOT_LINKED` cuando no existe.
  - Política definitiva de complejidad de contraseñas y mecanismo de recuperación de contraseña
    olvidada; hoy se aplica 8–128 caracteres y no existe autoservicio de recuperación.
  - Reglas de carga masiva o importación de funcionarios y jerarquía; no fueron solicitadas ni
    entregadas en esta etapa.
