# Postman files for the current API

This collection targets the existing Fastify/SQLite backend. It does not claim exact Lab 05 or final-project stack compliance. See [the requirements audit](../requirements-audit.md).

1. Run `npm run demo` in the project folder. Leave it running.
2. In Postman, use Import and select `Barangay.postman_collection.json` and `Demo.postman_environment.json` from this folder. Select the imported Demo environment.
3. Run the collection in numbered order, one iteration. It has 33 requests with expected-response checks. Tokens, request IDs, file IDs and request versions are captured automatically.
4. For the clearest full CRUD demo, use requests 21–26: admin login, create service, read it, update it, delete/deactivate it, confirm it is hidden publicly. DELETE is soft deactivation, preserving history.

The workflow also registers a unique test resident, submits and processes a request, uploads/downloads/removes a sample file, reads notifications, verifies 401/403 responses and revokes login sessions. It does not cover every endpoint or enable email/SMS. The PDF file is a minimal signature fixture, not a real certificate.

Demo environment credentials are public local-only examples. No personal credentials or tokens are exported. Do not repeatedly run within a minute: auth rate limits can return 429. Restarting the demo discards test records.

For persistent mode use `npm start`, import/select `Local.postman_environment.json`, and fill your existing staff/admin test credentials locally. This creates persistent test records; the collection does not erase audit history. Keep saved tokens and credentials private. Do not export populated environments into your submission.

The complete current API specification is also available in `../openapi.json` for import into Postman. This workflow collection is a focused demonstration, not full endpoint coverage.

Regenerate with `node --experimental-strip-types src/scripts/postman.ts`. Validate its requests and response scripts without live network access with `npx tsx --test test/postman.test.ts`. This in-process check is not a recorded run inside the Postman app.

Official import instructions: https://learning.postman.com/docs/getting-started/importing-and-exporting/importing-data/
