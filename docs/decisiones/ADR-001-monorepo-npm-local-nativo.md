# ADR-001 — Monorepo con npm workspaces y entorno local nativo

**Estado:** Aceptado
**Fecha:** 21 de diciembre de 2026
**Responsable:** Responsable del proyecto / agente de arquitectura

## Contexto

El plan propone pnpm, Docker y Docker Compose. `AGENTS.md` prevalece y establece:
entorno local nativo, sin Docker ni contenedores, y confirmar con el responsable antes de
instalar librerías o crear infraestructura. El responsable eligió **npm** como gestor de paquetes
y esta carpeta como raíz del monorepo. El entorno tiene Node 20.20.2, que no soporta Angular 22.

## Decisión

1. Monorepo con **npm workspaces**:
   - `apps/api` — API Express 5 + TypeScript.
   - `apps/web` — Angular 21.2 + PrimeNG 21 + TypeScript.
   - `packages/contracts` — `@rrhh/contracts`, tipos HTTP compartidos.
2. Estructura de scripts raíz: `dev`, `dev:api`, `dev:web`, `build`, `typecheck`, `lint`, `format`, `test`.
3. Entorno **local nativo**: sin archivos Docker; PostgreSQL 17 instalado localmente.
4. Angular fijado en **21.2.x** por compatibilidad con Node 20.19+; Angular 22 queda descartado hasta actualizar Node con autorización.
5. API en puerto 3000; web en puerto 4200 con proxy `/api` → `http://localhost:3000`.
6. Flujo Git: `main` solo contiene el commit base de documentos; cada etapa trabaja en su rama `etapa-N`. Sin pull requests y sin push sin instrucción explícita.

## Consecuencias

- Cualquier miembro instala desde la raíz con `npm install`.
- Los contratos deben compilarse antes de consumirse (`npm run build -w @rrhh/contracts`, automático en `npm run dev` y `build`).
- No se crean archivos de infraestructura de contenedores.
- npm reporta advertencias `EBADENGINE` en dependencias transitivas de herramientas de Angular CLI que piden Node >= 22; funcionan con Node 20.20.2, pero se recomienda evaluar actualización de Node más adelante.

## Alternativas descartadas

- **pnpm:** descartado por preferencia del responsable.
- **Docker Compose para PostgreSQL:** prohibido por `AGENTS.md`.
- **Angular 22:** incompatible con el Node instalado (v20.20.2).
- **Repositorio separado por aplicación:** se requiere monorepo.
