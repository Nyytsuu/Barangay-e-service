# Requirements coverage and implementation decisions

**Superseded as a compliance assessment:** This document records the earlier implementation assumptions. The original lab PDFs and final-project requirements were supplied on 24 November 2026. The exact endpoint list and mandatory NestJS/TypeORM/MySQL stack are now known. Use [requirements-audit.md](requirements-audit.md) for the current assessment; several requirements are not met.

The starting project folder was empty. Available earlier project material identifies the **Barangay E-Service and Request Management System** and describes resident accounts, online document requests, tracking, staff approval, notifications, file uploads, resident records, and administrative reports/dashboard data. Authentication material identifies Resident, Staff, and Admin roles and JWT-based access.

The corrected conceptual ERD uses six entities: **Resident, Staff, DocumentType, DocumentRequest, RequestAttachment, Notification**. The earlier laboratory material refers to 15 REST endpoints, but the exact original endpoint definitions were not recovered. This implementation provides a documented API for the recovered functional scope rather than claiming to reproduce that missing endpoint list exactly. The required SQL engine, actual barangay fees, forms, and processing rules were not established in the recovered material.

| Recovered feature | Implementation |
| --- | --- |
| Browser access | Local frontend served at `/` by the API server, with role-specific navigation, sign-up/login, dashboards, and account settings |
| Resident accounts | Registration, login/logout, profile maintenance, password change, revocable JWT sessions |
| Staff/admin access | Admin-created accounts, database-backed role checks, account disabling, last-admin protection |
| Resident records | Staff/admin directory and resident verification; residents access their own profile |
| Document services | Editable catalog with requirements, fee in centavos, processing estimate, and soft deactivation |
| Online requests | Resident-owned submissions with reference IDs and resident/service snapshots |
| Tracking and staff approval | Version-controlled status updates, assignment, status history, rejection reasons, resident cancellation |
| File uploads | Private PDF/PNG/JPEG attachments stored in the database, size/count limits, authenticated download |
| Notifications | Persistent per-user in-app notifications; optional verified, opted-in email through Resend and SMS through Twilio, backed by a durable delivery outbox |
| Reports/admin dashboard | Resident and staff/admin dashboards; staff/admin reports with aggregate request counts by service/status and current account counts |
| Accountability | Administrative audit history, request history, resident-visible comments, and internal staff notes |

## Conceptual entities and physical tables

| Conceptual entity | Physical representation |
| --- | --- |
| Resident | `users` rows with `role = 'resident'` |
| Staff | `users` rows with `role = 'staff'` or administrative `role = 'admin'` |
| DocumentType | `document_types` |
| DocumentRequest | `requests` |
| RequestAttachment | `request_attachments` |
| Notification | `notifications` |

One `users` table centralizes credentials and account status instead of duplicating authentication across Resident and Staff. `sessions`, `request_history`, `request_comments`, `audit_logs`, `notification_contacts`, `contact_challenges`, `notification_deliveries`, and `schema_migrations` are supporting implementation tables. These additions do not represent a claim that the original ERD contained more than its six conceptual entities.

## Frontend and local demonstration

The included frontend uses the same origin as the API. In regular mode, `npm run build` followed by `npm start` serves the portal at `http://127.0.0.1:3000` and uses the configured persistent database and existing accounts. Initial administrator setup remains a command-line operation described in the [README](../README.md).

The interface includes sign-up/login, dashboards, request submission/list/detail pages, version-aware status updates, attachments and comments, profile editing, password changes, and notifications with contact verification and email/SMS preferences. Staff can search and verify residents and view reports. Administrators can manage accounts and the document catalog. The backend enforces permissions for each operation.

`npm run demo` serves a separate local demo at `http://127.0.0.1:3001`. It creates three sample requests and resident, staff, and administrator accounts in an in-memory database. Demo changes disappear when the process stops; the real database is never opened or changed. Email and SMS are disabled. The demo credentials are `resident@example.test`, `staff@example.test`, and `admin@example.test`, all with password `BarangayDemo2026!`; these credentials are not seeded in the regular system.

## Explicit engineering defaults

- Node.js 24.13+ within the 24.x line, TypeScript, Fastify, and SQLite were chosen for a runnable backend in the available environment. SQLite persists to a local file and targets one application instance. This is not a confirmed requirement to replace an existing MySQL database.
- The frontend uses browser JavaScript modules and is served by the backend; no separate frontend build or development server is required.
- New residents can submit immediately. Verification records staff assessment; verification and attachment completeness do not automatically gate approval.
- The lifecycle is `pending → processing → approved → ready_for_pickup → released`. Staff/admin can reject from pending or processing with a reason. Residents can cancel only their own pending requests. Terminal requests are retained.
- Staff can see the request queue and resident directory. Assignment limits status/attachment changes; administrators can manage assignments across staff.
- Create/assignment/status responses expose a request `version`; status and assignment writes require that version to prevent stale changes.
- Attachment storage is private SQLite BLOB data with a 5 MiB file limit and 10-file request limit. JSON/base64 is the current upload contract, rather than multipart form upload.
- Fees are informational integer centavos. Sample document fees, requirements, and three-day estimates must be configured to match actual barangay practice.
- Status changes generate database notifications. Optional Resend email and Twilio SMS integrations are implemented but disabled by default; no provider credentials are configured and no live external messages were sent during development.
- Users verify their current contact with a six-digit, 15-minute code before explicitly enabling an available external channel. Confirmation does not itself opt in. Verification has cooldown, daily request, and five-guess limits; SMS requires E.164 contact format. This contact verification is separate from staff resident verification.
- External notification bodies contain a generic sign-in reminder without request details. The worker starts with the backend when a provider is enabled. Delivery metadata is owner-scoped; provider acceptance is distinguished from confirmed delivery. Only provider rate limits are automatically retried; ambiguous failures are marked unknown to avoid duplicate sends.
- Outbox bodies are encrypted using a key derived from `JWT_SECRET`. Rotating that secret while messages remain queued makes those old payloads unreadable and their deliveries fail.
- Dates are stored in UTC; reporting filters explicitly use UTC. The frontend displays dates in Asia/Manila time.
- Account and service deletion means disabling/deactivation; historical requests and audit records remain available.

## Scope not implemented

Public hosting, payment processing, official certificate/PDF generation, digital signatures, automated password recovery, antivirus scanning, provider delivery-webhook reconciliation, and a multi-instance database setup are outside this implementation. Email/SMS integrations are implemented with mocked provider tests; live delivery still needs provider credentials, configured senders, verified contacts, and user opt-in. These remaining items should be specified before adding them.
