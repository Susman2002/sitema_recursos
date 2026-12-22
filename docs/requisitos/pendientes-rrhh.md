# Pendientes de confirmación por RR. HH.

Ninguna regla de esta lista debe implementarse como norma definitiva ni resolverse por inferencia.
Mientras estén pendientes, la funcionalidad dependiente queda **desactivada, bloqueada o configurable sin valor por defecto**.

**Última actualización:** 22 de diciembre de 2026 (revisión de cierre de Etapa 2)

| # | Tema pendiente | Fuente | Efecto si no se confirma | Manejo actual / previsto |
| --- | --- | --- | --- | --- |
| 1 | Feriado dentro de un rango de vacaciones: `EXCLUIR` (no descuenta el feriado) o `BLOQUEAR` (impide el envío) | AGENTS §11; Plan §12.1 | No se puede calcular rango con feriado | Parámetro sin valor por defecto. Hasta definirlo, **no permitir el envío de rangos que contengan feriados**. Implementar y probar ambas opciones en Fase 3.4. |
| 2 | Fórmula de devengamiento: tope anual, redondeo, precisión y si se devenga en feriados. Tasas propuestas `0.0625` / `0.0835` / `0.1250` | AGENTS §6, §15.1; Plan §5.3, §12.2 | Riesgo de saldos incorrectos (`0.0835 × 240 = 20.04`; ~261 L–V × 0.0625 = 16.3) | Motor de devengamiento automático **desactivado** hasta aprobación. Tasa exacta a confirmar (~`0.0833333333` para 20 días en 240 días). Simulador en Fase 3.3. |
| 3 | Vacación a cuenta cuando todo el saldo está reservado por una vacación programada | AGENTS §15.3; Plan §12.3 | Hoy no se permite enviar (saldo disponible = 0) | Mantener rechazo por saldo insuficiente; RRHH debe definir cómo se libera saldo. |
| 4 | Plazo del rechazo automático de boletas `ELABORADO` sin respuesta del superior | AGENTS §9; Plan §12.4 | No se puede programar el vencimiento | Tarea de rechazo automático **desactivada**; plazo en parámetro sin activar. Actor `SISTEMA`, liberación única de reserva al activarse. |
| 5 | Aprobador de la máxima autoridad, suplencias/delegaciones y organigrama oficial | AGENTS §9; Plan §12.5 | No hay jerarquía real | Usar jerarquía y datos ficticios; modelar relaciones con vigencia e historial. |
| 6 | Cálculo de medio día para horario estudiantil/docencia | AGENTS §7, §15.4; Plan §12.6 | No se puede calcular medio día en docencia | **No implementar** medio día para docencia hasta confirmación. Franjas, reposición y tolerancia sí son configurables. |
| 7 | Aplicación exacta de la tolerancia de 5 minutos por tipo de boleta y tipo de marcado | AGENTS §8, §15.5; Plan §12.7 | No se sabe a qué marca aplica | Mostrar la regla de tolerancia como dato administrativo; no calcular asistencia real ni activar aplicación automática. Validar con RRHH/RIP. |
| 8 | Plazos y reglas adicionales de reprogramación (varias pendientes, motivos, límites) | AGENTS §12, §15.6; Plan §12.8 | Faltan validaciones de plazo | Flujo base directo a RRHH con motivo obligatorio y parámetros configurables cuando se definan. |
| 9 | Contenido y política institucional final del QR | AGENTS §13, §15.7; Plan §5.7, §12.9 | No se puede emitir el QR definitivo | Propuesta: token aleatorio no predecible + página de verificación con datos mínimos, sin CI ni datos personales en claro. No emitir datos personales por defecto; validar antes de producción. |
| 10 | Columnas, formato y documentación de respaldo para la carga histórica de saldos iniciales | AGENTS §15.9; Plan §12.10 | No se puede importar saldos reales | Importación en modo previsualización con validaciones; sin datos reales hasta entregar planilla oficial. |
| 11 | Antigüedad menor a 1 año (sin derecho definido) y límite de acumulación entre gestiones | AGENTS §6; Plan §12.11 | No se puede asignar derecho a funcionarios nuevos ni topar acumulación | No otorgar días a antigüedad < 1 año sin confirmación; conservar arrastre sin tope automático. |
| 12 | Norma institucional que respalda la escala de vacaciones (15 / 20 / 30 días) | Plan §12.12 | Falta respaldo formal | Tramos configurables con vigencia e historial; registrar fuente, fecha y responsable al aprobar. |

## Notas de seguimiento

- Cualquier cambio de regla debe registrar fuente, fecha, responsable y versión del parámetro o requisito.
- Las pruebas de reglas pendientes se escribirán cuando exista definición formal o como pruebas de bloqueo/desactivación.
- Este archivo debe actualizarse en cada etapa y comunicarse al coordinador.
- **Cierre de Etapa 2 (22/12/2026):** la Etapa 2 (identidad, roles/permisos, usuarios, unidades,
  funcionarios y jerarquía con vigencia e historial) se completó **sin resolver ni implementar
  como norma definitiva ninguno de los 12 pendientes**. No se crearon tablas de saldos, tasas,
  boletas, horarios, calendario, QR ni reprogramaciones; `recognized_seniority_date` es solo un
  dato administrativo y no dispara devengamiento.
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
