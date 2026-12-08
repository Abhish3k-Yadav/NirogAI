import pg from 'pg';

const { Pool } = pg;

let pool: pg.Pool | null = null;

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

function createPool(): pg.Pool {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not configured');
  }

  const ssl =
    process.env.DATABASE_SSL === 'true'
      ? { rejectUnauthorized: true }
      : undefined;

  return new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl,
  });
}

export function getDatabasePool(): pg.Pool | null {
  if (!pool && isDatabaseConfigured()) {
    pool = createPool();
  }
  return pool;
}

export async function initializeDatabase(): Promise<void> {
  const database = getDatabasePool();
  if (!database) {
    console.warn('DATABASE_URL is not set; PostgreSQL persistence is disabled');
    return;
  }

  await database.query(`
    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await database.query(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id BIGSERIAL PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await database.query(`
    CREATE TABLE IF NOT EXISTS appointments (
      id TEXT PRIMARY KEY,
      patient_name TEXT NOT NULL,
      email TEXT NOT NULL,
      doctor TEXT NOT NULL,
      starts_at TIMESTAMPTZ NOT NULL,
      ends_at TIMESTAMPTZ NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await database.query(`
    CREATE TABLE IF NOT EXISTS analytics_events (
      id BIGSERIAL PRIMARY KEY,
      event_type TEXT NOT NULL,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await database.query(
    'CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id, created_at)'
  );
  await database.query(
    'CREATE INDEX IF NOT EXISTS idx_appointments_starts_at ON appointments(starts_at)'
  );
  await database.query(
    'CREATE INDEX IF NOT EXISTS idx_analytics_events_created_at ON analytics_events(created_at)'
  );

  console.log('PostgreSQL database initialized');
}

export async function checkDatabase(): Promise<boolean> {
  const database = getDatabasePool();
  if (!database) return false;
  await database.query('SELECT 1');
  return true;
}

export async function saveChatMessage(
  sessionId: string,
  role: string,
  content: string
): Promise<void> {
  const database = getDatabasePool();
  if (!database) return;

  await database.query(
    `
      INSERT INTO chat_sessions (id)
      VALUES ($1)
      ON CONFLICT (id)
      DO UPDATE SET updated_at = NOW()
    `,
    [sessionId]
  );
  await database.query(
    'INSERT INTO chat_messages (session_id, role, content) VALUES ($1, $2, $3)',
    [sessionId, role, content]
  );
}

export async function saveAppointment(params: {
  id: string;
  name: string;
  email: string;
  doctor: string;
  start: string;
  end: string;
}): Promise<void> {
  const database = getDatabasePool();
  if (!database) return;

  await database.query(
    `
      INSERT INTO appointments (
        id, patient_name, email, doctor, starts_at, ends_at
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (id) DO UPDATE SET
        status = 'confirmed',
        patient_name = EXCLUDED.patient_name,
        email = EXCLUDED.email,
        doctor = EXCLUDED.doctor,
        starts_at = EXCLUDED.starts_at,
        ends_at = EXCLUDED.ends_at
    `,
    [params.id, params.name, params.email, params.doctor, params.start, params.end]
  );
}

export async function recordAnalyticsEvent(
  type: string,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  const database = getDatabasePool();
  if (!database) return;

  await database.query(
    'INSERT INTO analytics_events (event_type, metadata) VALUES ($1, $2::jsonb)',
    [type, JSON.stringify(metadata)]
  );
}

export async function getAnalyticsCounts(): Promise<Record<string, number>> {
  const database = getDatabasePool();
  if (!database) return {};

  const result = await database.query(
    `
      SELECT event_type, COUNT(*)::integer AS count
      FROM analytics_events
      WHERE created_at >= NOW() - INTERVAL '1 hour'
      GROUP BY event_type
    `
  );

  return Object.fromEntries(
    result.rows.map((row: { event_type: string; count: number }) => [
      row.event_type,
      row.count,
    ])
  );
}
