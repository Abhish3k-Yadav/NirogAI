import pg from 'pg';
import {
  createAppointmentReference,
  isCurrentAppointmentReference,
  normalizeAppointmentReference,
} from './appointmentCalendar.js';

const { Pool } = pg;

let pool: pg.Pool | null = null;
let databaseInitialized = false;

const transientDatabaseErrorCodes = new Set([
  '08000',
  '08001',
  '08003',
  '08006',
  '57P01',
  '57P02',
  '57P03',
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'EPIPE',
]);

function isTransientDatabaseError(error: unknown, depth = 0): boolean {
  if (!(error instanceof Error) || depth >= 3) return false;

  const databaseError = error as Error & {
    code?: unknown;
    cause?: unknown;
  };
  if (
    typeof databaseError.code === 'string' &&
    transientDatabaseErrorCodes.has(databaseError.code)
  ) {
    return true;
  }
  if (
    /connection terminated due to connection timeout|connection terminated unexpectedly|connection.*timeout|timeout.*connection|socket hang up|connection reset|server closed the connection/i.test(
      databaseError.message
    )
  ) {
    return true;
  }

  return databaseError.cause
    ? isTransientDatabaseError(databaseError.cause, depth + 1)
    : false;
}

function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505'
  );
}

export async function withTransientDatabaseRetry<T>(
  operation: () => Promise<T>
): Promise<T> {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt === 2 || !isTransientDatabaseError(error)) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  throw new Error('Database operation failed after retry.');
}

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

export function isDatabaseInitialized(): boolean {
  return databaseInitialized;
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
    connectionTimeoutMillis: 5_000,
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

  await withTransientDatabaseRetry(() => initializeDatabaseSchema(database));
}

