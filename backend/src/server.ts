import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import helmet from 'helmet';
import { chatRouter } from './routes/chat.js';
import { appointmentsRouter } from './routes/appointments.js';
import { createRateLimiter } from './middleware/rateLimiter.js';
import { getDoctorRoster } from './services/doctors.js';
import { getEmailConfigurationError } from './services/email.js';
import {
  checkDatabase,
  getAnalyticsCounts,
  initializeDatabase,
  isDatabaseConfigured,
  isDatabaseInitialized,
  recordAnalyticsEvent,
} from './services/database.js';

// Environment validation for production deployment (warn in development)
function validateEnvironment() {
  const requiredEnvVars = [
    'GEMINI_API_KEY',
    'GOOGLE_SERVICE_ACCOUNT_EMAIL',
    'GOOGLE_SERVICE_ACCOUNT_KEY_BASE64',
    'GOOGLE_CALENDAR_ID_PRIMARY',
    'DATABASE_URL',
    'EMAILJS_SERVICE_ID',
    'EMAILJS_PUBLIC_KEY',
    'EMAILJS_PRIVATE_KEY',
    'EMAILJS_PATIENT_TEMPLATE_ID',
    'EMAILJS_ADMIN_TEMPLATE_ID',
    'CLINIC_NOTIFICATION_EMAIL',
    'BACKEND_PUBLIC_URL',
    'ICS_SIGNING_SECRET',
    'DOCTOR_ROSTER_JSON',
  ];

  const missingVars = requiredEnvVars.filter(
    (varName) => !process.env[varName]
  );

  if (missingVars.length > 0) {
    const isProduction = (process.env.NODE_ENV || '').toLowerCase() === 'production';
    if (isProduction) {
      console.error('❌ Missing required environment variables:');
      missingVars.forEach((varName) => {
        console.error(`   - ${varName}`);
      });
      console.error(
        '\n💡 Please ensure all environment variables are set before deployment.'
      );
      process.exit(1);
    } else {
      console.warn(
        '⚠️  Missing environment variables (running in development, continuing with limited functionality):',
        missingVars
      );
    }
  } else {
    console.log('✅ All required environment variables are present');
  }

  const emailConfigurationError = getEmailConfigurationError();
  if (emailConfigurationError) {
    console.warn(`⚠️  ${emailConfigurationError}`);
  }

  try {
    const roster = getDoctorRoster();
    if (roster.length === 0) {
      console.warn('⚠️  No clinic doctors are configured; appointment booking is disabled.');
    }
    if (
      (process.env.NODE_ENV || '').toLowerCase() === 'production' &&
      roster.length === 0
    ) {
      console.error('❌ Configure at least one real clinic doctor before production.');
      process.exit(1);
    }
  } catch (error) {
    console.error(
      '❌ Invalid doctor roster configuration:',
      error instanceof Error ? error.message : 'Unknown configuration error'
    );
    process.exit(1);
  }
}

// Validate environment on startup
validateEnvironment();

const app = express();

// Enhanced CORS configuration
app.use(
  cors({
    origin: (() => {
      // Support comma-separated origins via env; default to reflecting request origin in dev
      const envOrigins = process.env.FRONTEND_URL;
      if (envOrigins) {
        return envOrigins.split(',').map((o) => o.trim());
      }
      return [
        'http://localhost:5173',
        'http://localhost:5174',
        'http://localhost:3000',
      ];
    })(),
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
  })
);

// Security and performance middleware
app.use(helmet());
app.use(compression());

// Middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Request logging middleware
app.use((req, res, next) => {
  const loggedPath = req.path.replace(
    /^\/appointments\/calendar\/[^/]+\.ics$/,
    '/appointments/calendar/[signed-token].ics'
  );
  console.log(`${new Date().toISOString()} - ${req.method} ${loggedPath}`);
  next();
});

// Health check endpoint
app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    version: '1.0.0',
  });
});

