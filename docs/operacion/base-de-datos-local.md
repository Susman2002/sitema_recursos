# Base de datos local (PostgreSQL, sin Docker)

**Entorno detectado:** PostgreSQL 17 como servicio Windows `postgresql-x64-17`, escuchando en `localhost:5432`.
No se usa Docker ni contenedores (regla de `AGENTS.md`).

## 1. Crear rol y base de datos de desarrollo

Con un usuario administrador de PostgreSQL (por ejemplo `postgres`). Reemplace `CAMBIAR_PASSWORD` por una contraseña local segura; no la versione.

```powershell
psql -h localhost -U postgres -d postgres
```

```sql
CREATE ROLE rrhh_dev WITH LOGIN PASSWORD 'CAMBIAR_PASSWORD';
CREATE DATABASE rrhh_sistema_dev OWNER rrhh_dev;
```

> **Estado actual (21/12/2026):** verificado. La base `rrhh_sistema_dev` existe en el PostgreSQL 17 local, se creó conectando como `postgres` a la base administrativa `postgres`, y la migración `0001_base.sql` quedó aplicada en `schema_migrations`. No fue necesario crear el rol `rrhh_dev` porque `.env` usa el usuario `postgres`; queda como recomendación para separar privilegios.

## 2. Configurar `.env`

Copiar `.env.example` a `.env` en la raíz del monorepo y completar:

```dotenv
DATABASE_URL=postgresql://rrhh_dev:CAMBIAR_PASSWORD@localhost:5432/rrhh_sistema_dev
PORT=3000
NODE_ENV=development
```

`.env` está en `.gitignore`; nunca debe subirse al repositorio.

## 3. Aplicar migraciones

```powershell
npm run migrate -w api
```

El runner:

- Crea `schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ)` si no existe.
- Lee `apps/api/migrations/*.sql` ordenados por nombre.
- Ejecuta cada migración pendiente dentro de `BEGIN`/`COMMIT`; hace `ROLLBACK` si falla.
- Registra el archivo aplicado para no repetirlo.

Para producción (tras compilar): `npm run migrate:prod -w api` (requiere `dist/`).

## 4. Semillas de desarrollo

```powershell
npm run seed:dev -w api
```

En Etapa 1 no hay semillas; el script está bloqueado si `NODE_ENV=production`.

## 5. Verificar la API

```powershell
npm run dev:api
Invoke-RestMethod http://localhost:3000/api/health
```

- `database.status = "up"` → `status = "ok"`.
- `database.status = "not_configured"` → falta `DATABASE_URL`.
- `database.status = "down"` → PostgreSQL no responde o credenciales inválidas.

## 6. Backup y restauración (referencia local)

```powershell
pg_dump -h localhost -U rrhh_dev -d rrhh_sistema_dev -Fc -f "C:\backups\rrhh_dev_$(Get-Date -Format yyyyMMdd_HHmmss).dump"
pg_restore -h localhost -U rrhh_dev -d rrhh_sistema_dev_restore --clean --if-exists "C:\backups\archivo.dump"
```

Probar la restauración antes de usar datos reales. No ejecutar migraciones destructivas en producción sin autorización y backup verificado.
