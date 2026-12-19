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
    if (trimmed.slice(0, eqIdx).trim() === key) {
      return trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    }
  }
  return '';
}

const connectionString = loadEnvValue('DATABASE_URL_DDL') || loadEnvValue('DATABASE_URL');
if (!connectionString) {
  console.error('Missing DATABASE_URL_DDL or DATABASE_URL');
  process.exit(1);
}

const client = new Client({ connectionString, ssl: { rejectUnauthorized: false } });

const SQL = `
ALTER TABLE "his_db".stock_count_items
  ALTER COLUMN manual_quantity TYPE NUMERIC(12, 2) USING manual_quantity::numeric(12, 2),
  ALTER COLUMN difference TYPE NUMERIC(12, 2) USING difference::numeric(12, 2);

ALTER TABLE "his_db".stock_count_items
  ADD COLUMN IF NOT EXISTS manual_input_unit VARCHAR(20) NOT NULL DEFAULT 'sku',
  ADD COLUMN IF NOT EXISTS manual_raw_count NUMERIC(12, 2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_stock_count_items_input_unit'
  ) THEN
    ALTER TABLE "his_db".stock_count_items
      ADD CONSTRAINT chk_stock_count_items_input_unit
      CHECK (manual_input_unit IN ('sku', 'strips'));
  END IF;
END $$;
`;

async function run() {
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(SQL);
    await client.query('COMMIT');

    const cols = await client.query(`
      SELECT column_name, data_type
      FROM information_schema.columns
      WHERE table_schema = 'his_db' AND table_name = 'stock_count_items'
        AND column_name IN ('manual_quantity', 'difference', 'manual_input_unit', 'manual_raw_count')
      ORDER BY column_name
    `);
    console.log('Migration complete:', cols.rows.map(r => `${r.column_name}:${r.data_type}`).join(', '));
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Migration failed:', err.message);
    process.exit(1);
  } finally {
    await client.end();
  }
}

run();