// Readiness endpoint (can be extended with dependency checks)
app.get('/ready', async (_req, res) => {
  try {
    const databaseConnected = isDatabaseConfigured()
      ? await checkDatabase()
      : false;
    const databaseReady = databaseConnected && isDatabaseInitialized();
    const calendarConfigured = Boolean(
      process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL &&
        process.env.GOOGLE_SERVICE_ACCOUNT_KEY_BASE64 &&
        process.env.GOOGLE_CALENDAR_ID_PRIMARY
    );
    const rosterConfigured = getDoctorRoster().length > 0;
    const emailConfigured = getEmailConfigurationError() === null;
    const ready =
      databaseReady &&
      calendarConfigured &&
      rosterConfigured &&
      emailConfigured;
    res.status(ready ? 200 : 503).json({
      ready,
      database: databaseReady
        ? 'connected'
        : isDatabaseConfigured()
          ? databaseConnected
            ? 'initializing'
            : 'disconnected'
          : 'not configured',
      calendar: calendarConfigured ? 'configured' : 'not configured',
      doctors: rosterConfigured ? 'configured' : 'not configured',
      email: emailConfigured ? 'configured' : 'not configured',
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Readiness check failed:', error);
    res.status(503).json({
      ready: false,
      database: 'disconnected',
      calendar: 'unknown',
      timestamp: new Date().toISOString(),
    });
  }
});

app.get('/doctors', (_req, res) => {
  try {
    res.json({ doctors: getDoctorRoster() });
  } catch (error) {
    console.error(
      'Failed to load clinic doctor roster:',
      error instanceof Error ? error.message : 'Unknown configuration error'
    );
    res.status(500).json({ error: 'Clinic doctor roster is misconfigured' });
  }
});

const configuredRateLimit = process.env.RATE_LIMIT_PER_MIN?.trim();
const maxRequestsPerMinute = configuredRateLimit
  ? Number(configuredRateLimit)
  : 60;
const rateLimiter = createRateLimiter(maxRequestsPerMinute, 60_000);

// Keep the limiter before the chat router so both chat endpoints are covered.
app.use(rateLimiter);
app.use('/chat', chatRouter);
app.use('/appointments', appointmentsRouter);

// Basic analytics endpoints
type AnalyticsEvent = { type: string; ts: number; meta?: Record<string, unknown> };
const analytics: AnalyticsEvent[] = [];

app.post('/analytics', async (req, res) => {
  const event = req.body as AnalyticsEvent;
  if (!event || !event.type) return res.status(400).json({ ok: false });
  try {
    await recordAnalyticsEvent(event.type, event.meta);
  } catch (error) {
    console.error('Failed to record analytics event:', error);
  }
  analytics.push({ type: event.type, ts: Date.now(), meta: event.meta });
  // Keep memory bounded
  if (analytics.length > 1000) analytics.splice(0, analytics.length - 1000);
  res.json({ ok: true });
});

app.get('/metrics', async (_req, res) => {
  try {
    const counts = isDatabaseConfigured()
      ? await getAnalyticsCounts()
      : analytics
          .filter((e) => e.ts >= Date.now() - 3600_000)
          .reduce<Record<string, number>>((acc, e) => {
            acc[e.type] = (acc[e.type] || 0) + 1;
            return acc;
          }, {});
    res.json({ window: '1h', counts });
  } catch (error) {
    console.error('Failed to read analytics metrics:', error);
    res.status(500).json({ error: 'Failed to read metrics' });
  }
});

// 404 handler
app.use((_req, res) => {
  res.status(404).json({
    error: 'Endpoint not found',
    message: 'The requested endpoint does not exist.',
  });
});

// Global error handler
app.use(
  (
    err: Error,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    console.error('Global error handler:', err);
    res.status(500).json({
      error: 'Internal server error',
      message: 'An unexpected error occurred. Please try again later.',
    });
  }
);

const port = Number(process.env.PORT ?? 3002);
const DATABASE_INITIALIZATION_RETRY_MS = 30_000;

function logDatabaseInitializationFailure(error: unknown): void {
  console.warn(
    'PostgreSQL initialization failed; database-dependent features are unavailable until it reconnects:',
    error instanceof Error ? error.message : 'Unknown database error'
  );
}

async function startServer() {
  const databaseConfigured = isDatabaseConfigured();
  try {
    await initializeDatabase();
  } catch (error) {
    logDatabaseInitializationFailure(error);

    if (databaseConfigured) {
      const retryTimer = setInterval(() => {
        void initializeDatabase()
          .then(() => {
            if (isDatabaseInitialized()) {
              clearInterval(retryTimer);
              console.log('PostgreSQL initialization recovered');
            }
          })
          .catch(logDatabaseInitializationFailure);
      }, DATABASE_INITIALIZATION_RETRY_MS);
      retryTimer.unref();
    }
  }

  app.listen(port, () => {
    console.log(`🚀 Server running on http://localhost:${port}`);
    console.log(`📋 Health check: http://localhost:${port}/health`);
    console.log(`💬 Chat endpoint: http://localhost:${port}/chat`);
    console.log(`🔧 Environment: ${process.env.NODE_ENV || 'development'}`);
  });
}

void startServer().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
