# Etapa 1 — Fundaciones del monorepo e infraestructura local

**Fecha:** 21 de diciembre de 2026
**Rama de trabajo:** `etapa-1` (creada desde `main`)
**Estado:** Completada con pendientes documentados (ver sección 6). Migración aplicada y verificada en PostgreSQL local.
**Alcance del plan:** Etapa 0 (Fases 0.1–0.3, parcial) + Etapa 1 (Fases 1.1–1.3)

---

## 1. Resumen de lo realizado

| Fase | Entregable | Estado |
| --- | --- | --- |
| Inicialización Git | Repo local, `origin`, commit base en `main`, rama `etapa-1` | Hecho |
| 0.1 Inspección | `docs/arquitectura/estado-inicial.md` | Hecho |
| 0.2 Requisitos y dudas | `docs/requisitos/matriz-requisitos.md`, `docs/requisitos/pendientes-rrhh.md` | Hecho |
| 0.3 Decisiones | ADR-001 (npm/local nativo) y ADR-002 (API/contratos/acceso provisional) | Parcial: ORM y JWT se definen después (indicación del responsable) |
| 1.1 Monorepo | npm workspaces con `apps/api`, `apps/web`, `packages/contracts`, scripts raíz, lint/format/typecheck | Hecho |
| 1.2 PostgreSQL y migraciones | Runner SQL transaccional, tabla `schema_migrations`, migración `0001_base.sql`, documentación local | Hecho: base `rrhh_sistema_dev` creada y migración aplicada el 21/12/2026 |
| 1.3 Esqueleto Express y Angular | `GET /api/health`, manejo de errores, logging, Angular 21 + PrimeNG + proxy + cliente tipado | Hecho |

---

## 2. Cómo se hizo (paso a paso)

### 2.1 Inicialización del repositorio Git

```powershell
git init -b main
git add AGENTS.md PLAN_DESARROLLO_AGENTES_IA.md
git commit -m "docs: documentos base del proyecto"
git remote add origin https://github.com/Susman2002/sitema_recursos.git
git switch -c etapa-1
```

- `main` solo contiene el commit base `ee1095a` con los dos documentos entregados. No se trabajó en `main`.
- Todo el desarrollo de esta etapa se hizo en la rama `etapa-1`.
- El remoto `origin` apunta a `https://github.com/Susman2002/sitema_recursos.git`; al inspeccionar con `git ls-remote` estaba vacío.
- **No se ejecutó `git push`** porque `AGENTS.md` exige instrucción explícita para ello.

### 2.2 Inspección inicial (Fase 0.1)

- Se verificó que la carpeta solo tenía `AGENTS.md` y `PLAN_DESARROLLO_AGENTES_IA.md`, sin Git ni código.
- Se detectó Node `v20.20.2`, npm `10.8.2`, Git `2.53.0.windows.3` y PostgreSQL 17 activo en `localhost:5432` (con contraseña no disponible en la sesión).
- Se detectó que **Angular 22 exige Node ≥22.22**, por lo que se fijó **Angular 21.2.x** (compatible con Node ≥20.19). PrimeNG se fijó en 21.1.x.
- Se registró todo en `docs/arquitectura/estado-inicial.md`.

### 2.3 Requisitos, pendientes y decisiones (Fases 0.2 y 0.3)

- `docs/requisitos/matriz-requisitos.md`: requisitos `RF-*`, reglas `RN-*`, no funcionales `RNF-*`, estados (`CONFIRMADA`, `CONFIGURABLE`, `PENDIENTE_RRHH`), fuente y prueba prevista; incluye diferencias Plan vs `AGENTS.md` (prevalece `AGENTS.md`).
- `docs/requisitos/pendientes-rrhh.md`: las 12 dudas pendientes con su manejo: desactivado, bloqueado o configurable sin valor por defecto.
- `docs/decisiones/ADR-001-monorepo-npm-local-nativo.md`: npm workspaces, entorno local nativo sin Docker, rama por etapa.
- `docs/decisiones/ADR-002-api-contratos.md`: Express 5 modular, contratos compartidos, errores uniformes, logging mínimo, uso provisional de `pg` solo para health/migraciones. **ORM pendiente de definición** y JWT/validación se definirán en Etapa 2.

