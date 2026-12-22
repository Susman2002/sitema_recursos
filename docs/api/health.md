# API — `GET /api/health`

**Etapa:** 1 (esqueleto); vigente en Etapa 2
**Método:** GET
**Autenticación:** no requerida (endpoint público de salud)

## Respuesta 200

```json
{
  "status": "ok",
  "service": "rrhh-api",
  "timestamp": "2026-12-21T23:29:22.978Z",
  "database": {
    "status": "up"
  }
}
```

| Campo | Tipo | Descripción |
| --- | --- | --- |
| `status` | `"ok" \| "degraded"` | `ok` solo si la base está `up`; cualquier otro estado de base es `degraded` |
| `service` | `"rrhh-api"` | Identificador del servicio |
| `timestamp` | ISO 8601 UTC | Momento de la verificación |
| `database.status` | `"up" \| "down" \| "not_configured"` | Resultado de `SELECT 1` con timeout corto; `not_configured` si falta `DATABASE_URL` |

El endpoint responde **200 incluso en `degraded`** para que la web pueda mostrar el estado sin tratar la ausencia de base como error de red.

## Errores

```json
{
  "error": {
    "code": "INTERNAL_ERROR",
    "message": "Error interno del servidor"
  }
}
```

| HTTP | `code` | Cuándo |
| --- | --- | --- |
| 404 | `NOT_FOUND` | Ruta inexistente |
| 500 | `INTERNAL_ERROR` | Fallo no controlado; no expone detalles internos |

## Contrato TypeScript

Definido en `packages/contracts/src/index.ts` (`HealthResponse`, `HealthStatus`, `DatabaseStatus`, `ApiErrorResponse`).