async function initializeDatabaseSchema(database: pg.Pool): Promise<void> {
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
      reference_id TEXT,
      legacy_reference_id TEXT,
      patient_name TEXT NOT NULL,
      email TEXT NOT NULL,
      doctor TEXT NOT NULL,
      starts_at TIMESTAMPTZ NOT NULL,
      ends_at TIMESTAMPTZ NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await database.query(
    'ALTER TABLE appointments ADD COLUMN IF NOT EXISTS reference_id TEXT'
  );
  await database.query(
    'ALTER TABLE appointments ADD COLUMN IF NOT EXISTS legacy_reference_id TEXT'
  );
  await database.query(`
    CREATE TABLE IF NOT EXISTS appointment_reference_aliases (
      reference_id TEXT PRIMARY KEY,
      appointment_id TEXT NOT NULL REFERENCES appointments(id) ON DELETE CASCADE
    )
  `);
  await database.query(`
    UPDATE appointments
    SET reference_id = 'NRG-' || UPPER(id)
    WHERE reference_id IS NULL
  `);
  await database.query(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_reference_id ON appointments(reference_id)'
  );
  const referenceColumn = await database.query<{ data_type: string }>(`
    SELECT data_type
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'appointments'
      AND column_name = 'reference_id'
  `);
  if (referenceColumn.rows[0]?.data_type !== 'text') {
    await database.query(
      'ALTER TABLE appointments ALTER COLUMN reference_id TYPE TEXT'
    );
  }
  await database.query(`
    INSERT INTO appointment_reference_aliases (reference_id, appointment_id)
    SELECT UPPER(BTRIM(legacy_reference_id)), id
    FROM appointments
    WHERE legacy_reference_id IS NOT NULL
      AND BTRIM(legacy_reference_id) <> ''
    ON CONFLICT (reference_id) DO NOTHING
  `);
  await database.query(
    'ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_reference_id_format'
  );
  await database.query(
    'ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_reference_id_format_v2'
  );
  await database.query(
    'ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_reference_id_format_v3'
  );

  const legacyAppointments = await database.query<{
    id: string;
    reference_id: string;
    patient_name: string;
    email: string;
    doctor: string;
    starts_at: Date | string;
  }>(`
    SELECT id, reference_id, patient_name, email, doctor, starts_at
    FROM appointments
    WHERE reference_id !~ '^[A-Z]{4}[A-Z0-9]{5}[2-9]$'
  `);
  for (const appointment of legacyAppointments.rows) {
    let migrated = false;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try {
        await database.query(
          `
            INSERT INTO appointment_reference_aliases (reference_id, appointment_id)
            VALUES (UPPER(BTRIM($1)), $2)
            ON CONFLICT (reference_id) DO NOTHING
          `,
          [appointment.reference_id, appointment.id]
        );
        const result = await database.query(
          `
            UPDATE appointments
            SET legacy_reference_id = COALESCE(
                  legacy_reference_id,
                  UPPER(BTRIM(reference_id))
                ),
                reference_id = $1
            WHERE id = $2 AND reference_id = $3
          `,
          [
            createAppointmentReference({
              name: appointment.patient_name,
              email: appointment.email,
              doctor: appointment.doctor,
              start: new Date(appointment.starts_at).toISOString(),
            }),
            appointment.id,
            appointment.reference_id,
          ]
        );
        if (result.rowCount === 1) {
          migrated = true;
          break;
        }

        const current = await database.query<{ reference_id: string }>(
          'SELECT reference_id FROM appointments WHERE id = $1',
          [appointment.id]
        );
        migrated = isCurrentAppointmentReference(
          current.rows[0]?.reference_id ?? ''
        );
        if (migrated) break;
      } catch (error) {
        if (!isUniqueConstraintViolation(error)) throw error;
      }
    }
    if (!migrated) {
      throw new Error(
        `Could not migrate appointment reference for appointment ${appointment.id}.`
      );
    }
  }

  await database.query(
    'ALTER TABLE appointments ALTER COLUMN reference_id SET NOT NULL'
  );
  await database.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'appointments_reference_id_format_v4'
          AND conrelid = 'appointments'::regclass
      ) THEN
        ALTER TABLE appointments
        ADD CONSTRAINT appointments_reference_id_format_v4
        CHECK (reference_id ~ '^[A-Z]{4}[A-Z0-9]{5}[2-9]$');
      END IF;
    END;
    $$;
  `);
  await database.query(
    'CREATE INDEX IF NOT EXISTS idx_appointments_legacy_reference_id ON appointments(legacy_reference_id)'
  );
  await database.query(
    'CREATE INDEX IF NOT EXISTS idx_appointment_reference_aliases_appointment ON appointment_reference_aliases(appointment_id)'
  );

  await database.query(`
    CREATE TABLE IF NOT EXISTS appointment_notifications (
      appointment_id TEXT NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
      recipient_type TEXT NOT NULL CHECK (recipient_type IN ('patient', 'clinic')),
      status TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'failed')),
      last_error TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (appointment_id, recipient_type)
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

  databaseInitialized = true;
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

export async function createPersistedAppointment<
  T extends { id: string; start: string; end: string },