### 2.4 Monorepo (Fase 1.1)

- `package.json` raíz con `workspaces: ["apps/*", "packages/*"]` y scripts: `dev`, `dev:api`, `dev:web`, `build`, `typecheck`, `lint`, `format`, `test`.
- `scripts/dev.mjs`: compila primero `@rrhh/contracts` y luego levanta API y web en paralelo (sin dependencia extra `concurrently`).
- Configuración base: `.gitignore`, `.editorconfig`, `.prettierrc`, `.prettierignore`, `.env.example`, `eslint.config.mjs`.
- API Express creada manualmente en `apps/api` (paquete ESM, `tsx` para desarrollo, `tsc` para build).
- Web generada con Angular CLI 21 (`ng new web --directory apps/web --style=css --routing --ssr=false --skip-git --skip-install --package-manager=npm --defaults --ai-config=none`) y adaptada (se eliminó el contenido de ejemplo, `.vscode` y README generado).
- Contratos en `packages/contracts` (`@rrhh/contracts`), compilados a `dist/` y consumidos por API y web.

### 2.5 PostgreSQL y migraciones (Fase 1.2)

- Se descartó Docker por regla de `AGENTS.md`; se documentó el uso de PostgreSQL local en `docs/operacion/base-de-datos-local.md`.
- `apps/api/src/database/migrate.ts`:
  - lista archivos `.sql` ordenados de `apps/api/migrations/`;
  - crea `schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ)` si no existe;
  - salta migraciones ya aplicadas;
  - aplica cada pendiente dentro de `BEGIN`/`COMMIT` con `ROLLBACK` ante error.
- Migración base `apps/api/migrations/0001_base.sql` (sin tablas de producto; el modelo de datos es Etapa 2).
- `apps/api/src/database/seed.ts` como esqueleto bloqueado en producción; sin semillas en Etapa 1.
- `apps/api/src/database/health.ts`: `checkDatabase()` ejecuta `SELECT 1` con `pg.Pool` y timeout de 2 s; devuelve `up`, `down` o `not_configured` sin exponer la cadena de conexión.
- **Migración real aplicada el 21/12/2026:** al actualizar el responsable la contraseña en `.env` (ignorado por Git), la conexión funcionó pero la base `rrhh_sistema_dev` aún no existía (`3D000`). Se creó la base conectando como administrador a `postgres` y luego se ejecutó `npm run migrate -w api`:
  - aplicó `0001_base.sql` dentro de una transacción;
  - registró la fila en `schema_migrations`;
  - una segunda ejecución informó «Sin migraciones pendientes».
- `GET /api/health` contra la base real devolvió `status: "ok"` y `database.status: "up"`.
- Si falta `DATABASE_URL`, `npm run migrate -w api` falla de forma controlada con exit code 1.

### 2.6 Esqueleto Express (Fase 1.3)

- `src/config/env.ts`: carga `.env` de la raíz con `process.loadEnvFile` (Node 20.12+, sin librería adicional), valida `PORT`, lee `DATABASE_URL`.
- `src/app.ts`: `createApp({ checkDatabase })` inyectable para pruebas; `GET /api/health` devuelve `HealthResponse` tipado desde `@rrhh/contracts`.
- `src/middlewares/errors.ts`: 404 y 500 en formato `{ error: { code, message } }`; no filtra mensajes internos al cliente.
- `src/middlewares/request-logger.ts`: registra método, ruta, estado y duración; no registra cuerpos ni credenciales.
- `src/server.ts`: arranque en puerto configurable y cierre por `SIGINT`/`SIGTERM`.
- Pruebas de integración con `node:test` y `fetch` nativo (sin `supertest`).
- Contrato documentado en `docs/api/health.md`.

### 2.7 Esqueleto Angular + PrimeNG (Fase 1.3)

- Angular 21 standalone y zoneless; rutas en `src/app/app.routes.ts` (`''` → `Home`, wildcard redirige a inicio).
- PrimeNG 21 configurado en `app.config.ts` con `providePrimeNG` y tema Aura (`@primeuix/themes/aura`); `primeicons` importado en `styles.css`.
- `ApiClient` tipado sobre `HttpClient` con prefijo `/api`; `HealthService` consume `HealthResponse`.
- `src/proxy.conf.json` redirige `/api` a `http://localhost:3000` y está enlazado en `angular.json` (`serve.options.proxyConfig`).
- Pantalla inicial `Home`: consulta `/api/health` y muestra estado de API y base de datos con componentes PrimeNG (`p-card`, `p-tag`, `p-button`), estados de carga y error, y botón de reintento.
- Pruebas con Vitest + jsdom (`HttpTestingController`) para el estado OK y el error de API.

