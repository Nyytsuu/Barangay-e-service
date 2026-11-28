# Barangay E-Service and Request Management

A **NestJS, TypeORM and MySQL** backend for resident registration, document requests, staff processing, private files, notifications and reports. JWT protects the API. A simple browser portal is included.

The course implementation is in `course/`. The earlier Fastify/SQLite prototype remains in `src/` and `public/`, with its records preserved in `data/`. These are separate databases.

## Run on this configured computer

In one PowerShell terminal, from this project directory:

```powershell
npm run mysql:local
```

In a second terminal:

```powershell
npm run setup:course
npm run start:dev
```

Open **https://localhost:3443**. API prefix: **https://localhost:3443/api/v1**. The certificate is self-signed; trust your own `certs/localhost-cert.pem` in your client. Administrator credentials are stored locally in `.env.course` as `COURSE_ADMIN_EMAIL` and `COURSE_ADMIN_PASSWORD`. Residents can register through the portal.

For a fresh clone, follow [setup instructions](docs/course-setup.md). MySQL binaries, database files, uploads, certificates and `.env` files are excluded from Git. `start:dev` builds first and watches compiled JavaScript; after editing TypeScript run `npm run build:course` to trigger a restart.

## Test

Import [Course.postman_collection.json](docs/postman/Course.postman_collection.json), set administrator credentials locally, and run requests in order. Tokens and IDs are captured automatically. If Postman converted the local JSON files into its YAML workspace format, `npm run docs:course` regenerates the importable course collection. See [Postman instructions](docs/postman/COURSE.md).

```powershell
npm run build
npm run test:course
npm run test:legacy
```

Course tests rebuild **only the disposable `barangay_course_test` database**, then run the collection over verified HTTPS. Never use that database name for real records. Results: [course-tests.json](docs/evidence/course-tests.json).

## Project map

- `course/*.controller.ts`: authentication and resource endpoints.
- `course/service.ts`: request workflow and business rules.
- `course/auth.ts`: bcrypt, JWT, roles, ownership and session revocation.
- `course/repository.ts`, `entities.ts`, `database.ts`: TypeORM/MySQL data layer.
- `course/email.ts`: optional Resend worker, disabled until configured.
- `course/public/`: portal using the MySQL API.
- `submission/Barangay_MySQL.sql`: actual schema/catalogue export without private records.
- [Requirement checklist](docs/course-requirements.md) and [recording guide](docs/demo-guide.md).
- Final technical documentation: [editable Word copy](output/docx/Barangay_Final_Technical_Documentation.docx) and [PDF copy](output/pdf/Barangay_Final_Technical_Documentation.pdf). Both follow the supplied documentation format and include Railee R. Babiano, BSIT-4A, the video link, complete endpoint inventory and the actual 88-pass Postman screenshot. The older report generator produces a separate draft layout.

Email requires provider credentials and a verified sender. Automated tests use a mock provider; live delivery is unverified. Local TLS is not a publicly trusted deployment.

Private repository: [Nyytsuu/Barangay-e-service](https://github.com/Nyytsuu/Barangay-e-service). Add the instructor as a collaborator before submission. The student-provided [demonstration video](https://drive.google.com/file/d/1HRg_64d2T7Whf4zrcST7bsqba7HGPXbK/view?usp=sharing) is linked in the report; confirm instructor viewing access and the required duration/content. The live presentation and Classroom submission remain student actions.

## Earlier prototype

Use `npm run legacy:build` then `npm run legacy:start` for the earlier persistent SQLite portal. `npm run demo` starts its disposable demo. See [legacy instructions](docs/legacy-readme.md). Earlier API documentation and `Barangay.postman_collection.json` describe that separate prototype.
