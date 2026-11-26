# Course API testing in Postman

1. Start MySQL and the course backend.
2. Import `docs/postman/Course.postman_collection.json`.
3. Set local collection variables `baseUrl=https://localhost:3443/api/v1`, `adminEmail` and `adminPassword` from your private configuration. Do not export credentials or captured tokens.
4. In Postman Settings → Certificates → CA certificates, add `certs/localhost-cert.pem`. Keep certificate verification enabled.
5. Run the collection in order. It creates uniquely named test accounts and requests. Tokens and IDs are captured automatically. Most temporary accounts are deactivated, but requests and audits remain. Use a disposable database if you do not want test records in the main database.

There are **59 requests and 88 assertions**, covering all **31 unique API operations**. Expected 400/401/403/404/409 responses are passing negative tests. If repeated runs trigger 429, wait for the one-minute limit to reset.

Uploads use two steps: `POST /request-attachments/upload` returns a private UUID key, then the required `POST /request-attachments` attaches the metadata. Arbitrary filesystem paths are rejected.

`PATCH /notifications/:id` records delivery status; it does not send mail. Real sends require the optional worker's provider configuration.

Run `npm run test:course` for Newman execution over verified HTTPS against the disposable `barangay_course_test` database. Evidence goes in `docs/evidence/`. Newman results do not constitute a Postman desktop screenshot or a real email delivery test.

For the video, show administrator login, then **Create document type → Read document type → Update document type → Delete document type**, followed by a protected request without a token. Show real request/response panes and hide passwords.

The older `Barangay.postman_collection.json`, Demo and Local environments target the separate Fastify/SQLite prototype. Use the **Course** collection for the final project.