---

## 3. Archivos creados / modificados

### Raíz

- `package.json`, `package-lock.json`
- `.gitignore`, `.editorconfig`, `.env.example`, `.prettierrc`, `.prettierignore`, `eslint.config.mjs`
- `README.md`, `Etapa1.md`
- `scripts/dev.mjs`

### `packages/contracts`

- `package.json`, `tsconfig.json`, `src/index.ts`

### `apps/api`

- `package.json`, `tsconfig.json`, `tsconfig.build.json`
- `migrations/0001_base.sql`
- `src/app.ts`, `src/server.ts`
- `src/config/env.ts`
- `src/database/health.ts`, `src/database/migrate.ts`, `src/database/seed.ts`
- `src/middlewares/errors.ts`, `src/middlewares/request-logger.ts`
- `tests/health.test.ts`, `tests/migrate.test.ts`

### `apps/web`

- `package.json`, `angular.json`, `tsconfig*.json` (generados por Angular CLI; `package.json` y `angular.json` adaptados)
- `src/index.html`, `src/styles.css`, `src/proxy.conf.json`
- `src/app/app.ts`, `app.html`, `app.css`, `app.config.ts`, `app.routes.ts`, `app.spec.ts`
- `src/app/core/api-client.ts`, `src/core/health.service.ts`
- `src/app/pages/home/home.ts`, `home.html`, `home.css`, `home.spec.ts`

### Documentación

- `docs/arquitectura/estado-inicial.md`
- `docs/requisitos/matriz-requisitos.md`
- `docs/requisitos/pendientes-rrhh.md`
- `docs/decisiones/ADR-001-monorepo-npm-local-nativo.md`
- `docs/decisiones/ADR-002-api-contratos.md`
- `docs/operacion/base-de-datos-local.md`
- `docs/api/health.md`

---

## 4. Dependencias instaladas (aprobadas por el stack obligatorio)

- **Raíz (desarrollo):** `typescript@~5.9.2`, `eslint@10.17.0`, `@eslint/js@10.0.1`, `typescript-eslint@8.77.0`, `prettier@3.10.3`.
- **API:** `express@5.3.0`, `pg@8.23.1`; desarrollo: `tsx@4.23.16`, `@types/express@5.0.6`, `@types/node@20.19.43`, `@types/pg@8.23.1`. No se instaló `dotenv` (se usa `process.loadEnvFile`).
- **Web:** `@angular/*@21.2.28` (CLI/build `21.2.34`), `primeng@21.1.10`, `@primeuix/themes@3.1.1`, `@angular/cdk@21.2.14`, `primeicons@8.1.0`, `rxjs@7.8.2`, `tslib@2.9.1`; desarrollo: `vitest@4.1.12`, `jsdom@28.1.0`, `prettier`, `typescript`.
- **Contratos:** sin dependencias propias; usa TypeScript de la raíz.

---

## 5. Verificación ejecutada y resultados

