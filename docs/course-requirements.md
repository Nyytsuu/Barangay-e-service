# Current requirements check - 28 November 2026

**The backend implementation meets the core course requirements. The complete submission is not yet finished.** This checklist supersedes the original prototype audit in `requirements-audit.md`.

Sources: final project brief; Labs 03, 04, corrected 05 and 06; supplied ERD and authentication flow. Requirements printed in those documents are assessment criteria, not independent instructions to publish or share user data.

| Requirement | Result | Evidence / remaining step |
|---|---|---|
| NestJS | Met | Five functional modules plus shared services in `course/app.module.ts`, `domain.modules.ts`. |
| TypeORM and working MySQL | Met | Ten mapped entities; tested against actual MySQL 8.4, including SQL-export restoration. |
| Authentication plus two CRUD modules | Met | Authentication, residents, staff and document types; request/notification/file workflows. |
| At least 20 endpoints and all required methods | Met | 31 operations covering GET, POST, PUT, PATCH and DELETE. |
| All Lab 05 method/path pairs | Met | Required 15 operations included; numeric IDs, camelCase fields, bare arrays and required error envelope. |
| ERD relationships, keys and constraints | Met with documented physical choices | Six core entities, nullable processor FK, non-null notification request FK, unique email/type names. Physical table names are lowercase for portability; enums enforce the specified allowed role/status values instead of VARCHAR CHECK constraints. Four supporting tables handle sessions, audits, uploads and mail attempts. |
| Login, JWT, hashing, protected routes and validation | Met | bcrypt cost 12, JWT issuer/audience/signature/expiry, live database session, strict input validation. |
| Role and ownership checks | Met | 401/403 tests for resident/staff/admin and cross-resident records, requests, files and notifications. |
| HTTPS/TLS | Met locally | HTTPS-only course listener; test clients verify the local certificate and hostname. Public certificate/hosting is not provisioned. |
| Rate limiting and audit logging | Met | Login/global limits and structured failed-access, request and account audit events. |
| Secure supporting files | Met | UUID storage keys, private directory, size/type/signature checks, authorized download, metadata ownership binding. |
| Three document services, approvals, tracking and reports | Met | Clearance, residency, indigency; Pending/Approved/Rejected/Ready/Claimed; summary reports. |
| Automatic status email | Implemented; live verification pending | Durable delivery claims and configured worker; acceptance/uncertainty tested with a mock provider. Needs verified sender, provider credentials and a real delivery test. |
| Controller/service/repository/database walkthrough | Met in source | `documenttypes.controller.ts` → `service.ts` → `repository.ts` → `entities.ts` → MySQL. |
| `npm run start:dev` | Met | Compiles and launches the course server. Watches compiled output; rebuild after TypeScript edits. |
| Build and automated tests | Met | Both builds; 52 legacy tests; 59 course collection requests, 88 assertions and extra MySQL/security/provider checks. |
| Simple browser portal | Resident workflow verified | Registration, login, request submission/details, notifications and logout checked in the test database. See `evidence/browser-check.md`. |
| Exported Postman collection | Met | `course/postman.mjs` generates `docs/postman/Course.postman_collection.json` with `npm run docs:course`; all 31 operations covered and executed with Newman over HTTPS. The local Postman workspace has since converted JSON into YAML; those local edits are separate from the generated export. |
| Representative Postman screenshots | Run results included; additional panes may be needed | The actual desktop screenshot shows 88 passed, 0 failed and 0 errors and is embedded in the final report. Real response traces are also included. Capture any additional request/response panes requested by the instructor. |
| MySQL `.sql` export | Met | `submission/Barangay_MySQL.sql`; schema/catalogue only, restored and checked against TypeORM metadata. |
| README and secret exclusions | Met | Course/legacy instructions separated; credentials, private files, database files and local runtimes excluded. |
| Five meaningful commits | Met and uploaded | Six implementation/documentation commits were verified on remote main at `1113b9fee2238bd0b6788ee4c55a0d75295e35f8`, followed by delivery-verification documentation. |
| Personal private GitHub repository | Uploaded; privacy verified | `https://github.com/Nyytsuu/Barangay-e-service`. Remote main matched local HEAD and README was fetched from GitHub after the push. Instructor access still needs the instructor's GitHub username. |
| Final report PDF | Prepared and visually checked | Matching Word and PDF copies in `output/docx/` and `output/pdf/`, named `Barangay_Final_Technical_Documentation`; 16 pages following the supplied format, with Railee R. Babiano, BSIT-4A, the video link, four figures and 31 operations. |
| Presentation slides | Prepared | Saved presentation in Spaces; export a PowerPoint copy from the viewer for offline use. |
| Narrated 5–10 minute video | Link supplied; access/content unverified | The supplied Google Drive link is included on the report cover and in Appendix C. Confirm instructor access, narration, duration and required demonstration coverage using `docs/demo-guide.md`. |
| Live presentation / Q&A / Classroom submission | Pending student action | Rehearse and submit required files/links; no submission or presentation is claimed. |

## Verification limits

The earlier SQLite records are preserved and are not silently copied into MySQL. The optional frontend is vanilla JavaScript, so this is not a React bonus claim. The email provider was mocked and no real email was sent. No deployment-grade backup, malware scanner or public hosting is claimed. Production dependency audit reports no known vulnerabilities at the recorded check; the development-only Newman/Faker dependency chain still has an upstream advisory, documented in `course-setup.md` and the audit evidence.

Do not mark the entire submission 100% complete until instructor access, any additional required request/response screenshots, video access/content verification, and the presentation/submission steps are completed. Cover details and the supplied video link are now included in the final report.