>(
  params: {
    name: string;
    email: string;
    doctor: string;
    start: string;
    end: string;
  },
  createCalendarEvent: () => Promise<T>,
  deleteCalendarEvent: (id: string) => Promise<void>
): Promise<T & { referenceId: string }> {
  const database = getDatabasePool();
  if (!database) {
    throw new Error('Database persistence is required to book appointments.');
  }

  let client: pg.PoolClient;
  try {
    client = await database.connect();
  } catch {
    throw new Error(
      'Appointment storage is unavailable; no appointment was confirmed.'
    );
  }
  let transactionStarted = false;
  let calendarCreationStarted = false;
  let calendarEvent: T | null = null;
  try {
    await client.query('BEGIN');
    transactionStarted = true;
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
      ['nirogai-clinic-calendar', params.start]
    );

    const conflict = await client.query(
      `
        SELECT id
        FROM appointments
        WHERE status = 'confirmed'
          AND starts_at < $2::timestamptz
          AND ends_at > $1::timestamptz
        LIMIT 1
      `,
      [params.start, params.end]
    );
    if (conflict.rowCount) {
      throw new Error(
        'Selected appointment slot is no longer available. Please choose another time.'
      );
    }

    calendarCreationStarted = true;
    calendarEvent = await createCalendarEvent();
    let referenceId = '';
    for (let attempt = 0; attempt < 10 && !referenceId; attempt += 1) {
      const candidate = createAppointmentReference({
        name: params.name,
        email: params.email,
        doctor: params.doctor,
        start: calendarEvent.start,
      });
      const saved = await client.query(
        `
          INSERT INTO appointments (
            id, reference_id, patient_name, email, doctor, starts_at, ends_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7)
          ON CONFLICT DO NOTHING
        `,
        [
          calendarEvent.id,
          candidate,
          params.name,
          params.email,
          params.doctor,
          calendarEvent.start,
          calendarEvent.end,
        ]
      );
      if (saved.rowCount === 1) referenceId = candidate;
    }
    if (!referenceId) {
      throw new Error('Could not allocate a unique appointment reference.');
    }

    await client.query('COMMIT');
    transactionStarted = false;
    return { ...calendarEvent, referenceId };
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error(
          'Appointment database transaction rollback failed:',
          rollbackError instanceof Error
            ? rollbackError.message
            : 'Unknown database rollback error'
        );
      }
    }
    if (calendarEvent) {
      try {
        await deleteCalendarEvent(calendarEvent.id);
      } catch (cleanupError) {
        console.error(
          `Could not remove calendar event ${calendarEvent.id} after persistence failed:`,
          cleanupError instanceof Error
            ? cleanupError.message
            : 'Unknown calendar cleanup error'
        );
      }
    }
    if (calendarCreationStarted && !calendarEvent) {
      throw error;
    }
    if (error instanceof Error && error.message.includes('no longer available')) {
      throw error;
    }
    throw new Error(
      'Appointment could not be saved; no appointment was confirmed.'
    );
  } finally {
    client.release();
  }
}

export interface PersistedAppointment {
  id: string;
  referenceId: string;
  name: string;
  email: string;
  doctor: string;
  start: string;
  end: string;
}

export async function findAppointmentForReschedule(
  referenceId: string,
  email: string
): Promise<PersistedAppointment | null> {
  const normalizedReference = normalizeAppointmentReference(referenceId);
  if (!normalizedReference) return null;

  const database = getDatabasePool();
  if (!database) {
    throw new Error('Appointment storage is unavailable.');
  }

  const result = await withTransientDatabaseRetry(() =>
    database.query(
      `
        SELECT id, reference_id, patient_name, email, doctor, starts_at, ends_at
        FROM appointments appointment
        WHERE (
            appointment.reference_id = $1
            OR appointment.id IN (
              SELECT appointment_id
              FROM appointment_reference_aliases
              WHERE reference_id = $1
            )
          )
          AND LOWER(email) = LOWER($2)
          AND appointment.status = 'confirmed'
      `,
      [normalizedReference, email.trim()]
    )
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    referenceId: row.reference_id,
    name: row.patient_name,
    email: row.email,
    doctor: row.doctor,
    start: new Date(row.starts_at).toISOString(),
    end: new Date(row.ends_at).toISOString(),
  };
}

