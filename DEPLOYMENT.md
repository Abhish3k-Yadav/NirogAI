# NirogAI Deployment Guide

*Sehat ki baat, AI ke saath.*

## Before deployment

Use Node.js 20.x. Create the required provider accounts and credentials:

- Google Gemini API key.
- Google service account with access to the clinic's shared Calendar.
- PostgreSQL database.
- EmailJS account with a connected email service and separate patient/admin templates.

Configure actual clinic doctors in `DOCTOR_ROSTER_JSON`; do not deploy with placeholder doctors. Production startup exits if required environment settings are missing or the roster is empty.

## Backend service

Deploy from the `backend` directory:

```text
Build command: npm ci && npm run build
Start command: npm start
```

Set these environment variables in the hosting platform's secret manager:

```text
NODE_ENV=production
FRONTEND_URL=https://your-frontend-domain.example
GEMINI_API_KEY=<secret>
GEMINI_PRIMARY_MODEL=gemini-3.1-flash-lite
GEMINI_FALLBACK_MODEL=gemini-3.5-flash-lite
GEMINI_MAX_REQUESTS_PER_MIN=10
GEMINI_MAX_REQUESTS_PER_DAY=400
GOOGLE_SERVICE_ACCOUNT_EMAIL=<service-account-email>
GOOGLE_SERVICE_ACCOUNT_KEY_BASE64=<base64-encoded-private-key>
GOOGLE_CALENDAR_ID_PRIMARY=<shared-calendar-id>
DOCTOR_ROSTER_JSON=[{"name":"<clinic-doctor-name>","specialty":"<specialty>"}]
DATABASE_URL=<postgresql-connection-string>
DATABASE_SSL=true
EMAILJS_SERVICE_ID=<emailjs-service-id>
EMAILJS_PUBLIC_KEY=<emailjs-public-key>
EMAILJS_PRIVATE_KEY=<secret>
EMAILJS_PATIENT_TEMPLATE_ID=<customer-template-id>
EMAILJS_ADMIN_TEMPLATE_ID=<admin-template-id>
CLINIC_NOTIFICATION_EMAIL=<clinic-inbox>
BACKEND_PUBLIC_URL=https://your-backend-domain.example
ICS_SIGNING_SECRET=<random-secret-at-least-32-characters>
RATE_LIMIT_PER_MIN=60
```

The backend listens on `PORT` when the platform provides it, or port `3002` otherwise. `FRONTEND_URL` may contain a comma-separated list of allowed origins. `DATABASE_SSL=true` enables certificate verification; use the setting supported by your database provider.

The calendar ID must be the actual ID of the calendar shared with the service account; do not assume it is `primary`. Grant the service account permission to edit that calendar. The Google Calendar API creates events on the shared clinic calendar; patients and administrators use the same Google Calendar link or signed ICS download in their emails to add the event to personal calendars. These links do not automatically modify recipients' calendars. The fallback Gemini model is only used for retryable failures and must differ from the primary model to provide a fallback.

Create two EmailJS templates by copying `backend/email-templates/customer.html` and `backend/email-templates/admin.html` into the EmailJS template editor. Configure each template's **To Email** as `{{to_email}}`, then set the resulting template IDs above. The EmailJS private key belongs only in the backend secret manager. Set `BACKEND_PUBLIC_URL` to the public HTTPS backend URL; it is used for calendar downloads. Generate a unique random signing secret and do not reuse an EmailJS key for `ICS_SIGNING_SECRET`.

If EmailJS returns HTTP 403, inspect the backend log for the provider's response detail. Verify the public/private keys, service ID, and template IDs are from the same EmailJS account, and that its connected email service is active. After correcting the settings, use a new test booking: failed or uncertain sends are not automatically retried.

The optional `GEMINI_MODEL` variable controls the separate `/chat/stream` text endpoint; it does not control the standard `/chat` endpoint.

The default Gemini models are `gemini-3.1-flash-lite` and `gemini-3.5-flash-lite`. If the configured fallback matches the primary, the backend selects the other default model as a fallback. Gemini free-tier usage has rate limits and is not unlimited; check the active limits for your project in [Google AI Studio](https://aistudio.google.com/rate-limit).

The backend also applies in-memory request budgets per model: 10 requests per minute and 400 per rolling 24 hours by default. These limits are configurable with `GEMINI_MAX_REQUESTS_PER_MIN` and `GEMINI_MAX_REQUESTS_PER_DAY`. They apply to one backend process only; they do not coordinate multiple replicas or other applications using the same Google project.

## Frontend static site

Deploy from the `frontend` directory:

```text
Build command: npm ci && npm run build
Publish directory: dist
```

Set `VITE_BACKEND_URL` to the public backend URL in the frontend build environment, for example:

```text
VITE_BACKEND_URL=https://your-backend-domain.example
```

Vite embeds `VITE_*` values into the generated browser assets. Never place API keys or other secrets in frontend environment variables.

## Verify the deployment

- Open `https://your-backend-domain.example/health`; a healthy server returns `{ "ok": true, ... }`.
- Request `/ready` to check PostgreSQL connectivity, completed schema initialization, and required booking configuration. A database outage does not stop the backend from starting; schema initialization retries every 30 seconds. Calendar and email checks verify configuration presence, not successful external API authentication.
- Open the frontend and verify that the browser can load `/doctors` and send a chat request.
- Use only approved test credentials, a non-production calendar/database, and test recipients when testing bookings or email delivery. Verify that both EmailJS templates contain the calendar and ICS links.

## Operational notes

- The in-memory rate limiter is per backend process; it is not shared across multiple replicas.
- Chat history is saved in browser `localStorage`; chat messages are stored in PostgreSQL when configured. PostgreSQL must be reachable and initialized for appointment booking or rescheduling.
- The project has no user authentication or user-facing history retrieval endpoint. Review access controls, privacy/retention requirements, and applicable healthcare regulations before handling real patient information.
- Appointment name, email, doctor, date, and time are sent to the configured EmailJS service to deliver the requested emails. Review its account/provider privacy and sending limits before using real patient data.
- Do not commit `.env` files. Use the hosting provider's secret manager and rotate credentials if they may have been exposed.
