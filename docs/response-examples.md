# API response examples

Import `openapi.json` into your API client for all request and response fields. JSON properties use camelCase. IDs are UUIDs, except seeded document type IDs, which are readable slugs. Dates are ISO UTC strings. The examples below omit some fields for readability; the OpenAPI schemas are complete.

## Login

`POST /api/v1/auth/login` returns HTTP 200:

```json
{
  "data": {
    "accessToken": "<JWT>",
    "tokenType": "Bearer",
    "expiresIn": 3600,
    "user": { "id": "<UUID>", "fullName": "Demo Resident", "role": "resident" }
  }
}
```

Send the token in `Authorization: Bearer <JWT>`. Do not put it in a URL. A 401 response means the session must be renewed by logging in. Successful logout returns HTTP 204 with an empty body.

## Lists

`GET /api/v1/requests?page=1&limit=20` returns HTTP 200:

```json
{
  "data": [{ "id": "<UUID>", "reference": "BRGY-2026-<random>", "status": "pending", "version": 1 }],
  "pagination": { "total": 1, "page": 1, "limit": 20, "totalPages": 1 }
}
```

Notifications additionally return an `unreadCount` covering all of the signed-in user's unread notifications, independently of the current page or status filter. Attachment metadata lists use `{ "data": [...] }` without pagination because each request has at most 10 attachments.

## Request mutations and tracking

Request creation returns HTTP 201 and `{ "data": <Request> }`. Status and assignment updates return HTTP 200 with the updated request. The response contains `residentSnapshot`, `serviceSnapshot`, `feeCentavos`, `processedByStaffId`, timestamps, and the new `version`. Request detail GET also contains a `history` array.

Supply the version you last read when changing status or assignment:

```json
{ "status": "processing", "version": 1, "note": "Review started." }
```

The response now has `version: 2`. If another staff member changed the record first, HTTP 409 is returned. Reload the request and show the current data before retrying. Residents receive only their own requests and never see internal comments.

## Errors

```json
{
  "error": {
    "code": "VERSION_CONFLICT",
    "message": "The request changed. Reload it and retry with its current version.",
    "requestId": "req-1"
  }
}
```

Validation errors use HTTP 400 and may include `error.details`, an array of `{ "path": "fieldName", "message": "Reason" }`. Clients must handle errors with or without `details`. Use the HTTP status and `error.code` for behavior and the message for display.

## Files and reports

Attachment uploads return HTTP 201 and metadata. Downloads return the actual PDF/PNG/JPEG bytes with `Content-Disposition: attachment`; read the response as binary, not JSON. Deleting an editable attachment returns HTTP 204.

`GET /api/v1/reports/summary` returns `{ "data": { "period", "totalRequests", "byStatus", "byDocumentType", "currentUsers" } }`. The period applies to request creation dates, while user counts represent current account totals. Missing status groups represent zero requests.

The complete runnable flow is in [api-examples.http](api-examples.http).
