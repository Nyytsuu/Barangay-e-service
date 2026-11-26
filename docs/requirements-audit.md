# Requirements audit — 24 November 2026

**Verdict: working prototype, but not compliant with all supplied course requirements.** The final-project specification establishes mandatory technology choices that were unavailable during the original implementation. Passing tests does not establish compliance with a different required framework, schema, or API contract.

This is an audit, not a migration. Application code and existing records have not been rewritten to make the audit appear compliant. A Postman workflow was added for the current API.

## Sources

- [Final project](</C:/Users/Railee/Downloads/09_Final_Project_Student_Copy.pdf>), pp. 1–9: required stack, minimum features, deliverables, presentation.
- [Lab 03](</C:/Users/Railee/Downloads/Laboratory_Activity_03_Government_Barangay_E_Service.pdf>), pp. 1–3: functional scope and architecture.
- [Lab 04](</C:/Users/Railee/Downloads/Laboratory_04_Barangay_E_Service_Database_Design.pdf>), pp. 1–3: entities, data dictionary, constraints.
- [Lab 05](</C:/Users/Railee/Downloads/Laboratory_05_Barangay_REST_API_Design_Corrected.pdf>), pp. 1–10: 15 specified operations and exact representations.
- [Lab 06](</C:/Users/Railee/Downloads/Laboratory_06_Barangay_Authentication_Security_No_Supplement.pdf>), pp. 1–3: authentication flow and security measures.
- [Corrected ERD](</C:/Users/Railee/Downloads/Barangay_ERD_Corrected.png>) and [authentication diagram](</C:/Users/Railee/Downloads/Lab06_Authentication_Flow.png>).

Document instructions about handwritten submissions are source requirements for those lab submissions; they are not instructions to execute or alter the software during this review.

## Final-project requirements

| Requirement | Assessment | Evidence / remaining work |
|---|---|---|
| NestJS | **Not met** | `package.json`, `src/app.ts`: Fastify used directly; no NestJS modules/controllers/providers. Nest can use Fastify internally, but that is not the current implementation. |
| TypeORM, entities for each table | **Not met** | `src/db.ts`, `src/migrations.ts`: direct SQLite SQL; no ORM entities/repositories. |
| Working MySQL database | **Not met** | Uses Node SQLite, not MySQL. Data persists in normal mode; demo is in memory. |
| Login, JWT, protected routes, hashing, validation | **Implemented** | `src/routes/auth.ts`, `src/security.ts`, Zod validators; hashing algorithm differs from Lab 06 below. |
| At least two additional CRUD modules | **Implemented functionally** | User administration and document catalog both have create/read/update/delete (delete deactivates). Other request/file modules also work. |
| At least 20 REST endpoints, GET/POST/PUT-or-PATCH/DELETE | **Met numerically** | 40 documented operations including health; 39 excluding health. GET, POST, PATCH, DELETE present. PUT is not required by this final minimum but is required by Lab 05's specific contract. |
| Relational keys and relationships | **Partial** | SQLite PK/FK relationships exist; not required TypeORM/MySQL implementation. Unified users mean role-specific references rely on application checks rather than distinct Resident/Staff FK targets. |
| Controller → service → repository → database walkthrough | **Not matched** | Route handlers contain business logic and use the Db wrapper; required NestJS/TypeORM layers absent. |
| Start with `npm run start:dev` | **Different** | Existing script is `npm run dev`; expected NestJS startup script is absent. |
| Postman collection and validation | **Partial, improved in this audit** | Added 33 sequential workflow requests, captured tokens/IDs/versions, expected-status assertions, demo/local environments. Validated in process against the API, not through the Postman desktop UI. Does not test every operation. |
| Git/GitHub, personal repository and instructor access, ≥5 meaningful commits | **Missing locally / remote unverified** | `.git` is absent from this workspace. No repository link or reviewed meaningful history established. Do not fabricate commits to simulate earlier development. |
| README and secret exclusions | **Present** | README and `.gitignore` exclude dependencies, `.env`, databases and backups. Public demo credentials are explicitly test-only; this is not a full historical secret scan. |
| MySQL `.sql` export | **Missing** | SQLite migration source/backup is not a MySQL export. |
| Final technical documentation PDF | **Missing from project deliverables reviewed** | Existing lab PDFs and Markdown/API documentation do not constitute the required final report with cover links, sections and API screenshots. |
| Narrated 5–10 minute video and shareable link | **Not provided/verified** | Must show startup, JWT, live Postman CRUD, code-layer walkthrough, rejected unauthenticated request, and matching database rows. |
| Slides, live presentation and Q&A | **Not provided/verified** | User must explain actual implementation; frontend is optional, React only a possible bonus. Current frontend uses vanilla JavaScript. |

## Lab 03 features

Resident registration/login, the three requested document services, tracking, staff processing/approval/rejection, resident records, accounts, private supporting files, report data and frontend screens are implemented. Email integration exists but is disabled without provider credentials and verified opt-in contacts; live delivery is unverified. The spec's automatic status email flow is therefore only conditionally implemented. SMS is an extension, not a substitute for email. HTTPS and separately modeled file storage are not configured as drawn; files are private SQLite BLOBs.

## Lab 04 and ERD differences

