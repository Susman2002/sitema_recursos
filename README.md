# Sistema de Gestión de Recursos Humanos – AGEMED

Monorepo del sistema de RR. HH. para administrar boletas de permiso y vacaciones (AGEMED – Bolivia).

**Stack:** Angular 21 + PrimeNG 21, Express 5 + Node.js + TypeScript, PostgreSQL 17.
**Entorno:** local nativo (sin Docker, según `AGENTS.md`).

## Estado actual: Etapa 5 completada

- Monorepo con `npm workspaces`.
- API Express 5 con `pg` directo, SQL parametrizado y migraciones versionadas.
- Autenticación: hash `scrypt` nativo, JWT HS256 con expiración, refresh token opaco rotado en
  cookie `HttpOnly`/`SameSite=Strict`, bloqueo temporal por intentos fallidos y cambio de
  contraseña que invalida sesiones.
- Control de acceso backend por rol y por recurso (`ADMIN`, `RRHH`, `APROBADOR`, `FUNCIONARIO`),
  con `ADMIN` ≠ `RRHH`.
- Gestión de usuarios/roles, unidades organizacionales, funcionarios (con CI validado, relación
  laboral e historial laboral) y jerarquía de superior inmediato con vigencia e historial.
- Auditoría de acciones sensibles en `audit_logs` (`GET /api/audit-logs` solo con `audit.read`).
- Web Angular 21 + PrimeNG 21: login, layout autenticado, navegación por permisos y pantallas de
  usuarios, unidades, funcionarios y jerarquías.
