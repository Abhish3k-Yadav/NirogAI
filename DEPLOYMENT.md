# NirogAI Deployment Guide

*Sehat ki baat, AI ke saath.*

## Before deployment

Use Node.js 20.x. Create the required provider accounts and credentials:

- Google Gemini API key.
- Google service account with access to the clinic's shared Calendar.
- PostgreSQL database.
- Resend account with a verified sender domain.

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
GEMINI_PRIMARY_MODEL=gemini-3.5-flash-lite
GEMINI_FALLBACK_MODEL=<a different supported Gemini model>
GOOGLE_SERVICE_ACCOUNT_EMAIL=<service-account-email>
GOOGLE_SERVICE_ACCOUNT_KEY_BASE64=<base64-encoded-private-key>
GOOGLE_CALENDAR_ID_PRIMARY=<shared-calendar-id>
DOCTOR_ROSTER_JSON=[{"name":"<clinic-doctor-name>","specialty":"<specialty>"}]
DATABASE_URL=<postgresql-connection-string>
DATABASE_SSL=true
RESEND_API_KEY=<secret>
EMAIL_FROM="NirogAI <appointments@your-verified-domain.example>"
CLINIC_NOTIFICATION_EMAIL=<clinic-inbox>
RATE_LIMIT_PER_MIN=60
```

The backend listens on `PORT` when the platform provides it, or port `3002` otherwise. `FRONTEND_URL` may contain a comma-separated list of allowed origins. `DATABASE_SSL=true` enables certificate verification; use the setting supported by your database provider.

The calendar ID must be the actual ID of the calendar shared with the service account; do not assume it is `primary`. The fallback Gemini model is only used for retryable failures and must differ from the primary model to provide a fallback.

The optional `GEMINI_MODEL` variable controls the separate `/chat/stream` text endpoint; it does not control the standard `/chat` endpoint.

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
- Request `/ready` to check PostgreSQL connectivity and required booking configuration. Calendar and email checks verify configuration presence, not successful external API authentication.
- Open the frontend and verify that the browser can load `/doctors` and send a chat request.
- Use only approved test credentials and a non-production calendar/database when testing bookings or email delivery.

## Operational notes

- The in-memory rate limiter is per backend process; it is not shared across multiple replicas.
- Chat history is saved in browser `localStorage`; chat messages and appointment details are stored in PostgreSQL when configured.
- The project has no user authentication or user-facing history retrieval endpoint. Review access controls, privacy/retention requirements, and applicable healthcare regulations before handling real patient information.
- Do not commit `.env` files. Use the hosting provider's secret manager and rotate credentials if they may have been exposed.
