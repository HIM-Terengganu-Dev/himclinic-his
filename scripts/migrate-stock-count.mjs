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

const client = new Client({
  connectionString,
  ssl: { rejectUnauthorized: false },
});

const SQL = `
CREATE TABLE IF NOT EXISTS "his_db".stock_count_sessions (
  id SERIAL PRIMARY KEY,
  doc_no VARCHAR(50) NOT NULL DEFAULT 'HIM-FRM-OP-003',
  revision VARCHAR(20) NOT NULL DEFAULT '0.0',
  origin_date VARCHAR(20) NOT NULL DEFAULT '01/01/2025',
  effective_date VARCHAR(20) NOT NULL DEFAULT '01/01/2025',
  copy_no VARCHAR(100) NOT NULL DEFAULT '',
  audit_date DATE NOT NULL,
  auditor_name VARCHAR(255) NOT NULL DEFAULT '',
  location VARCHAR(255) NOT NULL DEFAULT '',
  status VARCHAR(30) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'submitted', 'approved')),
  total_skus INTEGER NOT NULL DEFAULT 0,
  counted_skus INTEGER NOT NULL DEFAULT 0,
  mismatched_skus INTEGER NOT NULL DEFAULT 0,
  checked_by_name VARCHAR(255) NOT NULL DEFAULT '',
  checked_by_signature TEXT,
  checked_by_date DATE,
  checked_by_user_id INTEGER REFERENCES "his_db".users(id) ON DELETE SET NULL,
  verified_by_name VARCHAR(255) NOT NULL DEFAULT '',
  verified_by_signature TEXT,
  verified_by_date DATE,
  verified_by_user_id INTEGER REFERENCES "his_db".users(id) ON DELETE SET NULL,
  ai_analysis JSONB,
  created_by INTEGER REFERENCES "his_db".users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by INTEGER REFERENCES "his_db".users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_count_sessions_audit_date
  ON "his_db".stock_count_sessions(audit_date DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_stock_count_sessions_status
  ON "his_db".stock_count_sessions(status);

CREATE TABLE IF NOT EXISTS "his_db".stock_count_items (
  id SERIAL PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES "his_db".stock_count_sessions(id) ON DELETE CASCADE,
  single_sku_id INTEGER REFERENCES "his_db".single_skus(id) ON DELETE SET NULL,
  sku VARCHAR(255) NOT NULL,
  sku_name VARCHAR(255) NOT NULL,
  sku_note VARCHAR(255) NOT NULL DEFAULT '',
  system_quantity INTEGER NOT NULL DEFAULT 0,
  manual_quantity INTEGER,
  difference INTEGER,
  remark_damage VARCHAR(255) NOT NULL DEFAULT '',
  remark_missing VARCHAR(255) NOT NULL DEFAULT '',
  remark_recounted VARCHAR(255) NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  has_history_on_date BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (session_id, sku)
);

CREATE INDEX IF NOT EXISTS idx_stock_count_items_session
  ON "his_db".stock_count_items(session_id, sort_order ASC);

CREATE TABLE IF NOT EXISTS "his_db".stock_count_defaults (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES "his_db".users(id) ON DELETE CASCADE,
  role_slot VARCHAR(30) NOT NULL CHECK (role_slot IN ('checked_by', 'verified_by', 'general')),
  default_name VARCHAR(255) NOT NULL DEFAULT '',
  default_signature TEXT,
  default_location VARCHAR(255) NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, role_slot)
);

CREATE INDEX IF NOT EXISTS idx_stock_count_defaults_user
  ON "his_db".stock_count_defaults(user_id);
`;

async function run() {
  try {
    await client.connect();
    await client.query("SET timezone = 'Asia/Kuala_Lumpur'");
    await client.query('BEGIN');
    await client.query(SQL);
    await client.query('COMMIT');

    const verify = await client.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'his_db'
        AND table_name IN ('stock_count_sessions', 'stock_count_items', 'stock_count_defaults')
      ORDER BY table_name
    `);
    console.log('Migration complete. Verified tables:', verify.rows.map(r => r.table_name).join(', '));
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Migration failed:', err.message);
    process.exit(1);
  } finally {
    await client.end();
  }
}

run();
