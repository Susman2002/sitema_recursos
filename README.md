# Sistema de Gestión de Recursos Humanos – AGEMED

Monorepo del sistema de RR. HH. para administrar boletas de permiso y vacaciones (AGEMED – Bolivia).

**Stack:** Angular 21 + PrimeNG 21, Express 5 + Node.js + TypeScript, PostgreSQL 17.
**Entorno:** local nativo (sin Docker, según `AGENTS.md`).

## Estado actual: Etapa 1 completada

- Monorepo con `npm workspaces`.
- API Express con `GET /api/health` y manejo global de errores/logging.
- Web Angular 21 con PrimeNG, proxy `/api` hacia la API y cliente HTTP tipado.
- Contratos HTTP compartidos en `@rrhh/contracts`.
- Runner de migraciones SQL con `schema_migrations` y migración base `0001_base.sql`.
- Documentación de la Etapa 0 (estado inicial, matriz de requisitos, pendientes y ADR).

Ver detalle en [`Etapa1.md`](./Etapa1.md).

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
├── package.json
├── scripts/dev.mjs
├── apps/
│   ├── api/                  # Express 5 + TypeScript (puerto 3000)
│   │   ├── migrations/       # Migraciones SQL versionadas
│   │   ├── src/
│   │   └── tests/
│   └── web/                  # Angular 21 + PrimeNG (puerto 4200)
│       └── src/
├── packages/
│   └── contracts/            # Tipos HTTP compartidos (@rrhh/contracts)
└── docs/
    ├── api/
    ├── arquitectura/
    ├── decisiones/
    ├── operacion/
    └── requisitos/
```

## Instalación

```powershell
npm install
Copy-Item .env.example .env   # opcional; completar DATABASE_URL para conectar PostgreSQL
```

No versionar `.env`. Si `DATABASE_URL` no está definida, la API funciona y `/api/health`
informa `database.status = "not_configured"`.

## Desarrollo

```powershell
npm run dev        # compila contratos y levanta API (3000) + web (4200)
npm run dev:api    # solo API
npm run dev:web    # solo web
```

- Web: http://localhost:4200 (el proxy `/api` redirige a http://localhost:3000).
- API: http://localhost:3000/api/health.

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

## Base de datos

Seguir [`docs/operacion/base-de-datos-local.md`](./docs/operacion/base-de-datos-local.md).
Las migraciones son archivos `.sql` ordenados en `apps/api/migrations/`; cada una se aplica
en transacción y se registra en `schema_migrations`.

## Ramas y colaboración

- `main`: solo commit base con los documentos del proyecto; **no se trabaja en `main`**.
- Cada etapa usa su propia rama: `etapa-1`, `etapa-2`, etc.
- **Prohibido crear pull requests.** No hay push sin autorización explícita del responsable.

## Documentación

- [`docs/arquitectura/estado-inicial.md`](./docs/arquitectura/estado-inicial.md)
- [`docs/requisitos/matriz-requisitos.md`](./docs/requisitos/matriz-requisitos.md)
- [`docs/requisitos/pendientes-rrhh.md`](./docs/requisitos/pendientes-rrhh.md)
- [`docs/decisiones/ADR-001-monorepo-npm-local-nativo.md`](./docs/decisiones/ADR-001-monorepo-npm-local-nativo.md)
- [`docs/decisiones/ADR-002-api-contratos.md`](./docs/decisiones/ADR-002-api-contratos.md)
- [`docs/api/health.md`](./docs/api/health.md)
- [`docs/operacion/base-de-datos-local.md`](./docs/operacion/base-de-datos-local.md)
