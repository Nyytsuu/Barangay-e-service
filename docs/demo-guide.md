# Recording and presentation guide

## Required recording

Use your own spoken explanation and actual screen recording. Aim for eight minutes, in the required order:

| Time | Demonstration |
|---|---|
| 0:00–0:45 | Run `npm run start:dev`; show Nest starting without errors. MySQL must already be running. |
| 0:45–1:45 | Login in Postman, show HTTP 200 and the accessToken field. Explain bcrypt and the one-hour JWT. Hide the password. |
| 1:45–3:45 | Create a document type, retrieve it, update its description, then delete/deactivate it. Show 201, 200, 200 and 204. |
| 3:45–5:45 | Open `course/documenttypes.controller.ts`, `course/service.ts` (`saveType`), `course/repository.ts` (`table`) and `course/entities.ts` (`DocumentType`). Trace Postman → controller → service → repository → MySQL and the response back. |
| 5:45–6:30 | Call a protected route without Authorization and show 401. Explain how 403 differs. |
| 6:30–7:30 | In Workbench show the same documenttype row, updated description and `isActive=0`. Explain why deactivation preserves old requests. |
| 7:30–8:00 | Explain the outcome and remaining limitations honestly. |

Upload to an unlisted YouTube video, Google Drive or similar. Test the link in a signed-out/incognito browser. Add it and your student details to the report cover. This guide is not your required recording.

## Live presentation

Prepare a 10–15 minute presentation plus Q&A, with Postman and Workbench ready. The prepared slides cover the overview, users, architecture, ERD, REST API, authentication, live demo, validation and conclusion.

Be ready to explain foreign keys, bcrypt salts, JWT/session revocation, ownership checks, soft deletion, transactions, row locks and why provider acceptance differs from inbox delivery. Explain which features belong to the earlier prototype and which are in the course backend.

The supplied brief names the course **ITEC 116 — IT Elective 4 (Systems Integration and Architecture 2)** and the instructor **John Vincent A. Dallego, MIT**. Confirm your full student name, section and the instructor's GitHub username before finalizing the cover and collaborator access.
