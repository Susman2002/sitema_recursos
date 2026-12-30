#!/usr/bin/env node
/* global fetch */
/**
 * Genera el diagrama entidad-relación de la base de datos local a partir del
 * esquema real de PostgreSQL:
 *   - docs/arquitectura/diagrama-base-datos.md  (Mermaid, editable/previsualizable)
 *   - docs/arquitectura/diagrama-base-datos.html (visor autocontenido con SVG)
 *
 * Uso: node scripts/generate-db-diagram.mjs
 *
 * Requiere DATABASE_URL en .env y Chrome/Edge instalado para hornear los SVG
 * (si no hay navegador, genera el HTML con Mermaid desde CDN).
 */
import { Buffer } from 'node:buffer';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import pg from 'pg';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = join(root, '.env');
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}
const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) {
  throw new Error('DATABASE_URL no está definida en .env');
}

const OUT_DIR = join(root, 'docs', 'arquitectura');
const OUT_MD = join(OUT_DIR, 'diagrama-base-datos.md');
const OUT_HTML = join(OUT_DIR, 'diagrama-base-datos.html');
const MERMAID_VERSION = '11';

// Columnas de auditoría / actor: se muestran como atributos, pero sus aristas
// hacia users se omiten en los diagramas para evitar ruido visual.
const AUDIT_FK_COLUMNS = new Set([
  'created_by',
  'updated_by',
  'assigned_by',
  'imported_by',
  'reviewed_by',
  'resolved_by',
  'released_by',
  'consumed_by',
  'closed_by',
  'actor_user_id',
  'supervisor_decision_by',
  'rrhh_decision_by',
]);

const MODULES = [
  {
    id: 'general',
    title: 'Resumen general',
    kind: 'overview',
    description:
      'Todas las tablas de negocio y sus relaciones estructurales. Las claves foráneas de auditoría hacia users (created_by, updated_by, etc.) se omiten aquí para facilitar la lectura; las columnas siguen listadas en los diagramas por módulo.',
  },
  {
    id: 'identidad',
    title: 'Identidad, acceso y organización',
    description:
      'Usuarios, roles y permisos, sesiones de renovación, unidades organizacionales, funcionarios, historial laboral, jerarquía y auditoría.',
    tables: [
      'roles',
      'permissions',
      'role_permissions',
      'users',
      'user_roles',
      'refresh_tokens',
      'departments',
      'employees',
      'employment_records',
      'employee_supervisors',
      'audit_logs',
    ],
  },
  {
    id: 'parametros',
    title: 'Parámetros, horarios, calendario y reglas',
    description:
      'Parámetros del sistema, catálogo de horarios y segmentos, asignaciones por funcionario, historial CAS, calendario laboral con feriados y reglas versionadas de escalas y devengamiento.',
    tables: [
      'system_parameters',
      'work_schedules',
      'schedule_segments',
      'employee_schedule_assignments',
      'cas_records',
      'work_calendars',
      'holidays',
      'vacation_entitlement_versions',
      'vacation_entitlement_ranges',
      'vacation_accrual_versions',
      'vacation_accrual_rates',
    ],
  },
  {
    id: 'saldos',
    title: 'Saldos, movimientos y reservas',
    description:
      'Carga de saldos iniciales, libro de movimientos (vacation_ledger), ajustes auditados, reservas por boleta y cierres anuales entre gestiones.',
    tables: [
      'initial_balance_imports',
      'vacation_initial_balances',
      'vacation_ledger',
      'vacation_balance_adjustments',
      'vacation_reservations',
      'vacation_year_closures',
    ],
  },
  {
    id: 'boletas',
    title: 'Boletas, adjuntos y trazabilidad',
    description:
      'Boletas de los cuatro tipos con su flujo, adjuntos digitalizados, historial de estados y códigos QR de verificación.',
    tables: [
      'vacation_requests',
      'vacation_request_attachments',
      'vacation_request_status_history',
      'vacation_request_qr_codes',
    ],
  },
  {
    id: 'reprogramaciones',
    title: 'Reprogramaciones y programación',
    description:
      'Solicitudes de reprogramación de vacaciones, obligaciones vinculadas a reservas y versiones de la programación del funcionario.',
    tables: [
      'vacation_reprogramming_requests',
      'vacation_reprogramming_obligations',
      'vacation_programming_versions',
    ],
  },
];

