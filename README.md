# NirogAI – AI-Powered Healthcare Assistant

**निरोग AI**
*Sehat ki baat, AI ke saath.*

NirogAI is a bilingual English/Hindi chat assistant for general health information and clinic appointment booking. It uses Google Gemini for conversations, validates doctors against the clinic's configured roster, checks and books slots in Google Calendar using India Standard Time, stores chat and appointment records in PostgreSQL when configured, and sends notifications through Resend.

NirogAI is not a medical provider. It must not be used to diagnose conditions or replace advice from a qualified clinician.

## Features

- English and Hindi interface and conversations.
- Clinic doctor directory backed by `DOCTOR_ROSTER_JSON`; the assistant cannot book against an unconfigured doctor.
- Google Calendar availability checks and 30-minute appointment bookings in `Asia/Kolkata`.
- Patient and clinic email notifications after a calendar booking.
- PostgreSQL persistence for chat messages, appointments, and analytics.
- Health/readiness endpoints, request rate limiting, responsive UI, dark theme, and offline/error messaging.

## Technology

- Frontend: React 18, TypeScript, Vite
- Backend: Node.js 20, Express, TypeScript
- AI: Google Gemini (`@google/generative-ai`)
- Scheduling: Google Calendar API (`googleapis`)
- Database: PostgreSQL (`pg`)
- Email: Resend

## Requirements

- Node.js 20.x and npm
- Google Gemini API key
- Google service account with access to the clinic's shared calendar
- PostgreSQL database for persistent storage
- Resend account and a verified sender domain for production emails

## Local setup

1. Install dependencies from the repository root:

   ```powershell
   npm run install:all
   ```

2. Create the backend environment file:

   ```powershell
   Copy-Item backend\.env.example backend\.env
   ```

   Set the required values in `backend\.env`. Do not commit this file.

3. Configure the services:
   - Add your Gemini API key.
   - Add the Google service account email, base64-encoded private key, and the shared calendar's actual Calendar ID.
   - Set `DOCTOR_ROSTER_JSON` to real doctors affiliated with the clinic.
   - Set the PostgreSQL connection string and SSL option required by your provider.
   - Add the Resend API key, verified `EMAIL_FROM` address, and clinic notification email.

4. Start both development servers:

   ```powershell
   npm run dev
   ```

   The frontend is at `http://localhost:5173`; the backend is at `http://localhost:3002`.

The backend can start in development with missing integrations, but affected features will be unavailable. `GET /ready` reports whether the database, calendar configuration, doctor roster, and email configuration are ready. It checks database connectivity, but only checks that calendar and email settings are present—not that those external services will accept a request.

The frontend defaults to `http://localhost:3002`. To use another backend, set `VITE_BACKEND_URL` in `frontend/.env` before building or starting Vite. `frontend/.env.example` shows the optional local setting.

## Clinic and service configuration

### Doctor roster

Set `DOCTOR_ROSTER_JSON` to a JSON array containing real clinic doctors and specialties:

```text
DOCTOR_ROSTER_JSON=[{"name":"<clinic-doctor-name>","specialty":"<specialty>"}]
```

The application uses one shared Google Calendar for all rostered doctors. A doctor name must match a roster entry before availability can be checked or a booking created. An empty roster disables booking; production startup requires at least one valid entry.

### Google Calendar

Enable the Google Calendar API in Google Cloud, create a service account, share the clinic calendar with that account, and configure its email and private key. Set `GOOGLE_CALENDAR_ID_PRIMARY` to the Calendar ID shown in that calendar's integration settings; do not assume the value is `primary`.

### Gemini

Create a key in Google AI Studio. `GEMINI_PRIMARY_MODEL` selects the main model. A fallback is attempted only for retryable failures and only when `GEMINI_FALLBACK_MODEL` names a different supported model. The example uses the same model for both values, so change the fallback if you need a distinct backup. Model availability and request quotas are controlled by Google.

### PostgreSQL

Set `DATABASE_URL` to the provider's PostgreSQL connection string. Set `DATABASE_SSL=true` when required by the provider; the backend verifies the server certificate. The backend creates its tables and indexes on startup. If no database URL is set in development, chat and booking can still reach their other integrations, but database persistence is disabled and readiness is not successful.

### Resend email

Set `RESEND_API_KEY`, `EMAIL_FROM`, and `CLINIC_NOTIFICATION_EMAIL`. Production sending requires a verified sender domain. Emails are attempted after Google Calendar creates the booking; email delivery failure does not undo a successful calendar booking.