- Contratos HTTP compartidos en `@rrhh/contracts`.
- **Etapa 3 – parametrización de RR. HH.:**
  - Horarios (`CONTINUO`, `DISCONTINUO`, `LACTANCIA`, `ESTUDIANTIL_DOCENCIA`) con segmentos,
    validación de duración/estructura, tolerancia de marcado en minutos configurable para todos
    los tipos (0–120, por defecto 5), medio día derivado y bloqueado en docencia (pendiente #6);
    asignaciones individuales con vigencia e historial. Pantalla `/horarios`.
  - Historial CAS calculado automáticamente desde la antigüedad reconocida (registro manual
    deshabilitado); escalas de derechos y tasas diarias versionadas con vigencia (`PENDING_RRHH`).
    Motor de devengamiento automático desactivado y **sin simulador de cálculo** (pendiente #2).
    Pantalla `/parametros`.
  - Calendario laboral y feriados oficiales editables/importables por `ADMIN`/`RRHH`; alta manual
    de feriados adicionales; consulta por día y validación de rangos; política de feriado dentro de
    vacaciones `EXCLUIR` vigente (confirmada 28/12/2026), configurable entre `EXCLUIR`/`BLOQUEAR`
    y con bloqueo defensivo si se deja `NULL`. Migración `0010` con la lista nacional 2026 (14
    fechas) y 2027 (11 fechas) y gestiones `Gestión 2026`/`Gestión 2027`. Pantalla `/calendario`.
  - Saldos iniciales con previsualización, commit atómico, libro de movimientos y conciliación;
    carga masiva por plantilla Excel `.xlsx` o CSV descargable, con validación opcional de unidad
    institucional contra el funcionario (formato técnico provisional `TECHNICAL_PROVISIONAL_V1`,
    pendiente #10). La plantilla Excel incluye una hoja informativa de dos horas administrativas
    (2 h al mes, no acumulables). Pantalla `/saldos-iniciales`.
  - Nuevos permisos: `schedules.*`, `vacation-rules.*`, `calendar.*`, `initial-balances.*`.
- **Etapa 4 – motor de saldos, devengamiento y reservas (backend):**
  - Libro `vacation_ledger` extendido con tipos `SALDO_INICIAL`, `ARRASTRE_INICIAL`,
    `ARRASTRE`, `DEVENGAMIENTO`, `RESERVA`, `LIBERACION_RESERVA`, `CONSOLIDACION` y `AJUSTE`;
    cada movimiento con actor, fecha, motivo, referencia, tipo y clave idempotente única.
  - Resumen de saldo reconstruido desde el libro: total reconocido, reservado, consumido y
    disponible; el devengamiento con fecha efectiva futura nunca se ofrece como disponible.
  - Solicitudes mínimas de vacaciones (`VACACION_A_CUENTA` y `VACACION_PROGRAMADA`) con los 6
    estados oficiales: borrador editable/eliminable sin reserva; al enviar (`ELABORADO`) se
    reserva saldo de forma atómica; rechazo del jefe o de RR. HH. libera la reserva una sola
    vez; la consolidación convierte la reserva en consumo definitivo sin doble descuento.
  - Límite anual de 5 días para vacación a cuenta, bloqueo de boleta activa del mismo tipo por
    funcionario, obligación de reprogramación asociada a vacación a cuenta, ajustes auditados,
    cierre anual con arrastre entre gestiones y bloqueo de gestión cerrada.
  - Nuevos permisos: `vacation-balances.read/adjust/carryover`, `vacation-requests.write/approve/consolidate`.
  - Reglas pendientes de RR. HH. conservadas desactivadas/configurables: motor de devengamiento
    `false` (pendiente #2), rechazo por saldo totalmente reservado (pendiente #3) y formato
    histórico provisional (pendiente #10). La política de feriados en rangos fue fijada en
    `EXCLUIR` el 28/12/2026 (pendiente #1 confirmado; ver nota de calendario).
    Sin pantallas web nuevas en esta etapa (los formularios/bandejas corresponden a Etapa 5).
- **Etapa 5 – emisión de boletas y reglas por tipo:**
  - Cuatro tipos de boleta: permiso con goce de haberes (fecha hábil, medio día/día completo,
    máximo 2 días por gestión y adjunto obligatorio), dos horas administrativas (bloques de
    30/60/90/120 min, máximo 120 min/mes, modalidad normal o emergencia con 24 h de anticipación
    y marcados según el momento), vacación a cuenta (máximo 5 días, saldo disponible, 24 h de
    anticipación y obligación de reprogramación) y vacación programada (rango con días laborables
    calculados por calendario y saldo no comprometido).
  - Pantallas web `/solicitudes` («Mis saldos y boletas»: tarjetas simples con saldo de vacaciones
    disponible, dos horas administrativas restantes del mes —2 h al mes, no acumulables—, permiso
    con goce, vacación a cuenta y accesos directos), `/solicitudes/lista` (borradores, enviadas e
    historial), formularios por tipo con resumen/confirmación, aviso y bloqueo de envío sin
    saldo/cupo disponible, y detalle con decisiones. Edición y eliminación solo en borrador.
  - Previsualización de reglas (`POST /preview`), uso por funcionario (`GET /usage`) y bloqueo de
    una nueva boleta del mismo tipo mientras exista otra en `ELABORADO` o `APROBADO`
    (`GET /active-blocks` y `409 ACTIVE_REQUEST_OF_TYPE_EXISTS`).
  - Adjuntos digitalizados PDF/PNG/JPEG (máximo 2 MB) con validación de MIME, extensión, firma
    binaria, tamaño y `sha256`; almacenamiento privado y descarga autorizada.
  - Reglas pendientes conservadas: feriado dentro de vacaciones excluido del saldo (`EXCLUIR`,
    confirmado el 28/12/2026; el permiso en feriado sigue bloqueado), medio día de docencia
    bloqueado, tolerancia administrativa configurable sin aplicación automática a marcados reales,
    devengamiento desactivado y rechazo automático sin plazo. El correlativo y el QR oficial
    corresponden a la Etapa 7.
- Migraciones `0001_base.sql`, `0002_etapa2_identidad_organizacion.sql`,
  `0003_etapa3_parametrizacion.sql`, `0004_etapa4_motor_saldos.sql`,
  `0005_etapa5_boletas.sql`, `0006_etapa6_flujo_aprobacion_reprogramaciones.sql`,
  `0007_etapa7_correlativo_qr.sql`, `0008_etapa8_conciliacion.sql`,
  `0009_usuario_nickname.sql`, `0010_feriados_oficiales_2026_2027.sql`,
  `0011_relacion_laboral_funcionarios.sql` y `0012_ci_funcionario.sql`; semillas demo de
  desarrollo idempotentes (bloqueadas en producción; no precargan saldos iniciales ni solicitudes).

Ver detalle en [`Etapa5.md`](./Etapa5.md), [`Etapa4.md`](./Etapa4.md), [`Etapa3.md`](./Etapa3.md), [`Etapa2.md`](./Etapa2.md) y [`Etapa1.md`](./Etapa1.md).

## Requisitos del entorno

- Node.js `>= 20.19.0` (probado con `v20.20.2`). **Angular 22 exige Node >= 22.22**, por eso se fijó Angular 21.
- npm `10.x` (probado con `10.8.2`).
- PostgreSQL local (probado con PostgreSQL 17, servicio activo en `localhost:5432`).

## Estructura

```text
.
├── AGENTS.md
├── PLAN_DESARROLLO_AGENTES_IA.md
├── Etapa1.md
├── Etapa2.md
├── Etapa3.md
├── Etapa4.md
├── Etapa5.md
├── package.json
├── scripts/dev.mjs
├── apps/
│   ├── api/                  # Express 5 + TypeScript (puerto 3000)
│   │   ├── migrations/       # Migraciones SQL versionadas (0001 a 0012)
│   │   ├── src/
│   │   └── tests/
│   └── web/                  # Angular 21 + PrimeNG (puerto 4200)
│       └── src/
├── packages/
│   └── contracts/            # Tipos HTTP compartidos (@rrhh/contracts)
└── docs/
    ├── api/                  # Contratos de la API (auth, usuarios, unidades, funcionarios, horarios, vacaciones, calendario, saldos, auditoría)
    ├── arquitectura/         # Estado inicial, modelo de datos Etapas 2, 3, 4 y 5
    ├── decisiones/           # ADR-001, ADR-002 y ADR-003
    ├── operacion/
    └── requisitos/
```

## Instalación

```powershell
npm install
Copy-Item .env.example .env   # completar DATABASE_URL y JWT_SECRET (mín. 32 caracteres)
npm run migrate -w api        # aplica migraciones SQL pendientes
npm run seed:dev -w api       # opcional: datos demo solo desarrollo
```

No versionar `.env`. Si `DATABASE_URL` no está definida, la API arranca y `/api/health`
informa `database.status = "not_configured"`; los endpoints de negocio responden
`503 DATABASE_UNAVAILABLE`. Si falta `JWT_SECRET` (o mide menos de 32 caracteres), la API no
arranca.

## Desarrollo

```powershell
npm run dev        # compila contratos y levanta API (3000) + web (4200)
npm run dev:api    # solo API
npm run dev:web    # solo web
```

- Web: http://localhost:4200 (el proxy `/api` redirige a http://localhost:3000).
- API: http://localhost:3000/api/health.
- Credenciales demo locales (dominio `.test`) en
  [`docs/operacion/base-de-datos-local.md`](./docs/operacion/base-de-datos-local.md).

## Scripts raíz

| Script              | Descripción                                              |
| ------------------- | -------------------------------------------------------- |
| `npm run dev`       | Levanta API y web en paralelo                            |
| `npm run build`     | Compila contracts, API y web                             |
| `npm run typecheck` | Verificación de tipos de los tres workspaces             |
| `npm run lint`      | ESLint sobre todo el repositorio                         |
| `npm run format`    | Prettier sobre todo el repositorio                       |
| `npm test`          | Pruebas de API y web                                     |
| `npm run migrate -w api` | Aplica migraciones SQL pendientes (requiere `.env`) |
| `npm run seed:dev -w api` | Carga semillas demo de desarrollo (bloqueado en producción) |

## Base de datos

Seguir [`docs/operacion/base-de-datos-local.md`](./docs/operacion/base-de-datos-local.md).
Las migraciones son archivos `.sql` ordenados en `apps/api/migrations/`; cada una se aplica
en transacción y se registra en `schema_migrations`.

## Ramas y colaboración

- `main`: solo commit base con los documentos del proyecto; **no se trabaja en `main`**.
- Cada etapa usa su propia rama: `etapa-1`, `etapa-2`, etc.
- **Prohibido crear pull requests.** No hay push sin autorización explícita del responsable.

## Documentación

- [`Etapa1.md`](./Etapa1.md) · [`Etapa2.md`](./Etapa2.md) · [`Etapa3.md`](./Etapa3.md) · [`Etapa4.md`](./Etapa4.md) · [`Etapa5.md`](./Etapa5.md)
- [`docs/arquitectura/estado-inicial.md`](./docs/arquitectura/estado-inicial.md)
- [`docs/arquitectura/modelo-datos-etapa2.md`](./docs/arquitectura/modelo-datos-etapa2.md)
- [`docs/arquitectura/modelo-datos-etapa3.md`](./docs/arquitectura/modelo-datos-etapa3.md)
- [`docs/arquitectura/modelo-datos-etapa4.md`](./docs/arquitectura/modelo-datos-etapa4.md)
- [`docs/arquitectura/modelo-datos-etapa5.md`](./docs/arquitectura/modelo-datos-etapa5.md)
- [`docs/arquitectura/diagrama-base-datos.html`](./docs/arquitectura/diagrama-base-datos.html) (diagrama ER vigente, visor autocontenido) · [`diagrama-base-datos.md`](./docs/arquitectura/diagrama-base-datos.md) (fuente Mermaid)
- [`docs/requisitos/matriz-requisitos.md`](./docs/requisitos/matriz-requisitos.md)
- [`docs/requisitos/pendientes-rrhh.md`](./docs/requisitos/pendientes-rrhh.md)
- [`docs/decisiones/ADR-001-monorepo-npm-local-nativo.md`](./docs/decisiones/ADR-001-monorepo-npm-local-nativo.md)
- [`docs/decisiones/ADR-002-api-contratos.md`](./docs/decisiones/ADR-002-api-contratos.md)
- [`docs/decisiones/ADR-003-acceso-datos-auth-nativa.md`](./docs/decisiones/ADR-003-acceso-datos-auth-nativa.md)
- [`docs/api/README.md`](./docs/api/README.md) (índice de contratos y matriz de acceso)
- [`docs/api/health.md`](./docs/api/health.md) · [`auth.md`](./docs/api/auth.md) · [`users-roles.md`](./docs/api/users-roles.md) · [`departments.md`](./docs/api/departments.md) · [`employees-hierarchy.md`](./docs/api/employees-hierarchy.md) · [`schedules.md`](./docs/api/schedules.md) · [`cas-vacation-rules.md`](./docs/api/cas-vacation-rules.md) · [`calendar.md`](./docs/api/calendar.md) · [`initial-balances.md`](./docs/api/initial-balances.md) · [`vacation-balances.md`](./docs/api/vacation-balances.md) · [`vacation-requests.md`](./docs/api/vacation-requests.md) · [`audit.md`](./docs/api/audit.md)
- [`docs/operacion/base-de-datos-local.md`](./docs/operacion/base-de-datos-local.md)
