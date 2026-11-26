# Barangay E-Service and Request Management System

**Course compliance update (24 November 2026):** The newly supplied final-project brief requires NestJS, TypeORM and MySQL. This implementation uses Fastify and SQLite and is not yet compliant with that stack or every original lab contract. See the [full requirements audit](docs/requirements-audit.md) and [Postman testing instructions](docs/postman/README.md).

A local web portal and backend for resident accounts, document requests, staff processing, private attachments, notifications, resident records, and administrative reports. The frontend is served at `/` by the same server as the API, so no separate frontend server is needed.

Built with Node.js 24, TypeScript, Fastify, Zod, and persistent SQLite. SQLite was selected as a practical default for a local or single-instance system; the original project material did not establish a required database engine. See [requirements and implementation decisions](docs/requirements.md).

## Try the local demo

Use PowerShell in this project directory. Install Node.js **24.13 or later within the 24.x release line** if needed.

```powershell
node --version
npm ci
npm run demo
```

Open [http://127.0.0.1:3001](http://127.0.0.1:3001) in your browser. All three demo accounts use the password **`BarangayDemo2026!`**:

| Role | Demo email |
| --- | --- |
| Resident | `resident@example.test` |
| Staff | `staff@example.test` |
| Administrator | `admin@example.test` |

The demo includes three sample requests at different stages. It runs only on your computer and uses a disposable in-memory database: changes disappear when you stop it with `Ctrl+C`. It never opens or changes your real database, and email/SMS are disabled. These sample accounts exist only in demo mode.

## Run with real records

If this project already has its `.env`, database, and accounts configured, start the regular system with:

```powershell
npm run build
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) and sign in with an existing account. This mode uses the configured persistent database; records remain after restarting. The demo accounts and password do not apply here.

### First-time setup

After installing dependencies with `npm ci`, initialize the local configuration and database:

```powershell
npm run setup
npm run db:migrate
```

`npm run setup` creates `.env` with a random signing secret and preserves an existing configuration. Database migrations preserve existing records.

Create the first administrator. No administrator or default password is seeded. The password prompt hides input; temporary environment variables are removed after setup:

```powershell
$env:ADMIN_EMAIL = Read-Host 'Administrator email'
$env:ADMIN_FULL_NAME = Read-Host 'Administrator full name'
$adminPassword = Read-Host 'Administrator password (12 to 128 characters)' -AsSecureString
try {
    $env:ADMIN_PASSWORD = [System.Net.NetworkCredential]::new('', $adminPassword).Password
    npm run setup:admin
} finally {
    Remove-Item Env:ADMIN_EMAIL, Env:ADMIN_FULL_NAME, Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
    $adminPassword.Dispose()
}
```

The setup command refuses to create another administrator while an active administrator exists. After starting the system, sign in as that administrator and use **Administration** to create staff or additional administrators. Residents can create their own accounts from the sign-up page. If you configured `ADMIN_*` values in `.env` instead, remove them immediately after setup.

Start the regular system using `npm run build` and `npm start` as shown above. The portal and API share `http://127.0.0.1:3000` by default. Check server health from another terminal:

```powershell
Invoke-RestMethod http://127.0.0.1:3000/health
```

For development with automatic restarts, use `npm run dev` instead of `npm start`. Node may print a warning about its built-in SQLite module; the database still operates normally.

`npm test` runs the API, permissions, workflow, upload, persistence, and API-contract tests in process. `npm run test:http` separately checks a real localhost HTTP listener and requires permission to connect to `127.0.0.1` in your environment.

## Using the portal

- **Residents** can sign up, view their dashboard, submit and track requests, upload or download permitted attachments, leave comments, and update their profile.
- **Staff** can use the request queue and details to process assigned requests, review attachments, add public comments or internal notes, verify residents in the directory, and view reports.
- **Administrators** also manage request assignments, and use Administration to manage user accounts and the document catalog.

All signed-in users can change their password, read notifications, and manage email/SMS preferences and contact verification. Request details show the status history; updates use the current request version and ask users to review fresh information when another staff member has changed it. Dates in the portal display in Asia/Manila time.

## Configuration

| Variable | Default / meaning |
| --- | --- |
| `NODE_ENV` | `development`; also accepts `test` or `production` |
| `HOST` | `127.0.0.1` |
| `PORT` | `3000` |
| `DATABASE_PATH` | `./data/barangay.sqlite`; relative to the working directory |
| `JWT_SECRET` | Required random secret, at least 48 characters |
| `JWT_TTL_SECONDS` | `3600`; allowed range 60–86400 |
| `CORS_ORIGINS` | Comma-separated exact origins for a separately hosted frontend; the included portal uses the API's own origin |
| `EMAIL_ENABLED` / `SMS_ENABLED` | Both `false`; enable only after configuring the corresponding provider |
| `RESEND_API_KEY` / `EMAIL_FROM` | Resend API key and plain sender email, required when email is enabled |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_FROM` | Twilio account credentials and E.164 sender number, required when SMS is enabled |
| `DELIVERY_POLL_INTERVAL_MS` | `5000`; worker polling interval, allowed range 1000–60000 ms |
| `DELIVERY_MAX_ATTEMPTS` | `5`; maximum attempts per outgoing message, allowed range 1–10 |

Keep `.env`, database files, and backups private. They are excluded from version control. Changing the signing secret invalidates existing JWTs. Production CORS origins must use HTTPS; the app itself serves HTTP and does not provision TLS or hosting.

## API use

OpenAPI is available at `GET /openapi.json`. Run `npm run docs:export` to regenerate [docs/openapi.json](docs/openapi.json) without touching the real database. [docs/api-examples.http](docs/api-examples.http) contains a sequential register → login → submit → upload → process → release example for an HTTP client such as VS Code REST Client. [Response examples](docs/response-examples.md) describe the returned data for frontend integration.

All application endpoints use `/api/v1`. Protected requests need:

```http
Authorization: Bearer <accessToken returned by login>
Content-Type: application/json
```

Login returns `data.accessToken`, `data.expiresIn`, and `data.user`. Expired tokens require another login; there is no refresh-token endpoint. Logout revokes the current session. Password changes revoke every session for that account. Passwords must contain 12–128 characters and cannot be entirely whitespace.

Single-record responses use `{ "data": ... }`. Paginated collections use `{ "data": [...], "pagination": { "total", "page", "limit", "totalPages" } }`. Page numbers start at 1; the default limit is 20 and maximum is 100. Errors use `{ "error": { "code", "message", ... } }` with an appropriate HTTP status.

| Area | Endpoints and access |
| --- | --- |
| Authentication | Public `POST /auth/register`, `POST /auth/login`; authenticated `GET /auth/me`, `POST /auth/logout`, `POST /auth/change-password` |
| Resident profile | Resident `GET/PATCH /residents/me`; staff/admin `GET /residents`, `PATCH /users/:id/verification` |
| User administration | Admin `GET/POST /users`, `GET/PATCH/DELETE /users/:id`; deletion disables the account and preserves records |
| Document catalog | Public `GET /document-types`, `GET /document-types/:id`; admin `POST /document-types`, `PATCH/DELETE /document-types/:id`; `includeInactive=true` requires admin |
| Requests | Resident `POST /requests`; authenticated `GET /requests`, `GET /requests/:id`, `PATCH /requests/:id/status`; residents see only their own records |
| Assignment and comments | Staff/admin `PATCH /requests/:id/assignment`; authenticated `GET/POST /requests/:id/comments`; internal comments are hidden from residents |
| Attachments | Authenticated `GET/POST /requests/:id/attachments`, `GET/DELETE /requests/:id/attachments/:attachmentId`; ownership and workflow checks apply |
| Notifications | Authenticated `GET /notifications`, `PATCH /notifications/:id/read`; each user sees only their own |
| Notification delivery | Authenticated `GET/PATCH /notifications/preferences`, `POST /notifications/verification`, `POST /notifications/verification/confirm`, `GET /notifications/deliveries`; contact verification and explicit opt-in apply |
| Reporting | Staff/admin `GET /reports/summary`; admin `GET /audit-logs` |

Requests can be filtered by `status`, `documentTypeId`, `residentId`, `staffId`, reference `search`, and ISO UTC timestamps `createdFrom`/`createdTo`. Residents cannot use filters to access another person's requests. Summary reports use inclusive UTC date filters `from` and `to` in `YYYY-MM-DD` format. Request counts follow those dates; `currentUsers` always describes current account totals. Status groups with no matching requests are omitted.

## Request processing

```text
pending → processing → approved → ready_for_pickup → released
   └──────────┴──→ rejected
pending → cancelled (the resident who submitted it)
```

Staff/admin can reject pending or processing requests with a reason. Released, rejected, and cancelled requests are closed. Staff can claim an unassigned request; administrators can reassign active requests. Once assigned, only the assigned staff member or an administrator can change its status or attachments.

Status and assignment updates require the current integer `version` from the request. Each successful update increments it. A stale version returns `409 VERSION_CONFLICT`; fetch the latest request and let the user review the change before retrying. Status, history, notification, and audit changes are committed together.

Each submission snapshots the resident's details, document requirements, and fee. Later profile or catalog edits preserve the original request information. Fees are stored in centavos: `10000` means PHP 100.00. No payment is collected by this API.

Three editable sample services are seeded: Barangay Clearance, Certificate of Residency, and Certificate of Indigency. Their zero fees, three-day estimates, and sample requirements are setup defaults, not official barangay policy. An administrator should configure the actual catalog.

Resident verification can be recorded by staff/admin. Changing a resident's name or address clears verification. Verification is currently informational: the API does not automatically block submission or approval because a resident is unverified. Staff must assess identity, residency, and document completeness during processing.

## Attachments and notifications

Uploads use JSON with `fileName`, `contentType`, and standard `contentBase64` without a `data:` prefix. Supported types are PDF, PNG, and JPEG; each file is limited to **5 MiB**, with **10 attachments per request**. The API checks basic file signatures, size, and filenames. It does not provide antivirus scanning or full document validation.

For example, obtain base64 locally in PowerShell:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes('C:\path\to\proof.pdf'))
```

Residents can add/remove their own attachments while a request is pending. Staff/admin can modify attachments while pending or processing, subject to assignment rules. After approval, attachments are locked. Downloads are authenticated binary responses; files are stored as private SQLite BLOBs and have no public URL.

In-app notifications are persisted in the database. The portal's Notifications page shows unread counts, lets users mark updates as read, and provides a refresh button. External notifications are optional: email uses Resend and SMS uses Twilio. Both are disabled in the supplied configuration. No provider credentials have been set and no live messages were sent during development; provider behavior is tested with mocks.

### Optional email and SMS

Configure the provider credentials and sender in `.env`, set its `EMAIL_ENABLED` or `SMS_ENABLED` flag to `true`, and restart the backend. `npm start` and `npm run dev` automatically run the durable database outbox worker when either channel is enabled. No separate worker command is required. See the [Resend email API](https://resend.com/docs/api-reference/emails/send-email) and [Twilio Message API](https://www.twilio.com/docs/messaging/api/message-resource) for provider account and sender requirements.

Each signed-in user controls their own preferences on the **Notifications** page: request a verification code, confirm it, then turn on the channel. The equivalent API sequence is:

1. Call `GET /api/v1/notifications/preferences` to check availability and the existing profile contact.
2. Call `POST /api/v1/notifications/verification` with `{"channel":"email"}` or `{"channel":"sms"}`. The API returns `201` with `data.challengeId` and `data.expiresAt`; the six-digit code is queued for delivery to the existing contact, never returned in the API response.
3. Call `POST /api/v1/notifications/verification/confirm` with `challengeId` and the received `code`.
4. Call `PATCH /api/v1/notifications/preferences` with `{"email":true}` or `{"sms":true}` to opt in. Verification by itself does not enable notifications.

Verification codes expire after 15 minutes and allow at most five guesses. Requests have a 60-second cooldown and a limit of five per day for each user/channel and destination. SMS requires a phone number in international E.164 form, such as `+639171234567`; spaces, hyphens, and parentheses are normalized, but local `09...` numbers are not accepted for SMS verification. Email/SMS contact verification is separate from staff verification of a resident's identity or residence.

Outgoing notification text is generic: “You have a new update in Barangay E-Service. Sign in to view it.” Request details, attachments, and staff notes remain behind login. Changing a contact, disabling an account, or turning off a preference cancels queued updates. Messages already being sent cannot be recalled. Expired verification messages are cancelled before sending. Re-enabling a disabled account requires opting in again.

`GET /api/v1/notifications/deliveries` returns the current user's paginated delivery metadata and accepts an optional `status` filter. States are `queued`, `processing`, `accepted`, `failed`, `unknown`, and `cancelled`. `accepted` means the provider accepted the message; it does not confirm recipient delivery. There is no webhook reconciliation in this implementation. The endpoint does not expose destinations, message bodies, or verification codes.

Only provider `429` responses are retried automatically, with bounded exponential backoff and the configured attempt limit. Timeouts, network failures, and provider `5xx` responses are marked `unknown` without an automatic resend to avoid duplicate delivery. A message left processing for over a minute is also marked `unknown`.

Outbox message bodies are encrypted with a key derived from `JWT_SECRET`. Keep the secret stable while messages are queued: rotating it makes older encrypted payloads unreadable, so those deliveries fail. Include the database and the corresponding secret in your private recovery plan.

## Data and backups

Migrations run automatically when the database opens. `npm run db:migrate` also applies them explicitly. Existing data is not reset on startup. Resident and staff identities share the `users` table; role checks distinguish their permissions. Sessions, request history, comments, and audit records support the six conceptual project entities described in [requirements](docs/requirements.md).

Create a consistent SQLite backup, including attachment contents:

```powershell
npm run db:backup
```

The command writes a timestamped database under `backups/` using SQLite's backup API and can run while the app is active. Do not copy only the live `.sqlite` file: recent changes can be in its `-wal` sidecar.

To restore, stop every process using the database, preserve the existing database and any `-wal`/`-shm` sidecars together in a separate location, and copy a chosen backup to the configured `DATABASE_PATH`. Do not leave sidecars from the replaced database beside the restored file. Restart the app and check `/health`. Backups contain personal records and uploaded files, so protect them like the primary database.

## Implementation boundaries

This is a local/single-instance web application and backend. It includes parameterized SQL, salted scrypt password hashes, revocable JWT sessions, role/ownership checks, rate limits, input validation, transactional updates, and append-only audit records. In-process rate limiting and synchronous SQLite access are designed for this deployment shape.

The repository does not include public deployment, an official certificate generator, digital signatures, online payments, password recovery, attachment malware scanning, or provider webhook delivery reconciliation. Email/SMS support requires your provider credentials, sender configuration, verified user contacts, and opt-in. A multi-instance deployment would need an appropriate shared database and rate-limit store. Final barangay policies, hosting, backup retention, and any required MySQL/PostgreSQL adaptation remain configuration or follow-up decisions.
