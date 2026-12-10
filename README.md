# NirogAI – AI-Powered Healthcare Assistant

**निरोग AI**
*Sehat ki baat, AI ke saath.*

NirogAI is a bilingual English/Hindi chat assistant for general health information and clinic appointment booking. It uses Google Gemini for conversations, validates doctors against the clinic's configured roster, checks and books slots in the clinic's shared Google Calendar using India Standard Time, persists bookings in PostgreSQL, and sends separate customer and clinic notifications through EmailJS.

NirogAI is not a medical provider. It must not be used to diagnose conditions or replace advice from a qualified clinician.

## Features

- English and Hindi interface and conversations.
- Clinic doctor directory backed by `DOCTOR_ROSTER_JSON`; the assistant cannot book against an unconfigured doctor.
- Google Calendar availability checks and 30-minute appointment bookings in `Asia/Kolkata`.
- Separate patient confirmation and clinic notification emails with Google Calendar links and signed ICS downloads.
- PostgreSQL persistence for appointments and notification delivery status; chat persistence is optional in development.
- Health/readiness endpoints, request rate limiting, responsive UI, dark theme, and offline/error messaging.

## Technology

- Frontend: React 18, TypeScript, Vite
- Backend: Node.js 20, Express, TypeScript
- AI: Google Gemini (`@google/generative-ai`)
- Scheduling: Google Calendar API (`googleapis`)
- Database: PostgreSQL (`pg`)
- Email: EmailJS REST API (server-side)

## Requirements

- Node.js 20.x and npm
- Google Gemini API key
- Google service account with access to the clinic's shared calendar
- PostgreSQL database for persistent bookings
- EmailJS account with a connected email service and two templates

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
   - Add the EmailJS service, public/private keys, two template IDs, clinic inbox, public backend URL, and an ICS signing secret.

4. Start both development servers:

   ```powershell
   npm run dev
   ```

   The frontend is at `http://localhost:5173`; the backend is at `http://localhost:3002`.

The backend can start in development with missing integrations, but affected features will be unavailable. A PostgreSQL outage does not prevent backend startup: `/health` remains available, `/ready` reports the database state, and schema initialization retries every 30 seconds. Booking fails closed until PostgreSQL is available. `GET /ready` also checks required calendar/email settings, but does not verify that Google Calendar or EmailJS will accept a live request.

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

The service account needs permission to edit the shared clinic calendar. This integration checks availability and creates an event on that shared clinic calendar only. It does not insert events into the patient's or administrator's personal calendar. The emails provide the same Google Calendar event link and a downloadable ICS file for each recipient to add to their own calendar.

### Gemini

