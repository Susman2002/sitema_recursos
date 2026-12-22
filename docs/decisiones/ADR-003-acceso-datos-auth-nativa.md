# ADR-003 — Acceso a datos con `pg` directo, autenticación con `node:crypto` y control de acceso backend

**Estado:** Aceptado (Etapa 2)
**Fecha:** 22 de diciembre de 2026
**Relacionado:** ADR-002 (API Express modular y contratos compartidos)

## Contexto

La Fase 2.1 exigía definir el acceso a datos y la Fase 2.2 la estrategia de autenticación. El
responsable aprobó para la Etapa 2 el uso de `pg` directo con SQL parametrizado, migraciones SQL
versionadas y criptografía nativa de Node.js, **sin instalar dependencias nuevas**. Además,
`AGENTS.md` establece que el backend es la autoridad de validación y autorización, que las
contraseñas se almacenan con hash robusto y que no se guardan secretos en Git.

## Decisión

1. **Acceso a datos:** `pg.Pool` compartido y consultas SQL parametrizadas encapsuladas en
   servicios/repositorios por módulo (`auth`, `users`, `organization`, `audit`). Sin ORM ni query
   builder. Las operaciones que modifican varias tablas se ejecutan con `withTransaction`
   (`BEGIN`/`COMMIT`/`ROLLBACK` sobre un cliente dedicado).
2. **Migraciones:** archivos `.sql` ordenados en `apps/api/migrations/` (runner propio con
   `schema_migrations`). La Etapa 2 agrega `0002_etapa2_identidad_organizacion.sql`. No se crean
   tablas de saldos, boletas, calendario ni horarios en esta etapa.
3. **Contraseñas:** hash `scrypt` nativo (`N=16384, r=8, p=1`, sal aleatoria de 16 bytes, clave de
   64 bytes, `timingSafeEqual`), formato autodescriptivo `scrypt$N$r$p$salt$derived`; nunca se
   devuelve ni registra la contraseña o su hash. Política actual: 8 a 128 caracteres.
4. **Access token:** JWT HS256 firmado con `node:crypto` (`JWT_SECRET` obligatorio, mínimo 32
   caracteres, leído de `.env` no versionado). Contiene `sub`, `ver` (`token_version`), `iat`,
   `exp`; TTL configurable `JWT_ACCESS_TTL_SECONDS` (900 s por defecto). Se conserva solo en
   memoria en Angular, nunca en `localStorage`/`sessionStorage`.
5. **Refresh token:** token opaco aleatorio de 32 bytes (base64url), guardado en PostgreSQL solo
   como hash SHA-256, enviado en cookie `rrhh_refresh` (`HttpOnly`, `SameSite=Strict`,
   `Path=/api/auth`, `Secure` en producción; `REFRESH_TOKEN_TTL_SECONDS`, 7 días por defecto).
   Cada `/api/auth/refresh` rota el token dentro de una transacción; la reutilización de un token
   revocado revoca todas las sesiones del usuario. Logout revoca el token y limpia la cookie.
6. **Control de acceso:** middleware `createAuthenticate` valida el Bearer JWT y recarga el
   usuario, `token_version`, roles y permisos desde PostgreSQL en cada petición. Los permisos se
   exigen por endpoint con `requirePermission` y por recurso en los servicios (por ejemplo,
   subordinados vigentes para `APROBADOR`, propio funcionario para `FUNCIONARIO`). Los roles
   `ADMIN` y `RRHH` no son equivalentes: solo `ADMIN` posee `users.manage` y `audit.read`.
7. **Invalidación inmediata:** cambio de contraseña o desactivación de usuario incrementan
   `token_version` y revocan los refresh tokens activos; los access tokens previos dejan de ser
   aceptados en la siguiente petición. Un cambio de roles se refleja de inmediato porque la
   autorización se recalcula desde la base en cada petición.
8. **Validación:** manual y sin dependencias nuevas: se validan objetos JSON, tipos, longitudes,
   correos, UUID, fechas `YYYY-MM-DD`, enumeraciones y límites en `src/shared/validation.ts`.
   Los errores usan el formato uniforme `{ error: { code, message } }`.
9. **Mitigaciones de autenticación:** hash dummy para reducir diferencias de tiempo cuando el
   correo no existe; bloqueo temporal en memoria tras 5 intentos fallidos por correo durante 5
   minutos (`429 TOO_MANY_ATTEMPTS`); respuestas genéricas `401 INVALID_CREDENTIALS` para no
   revelar si el correo está registrado. Los eventos de login, renovación, logout, cambio de
   contraseña y operaciones administrativas se registran en `audit_logs` sin secretos.
10. **Auditoría y borrado lógico:** las entidades administrativas usan estado activo/inactivo
    (baja lógica) en lugar de borrado físico; `employment_records` y `employee_supervisors`
    conservan historial con fechas de vigencia.

## Consecuencias

- No se agregaron dependencias en Etapa 2; el stack sigue siendo Express 5 + `pg` + Angular 21 +
  PrimeNG 21.
- Los servicios concentran SQL y transacciones; los routers validan autorización y delegan.
- Los endpoints de negocio devuelven `503 DATABASE_UNAVAILABLE` si faltan `DATABASE_URL` o
  `JWT_SECRET` al componer la aplicación; `GET /api/health` sigue siendo público.
- El bloqueo de intentos de login es por proceso en memoria; si en el futuro se ejecutan varias
  instancias de la API deberá evaluarse un almacenamiento compartido (fuera de alcance actual).
- La recuperación de contraseña olvidada y la política definitiva de complejidad quedan
  pendientes de definición institucional (ver `docs/requisitos/pendientes-rrhh.md`).
- No se creó ningún pull request.
