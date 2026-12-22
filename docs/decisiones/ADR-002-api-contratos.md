# ADR-002 — API Express modular, contratos compartidos y acceso a datos provisional

**Estado:** Aceptado (con decisiones pendientes)
**Fecha:** 21 de diciembre de 2026
**Nota (22/12/2026):** las decisiones pendientes de acceso a datos y autenticación fueron resueltas en [`ADR-003-acceso-datos-auth-nativa.md`](./ADR-003-acceso-datos-auth-nativa.md) (`pg` directo y `node:crypto`, sin librerías nuevas).

## Contexto

La Etapa 1 requiere esqueleto Express + Angular, proxy, manejo global de errores, logging,
health check y migraciones reproducibles. El responsable indicó que la decisión de ORM/query
builder se definirá más adelante. La Etapa 2 definirá el modelo de datos, autenticación JWT,
validación y permisos.

## Decisión

1. **API:** Express 5 + TypeScript en ESM, organizada por capas simples (`config`, `database`, `middlewares`, módulos futuros). El backend es la autoridad de validación y autorización.
2. **Contratos:** paquete `@rrhh/contracts` con tipos `HealthResponse`, `HealthStatus`, `DatabaseStatus`, `ApiErrorResponse`; importado por API y web.
3. **Errores:** formato uniforme `{ error: { code, message } }`. 404 JSON, 500 controlado sin filtrar detalles internos.
4. **Logging:** log mínimo por petición (método, ruta, estado, duración); sin cuerpos, tokens, contraseñas ni credenciales.
5. **Configuración:** variables de entorno; `.env` en la raíz (ignorado por Git), cargado con `process.loadEnvFile` (Node 20.12+). Sin secretos versionados.
6. **Acceso a datos (provisional):**
   - Se usa `pg` directamente solo para el health check (`SELECT 1`) y para el runner de migraciones SQL.
   - **ORM/query builder queda pendiente** y se decidirá antes del modelo de datos (Fase 2.1). No se mezclarán dos ORM.
   - Migraciones: archivos `.sql` ordenados en `apps/api/migrations/`, aplicados en transacción por `apps/api/src/database/migrate.ts` y registrados en `schema_migrations`.
7. **JWT, hash de contraseñas y validación de entrada:** se definirán en la Etapa 2 (no se instalan librerías aún).
8. **Web:** Angular standalone, zoneless por defecto (Angular 21), PrimeNG con tema Aura, `HttpClient` tipado mediante `ApiClient`, proxy de desarrollo en `src/proxy.conf.json`. Pruebas con Vitest + jsdom.

## Consecuencias

- El health check soporta `database.status`: `up`, `down`, `not_configured`.
- La migración real contra PostgreSQL local fue aplicada y verificada el 21/12/2026 (`rrhh_sistema_dev`, `0001_base.sql` en `schema_migrations`, health `ok`/`up`).
- Al elegir ORM en Fase 2.1, las migraciones SQL base y el health check con `pg` pueden mantenerse; el acceso a tablas de negocio usará una sola tecnología.
- No existe aún autenticación ni endpoints de negocio; no hay superficie de datos expuesta.