export async function reschedulePersistedAppointment(
  params: {
    referenceId: string;
    email: string;
    start: string;
    end: string;
  },
  updateCalendarEvent: (
    appointment: PersistedAppointment,
    start: string,
    end: string
  ) => Promise<void>,
  restoreCalendarEvent: (
    appointment: PersistedAppointment
  ) => Promise<void>
): Promise<PersistedAppointment> {
  const database = getDatabasePool();
  if (!database) {
    throw new Error('Appointment storage is unavailable.');
  }

  let client: pg.PoolClient;
  try {
    client = await withTransientDatabaseRetry(() => database.connect());
  } catch {
    throw new Error(
      'Appointment storage is unavailable; the appointment was not changed.'
    );
  }

  let transactionStarted = false;
  let calendarUpdateAttempted = false;
  let commitAttempted = false;
  let appointment: PersistedAppointment | null = null;
  let restoreFailed = false;
  let discardClient = false;
  try {
    await client.query('BEGIN');
    transactionStarted = true;

    const result = await client.query(
      `
        SELECT id, reference_id, patient_name, email, doctor, starts_at, ends_at
        FROM appointments
        WHERE id = $1 AND LOWER(email) = LOWER($2) AND status = 'confirmed'
        FOR UPDATE
      `,
      [params.referenceId, params.email.trim()]
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error(
        'No confirmed appointment matches that reference and email.'
      );
    }

    appointment = {
      id: row.id,
      referenceId: row.reference_id,
      name: row.patient_name,
      email: row.email,
      doctor: row.doctor,
      start: new Date(row.starts_at).toISOString(),
      end: new Date(row.ends_at).toISOString(),
    };
    if (appointment.start === params.start) {
      throw new Error('The new appointment time is the same as the current time.');
    }

    for (const start of [appointment.start, params.start].sort()) {
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
        ['nirogai-clinic-calendar', start]
      );
    }

    const conflict = await client.query(
      `
        SELECT id
        FROM appointments
        WHERE status = 'confirmed'
          AND id <> $3
          AND starts_at < $2::timestamptz
          AND ends_at > $1::timestamptz
        LIMIT 1
      `,
      [params.start, params.end, params.referenceId]
    );
    if (conflict.rowCount) {
      throw new Error(
        'That appointment time is already booked. Please choose another slot.'
      );
    }

    calendarUpdateAttempted = true;
    await updateCalendarEvent(appointment, params.start, params.end);
    const updated = await client.query(
      `
        UPDATE appointments
        SET starts_at = $1, ends_at = $2
        WHERE id = $3 AND status = 'confirmed'
        RETURNING id, reference_id, patient_name, email, doctor, starts_at, ends_at
      `,
      [params.start, params.end, params.referenceId]
    );
    const updatedRow = updated.rows[0];
    if (!updatedRow) {
      throw new Error('The appointment could not be updated.');
    }

    commitAttempted = true;
    await client.query('COMMIT');
    transactionStarted = false;
    return {
      id: updatedRow.id,
      referenceId: updatedRow.reference_id,
      name: updatedRow.patient_name,
      email: updatedRow.email,
      doctor: updatedRow.doctor,
      start: new Date(updatedRow.starts_at).toISOString(),
      end: new Date(updatedRow.ends_at).toISOString(),
    };
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        discardClient = true;
        console.error(
          'Appointment reschedule transaction rollback failed:',
          rollbackError instanceof Error
            ? rollbackError.message
            : 'Unknown database rollback error'
        );
      }
    }
    if (commitAttempted && appointment) {
      let persisted: {
        status: string;
        starts_at: Date | string;
        ends_at: Date | string;
      } | undefined;
      try {
        const verification = await withTransientDatabaseRetry(() =>
          database.query(
            'SELECT status, starts_at, ends_at FROM appointments WHERE id = $1',
            [params.referenceId]
          )
        );
        persisted = verification.rows[0];
      } catch (verificationError) {
        console.error(
          'Appointment reschedule commit status could not be verified:',
          verificationError instanceof Error
            ? verificationError.message
            : 'Unknown database verification error'
        );
        throw new Error(
          'The appointment change may have completed, but its status could not be verified. Please contact the clinic before trying again.'
        );
      }

      if (!persisted || persisted.status !== 'confirmed') {
        throw new Error(
          'The appointment change may have completed, but its status could not be verified. Please contact the clinic before trying again.'
        );
      }

      const persistedStart = new Date(persisted.starts_at).toISOString();
      const persistedEnd = new Date(persisted.ends_at).toISOString();
      if (persistedStart === params.start && persistedEnd === params.end) {
        return {
          ...appointment,
          start: persistedStart,
          end: persistedEnd,
        };
      }
      if (
        persistedStart !== appointment.start ||
        persistedEnd !== appointment.end
      ) {
        throw new Error(
          'The appointment change may have completed, but its status could not be verified. Please contact the clinic before trying again.'
        );
      }
    }
    if (calendarUpdateAttempted && appointment) {
      try {
        await restoreCalendarEvent(appointment);
      } catch (restoreError) {
        restoreFailed = true;
        console.error(
          `Calendar event ${appointment.id} could not be restored after a reschedule failure:`,
          restoreError instanceof Error
            ? restoreError.message
            : 'Unknown calendar restore error'
        );
      }
    }
    if (restoreFailed) {
      throw new Error(
        'The reschedule could not be completed consistently. Please contact the clinic to verify the appointment.'
      );
    }
    if (
      error instanceof Error &&
      (error.message.includes('No confirmed appointment') ||
        error.message.includes('same as the current time') ||
        error.message.includes('already booked'))
    ) {
      throw error;
    }
    throw new Error(
      'The appointment could not be rescheduled; its existing booking remains unchanged.'
    );
  } finally {
    client.release(discardClient);
  }
}