- Resident and Staff are represented by roles in one `users` table, not two physical tables.
- IDs are UUID strings (seeded document types use slugs), not auto-increment INT keys. Timestamps are ISO strings, not the specified DATETIME columns.
- Length/nullability rules differ: full name 150 vs 120, email 254 vs 150, address 500 vs 255; document name 150 vs 100 and description 5000 vs nullable 255. SQLite TEXT itself does not enforce these VARCHAR sizes.
- Status values differ: current `pending`, `processing`, `approved`, `ready_for_pickup`, `released`, `rejected`, `cancelled`; specified `Pending`, `Approved`, `Rejected`, `Ready`, `Claimed`. The current workflow also requires processing before approval.
- Attachments contain private bytes and `created_at`; there is no `FilePath`/object-key field or exact `UploadedAt` schema. File names are retained as metadata; UUID records replace publicly named files.
- `notifications.delivery_status` means unread/read, not email Pending/Sent/Failed. A separate delivery outbox tracks queued/processing/accepted/failed/unknown/cancelled. No exact `SentAt` exists. Provider acceptance is not proof of recipient delivery.
- Notification request IDs allow NULL, whereas the dictionary requires a request FK. Extra user FK provides ownership. Supporting tables and snapshots are useful extensions but differ from the supplied physical design.

## Lab 05 endpoint-by-endpoint comparison

All paths below have `/api/v1` prefix. Only three required method/path pairs are present unchanged; their representations still differ. This is not a claim that only three features work.

| # | Required operation | Current counterpart / difference |
|---|---|---|
| 1 | GET /residents/{id} | Missing. Self uses /residents/me; admin uses /users/{id}; staff have a resident directory. |
| 2 | POST /residents | Missing. POST /auth/register performs secure enrollment. |
| 3 | PATCH /residents/{id} | Missing. PATCH /residents/me or admin PATCH /users/{id}. |
| 4 | GET /staff | Missing. Admin GET /users?role=staff. |
| 5 | POST /staff | Missing. Admin POST /users with role and password. |
| 6 | GET /document-types | Present, but returns `{data,pagination}`, `id`/`name`, string IDs instead of the sample array and `documentTypeId`/`documentName`. |
| 7 | POST /document-types | Present, but accepts `name`, not `documentName`; response differs. |
| 8 | GET /document-requests | Missing. GET /requests; status strings differ. |
| 9 | POST /document-requests | Missing. POST /requests requires purpose plus string documentTypeId. |
| 10 | PUT /document-requests/{id} | Missing with no replacement equivalent; request owner/service snapshots are immutable. |
| 11 | PATCH /document-requests/{id} | Missing. PATCH /requests/{id}/status additionally requires version, different status enum. |
| 12 | POST /request-attachments | Missing. POST /requests/{id}/attachments uploads validated base64 bytes, not metadata-only filePath. |
| 13 | GET /request-attachments?requestId=… | Missing. GET /requests/{id}/attachments. |
| 14 | GET /notifications?requestId=… | Route exists, but no implemented requestId filter and different fields/read-status meaning. Always own inbox, even for staff/admin. |
| 15 | PATCH /notifications/{id} | Missing. /notifications/{id}/read is an owner read action, not staff/service delivery-status update. |

Cross-cutting differences: success envelopes, `id` instead of entity-specific IDs, `createdAt` instead of requestedAt/uploadedAt/sentAt, lowercase roles/statuses, and errors `{error:{code,message,requestId,...}}` instead of `{success:false,statusCode,message,errors,timestamp}`. Some foreign-record access returns 404 to avoid revealing existence, while the diagram describes 403 denial. This protects data but is a documented contract variation.

Lab 05 explicitly leaves password enrollment and binary upload to separate implementation specifications. Requiring a plaintext password over protected transport for enrollment is a justified extension; it is not permission to store or return plaintext passwords or expose file paths.

## Lab 06 security comparison

| Measure | Assessment |
|---|---|
| Password hashing | Salted scrypt implemented; **does not meet the specified Argon2id-or-bcrypt choice**. Do not replace hashes without a login migration/reset strategy. |
| HTTPS/TLS | Local server is HTTP. HTTPS CORS checks do not implement TLS. A configured TLS listener/reverse proxy and a verified secure deployment are needed. |
| JWT | Signed HS256; issuer, audience, signature, expiry and active database session checked. Roles are fetched from current database records. |
| Role/ownership controls | Implemented server-side; cross-owner resources intentionally hidden with 404 in some cases. |
| Input validation / SQL injection | Zod validation and parameterized SQL implemented. |
| Rate limiting | Login/global limits implemented. Explicit suspicious-login security-event recording is missing. |
| Secure files | Size/type/signature limits and private UUID-addressed BLOBs implemented. Different from renamed files plus FilePath storage; no antivirus (not explicitly required here). |
| Audit logging | Approvals, rejections and account changes recorded. Failed login/authentication/authorization are not explicitly recorded as structured immutable security audit events. Generic request logs are not equivalent. |

## Priority work before claiming compliance

1. Migrate the backend to NestJS + TypeORM + MySQL, preserve existing data, and implement proper controllers/services/repositories and the required startup script.
2. Align the Lab 04 schema and Lab 05 contracts, or obtain an explicitly accepted revised design. Compatibility routes alone cannot fix the database/type/representation differences.
3. Adopt the specified password algorithm with a safe migration; implement failed-access auditing and configure/test HTTPS.
4. Update the Postman collection after migration, cover every endpoint, and capture real Postman response evidence. Configure and test email delivery.
5. Prepare MySQL export, final documentation PDF, real GitHub repository/history, video, and presentation materials. Do not invent links, commits, screenshots or test results.

## Verification boundary

All 52 automated tests passed during this audit, including a dedicated test executing all 33 collection requests and their response scripts against an isolated database. The TypeScript build also passed. Source and API contract review establish the listed mismatches. Browser preview and the Postman desktop UI have not been verified. This audit does not estimate a grade or treat more endpoints as a substitute for the required stack.