| Comprobación | Comando | Resultado |
| --- | --- | --- |
| Instalación | `npm install` | 600 paquetes instalados; advertencias `EBADENGINE` en dependencias transitivas de CLI (ver riesgos) |
| Build contratos | `npm run build -w @rrhh/contracts` | OK |
| Build API | `npm run build -w api` | OK |
| Pruebas API | `npm run test -w api` | **6/6** pruebas aprobadas (health ok, not_configured, down, 500 controlado, 404 y listado de migraciones) |
| Build web | `npm run build -w web` | OK, bundle inicial ~493.59 kB (105.46 kB estimado) |
| Pruebas web | `npm run test -w web` | **2 archivos, 4/4** pruebas aprobadas (Vitest) |
| Typecheck completo | `npm run typecheck` | OK en contracts, api y web |
| Lint | `npm run lint` | 22 archivos analizados, 0 errores, 0 advertencias |
| Build raíz | `npm run build` | OK |
| Pruebas raíz | `npm test` | OK (API + web) |
| API en vivo sin BD | `node dist/server.js` con `DATABASE_URL` vacío | `GET /api/health` → 200, `status: "degraded"`, `database.status: "not_configured"` |
| API en vivo con credenciales inválidas | `node dist/server.js` con `DATABASE_URL` inválida | `GET /api/health` → 200, `database.status: "down"` |
| Dev en paralelo + proxy | `node scripts/dev.mjs` y `GET http://localhost:4200/api/health` | 200 a través del proxy de Angular; procesos detenidos al finalizar |
| Migración sin `.env` | `npm run migrate -w api` sin `DATABASE_URL` | Falla controlada, exit code 1 |
| Base de datos local | `DATABASE_URL` en `.env` apuntando a `rrhh_sistema_dev` | La base no existía (`3D000`); se creó con conexión administrativa a `postgres` |
| Migración en vivo | `npm run migrate -w api` | Aplicada `0001_base.sql`; fila registrada en `schema_migrations` (`2026-12-22T03:57:59.725Z`) |
| Idempotencia de migración | `npm run migrate -w api` (segunda vez) | «Sin migraciones pendientes», exit code 0 |
| API en vivo con BD real | `node dist/server.js` con `.env` | `GET /api/health` → 200, `status: "ok"`, `database.status: "up"` |
| Auditoría de producción | `npm audit --omit=dev` | 0 vulnerabilidades |

**Verificación en vivo completada:** la base `rrhh_sistema_dev` existe en el PostgreSQL 17 local, `0001_base.sql` está aplicada y el health check confirma `status: "ok"` / `database.status: "up"`. El responsable autorizó el push de `main` y `etapa-1` (realizado); la actualización documental posterior se mantiene en `etapa-1`.

---

## 6. Pendientes y riesgos

1. **PostgreSQL local:** resuelto para desarrollo. La contraseña real vive solo en `.env` (ignorado por Git) y `.env.example` conserva el marcador de ejemplo. Si se cambiará de rol dedicado, seguir `docs/operacion/base-de-datos-local.md`.
2. **ORM/query builder:** pendiente de decisión (lo definirá el responsable antes de la Fase 2.1). Provisionalmente solo se usa `pg` para health y migraciones.
3. **Etapa 2 en adelante:** autenticación JWT, hash de contraseñas, validación de entrada, modelo de datos, roles/permisos y jerarquía no están implementados (fuera de alcance de Etapa 1).
4. **Reglas de negocio pendientes de RRHH:** ver `docs/requisitos/pendientes-rrhh.md`; ninguna fue inventada ni activada.
5. **Node 20 y Angular CLI:** npm muestra advertencias `EBADENGINE` en dependencias transitivas (`hookified`, `qified`, `hashery`, que piden Node ≥22). Todo funcionó con Node 20.20.2; se recomienda evaluar actualizar Node con autorización para eliminar la advertencia y habilitar Angular 22 en el futuro.
6. **Vulnerabilidades de desarrollo:** `npm install` reportó 16 vulnerabilidades (15 moderadas, 1 alta) en dependencias de desarrollo; `npm audit --omit=dev` reporta 0 en producción. Revisar antes de un despliegue productivo.
7. **Push:** realizado con autorización explícita del responsable: `main` (`ee1095a`) y `etapa-1` (`b503f0b`) publicados en `origin`. No se hizo merge ni rebase; los ajustes documentales posteriores se confirman en `etapa-1`.
8. **Semillas:** `seed.ts` es un esqueleto sin datos; los datos ficticios de jerarquía/funcionarios se agregarán en Etapa 2.

---

## 7. Cumplimiento de reglas

- Se trabajó únicamente en la rama `etapa-1`; `main` solo conserva el commit base de documentos.
- No se crearon archivos Docker ni configuraciones de contenedores.
- No se versionaron secretos; `.env` está ignorado y solo existe `.env.example`.
- Las reglas pendientes de RRHH quedaron documentadas y sin implementar como norma definitiva.
- No se hizo merge ni rebase ni se tocó `main` después del commit base. El push de `main` y `etapa-1` se realizó con autorización explícita del responsable.
- **No se creó ningún pull request.**
