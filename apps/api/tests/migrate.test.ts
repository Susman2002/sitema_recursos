import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listMigrationFiles } from '../src/database/migrate.js';

test('listMigrationFiles devuelve las migraciones SQL ordenadas', async () => {
  const files = await listMigrationFiles();
  assert.ok(files.includes('0001_base.sql'));
  assert.ok(files.includes('0009_usuario_nickname.sql'));
  assert.ok(files.includes('0010_feriados_oficiales_2026_2027.sql'));
  assert.ok(files.includes('0011_relacion_laboral_funcionarios.sql'));
  assert.ok(files.includes('0012_ci_funcionario.sql'));
  assert.deepEqual(files, [...files].sort((a, b) => a.localeCompare(b)));
});
