# NirogAI

**Sehat ki baat, AI ke saath.**

An English/Hindi assistant for general health information and clinic appointments.

![Node.js 20](https://img.shields.io/badge/Node.js-20.x-339933?logo=node.js&logoColor=white)
![React 18](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=20232A)
![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Database-4169E1?logo=postgresql&logoColor=white)

NirogAI combines a conversational interface with a clinic-configured doctor roster, Google Calendar scheduling, PostgreSQL records, and EmailJS notifications. The app is designed to help patients take the next step—not to make clinical decisions.

> 🩺 **Medical safety:** NirogAI provides general information only. It cannot diagnose, prescribe, or replace a qualified healthcare professional. It is not an emergency service.

## 🧭 Contents

- [Project purpose and audience](#project-purpose-and-audience)
- [What the application does](#what-the-application-does)
- [Screenshots and visual assets](#screenshots-and-visual-assets)
- [Architecture](#architecture)
- [Technology and dependencies](#technology-and-dependencies)
- [Repository layout](#repository-layout)
- [Run locally](#run-locally)
- [Configure integrations](#configure-integrations)
- [Environment variables](#environment-variables)
- [API reference](#api-reference)
- [Data model](#data-model)
- [Security, privacy, and limitations](#security-privacy-and-limitations)
- [Testing and builds](#testing-and-builds)
- [Deploy](#deploy)
- [Troubleshooting](#troubleshooting)
- [Potential next steps](#potential-next-steps)
- [License note](#license-note)
- [Author](#author)

<a id="project-purpose-and-audience"></a>
## 🎯 Project purpose and audience

The project brings two clinic-facing tasks into one bilingual chat experience:

1. Provide concise, general health information with clear limits on what an AI assistant can safely do.
2. Help a patient find a configured specialist, check appointment availability, book a slot, or reschedule an existing booking.

**Intended users:** patients using a clinic's assistant, clinic staff receiving booking notifications, and developers/operators configuring the service. This repository is a software project, not a medical device or a substitute for clinical triage.

<a id="what-the-application-does"></a>
## 🩺 What the application does

- Supports English and Hindi chat and interface text.
- Loads doctors and specialties from `DOCTOR_ROSTER_JSON`; booking tools validate doctor names against that roster.
- Uses Google Gemini for the regular chat and appointment conversation.
- Checks and books 30-minute slots on a shared Google Calendar, using `Asia/Kolkata` appointment times.
- Persists appointments, notification state, analytics, and best-effort chat records in PostgreSQL.
- Requires both a booking reference and the original booking email to verify a reschedule request.
- Sends separate patient and clinic notifications through EmailJS, with a Google Calendar link and signed `.ics` download.
- Provides responsive layouts, light/dark appearance, doctor cards, quick replies, offline feedback, and health/readiness endpoints.

**Not implemented:** patient accounts, authentication, a patient-facing appointment history page, cancellation, or a clinical emergency workflow.

<a id="screenshots-and-visual-assets"></a>
## 🖼️ Screenshots and visual assets

There are no tracked screenshots or image assets in this repository, so this README does not present mockups as if they were the running application. Useful screenshots to add after capturing the app with configured test data:

- Desktop English chat with the configured doctor roster visible.
- Mobile doctor selection and booking confirmation.
- Hindi conversation and the dark theme.
- A reschedule flow showing reference/email verification without exposing real patient data.

Store approved captures under a documentation asset directory and update this section with real image paths.

<a id="architecture"></a>
## 🏗️ Architecture

```mermaid
flowchart LR
    Browser["React + TypeScript web app"]
    API["Express + TypeScript API"]
    Gemini["Google Gemini"]
    Roster["Configured doctor roster"]
    Calendar["Shared Google Calendar"]
    Postgres[("PostgreSQL")]
    EmailJS["EmailJS"]

    Browser -->|"chat, doctors, health"| API
    API -->|"chat and tool calls"| Gemini
    API -->|"validate doctor"| Roster
    API -->|"availability and event updates"| Calendar
    API -->|"appointments, chat, metrics"| Postgres
    API -->|"emails containing signed ICS link"| EmailJS
    Browser -->|"signed ICS download"| API
```

### 🔄 Booking flow

```mermaid
flowchart TD
    A["Patient chooses appointment help"] --> B["API loads configured doctor roster"]
    B --> C["Patient selects a doctor and date"]
    C --> D["Check shared-calendar availability"]
    D --> E{"Requested slot available?"}
    E -- "No" --> F["Offer available slots or another date"]
    F --> D
    E -- "Yes" --> G["Collect patient name and email"]
    G --> H["Restate details and request explicit confirmation"]
    H --> I{"Patient confirms?"}
    I -- "No" --> J["Do not create a booking"]
    I -- "Yes" --> K["Create calendar event and persist appointment"]
    K --> L{"Persistence succeeded?"}
    L -- "No" --> M["Do not report a confirmed booking; clean up calendar event if possible"]
    L -- "Yes" --> N["Send patient and clinic notifications"]
```

### 🔁 Reschedule flow

```mermaid
flowchart LR
    A["Patient requests a change"] --> B["Collect reference and original booking email"]
    B --> C{"Reference and email match?"}
    C -- "No" --> D["Do not reveal or change appointment"]
    C -- "Yes" --> E["Check requested slot"]
    E --> F["Ask for explicit confirmation"]
    F --> G["Update calendar and database"]
    G --> H["Send updated notifications when configured"]
```

### 🔌 Data flow at a glance

The browser stores its chat display state and preferences in `localStorage`. API requests pass through the Express application. Gemini generates responses and requests appointment tools; the backend performs calendar, database, and email operations. The backend is responsible for booking validation and persistence—an assistant response alone is not proof that an appointment was created.

<a id="technology-and-dependencies"></a>
## 🧰 Technology and dependencies

| Area | Technologies | Role |
| --- | --- | --- |
| Web client | React 18, TypeScript 5, Vite 5, CSS | Single-page chat UI, responsive styling, browser build |
| API | Node.js 20, Express 4, TypeScript 5 | Chat orchestration, HTTP endpoints, validation and integrations |
| LLM | `@google/generative-ai` | Gemini chat, tool calling, model fallback and request budgets |
| Calendar | `googleapis` | Read availability and create/update shared-calendar events |
| Persistence | PostgreSQL, `pg` | Appointments, aliases, notification state, chat records and analytics |
| Email | EmailJS REST API | Separate patient and clinic messages |
| Middleware | Helmet, CORS, compression | HTTP security headers, origin policy and response compression |
| Tests | Node.js test runner through `tsx` | Backend behavior and frontend suggestion/formatting tests |

The project uses direct SQL and PostgreSQL schema initialization in the backend; it does not use an ORM or a separate migration command. The frontend is a single chat application, with no client-side router or additional state-management framework.

### 📦 Direct dependency review

The versions below are the ranges declared in the package manifests, not a claim that every package is at its latest upstream release.

| Package area | Direct packages |
| --- | --- |
| Frontend runtime | `react ^18.3.1`, `react-dom ^18.3.1` |
| Frontend build/test | `vite ^5.4.0`, `@vitejs/plugin-react ^4.3.1`, `typescript ^5.5.4`, `tsx ^4.23.15` |
| Backend runtime | `express ^4.19.2`, `pg ^8.23.1`, `googleapis ^159.0.0`, `@google/generative-ai ^0.24.1`, `helmet ^8.1.0`, `cors ^2.8.5`, `compression ^1.8.1`, `dotenv ^16.4.5` |
| Backend build/test | `typescript ^5.5.4`, `tsx ^4.17.0` |
| Root development | `concurrently ^8.2.2` |

All three npm lockfiles are tracked, so deployments should use `npm ci`. Two worthwhile maintenance improvements are to declare Node 20 in the backend package as well as the frontend, and to move backend `@types/pg` from runtime `dependencies` to `devDependencies` because it provides TypeScript declarations rather than runtime behavior. The repository has no tracked CI or automated dependency-update workflow; add dependency and integration checks before relying on unattended releases.

<a id="repository-layout"></a>
## 📁 Repository Structure

```
NirogAI/
├── backend/
│   ├── src/
│   │   ├── middleware/
│   │   ├── routes/
│   │   ├── services/
│   │   ├── server.ts
│   │   └── types.ts
│   ├── test/
│   ├── email-templates/
│   └── package.json
│
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── App.tsx
│   │   ├── api.ts
│   │   ├── i18n.ts
│   │   └── types.ts
│   ├── test/
│   └── package.json
│
├── .gitignore
├── DEPLOYMENT.md
├── package.json
└── package-lock.json
```

<a id="run-locally"></a>
## 🚀 Run locally

### ✅ Requirements

- Node.js 20.x and npm. The frontend's `.nvmrc` specifies Node 20.
- A PostgreSQL database for appointment persistence.
- Gemini, Google Calendar, and EmailJS credentials for the corresponding live integrations.

### 🛠️ Setup

From PowerShell:

```powershell
git clone [https://github.com/Abhish3k-Yadav/NirogAI.git](https://github.com/Abhish3k-Yadav/NirogAI.git)
Set-Location NirogAI
npm run install:all
if (-not (Test-Path backend\.env)) { New-Item -Path backend\.env -ItemType File }
notepad backend\.env
```

Add the backend settings from the [environment variables](#environment-variables) table to `backend\.env`. This repository currently has no tracked `backend/.env.example`; do not commit your local `.env` file.

To run only the interface locally, the frontend defaults to `http://localhost:3002` for its API. To point it at another backend, create `frontend\.env` with:

```dotenv
VITE_BACKEND_URL=http://localhost:3002
```

`frontend/.env.example` is not present in the repository. `VITE_*` variables are embedded into the browser build; never put credentials or secrets in them.

Start both development servers from the repository root:

```powershell
npm run dev
```

- Web app: `http://localhost:5173`
- API: `http://localhost:3002`
- Liveness: `http://localhost:3002/health`
- Readiness: `http://localhost:3002/ready`

Development can start with missing optional integrations, but affected features will not work. Production startup requires its configured integrations and a non-empty, valid doctor roster. If PostgreSQL is unavailable at startup, the API can still serve non-database features while database initialization retries; `/ready` reports that the service is not ready. Booking and rescheduling require PostgreSQL and fail closed if records cannot be safely persisted.

<a id="configure-integrations"></a>
## 🔧 Configure integrations

### 👩‍⚕️ Doctor roster

Set `DOCTOR_ROSTER_JSON` to a JSON array of real doctors affiliated with the clinic:

```dotenv
DOCTOR_ROSTER_JSON=[{"name":"Dr. Example","specialty":"Cardiology"}]
```

The example is illustrative, not a real roster. Use valid JSON, unique doctor names, and actual specialties. One shared calendar is used for all doctors. Production startup rejects a missing or invalid roster.

### ✨ Gemini

Create a key in [Google AI Studio](https://aistudio.google.com/). Configure `GEMINI_PRIMARY_MODEL` and a distinct retry fallback in `GEMINI_FALLBACK_MODEL`. Defaults are `gemini-3.1-flash-lite` and `gemini-3.5-flash-lite`. The separate `/chat/stream` endpoint can use `GEMINI_MODEL`; it is not the model setting for the regular `/chat` flow. Gemini quotas are provider-controlled; the app also applies per-process request budgets.

Without a Gemini key, the regular chat does not pretend to answer health or appointment requests. The stream endpoint has a minimal development fallback response and does not provide appointment tools.

### 📅 Google Calendar

1. Enable the Google Calendar API in Google Cloud and create a service account.
2. Share the clinic's calendar with the service-account email and grant permission to edit events.
3. Configure the service-account email, base64-encoded private key, and the calendar's actual ID.

Do not assume the shared calendar ID is `primary`. The calendar event is written to the clinic's shared calendar. The current code checks 30-minute slots from 09:00 through 16:30, closing at 17:00 India time. The Google Calendar link and signed ICS file let recipients add the event to their own calendars; the application does not silently edit recipients' personal calendars.

### 🗄️ PostgreSQL

Set `DATABASE_URL` to the provider's PostgreSQL connection string. Set `DATABASE_SSL=true` when the provider requires TLS; the backend verifies the server certificate. The backend initializes tables and indexes on startup and retries initialization every 30 seconds if the database is unavailable.

Booking and rescheduling require a ready database. If saving a booking fails after the calendar event is created, the backend attempts to remove that event and does not report a successful booking. Chat can still respond when database persistence is unavailable, but database chat records should not be treated as a reliable user-visible history feature.

### ✉️ EmailJS

Connect an email service in EmailJS and create two templates using:

- [Patient template](./backend/email-templates/customer.html)
- [Clinic template](./backend/email-templates/admin.html)

Configure each template's **To Email** field as `{{to_email}}`, then set the patient/admin template IDs and clinic notification address. The backend sends separate emails for the patient and clinic. EmailJS private credentials must remain backend-only. Failed or uncertain sends are not automatically retried, because the provider may already have accepted the message.

The ICS link uses `BACKEND_PUBLIC_URL` and `ICS_SIGNING_SECRET`; in production, use the public HTTPS API URL and a unique random signing secret of at least 32 characters. Do not reuse the EmailJS key as the signing secret.

### 🧾 Appointment references and rescheduling

New references are 10 uppercase alphanumeric characters. The first two characters come from the normalized patient name, the next two are doctor initials, and the remaining six are generated from a keyed digest of the name, email, doctor, and appointment start time. The key is newly randomized for each reference, so the reference cannot be recreated from those fields alone. The database enforces uniqueness and retries a collision. Names and email addresses are not embedded in full. A reference is an identifier, not authentication: rescheduling also requires the email address used for the original booking.

Older reference formats are retained as lookup aliases by the database initialization migration so references already sent to patients can continue to be used.

<a id="environment-variables"></a>
## 🔐 Environment variables

Create `backend/.env` locally using the variables below. This repository does not currently include a tracked `.env.example`. Production values belong in the host's secret manager, not in source control.

| Variable | Purpose | Requirement and default |
| --- | --- | --- |
| `NODE_ENV` | Runtime mode | Use `production` when deploying; defaults to `development`. Production validates required provider configuration. |
| `PORT` | Backend listen port | Defaults to `3002`; hosting platforms may set this automatically. |
| `FRONTEND_URL` | Allowed CORS origin(s) | Comma-separated origins; set the deployed frontend URL(s). Local origins are used when unset. |
| `VITE_BACKEND_URL` | Frontend API base URL | Defaults to `http://localhost:3002`; set at frontend build time for deployment. Public value only—never a secret. |
| `DATABASE_URL` | PostgreSQL connection string | Optional for some development features; required for persistent bookings and production startup. |
| `DATABASE_SSL` | PostgreSQL TLS | Set to `true` when required by the database provider; verifies the certificate. |
| `GEMINI_API_KEY` | Gemini API key | Required for real AI chat and in production. |
| `GEMINI_PRIMARY_MODEL` | Regular chat model | Defaults to `gemini-3.1-flash-lite`. |
| `GEMINI_FALLBACK_MODEL` | Retryable-failure model | Defaults to `gemini-3.5-flash-lite`; use a model distinct from the primary. |
| `GEMINI_MODEL` | `/chat/stream` model override | Optional; controls the separate streaming endpoint, not regular `/chat`. |
| `GEMINI_MAX_REQUESTS_PER_MIN` | Per-model Gemini request cap | Defaults to `10` per process per minute. |
| `GEMINI_MAX_REQUESTS_PER_DAY` | Per-model rolling daily cap | Defaults to `400` per process per rolling 24 hours. |
| `LLM_TIMEOUT_MS` | Gemini request timeout | Defaults to `20000` milliseconds. |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Calendar service-account email | Required for calendar operations and production. |
| `GOOGLE_SERVICE_ACCOUNT_KEY_BASE64` | Base64-encoded service-account private key | Required for calendar operations and production; keep secret. |
| `GOOGLE_CALENDAR_ID_PRIMARY` | Shared clinic Calendar ID | Required for calendar operations and production. |
| `DOCTOR_ROSTER_JSON` | JSON array of clinic doctors | Required and non-empty in production. |
| `EMAILJS_SERVICE_ID` | EmailJS service ID | Required for notifications and production. |
| `EMAILJS_PUBLIC_KEY` | EmailJS public key | Backend-side EmailJS configuration. |
| `EMAILJS_PRIVATE_KEY` | EmailJS private access key | Backend secret; never expose through a `VITE_*` variable. |
| `EMAILJS_PATIENT_TEMPLATE_ID` | Patient confirmation template | Use the patient template in `backend/email-templates/customer.html`. |
| `EMAILJS_ADMIN_TEMPLATE_ID` | Clinic notification template | Use the clinic template in `backend/email-templates/admin.html`. |
| `CLINIC_NOTIFICATION_EMAIL` | Clinic notification recipient | Required for clinic notifications and production. |
| `BACKEND_PUBLIC_URL` | Public API base URL | Set to the deployed HTTPS backend URL for calendar downloads and production. |
| `ICS_SIGNING_SECRET` | Signed ICS download secret | Use a unique random value of at least 32 characters; required in production. |
| `RATE_LIMIT_PER_MIN` | Request limit per client IP | Defaults to `60` per minute per backend process. |

<a id="api-reference"></a>
## 📡 API reference

All endpoints are served by the backend origin (default `http://localhost:3002`). There is no user authentication middleware; CORS and rate limits are not authentication.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Liveness response; does not prove that dependencies are ready. |
| `GET` | `/ready` | Readiness status for database initialization/connectivity and configured booking integrations. Configuration checks do not prove Google or EmailJS credentials will succeed on a live request. |
| `GET` | `/doctors` | Returns the configured doctor roster. |
| `POST` | `/chat` | Regular chat with appointment tools. |
| `POST` | `/chat/stream` | Server-Sent Events text response; does not execute appointment tools. |
| `GET` | `/appointments/calendar/:token.ics` | Serves a signed ICS calendar download. |
| `POST` | `/analytics` | Records an analytics event. |
| `GET` | `/metrics` | Returns event counts for the last hour. |

`GET /health` returns `{ "ok": true, "timestamp": "...", "uptime": 0, "version": "1.0.0" }`. `GET /doctors` returns `{ "doctors": [{ "name": "...", "specialty": "..." }] }`. `GET /ready` returns a `ready` flag and dependency configuration/status fields; it responds with HTTP `503` until the database, calendar configuration, roster, and email configuration are ready.

### 💬 Chat request

The regular chat endpoint accepts a JSON request with a message, optional conversation history, and optional language selection:

```json
{
  "message": "I'd like to book an appointment",
  "history": [],
  "language": "en"
}
```

`language` is `en` or `hi`; history messages use `user` and `assistant` roles. A successful response contains assistant messages in a `messages` array. The frontend uses this endpoint. `/chat/stream` returns SSE `data` events containing text deltas and ends the stream with a completion marker instead of the regular JSON response.

`POST /analytics` expects a non-empty `type` and optional `meta`, then returns `{ "ok": true }` when accepted. `GET /metrics` returns `{ "window": "1h", "counts": { "<event-type>": 0 } }`; it reads from PostgreSQL when configured and otherwise uses bounded in-memory counts.

### ⚙️ Operational notes for the API

- Appointment booking only succeeds after server-side validation, calendar operations, and database persistence.
- Rescheduling verifies the reference and original email before changing a booking.
- Chat and analytics endpoints are not protected by user accounts. Do not expose private patient data in public analytics metadata.
- `/health` is a liveness check; use `/ready` when checking whether booking dependencies are configured and the database is initialized.
- Rate limiting and Gemini budgets are in-memory and apply to one backend process. They are not shared across replicas.

<a id="data-model"></a>
## 🗃️ Data model

The schema is initialized by backend SQL in `backend/src/services/database.ts`. It includes:

| Table | Purpose |
| --- | --- |
| `chat_sessions` | Optional grouping for persisted chat messages. |
| `chat_messages` | Persisted user/assistant conversation records. |
| `appointments` | Patient/doctor/slot details, calendar event identifier, status, and current reference. |
| `appointment_reference_aliases` | Older references kept usable after reference-format changes. |
| `appointment_notifications` | Per-recipient notification delivery state and error details. |
| `analytics_events` | Event type, JSON metadata, and timestamp. |

```mermaid
erDiagram
    CHAT_SESSIONS ||--o{ CHAT_MESSAGES : contains
    APPOINTMENTS ||--o{ APPOINTMENT_REFERENCE_ALIASES : accepts
    APPOINTMENTS ||--o{ APPOINTMENT_NOTIFICATIONS : sends

    CHAT_SESSIONS {
        string id PK
        datetime created_at
    }
    CHAT_MESSAGES {
        bigint id PK
        string session_id FK
        string role
        text content
        datetime created_at
    }
    APPOINTMENTS {
        string id PK
        string reference_id UK
        string patient_name
        string patient_email
        string doctor_name
        datetime starts_at
        datetime ends_at
        string status
    }
    APPOINTMENT_REFERENCE_ALIASES {
        string reference_id PK
        string appointment_id FK
    }
    APPOINTMENT_NOTIFICATIONS {
        string appointment_id FK
        string recipient_type
        string status
        datetime updated_at
    }
    ANALYTICS_EVENTS {
        bigint id PK
        string event_type
        json metadata
        datetime created_at
    }
```

The current frontend keeps its conversation in browser storage and does not provide a patient history retrieval endpoint. Do not rely on the database chat tables as an account-based history feature.

<a id="security-privacy-and-limitations"></a>
## 🛡️ Security, privacy, and limitations

- **No authentication:** users are not signed in, and API routes do not implement patient identity or access controls. CORS is a browser-origin policy, not an authorization system.
- **Patient information:** names, email addresses, doctor, and appointment times are persisted for booking operations and passed to EmailJS for notifications. Chat content may also be persisted when database configuration is available.
- **Browser storage:** the frontend stores chat history and preferences in `localStorage`; anyone with access to that browser profile may be able to view them.
- **Third-party processing:** Gemini, Google Calendar, PostgreSQL hosting, and EmailJS process data according to their respective service configurations and policies.
- **Operational safeguards:** production configuration validation, doctor roster validation, parameterized database queries, signed ICS downloads, Helmet headers, CORS configuration, and per-process rate limits are implemented. They do not replace a security or privacy review.
- **Scaling limits:** IP request limits and Gemini budgets are in-memory per process; replicas do not coordinate them. Email send throttling uses a PostgreSQL advisory lock.
- **Clinical boundaries:** AI-generated content can be inaccurate. The assistant is not a clinician and cannot assess emergencies.

Before using real patient data, the clinic must assess applicable privacy and healthcare requirements, obtain appropriate consent, configure access controls and retention, review provider contracts, and test with approved non-production data. Never commit `.env` files or provider credentials.

<a id="testing-and-builds"></a>
## 🧪 Testing and builds

Run from the repository root:

```powershell
npm run test:all
npm run build:all
```

The backend tests cover scheduling, chat flow, database retry behavior, doctor roster validation, email construction, Gemini budgets/fallbacks, and rate limiting. The frontend tests cover bilingual labels, doctor roster presentation, and contextual suggestions. These tests do not make live Gemini, Google Calendar, PostgreSQL, or EmailJS requests.

**Verified during this README update:** `npm run test:all` passed (34 backend and 9 frontend tests); `npm run build:all` completed successfully for both packages.

<a id="deploy"></a>
## ☁️ Deploy

The intended production shape is a Node.js backend service plus a separately hosted static frontend and managed PostgreSQL:

1. Deploy the backend from `backend/` with `npm ci && npm run build` and `npm start`.
2. Set production secrets in the host's secret manager. Configure the real doctor roster, provider keys, PostgreSQL URL/TLS, `FRONTEND_URL`, `BACKEND_PUBLIC_URL`, and a unique ICS signing secret.
3. Share the clinic calendar with the service account and configure the actual shared calendar ID.
4. Build the frontend from `frontend/` with `npm ci && npm run build`, publish `dist`, and set `VITE_BACKEND_URL` at build time.
5. Verify `/health`, `/ready`, doctor loading, chat, and a complete test booking with a non-production calendar/database and test email recipients.

See [`DEPLOYMENT.md`](./DEPLOYMENT.md) for provider setup, EmailJS template configuration, deployment verification, and operational notes. The root `npm run start:production` command runs the backend with Vite preview for local preview; it is not a replacement for a production static frontend host. No provider-specific deployment manifest or CI workflow is included in the repository.

<a id="troubleshooting"></a>
## 🩹 Troubleshooting

| Symptom | Checks |
| --- | --- |
| Backend starts but appointments are unavailable | Check `/ready`, `DATABASE_URL`, database network access/TLS, Google service-account access, calendar ID, and a valid non-empty `DOCTOR_ROSTER_JSON`. |
| `value too long` or reference constraint errors | Confirm the deployed schema migrations have completed and the database is running the current backend code; do not manually weaken the reference constraint. |
| Frontend cannot call the API | Check `VITE_BACKEND_URL` at build time, `FRONTEND_URL` on the backend, HTTPS/mixed-content settings, and browser network errors. |
| Gemini chat fails or is rate-limited | Check `GEMINI_API_KEY`, configured model names, provider quotas, and the per-process Gemini request budgets. |
| Calendar availability or booking fails | Verify the Calendar API is enabled, the service account can edit the shared calendar, and `GOOGLE_CALENDAR_ID_PRIMARY` is the actual calendar ID. |
| EmailJS returns an error | Verify service/public/private keys and both template IDs belong to the same account, the connected email service is active, and template **To Email** is `{{to_email}}`. Failed/uncertain sends are not automatically retried. |
| Chat works but history is not persisted | Check database readiness and backend logs. Browser chat storage is separate from optional database chat persistence. |

Do not paste secrets, private patient data, or full production logs into public issues.

<a id="potential-next-steps"></a>
## 🔭 Potential next steps

These are suggestions, not implemented features or committed roadmap items:

- Add authenticated patient access and a protected appointment/history workflow.
- Persist a stable browser conversation identifier if database chat-session grouping is required.
- Add cancellation and clinic-side appointment administration.
- Add deployment-specific health monitoring, distributed rate limiting, and CI integration tests using isolated services.
- Define formal data retention, deletion, consent, and incident-response processes before a real clinic launch.

<a id="license-note"></a>
## 📄 License note

The root `package.json` declares `MIT`, but there is no tracked `LICENSE` file. Add and verify the intended license text before distributing the project under a formal license.

<a id="author"></a>
## ✨ Author

<div align="center">

<svg width="560" height="175" viewBox="0 0 560 175" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0f172a">
        <animate attributeName="stop-color" values="#0f172a;#1e1b4b;#0f172a" dur="7s" repeatCount="indefinite" />
      </stop>
      <stop offset="50%" stop-color="#1e293b">
        <animate attributeName="stop-color" values="#1e293b;#312e81;#1e293b" dur="7s" repeatCount="indefinite" />
      </stop>
      <stop offset="100%" stop-color="#0f172a">
        <animate attributeName="stop-color" values="#0f172a;#0f766e;#0f172a" dur="7s" repeatCount="indefinite" />
      </stop>
    </linearGradient>
    <linearGradient id="accentLine" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#38bdf8" />
      <stop offset="50%" stop-color="#a855f7" />
      <stop offset="100%" stop-color="#2dd4bf" />
    </linearGradient>
  </defs>

  <!-- Animated outer glow ring -->
  <rect x="6" y="6" width="548" height="163" rx="18" fill="url(#bgGrad)" stroke="url(#accentLine)" stroke-width="2">
    <animate attributeName="stroke-opacity" values="0.55;1;0.55" dur="3.5s" repeatCount="indefinite" />
  </rect>

  <!-- Floating particles -->
  <circle cx="52" cy="36" r="3" fill="#38bdf8">
    <animate attributeName="cy" values="36;26;36" dur="3s" repeatCount="indefinite" />
    <animate attributeName="opacity" values="0.3;0.9;0.3" dur="3s" repeatCount="indefinite" />
  </circle>
  <circle cx="508" cy="42" r="3.5" fill="#c084fc">
    <animate attributeName="cy" values="42;54;42" dur="4s" repeatCount="indefinite" />
    <animate attributeName="opacity" values="0.35;0.95;0.35" dur="4s" repeatCount="indefinite" />
  </circle>
  <circle cx="485" cy="138" r="2.5" fill="#2dd4bf">
    <animate attributeName="cy" values="138;126;138" dur="3.6s" repeatCount="indefinite" />
  </circle>

  <!-- Orbiting emblem -->
  <g transform="translate(88, 88)">
    <circle r="34" fill="none" stroke="#38bdf8" stroke-width="1.5" stroke-dasharray="6 5" opacity="0.7">
      <animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="12s" repeatCount="indefinite" />
    </circle>
    <circle r="26" fill="#1e1b4b" stroke="#a855f7" stroke-width="2" />
    <text x="0" y="7" text-anchor="middle" fill="#f8fafc" font-family="Segoe UI, Arial, sans-serif" font-size="20" font-weight="700">AY</text>
    <circle cx="24" cy="-22" r="4" fill="#2dd4bf">
      <animate attributeName="r" values="3;5;3" dur="2s" repeatCount="indefinite" />
    </circle>
  </g>

  <!-- Name, Email & GitHub -->
  <text x="148" y="64" fill="#f8fafc" font-family="Segoe UI, Arial, sans-serif" font-size="24" font-weight="700" letter-spacing="0.4">
    Abhishek Yadav
    <animate attributeName="opacity" values="0.9;1;0.9" dur="3s" repeatCount="indefinite" />
  </text>

  <line x1="148" y1="77" x2="512" y2="77" stroke="url(#accentLine)" stroke-width="1.5" opacity="0.65" />

  <text x="148" y="104" fill="#bae6fd" font-family="Segoe UI, Arial, sans-serif" font-size="14">
    ✉️ abhish3kkyadav@gmail.com
  </text>

  <text x="148" y="131" fill="#ddd6fe" font-family="Segoe UI, Arial, sans-serif" font-size="14">
    ⚡ github.com/Abhish3k-Yadav
  </text>
</svg>

<br/>

[![Email](https://img.shields.io/badge/Email-abhish3kkyadav%40gmail.com-EA4335?style=for-the-badge&logo=gmail&logoColor=white)](mailto:abhish3kkyadav@gmail.com)
[![GitHub](https://img.shields.io/badge/GitHub-Abhish3k--Yadav-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Abhish3k-Yadav)

</div>