const EXCLUDED_TABLES = new Set(['schema_migrations']);

function shortType(dataType) {
  switch (dataType) {
    case 'character varying':
      return 'varchar';
    case 'character':
      return 'char';
    case 'timestamp with time zone':
      return 'timestamptz';
    case 'timestamp without time zone':
      return 'timestamp';
    case 'time without time zone':
      return 'time';
    case 'time with time zone':
      return 'timetz';
    case 'double precision':
      return 'double';
    default:
      return dataType.replace(/\s+/g, '_');
  }
}

function escapeHtml(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function introspect(pool) {
  const [tablesRes, columnsRes, pkRes, fkRes, uniqueRes] = await Promise.all([
    pool.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name`),
    pool.query(`
      SELECT table_name, column_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public'
      ORDER BY table_name, ordinal_position`),
    pool.query(`
      SELECT t.relname AS table_name, a.attname AS column_name, k.ord
      FROM pg_constraint con
      JOIN pg_class t ON t.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace AND n.nspname = 'public'
      JOIN unnest(con.conkey) WITH ORDINALITY k(attnum, ord) ON true
      JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
      WHERE con.contype = 'p'
      ORDER BY t.relname, k.ord`),
    pool.query(`
      SELECT con.conname AS name, src.relname AS from_table, tgt.relname AS to_table,
             array_agg(sa.attname::text ORDER BY k.ord) AS from_columns,
             array_agg(ta.attname::text ORDER BY k.ord) AS to_columns
      FROM pg_constraint con
      JOIN pg_class src ON src.oid = con.conrelid
      JOIN pg_class tgt ON tgt.oid = con.confrelid
      JOIN pg_namespace n ON n.oid = src.relnamespace AND n.nspname = 'public'
      JOIN unnest(con.conkey) WITH ORDINALITY k(attnum, ord) ON true
      JOIN unnest(con.confkey) WITH ORDINALITY f(attnum, ord) ON f.ord = k.ord
      JOIN pg_attribute sa ON sa.attrelid = con.conrelid AND sa.attnum = k.attnum
      JOIN pg_attribute ta ON ta.attrelid = con.confrelid AND ta.attnum = f.attnum
      WHERE con.contype = 'f'
      GROUP BY con.oid, con.conname, src.relname, tgt.relname
      ORDER BY src.relname, con.conname`),
    pool.query(`
      SELECT t.relname AS table_name, a.attname AS column_name
      FROM pg_index i
      JOIN pg_class t ON t.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace AND n.nspname = 'public'
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
      WHERE i.indisunique AND i.indpred IS NULL AND i.indisvalid
        AND i.indnatts = 1 AND NOT i.indisprimary`),
  ]);

  const tables = new Map();
  for (const row of tablesRes.rows) {
    if (EXCLUDED_TABLES.has(row.table_name)) continue;
    tables.set(row.table_name, {
      name: row.table_name,
      columns: [],
      columnMap: new Map(),
      pk: new Set(),
      unique: new Set(),
      fks: [],
    });
  }
  for (const row of columnsRes.rows) {
    const table = tables.get(row.table_name);
    if (!table) continue;
    const column = {
      name: row.column_name,
      type: shortType(row.data_type),
      nullable: row.is_nullable === 'YES',
      fkTargets: [],
    };
    table.columns.push(column);
    table.columnMap.set(column.name, column);
  }
  for (const row of pkRes.rows) {
    tables.get(row.table_name)?.pk.add(row.column_name);
  }
  for (const row of uniqueRes.rows) {
    tables.get(row.table_name)?.unique.add(row.column_name);
  }
  for (const row of fkRes.rows) {
    const fk = {
      name: row.name,
      fromTable: row.from_table,
      fromColumns: row.from_columns,
      toTable: row.to_table,
      toColumns: row.to_columns,
    };
    const table = tables.get(fk.fromTable);
    if (!table) continue;
    table.fks.push(fk);
    if (fk.fromColumns.length === 1) {
      const column = table.columnMap.get(fk.fromColumns[0]);
      if (column) {
        column.fkTargets.push(`${fk.toTable}.${fk.toColumns[0]}`);
      }
    }
  }
  return tables;
}

function columnLine(column, table) {
  const keys = [];
  if (table.pk.has(column.name)) keys.push('PK');
  if (column.fkTargets.length > 0) keys.push('FK');
  if (table.unique.has(column.name) && !table.pk.has(column.name)) keys.push('UK');
  const comment =
    column.fkTargets.length > 0 ? ` "-> ${column.fkTargets.join(', ')}"` : '';
  return `    ${column.type} ${column.name}${keys.length > 0 ? ` ${keys.join(', ')}` : ''}${comment}`;
}

function relationshipLine(fk, tables) {
  const source = tables.get(fk.fromTable);
  const nullable = fk.fromColumns.some((name) => source?.columnMap.get(name)?.nullable ?? true);
  const unique =
    fk.fromColumns.length === 1 && (source?.unique.has(fk.fromColumns[0]) ?? false);
  const left = nullable ? '|o' : '||';
  const right = unique ? 'o|' : 'o{';
  return `  ${fk.toTable} ${left}--${right} ${fk.fromTable} : "${fk.fromColumns.join(', ')}"`;
}

function buildMermaid(module, tables) {
  const lines = ['erDiagram'];
  if (module.kind === 'overview') {
    const visibleFks = [];
    const connected = new Set();
    for (const table of tables.values()) {
      for (const fk of table.fks) {
        if (fk.fromColumns.length === 1 && AUDIT_FK_COLUMNS.has(fk.fromColumns[0])) continue;
        if (fk.fromColumns.length > 1) continue;
        visibleFks.push(fk);
        connected.add(fk.fromTable);
        connected.add(fk.toTable);
      }
    }
    for (const fk of visibleFks) lines.push(relationshipLine(fk, tables));
    for (const table of tables.values()) {
      if (connected.has(table.name)) continue;
      lines.push(`  ${table.name} {`);
      for (const column of table.columns) {
        if (table.pk.has(column.name)) lines.push(columnLine(column, table));
      }
      lines.push('  }');
    }
    return lines.join('\n');
  }

  for (const name of module.tables) {
    const table = tables.get(name);
    if (!table) throw new Error(`La tabla ${name} no existe en la base de datos`);
    lines.push(`  ${table.name} {`);
    for (const column of table.columns) lines.push(columnLine(column, table));
    lines.push('  }');
  }
  for (const name of module.tables) {
    const table = tables.get(name);
    for (const fk of table.fks) {
      if (fk.fromColumns.length === 1 && AUDIT_FK_COLUMNS.has(fk.fromColumns[0])) continue;
      if (fk.fromColumns.length > 1) continue;
      lines.push(relationshipLine(fk, tables));
    }
  }
  return lines.join('\n');
}

function buildMarkdown(modules, tables, stats) {
  const date = new Date().toISOString().slice(0, 10);
  const parts = [];
  parts.push('# Diagrama de la base de datos — Sistema de RR. HH. AGEMED');
  parts.push('');
  parts.push(`**Base de datos:** \`rrhh_sistema_dev\` (PostgreSQL, esquema \`public\`)  `);
  parts.push(`**Generado:** ${date} desde el esquema real (\`information_schema\` / \`pg_catalog\`)  `);
  parts.push(
    `**Tablas:** ${stats.domainTables} tablas de negocio + \`schema_migrations\` (control de migraciones, omitida del diagrama)  `,
  );
  parts.push(
    `**Relaciones:** ${stats.fkTotal} claves foráneas en total; ${stats.fkHidden} referencias de auditoría hacia \`users\` se omiten como aristas en los diagramas (sí se muestran como columnas \`FK\`).`,
  );
  parts.push('');
  parts.push(
    '> **Vista gráfica recomendada:** abrir `docs/arquitectura/diagrama-base-datos.html` en el navegador (autocontenido, sin internet). Este Markdown sirve para editar el diagrama o previsualizarlo en VS Code / GitHub (Mermaid).',
  );
  parts.push('');
  parts.push(
    '**Leyenda de cardinalidad:** `||` uno y solo uno · `|o` cero o uno · `o{` cero o muchos · `o|` cero o uno.',
  );
  parts.push('');
  for (let index = 0; index < modules.length; index += 1) {
    const module = modules[index];
    parts.push(`## ${index + 1}. ${module.title}`);
    parts.push('');
    parts.push(module.description);
    parts.push('');
    if (module.tables) {
      parts.push(`**Tablas:** ${module.tables.map((name) => `\`${name}\``).join(', ')}.`);
      parts.push('');
    }
    parts.push('```mermaid');
    parts.push(buildMermaid(module, tables));
    parts.push('```');
    parts.push('');
  }
  parts.push('---');
  parts.push('');
  parts.push(
    'Generado con `node scripts/generate-db-diagram.mjs`. Si cambia el esquema (nuevas migraciones), volver a ejecutarlo para actualizar este archivo y el HTML.',
  );
  parts.push('');
  return parts.join('\n');
}

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  return candidates.find((candidate) => candidate && existsSync(candidate)) ?? null;
}

async function ensureMermaidScript(workDir) {
  const localPath = join(workDir, 'mermaid.min.js');
  if (existsSync(localPath)) return localPath;
  const cachePath = join(tmpdir(), `rrhh-db-diagram-mermaid-${MERMAID_VERSION}.min.js`);
  if (existsSync(cachePath)) {
    writeFileSync(localPath, readFileSync(cachePath));
    return localPath;
  }
  const url = `https://cdn.jsdelivr.net/npm/mermaid@${MERMAID_VERSION}/dist/mermaid.min.js`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`No se pudo descargar Mermaid (${response.status})`);
  const code = Buffer.from(await response.arrayBuffer());
  writeFileSync(cachePath, code);
  writeFileSync(localPath, code);
  return localPath;
}

function renderDiagramsWithBrowser(modules, mermaidSources, workDir, browser) {
  const renderHtmlPath = join(workDir, 'render.html');
  const preBlocks = modules
    .map(
      (module, index) =>
        `<div data-index="${index}"><pre class="mermaid">${escapeHtml(mermaidSources[index])}</pre></div>`,
    )
    .join('\n');
  const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>render</title></head>
<body>
${preBlocks}
<script src="./mermaid.min.js"></script>
<script>
  mermaid.initialize({ startOnLoad: true, theme: 'neutral', securityLevel: 'loose',
    er: { useMaxWidth: false, layoutDirection: 'LR', nodeSpacing: 70, rankSpacing: 110 },
    themeVariables: { fontFamily: 'Segoe UI, Arial, sans-serif', fontSize: '13px', lineColor: '#64748b' } });
</script>
</body></html>`;
  writeFileSync(renderHtmlPath, html, 'utf8');

  const profileDir = join(workDir, 'chrome-profile');
  const url = `file:///${workDir.replace(/\\/g, '/')}/render.html`;
  const dump = execFileSync(
    browser,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--allow-file-access-from-files',
      `--user-data-dir=${profileDir}`,
      '--virtual-time-budget=20000',
      '--dump-dom',
      url,
    ],
    { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, timeout: 120000 },
  );
  const matches = [...dump.matchAll(/<pre[^>]*class="mermaid"[^>]*>([\s\S]*?)<\/pre>/g)];
  if (matches.length !== modules.length) {
    throw new Error(
      `Se esperaban ${modules.length} diagramas renderizados y se encontraron ${matches.length}`,
    );
  }
  return matches.map((match, index) => {
    const content = match[1].trim();
    if (/Syntax error in text|aria-roledescription="error"/i.test(content)) {
      throw new Error(`Mermaid reportó un error de sintaxis en el diagrama «${modules[index].title}»`);
    }
    const svgMatch = content.match(/<svg[\s\S]*<\/svg>/);
    if (!svgMatch) {
      throw new Error(`No se encontró el SVG del diagrama «${modules[index].title}»`);
    }
    return svgMatch[0];
  });
}

function buildHtml(modules, svgs, stats, renderedMode) {
  const date = new Date().toISOString().slice(0, 10);
  const nav = modules
    .map((module) => `<a href="#${module.id}">${escapeHtml(module.title)}</a>`)
    .join('\n        ');
  const sections = modules
    .map((module, index) => {
      const body = svgs
        ? `<div class="diagram-wrap" data-diagram="${module.id}">${svgs[index]}</div>`
        : `<div class="diagram-wrap" data-diagram="${module.id}"><pre class="mermaid">${escapeHtml(
            module.mermaidSource,
          )}</pre></div>`;
      const tableNote = module.tables
        ? `<p class="tables">Tablas: ${module.tables.map((name) => `<code>${name}</code>`).join(', ')}</p>`
        : '';
      const controls = svgs
        ? `<div class="controls" data-controls="${module.id}">
            <button type="button" data-action="zoom-out" title="Alejar">−</button>
            <span class="zoom-label">100%</span>
            <button type="button" data-action="zoom-in" title="Acercar">+</button>
            <button type="button" data-action="fit">Ajustar</button>
            <button type="button" data-action="reset">100%</button>
          </div>`
        : '';
      return `<section class="card" id="${module.id}">
      <div class="section-head">
        <div>
          <h2>${index + 1}. ${escapeHtml(module.title)}</h2>
          ${tableNote}
        </div>
        ${controls}
      </div>
      <p class="desc">${escapeHtml(module.description)}</p>
      ${body}
    </section>`;
    })
    .join('\n');

  const fallbackScripts = svgs
    ? ''
    : `<script src="https://cdn.jsdelivr.net/npm/mermaid@${MERMAID_VERSION}/dist/mermaid.min.js"></script>
  <script>mermaid.initialize({ startOnLoad: true, theme: 'neutral', securityLevel: 'loose', er: { useMaxWidth: true } });</script>`;

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Diagrama de la base de datos — RR. HH. AGEMED</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "Segoe UI", system-ui, -apple-system, Arial, sans-serif; color: #0f172a; background: #f1f5f9; }
    header { background: linear-gradient(135deg, #1e3a8a, #4338ca); color: #fff; padding: 32px 32px 24px; }
    header h1 { margin: 0 0 8px; font-size: 26px; letter-spacing: -0.01em; }
    header p { margin: 4px 0; opacity: 0.92; font-size: 14px; }
    .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
    .chip { background: rgba(255,255,255,.14); border: 1px solid rgba(255,255,255,.25); padding: 4px 10px; border-radius: 999px; font-size: 12.5px; }
    nav { position: sticky; top: 0; z-index: 10; display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 32px; background: #ffffffeb; backdrop-filter: blur(8px); border-bottom: 1px solid #e2e8f0; }
    nav a { color: #334155; text-decoration: none; font-size: 13px; padding: 6px 10px; border-radius: 6px; }
    nav a:hover { background: #eef2ff; color: #3730a3; }
    main { max-width: 1500px; margin: 0 auto; padding: 24px 32px 64px; }
    .legend { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 18px; margin-bottom: 20px; font-size: 13px; color: #475569; line-height: 1.6; }
    .legend code { background: #f1f5f9; padding: 1px 5px; border-radius: 4px; color: #334155; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 20px 22px 24px; margin-bottom: 24px; box-shadow: 0 1px 2px rgba(15,23,42,.05); }
    .section-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; }
    .card h2 { margin: 0 0 6px; font-size: 19px; }
    .tables { margin: 0; font-size: 12.5px; color: #64748b; line-height: 1.8; }
    .tables code { background: #f1f5f9; padding: 1px 5px; border-radius: 4px; font-size: 12px; }
    .desc { margin: 12px 0 14px; font-size: 13.5px; color: #475569; line-height: 1.55; }
    .controls { display: flex; align-items: center; gap: 6px; }
    .controls button { border: 1px solid #cbd5e1; background: #fff; color: #334155; border-radius: 7px; padding: 5px 9px; cursor: pointer; font-size: 13px; }
    .controls button:hover { background: #eef2ff; border-color: #a5b4fc; }
    .zoom-label { min-width: 46px; text-align: center; font-size: 12.5px; color: #475569; font-variant-numeric: tabular-nums; }
    .diagram-wrap { border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; overflow: auto; max-height: 82vh; padding: 16px; }
    .diagram-wrap svg { display: block; max-width: none !important; height: auto; }
    footer { text-align: center; color: #64748b; font-size: 12.5px; padding: 0 32px 32px; }
    @media print {
      nav, .controls { display: none; }
      body { background: #fff; }
      header { background: #1e3a8a !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .card { break-inside: avoid; box-shadow: none; }
      .diagram-wrap { max-height: none; overflow: visible; }
    }
  </style>
</head>
<body>
  <header>
    <h1>Diagrama de la base de datos — Sistema de RR. HH. AGEMED</h1>
    <p>PostgreSQL · base local <code>rrhh_sistema_dev</code> · esquema <code>public</code></p>
    <div class="chips">
      <span class="chip">${stats.domainTables} tablas de negocio</span>
      <span class="chip">${stats.fkTotal} claves foráneas</span>
      <span class="chip">${stats.columnTotal} columnas</span>
      <span class="chip">Generado: ${date}</span>
    </div>
  </header>
  <nav>
        ${nav}
  </nav>
  <main>
    <div class="legend">
      <strong>Leyenda:</strong> <code>||</code> uno y solo uno · <code>|o</code> cero o uno · <code>o{</code> cero o muchos · <code>o|</code> cero o uno.
      Cada entidad muestra sus columnas con tipo, y las marcas <strong>PK</strong> (clave primaria), <strong>FK</strong> (clave foránea) y <strong>UK</strong> (única).
      En la columna de comentarios de cada FK se indica la tabla/columna referenciada (<code>-&gt; tabla.columna</code>).
      <br>Para legibilidad, las aristas hacia <code>users</code> por campos de auditoría (<code>created_by</code>, <code>updated_by</code>, etc.) se omiten en los diagramas; las columnas siguen visibles con su marca <strong>FK</strong>. La tabla <code>schema_migrations</code> (control de migraciones) no se incluye.
      ${renderedMode ? '' : '<br><em>Este HTML usa Mermaid desde CDN (requiere internet). Para una versión estática, ejecutar el generador con Chrome/Edge instalado.</em>'}
    </div>
    ${sections}
  </main>
  <footer>Generado desde el esquema real con <code>node scripts/generate-db-diagram.mjs</code> · ${renderedMode ? 'SVG estático embebido, no requiere internet' : 'Mermaid CDN'}.</footer>
  <script>
    (function () {
      document.querySelectorAll('.diagram-wrap').forEach(function (wrap) {
        var svg = wrap.querySelector('svg');
        if (!svg) return;
        var vb = svg.viewBox && svg.viewBox.baseVal;
        if (!vb || !vb.width || !vb.height) return;
        var baseW = vb.width;
        var baseH = vb.height;
        var zoom = 1;
        svg.removeAttribute('width');
        svg.style.maxWidth = 'none';
        function apply() {
          svg.setAttribute('width', Math.round(baseW * zoom));
          svg.setAttribute('height', Math.round(baseH * zoom));
          var label = document.querySelector('[data-controls="' + wrap.dataset.diagram + '"] .zoom-label');
          if (label) label.textContent = Math.round(zoom * 100) + '%';
        }
        apply();
        var controls = document.querySelector('[data-controls="' + wrap.dataset.diagram + '"]');
        if (!controls) return;
        controls.addEventListener('click', function (event) {
          var action = event.target && event.target.getAttribute && event.target.getAttribute('data-action');
          if (!action) return;
          if (action === 'zoom-in') zoom = Math.min(3, zoom * 1.2);
          else if (action === 'zoom-out') zoom = Math.max(0.2, zoom / 1.2);
          else if (action === 'reset') zoom = 1;
          else if (action === 'fit') {
            var available = wrap.clientWidth - 36;
            zoom = Math.max(0.15, Math.min(1, available / baseW));
          }
          apply();
        });
      });
    })();
  </script>
  ${fallbackScripts}
</body>
</html>
`;
}

async function main() {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  try {
    const tables = await introspect(pool);

    const moduleTables = new Set();
    for (const module of MODULES) {
      if (!module.tables) continue;
      for (const name of module.tables) {
        if (moduleTables.has(name)) throw new Error(`Tabla repetida en módulos: ${name}`);
        moduleTables.add(name);
      }
    }
    const missing = [...tables.keys()].filter((name) => !moduleTables.has(name));
    if (missing.length > 0) {
      throw new Error(`Tablas sin módulo asignado: ${missing.join(', ')}`);
    }

    const fkTotal = [...tables.values()].reduce((sum, table) => sum + table.fks.length, 0);
    const fkHidden = [...tables.values()].reduce(
      (sum, table) =>
        sum +
        table.fks.filter((fk) => fk.fromColumns.length === 1 && AUDIT_FK_COLUMNS.has(fk.fromColumns[0]))
          .length,
      0,
    );
    const stats = {
      domainTables: tables.size,
      fkTotal,
      fkHidden,
      columnTotal: [...tables.values()].reduce((sum, table) => sum + table.columns.length, 0),
    };

    const mermaidSources = MODULES.map((module) => buildMermaid(module, tables));
    MODULES.forEach((module, index) => {
      module.mermaidSource = mermaidSources[index];
    });

    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(OUT_MD, buildMarkdown(MODULES, tables, stats), 'utf8');

    let svgs = null;
    const browser = findBrowser();
    if (browser) {
      const workDir = mkdtempSync(join(tmpdir(), 'rrhh-db-diagram-'));
      try {
        await ensureMermaidScript(workDir);
        svgs = renderDiagramsWithBrowser(MODULES, mermaidSources, workDir, browser);
      } catch (error) {
        console.warn(`No se pudo hornear los SVG con ${browser}: ${error.message}`);
        console.warn('Se generará el HTML con Mermaid desde CDN.');
      } finally {
        rmSync(workDir, { recursive: true, force: true });
      }
    } else {
      console.warn('No se encontró Chrome/Edge; se generará el HTML con Mermaid desde CDN.');
    }

    writeFileSync(OUT_HTML, buildHtml(MODULES, svgs, stats, Boolean(svgs)), 'utf8');
    console.log(`Diagrama generado:
  ${OUT_MD}
  ${OUT_HTML}
  ${stats.domainTables} tablas, ${stats.columnTotal} columnas, ${stats.fkTotal} claves foráneas (${stats.fkHidden} de auditoría ocultas como aristas)
  Modo HTML: ${svgs ? 'SVG estático embebido (sin internet)' : 'Mermaid CDN'}`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
