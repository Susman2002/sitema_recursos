import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { ApiErrorResponse, DatabaseStatus, HealthResponse } from '@rrhh/contracts';
import { createApp } from '../src/app.js';

async function withServer(
  checkDatabase: () => Promise<DatabaseStatus>,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = createApp({ checkDatabase });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

test('GET /api/health responde ok cuando la base está disponible', async () => {
  await withServer(
    async () => 'up',
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/health`);
      assert.equal(response.status, 200);
      const body = (await response.json()) as HealthResponse;
      assert.equal(body.status, 'ok');
      assert.equal(body.service, 'rrhh-api');
      assert.equal(body.database.status, 'up');
      assert.ok(!Number.isNaN(Date.parse(body.timestamp)));
    },
  );
});

test('GET /api/health responde degraded si la base no está configurada', async () => {
  await withServer(
    async () => 'not_configured',
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/health`);
      assert.equal(response.status, 200);
      const body = (await response.json()) as HealthResponse;
      assert.equal(body.status, 'degraded');
      assert.equal(body.database.status, 'not_configured');
    },
  );
});

test('GET /api/health responde degraded si la base está caída', async () => {
  await withServer(
    async () => 'down',
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/health`);
      assert.equal(response.status, 200);
      const body = (await response.json()) as HealthResponse;
      assert.equal(body.status, 'degraded');
      assert.equal(body.database.status, 'down');
    },
  );
});

test('GET /api/health responde 500 controlado sin filtrar detalles internos', async () => {
  await withServer(
    async () => {
      throw new Error('detalle-secreto');
    },
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/health`);
      assert.equal(response.status, 500);
      const body = (await response.json()) as ApiErrorResponse;
      assert.equal(body.error.code, 'INTERNAL_ERROR');
      assert.ok(!JSON.stringify(body).includes('detalle-secreto'));
    },
  );
});

test('ruta inexistente responde 404 en JSON', async () => {
  await withServer(
    async () => 'up',
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/no-existe`);
      assert.equal(response.status, 404);
      const body = (await response.json()) as ApiErrorResponse;
      assert.equal(body.error.code, 'NOT_FOUND');
    },
  );
});
