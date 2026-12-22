# Estado inicial del repositorio (Fase 0.1)

**Fecha de inspección:** 21 de diciembre de 2026
**Rama de trabajo:** `etapa-1` (creada desde `main`)
**Remoto:** `origin` → `https://github.com/Susman2002/sitema_recursos.git` (repositorio vacío al momento de la inspección)

## 1. Contenido encontrado antes de trabajar

La carpeta raíz `C:\Users\ALEJANDRO\Desktop\nuevo_sistem` contenía únicamente:

| Archivo | Descripción |
| --- | --- |
| `AGENTS.md` | Reglas permanentes del proyecto. Prevalece sobre el plan. |
| `PLAN_DESARROLLO_AGENTES_IA.md` | Plan de desarrollo por etapas y fases (versión 1.1). |

No existía repositorio Git, `package.json`, código de producto, migraciones, pruebas ni
configuración de entorno. No había funcionalidades implementadas ni deuda técnica previa.

## 2. Entorno local detectado

| Herramienta | Versión / estado |
| --- | --- |
| Git | `2.53.0.windows.3` |
| Node.js | `v20.20.2` |
| npm | `10.8.2` |
| PostgreSQL | 17 (`postgresql-x64-17`), servicio **Running**, acepta conexiones en `localhost:5432` |
| Credenciales PostgreSQL | **No disponibles** en la sesión (el servidor exige contraseña) |
| Usuario Git global | Configurado (`Alejandro Ochoa` / `aochoam@fcpn.edu.bo`) |
| Docker | No se usa (prohibido por `AGENTS.md`; prevalece sobre el plan) |

## 3. Decisiones confirmadas por el responsable

1. Raíz del monorepo: `C:\Users\ALEJANDRO\Desktop\nuevo_sistem`.
2. Gestor de paquetes: **npm** (workspaces), no pnpm.
3. Repositorio Git: se inicializa localmente y se agrega `origin`; el remoto estaba vacío.
4. ORM / query builder: **se define más adelante** (Fase 0.3 queda parcialmente abierta).
5. No trabajar sobre `main`; usar una rama por etapa (`etapa-1`, `etapa-2`, …).
6. Documentar cada etapa en un archivo `EtapaN.md` en la raíz.

## 4. Restricciones técnicas relevantes

- **Node 20.20.2 no soporta Angular 22** (exige Node `^22.22.3`). Se fijó **Angular 21.2.x**, compatible con Node `^20.19.0`.
- **PrimeNG 21.1.x** es compatible con Angular 21.
- npm mostró advertencias `EBADENGINE` en dependencias transitivas de herramientas de Angular CLI (`hookified`, `qified`, `hashery` piden Node >= 22). La instalación, compilación y pruebas funcionaron con Node 20.20.2; conviene evaluar actualizar Node en una etapa posterior con autorización.
- El entorno es **local nativo**: sin `Dockerfile`, `docker-compose.yml` ni contenedores.
- En la inspección inicial no se contaba con credenciales de PostgreSQL; posteriormente el responsable actualizó `.env` y la base local y la migración fueron verificadas en vivo (ver [`Etapa1.md`](../../Etapa1.md)).

## 5. Qué se hizo después de la inspección (Etapa 1)

- Se inicializó Git con `main` y commit base únicamente con los documentos existentes.
- Se creó la rama `etapa-1` y todo el trabajo de la etapa se realizó allí.
- Se documentó la Etapa 0 (requisitos, pendientes y ADR).
- Se construyó el monorepo con `apps/api`, `apps/web`, `packages/contracts`, scripts raíz y documentación operativa.

Ver [`Etapa1.md`](../../Etapa1.md) para el detalle completo.
