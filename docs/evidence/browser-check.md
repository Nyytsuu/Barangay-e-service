# Resident portal browser check

Verified on 26 November 2026 using a synthetic resident in the separate `barangay_course_test` database.

- Registered a resident through the browser form.
- Signed in and saw the resident workspace.
- Submitted a Barangay Clearance request and saw its persisted ID and Pending status.
- Opened the request details and supporting-document controls.
- Opened Notifications and saw the request-received message.
- Signed out and returned to the login form.

The check found and fixed a login form reference that became unavailable after an asynchronous request. It also revealed a MySQL session timezone mismatch. The follow-up integration test checks UTC on all five pooled connections, connection reuse, and the actual request/attachment/audit timestamps.

For this disposable UI check, a temporary loopback HTTP preview forwarded to the HTTPS test server with certificate and hostname verification enabled. The preview was stopped after testing. The normal application entry point remains HTTPS-only. These checks did not exercise every staff/admin screen or the browser file-picker upload; the corresponding API paths are covered by the Postman collection. No real resident data or email delivery was used.