Create a key in Google AI Studio. `GEMINI_PRIMARY_MODEL` selects the main model. A fallback is attempted only for retryable failures; if the configured fallback matches the primary, the backend selects the other default model. Defaults are `gemini-3.1-flash-lite` and `gemini-3.5-flash-lite`. Gemini free-tier usage is rate-limited, not unlimited; check your active project limits in [Google AI Studio](https://aistudio.google.com/rate-limit). The backend adds per-model in-memory caps of 10 requests per minute and 400 per rolling 24 hours by default. These caps apply to one backend process only.

### PostgreSQL

Set `DATABASE_URL` to the provider's PostgreSQL connection string. Set `DATABASE_SSL=true` when required by the provider; the backend verifies the server certificate. The backend creates its tables and indexes on startup and retries initialization every 30 seconds if PostgreSQL is unavailable. Chat history persistence is opportunistic and runs outside the response path; the browser also keeps the conversation in `localStorage`. A temporary database disconnect therefore does not block chat, while `/ready` reports the database state and chat-history saves retry on a later turn after a cooldown. Booking and rescheduling require PostgreSQL and fail closed if appointment records cannot be safely persisted. If booking persistence fails after the shared-calendar event is created, the backend tries to remove that event.

Patients can reschedule in chat by providing **both** the booking reference and the email used for that booking. The assistant verifies the pair, checks the requested slot, asks for explicit confirmation, then updates the shared calendar and database. A reschedule confirmation email is sent when EmailJS is available; if email delivery fails, the chat reports that separately and displays the new appointment time.

Booking references are exactly 10 uppercase letters and digits, with no separators. The first two are the patient's initials, the next two are the doctor's initials, and the final six are a salted tag derived from the patient's name and email, doctor, and exact appointment date/time. For example, `ABSS3K7DM2` is the format (the tag varies for every booking). The full patient name and email are not embedded; rescheduling still verifies the full booking email. The database enforces uniqueness and retries collisions. Older references remain lookup aliases after startup migration, so previous confirmation emails remain usable.

### EmailJS and calendar links

Connect an email service in EmailJS (for example, your own Gmail account), then create two templates using [customer.html](./backend/email-templates/customer.html) and [admin.html](./backend/email-templates/admin.html). Set each template's **To Email** field to `{{to_email}}`, set subjects such as `Your appointment with {{doctor_name}} is confirmed` and `NirogAI: New appointment booked with {{doctor_name}}`, and configure separate customer/admin template IDs. The backend sends the customer and admin messages separately, at least 1.1 seconds apart using a PostgreSQL advisory lock shared across app replicas. Check your EmailJS account/provider sending limits; two messages are sent for each successful booking.

Set `EMAILJS_SERVICE_ID`, `EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY`, `EMAILJS_PATIENT_TEMPLATE_ID`, `EMAILJS_ADMIN_TEMPLATE_ID`, and `CLINIC_NOTIFICATION_EMAIL`. Keep the private key only in the backend environment; do not use a `VITE_` variable. Set `BACKEND_PUBLIC_URL` to the deployed HTTPS backend URL so ICS download links work outside your computer. Generate a long random `ICS_SIGNING_SECRET` (at least 32 characters) and keep it private. For local development, `http://localhost:3002` is allowed as the backend URL.

If EmailJS returns HTTP 403, check the exact provider response in the backend logs. Confirm the public/private keys, service ID, and both template IDs all belong to the same EmailJS account, and that the connected email service is active. Failed or uncertain sends are not automatically retried; test the corrected settings with a new booking.

The shared clinic calendar event is created during booking. The Google Calendar link and signed `.ics` download in both emails let each recipient add the same event to their own calendar; they do not silently modify personal calendars. ICS imports include a 10-minute reminder. Google Calendar links use the recipient's reminder preferences. Email delivery failures do not undo a booking already persisted to the database and clinic calendar. A per-recipient database record prevents automatic duplicate sends; a failed/uncertain send is not automatically retried because the provider may already have accepted it.

## Environment variables

| Variable | Purpose | Default / notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | Google Gemini API key | Required for AI chat |
| `GEMINI_PRIMARY_MODEL` | Primary chat model | `gemini-3.1-flash-lite` |
| `GEMINI_FALLBACK_MODEL` | Retryable-failure fallback | `gemini-3.5-flash-lite`; duplicate primary settings are replaced with the other default |
| `GEMINI_MODEL` | Optional primary override for `/chat/stream` | Defaults to `GEMINI_PRIMARY_MODEL` |
| `GEMINI_MAX_REQUESTS_PER_MIN` | Backend request cap per model | 10 per process |
| `GEMINI_MAX_REQUESTS_PER_DAY` | Backend rolling 24-hour cap per model | 400 per process |
| `LLM_TIMEOUT_MS` | Gemini request timeout | 20000 |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Calendar service-account email | Required for calendar operations |
| `GOOGLE_SERVICE_ACCOUNT_KEY_BASE64` | Base64-encoded service-account key | Required for calendar operations |
| `GOOGLE_CALENDAR_ID_PRIMARY` | Shared clinic Calendar ID | Required for calendar operations |
| `DOCTOR_ROSTER_JSON` | JSON array of clinic doctors | Required and non-empty in production |
| `DATABASE_URL` | PostgreSQL connection string | Optional in development; required in production |
| `DATABASE_SSL` | Enable verified PostgreSQL TLS | Set to `true` when required by the provider |
| `EMAILJS_SERVICE_ID` | EmailJS connected service ID | Required for email notifications |
| `EMAILJS_PUBLIC_KEY` | EmailJS account public key | Backend-side REST parameter |
| `EMAILJS_PRIVATE_KEY` | EmailJS private access key | Backend secret; never expose to Vite |
| `EMAILJS_PATIENT_TEMPLATE_ID` | Customer confirmation template ID | Use `backend/email-templates/customer.html` |
| `EMAILJS_ADMIN_TEMPLATE_ID` | Clinic notification template ID | Use `backend/email-templates/admin.html` |
| `CLINIC_NOTIFICATION_EMAIL` | Clinic booking-notification address | Required for admin email |
| `BACKEND_PUBLIC_URL` | Public backend base URL | HTTPS in production; used for ICS links |
| `ICS_SIGNING_SECRET` | HMAC secret for ICS download links | At least 32 characters; keep private |
| `PORT` | Backend listening port | 3002 |
| `NODE_ENV` | Runtime environment | `development`; production startup validates required settings |
| `FRONTEND_URL` | Comma-separated allowed CORS origins | Local development origins when unset |
| `RATE_LIMIT_PER_MIN` | Chat request limit per IP per minute | 60; in-memory and per backend process |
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
| `GET` | `/appointments/calendar/:token.ics` | Signed, private ICS calendar download |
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

These tests do not make live Gemini, Google Calendar, PostgreSQL, or EmailJS requests. Verify those integrations separately with approved test credentials and a non-production calendar/database.
