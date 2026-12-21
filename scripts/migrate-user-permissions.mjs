import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const { Client } = pg;

function loadEnvValue(key) {
  if (process.env[key]) return process.env[key];
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return '';
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const k = trimmed.slice(0, eqIdx).trim();
    if (k === key) {
      return trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    }
  }
  return '';
}

const connectionString = loadEnvValue('DATABASE_URL_DDL') || loadEnvValue('DATABASE_URL');

if (!connectionString) {
  console.error('Missing DATABASE_URL_DDL or DATABASE_URL in environment or .env');
  process.exit(1);
}

const USER_DEFAULT_TABS = [
  'dashboard',
  'forecasting',
  'procurement',
  'return-refund',
  'stock-count:form',
  'stock-count:history',
  'activity:manual',
  'activity:orders',
];

const ADMIN_DEFAULT_TABS = [
  ...USER_DEFAULT_TABS,
  'admin:users',
  'admin:skus',
  'admin:low-stock',
  'admin:unresolved-orders',
];

const DEV_DEFAULT_TABS = [...ADMIN_DEFAULT_TABS, 'test'];

const client = new Client({
  connectionString,
  ssl: { rejectUnauthorized: false },
});

async function run() {
  try {
    await client.connect();
    await client.query("SET timezone = 'Asia/Kuala_Lumpur'");
    await client.query('BEGIN');

    await client.query(`
      ALTER TABLE "his_db".users
        ADD COLUMN IF NOT EXISTS allowed_tabs JSONB;
    `);

    await client.query(`
      ALTER TABLE "his_db".users
        ADD COLUMN IF NOT EXISTS can_verify_stock_count BOOLEAN NOT NULL DEFAULT false;
    `);

    // Backfill existing users idempotently (only rows where allowed_tabs IS NULL)
    const devRes = await client.query(
      `UPDATE "his_db".users
       SET allowed_tabs = $1::jsonb,
           can_verify_stock_count = true
       WHERE role = 'dev' AND allowed_tabs IS NULL`,
      [JSON.stringify(DEV_DEFAULT_TABS)]
    );

    const adminRes = await client.query(
      `UPDATE "his_db".users
       SET allowed_tabs = $1::jsonb,
           can_verify_stock_count = true
       WHERE role = 'admin' AND allowed_tabs IS NULL`,
      [JSON.stringify(ADMIN_DEFAULT_TABS)]
    );

    const userRes = await client.query(
      `UPDATE "his_db".users
       SET allowed_tabs = $1::jsonb,
           can_verify_stock_count = false
       WHERE role NOT IN ('dev', 'admin') AND allowed_tabs IS NULL`,
      [JSON.stringify(USER_DEFAULT_TABS)]
    );

    await client.query('COMMIT');

    const summary = await client.query(`
      SELECT id, email, role, jsonb_array_length(allowed_tabs) AS tab_count, can_verify_stock_count
      FROM "his_db".users
      ORDER BY id ASC
    `);

    console.log(
      `Migration complete. Backfilled: dev=${devRes.rowCount}, admin=${adminRes.rowCount}, user=${userRes.rowCount}`
    );
    console.table(summary.rows);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Migration failed:', err.message);
    process.exit(1);
  } finally {
    await client.end();
  }
}

run();
