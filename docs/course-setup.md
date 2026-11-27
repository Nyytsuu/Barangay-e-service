# Course backend setup

## Existing computer

Run `npm run mysql:local` in one terminal, then `npm run setup:course` and `npm run start:dev` in another. MySQL listens on **127.0.0.1:3307** and the HTTPS application on **127.0.0.1:3443**. The launcher checks for an existing server using this project's data directory and prints "MySQL is already running" instead of starting a duplicate. Continue with the backend when that message appears. If the backend is also running, go directly to Postman. No Windows service was installed.

The portable MySQL 8.4.13.1 package came from Oracle's official CDN. Its archive MD5 matched `d05e97a33b1bb0f49d88f09447bc3f9c`. Binaries and data are in `.runtime/`, excluded from Git. The application uses a generated-password `barangay` account, not root. The initialization SQL file was removed after setup.

## Fresh clone

1. Install Node.js 24.13 or later within 24.x, MySQL 8.4, and OpenSSL (Git for Windows includes OpenSSL).
2. Run `npm ci`.
3. In MySQL Workbench/client create `barangay_course` and a **separate disposable** `barangay_course_test` database with `utf8mb4`. Create an application account with access only to these databases. Choose your own strong password and use host `127.0.0.1` for TCP connections.
4. Copy `course.env.example` to `.env.course`. Set your host, port (usually 3306 for an installed server), username, password, a random `COURSE_JWT_SECRET` of at least 48 characters, `COURSE_ADMIN_EMAIL` and a unique `COURSE_ADMIN_PASSWORD` of 12+ characters and at most 72 UTF-8 bytes.
5. Create `certs/` and generate a certificate:

```powershell
openssl req -x509 -newkey rsa:3072 -nodes -keyout certs/localhost-key.pem -out certs/localhost-cert.pem -days 365 -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1'
```

6. Run `npm run setup:course`. An empty database receives the schema, administrator and three document types. Existing tables/accounts remain intact; schema differences require a reviewed migration.
7. Run `npm run start:dev`. Trust the local certificate in your client. A public deployment needs a publicly trusted TLS certificate.

To generate a signing secret: `node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"`. Never publish actual secrets or show them in a recording.

## Database export and inspection

`submission/Barangay_MySQL.sql` is an actual schema and public catalogue export. It omits accounts, hashes, sessions, audit logs and resident data. Import into an **empty** database, then run `npm run setup:course` for your own administrator. It contains no `DROP TABLE` commands.

Workbench on this computer: host `127.0.0.1`, port `3307`, user `barangay`, password from `.env.course`, schema `barangay_course`.

Application connections set the MySQL session timezone to UTC before use. DATETIME values are stored as UTC and returned as ISO timestamps; this also keeps server-generated timestamps correct on computers using Philippine time.

```sql
SELECT DocumentTypeID, DocumentName, Description, isActive FROM documenttype;
SELECT RequestID, ResidentID, DocumentTypeID, ProcessedByStaffID, Status FROM documentrequest;
SELECT NotificationID, RequestID, DeliveryStatus, SentAt FROM notification;
```

Do not display password hashes or sessions in your video. Back up MySQL and `private-files/` together. Preserve the separate legacy SQLite database if it contains earlier records; no automatic conversion has been performed.

## Optional email

Set `COURSE_EMAIL_ENABLED=true`, `RESEND_API_KEY`, and `EMAIL_FROM` only after configuring a verified Resend sender. Restart. The worker polls every 30 seconds, sending up to 20 generic request updates. No live email was sent during verification. `Sent` means provider acceptance, not confirmed inbox delivery. Failed/uncertain attempts are recorded in `emaildelivery` and are not automatically replayed. Inspect provider logs before manually retrying. A process interrupted after claiming a delivery leaves `Processing` for manual reconciliation. Contact verification and SMS are features of the legacy implementation, not this course API.

## Dependency audit

Run `npm audit --omit=dev` for deployed dependencies. Newman currently pulls an old Faker version with an upstream advisory. Compatible overrides address the other runner findings. Use only this project's trusted collection locally; collection scripts can execute code. Newman is a development dependency and is unnecessary to run the server. Track upstream fixes instead of accepting an incompatible `npm audit fix --force` downgrade.