export async function getAppointmentById(
  id: string
): Promise<{
  id: string;
  referenceId: string;
  name: string;
  email: string;
  doctor: string;
  start: string;
  end: string;
} | null> {
  const database = getDatabasePool();
  if (!database) {
    throw new Error('Database is not configured.');
  }

  const result = await database.query(
    `
      SELECT id, reference_id, patient_name, email, doctor, starts_at, ends_at
      FROM appointments
      WHERE id = $1 AND status = 'confirmed'
    `,
    [id]
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    referenceId: row.reference_id,
    name: row.patient_name,
    email: row.email,
    doctor: row.doctor,
    start: new Date(row.starts_at).toISOString(),
    end: new Date(row.ends_at).toISOString(),
  };
}

export type AppointmentNotificationRecipient = 'patient' | 'clinic';

export async function claimAppointmentNotification(
  appointmentId: string,
  recipient: AppointmentNotificationRecipient
): Promise<'claimed' | 'sent' | 'skipped'> {
  const database = getDatabasePool();
  if (!database) {
    throw new Error('Database is required to track appointment notifications.');
  }

  const inserted = await database.query(
    `
      INSERT INTO appointment_notifications (appointment_id, recipient_type, status)
      VALUES ($1, $2, 'sending')
      ON CONFLICT (appointment_id, recipient_type) DO NOTHING
      RETURNING status
    `,
    [appointmentId, recipient]
  );
  if (inserted.rowCount === 1) return 'claimed';

  const existing = await database.query(
    `SELECT status FROM appointment_notifications
     WHERE appointment_id = $1 AND recipient_type = $2`,
    [appointmentId, recipient]
  );
  return existing.rows[0]?.status === 'sent' ? 'sent' : 'skipped';
}

export async function finishAppointmentNotification(
  appointmentId: string,
  recipient: AppointmentNotificationRecipient,
  error?: string
): Promise<void> {
  const database = getDatabasePool();
  if (!database) {
    throw new Error('Database is required to track appointment notifications.');
  }

  await database.query(
    `
      UPDATE appointment_notifications
      SET status = $3, last_error = $4, updated_at = NOW()
      WHERE appointment_id = $1 AND recipient_type = $2
    `,
    [
      appointmentId,
      recipient,
      error ? 'failed' : 'sent',
      error?.slice(0, 500) ?? null,
    ]
  );
}

export async function withEmailJsRateLimit<T>(
  send: () => Promise<T>
): Promise<T> {
  const database = getDatabasePool();
  if (!database) {
    throw new Error('Database is required to rate-limit EmailJS delivery.');
  }

  const client = await database.connect();
  let lockAcquired = false;
  let discardClient = false;
  try {
    await client.query(
      'SELECT pg_advisory_lock(hashtext($1), 0)',
      ['nirogai-emailjs-send']
    );
    lockAcquired = true;
    await client.query('SELECT pg_sleep($1)', [1.1]);
    return await send();
  } finally {
    if (lockAcquired) {
      try {
        await client.query(
          'SELECT pg_advisory_unlock(hashtext($1), 0)',
          ['nirogai-emailjs-send']
        );
      } catch (error) {
        discardClient = true;
        console.error(
          'Could not release EmailJS rate-limit lock:',
          error instanceof Error ? error.message : 'Unknown database error'
        );
      }
    }
    client.release(discardClient);
  }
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