## Environment variables

| Variable | Purpose | Default / notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | Google Gemini API key | Required for AI chat |
| `GEMINI_PRIMARY_MODEL` | Primary chat model | `gemini-3.5-flash-lite` |
| `GEMINI_FALLBACK_MODEL` | Retryable-failure fallback | Defaults to the primary model; set a different supported model for fallback |
| `GEMINI_MODEL` | Optional model override for `/chat/stream` | `gemini-1.5-flash` |
| `LLM_TIMEOUT_MS` | Gemini request timeout | 20000 |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Calendar service-account email | Required for calendar operations |
| `GOOGLE_SERVICE_ACCOUNT_KEY_BASE64` | Base64-encoded service-account key | Required for calendar operations |
| `GOOGLE_CALENDAR_ID_PRIMARY` | Shared clinic Calendar ID | Required for calendar operations |
| `DOCTOR_ROSTER_JSON` | JSON array of clinic doctors | Required and non-empty in production |
| `DATABASE_URL` | PostgreSQL connection string | Optional in development; required in production |
| `DATABASE_SSL` | Enable verified PostgreSQL TLS | Set to `true` when required by the provider |
| `RESEND_API_KEY` | Resend API key | Required for email notifications |
| `EMAIL_FROM` | Verified sender name and address | Required for email notifications |
| `CLINIC_NOTIFICATION_EMAIL` | Clinic booking-notification address | Required for email notifications |
| `PORT` | Backend listening port | 3002 |
| `NODE_ENV` | Runtime environment | `development`; production startup validates required settings |
| `FRONTEND_URL` | Comma-separated allowed CORS origins | Local development origins when unset |
| `RATE_LIMIT_PER_MIN` | Request limit per IP per minute | 60; in-memory and per backend process |
| `VITE_BACKEND_URL` | Frontend API base URL | `http://localhost:3002` |

Use `backend/.env.example` as the backend template. Never put secrets in frontend variables: Vite variables are included in the browser build.

## Scripts

Run from the repository root:

| Command | Purpose |
| --- | --- |
| `npm run install:all` | Install backend and frontend dependencies |
| `npm run dev` | Run backend and frontend development servers |
| `npm run test:all` | Run backend and frontend tests |
| `npm run build:all` | Type-check and build both applications |
| `npm run health:check` | Request the backend health endpoint on port 3002 |

For an individual package, run `npm run dev`, `npm test`, or `npm run build` from its `backend` or `frontend` directory. The combined `npm run start:production` command runs the backend and Vite preview for local preview; use a production static host for the frontend deployment instead.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Liveness check |
| `GET` | `/ready` | Database connectivity and booking-configuration readiness |
| `GET` | `/doctors` | Configured clinic doctor roster |
| `POST` | `/chat` | Chat and appointment tools |
| `POST` | `/chat/stream` | Server-sent-event text response; does not execute appointment tools |
| `POST` | `/analytics` | Record an analytics event |
| `GET` | `/metrics` | Aggregate event counts for the last hour |

Chat requests accept `message`, optional `history`, and optional `language` (`en` or `hi`). The frontend currently uses `POST /chat`.

## Deployment

- Deploy the backend from the `backend` directory with `npm run build` and `npm start`. Configure the production environment variables listed above and set `FRONTEND_URL` to the frontend origin(s).
- Build the frontend from the `frontend` directory with `npm run build`; publish the generated `dist` directory as a static site and set `VITE_BACKEND_URL` to the deployed backend URL at build time.
- Configure HTTPS, CORS origins, database TLS, and all provider credentials in the hosting platform's secret manager. See [DEPLOYMENT.md](./DEPLOYMENT.md) for platform-oriented steps.

## Data and privacy limitations

There are no user accounts or authentication routes. Chat messages and appointment details are stored in PostgreSQL when configured, and the browser saves conversation history in `localStorage`. The current API does not provide a user-facing history retrieval endpoint, but this is not a substitute for access controls, retention policies, consent, or a privacy review. Do not deploy with real patient information until the clinic has reviewed its privacy, security, and regulatory requirements.

## Tests

```powershell
npm run test:all
npm run build:all
```

These tests do not make live Gemini, Google Calendar, PostgreSQL, or Resend requests. Verify those integrations separately with approved test credentials and a non-production calendar/database.
