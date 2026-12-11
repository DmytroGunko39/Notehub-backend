# NoteHub API

NoteHub is a note-taking application. This repository contains its backend: a REST
API built with Express and MongoDB that handles user registration and
authentication, session management with access and refresh tokens, password reset
by email, user profiles, and full CRUD for notes with search, tag filtering and
pagination. Every note belongs to a user and is only ever readable or writable by
its owner. The web client is a separate repository and consumes this API over HTTP.

**Live API:** https://notehub-backend-nke3.onrender.com

> Hosted on Render's free tier — the service sleeps when idle, so the first
> request may take up to a minute.

**Frontend repository:** https://github.com/DmytroGunko39/note-hub-app

**Frontend live demo:** https://note-hub-dg.vercel.app

## Tech stack

- **Runtime:** Node.js (ES modules)
- **Framework:** Express 5
- **Database:** MongoDB with Mongoose 9
- **Validation:** Joi
- **Auth:** opaque access/refresh tokens stored in MongoDB, `bcrypt` for password hashing, `cookie-parser` for refresh-token cookies
- **Email:** Brevo transactional email REST API (password reset)
- **Hardening:** `cors`, `express-rate-limit`, `http-errors`
- **Logging:** `pino-http` (`pino-pretty` outside production)
- **Tests:** Vitest, supertest, `mongodb-memory-server`
- **Tooling:** ESLint, Prettier, nodemon

## Features

- Email/password registration and login
- Session-based auth: a short-lived access token (30 minutes) sent as a Bearer
  token, plus a refresh token (7 days) stored in an httpOnly cookie
- Session refresh and logout, with token rotation on every refresh
- Password reset by email, using a hashed single-use token valid for one hour
- Get and update the current user profile (name, avatar, email, password)
- Create, read, update and delete notes, scoped to the authenticated user
- List notes with full-text-style search over title and content, tag filtering and
  pagination metadata
- Centralised validation, error handling and 404 handling
- Rate limiting on all authentication routes (100 requests per 15 minutes per IP)

## Getting started

### Prerequisites

- Node.js 22.12 or newer (required by Vitest; Mongoose 9 requires at least 20.19)
- A MongoDB Atlas cluster and a database user
- Optionally, a Brevo account and API key — required only for password reset emails

### Install

```bash
npm install
```

### Environment variables

Create a `.env` file in the project root. The variables below are the ones the code
reads; `src/utils/getEnvVar.js` throws on startup if a required one is missing.

| Variable             | Required        | Purpose                                                                                                |
| -------------------- | --------------- | ------------------------------------------------------------------------------------------------------ |
| `PORT`               | No              | Port the HTTP server listens on. Defaults to `3000`.                                                   |
| `MONGODB_USER`       | Yes             | MongoDB Atlas database user.                                                                           |
| `MONGODB_PASSWORD`   | Yes             | Password for that user.                                                                                |
| `MONGODB_URL`        | Yes             | Atlas cluster host, e.g. the `cluster0.xxxxx.mongodb.net` part of the connection string.               |
| `MONGODB_DB`         | Yes             | Name of the database to connect to.                                                                    |
| `BREVO_API_KEY`      | No              | Brevo API key. If unset, password reset silently skips sending the email.                              |
| `BREVO_SENDER_EMAIL` | Only with Brevo | Verified sender address for outgoing email.                                                            |
| `BREVO_SENDER_NAME`  | No              | Sender display name. Defaults to `NoteHubApp`.                                                         |
| `FRONTEND_URL`       | Yes             | Origin of the web client. Used as the allowed CORS origin and as the base URL in password-reset links. |
| `NODE_ENV`           | No              | Set to `production` to disable pretty logging and error stack output.                                  |

The server reads `FRONTEND_URL` when it configures CORS, so it fails to start if
that variable is not set.

A template with the same keys and no values is in `.env.example`.

### Run

```bash
npm run dev    # nodemon, reloads on change
npm start      # plain node
npm run lint   # ESLint
```

## API endpoints

All responses are JSON in the shape `{ status, message, data }`, except `204 No
Content` responses. Routes marked **Bearer** require an `Authorization: Bearer
<accessToken>` header; routes marked **Cookie** read an httpOnly cookie set at login
instead. All `/auth` routes are rate limited.

| Method | Path                    | Auth                    | Description                                                                                                                 |
| ------ | ----------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/`                     | No                      | Service status check. Confirms the API is reachable.                                                                        |
| POST   | `/auth/register`        | No                      | Register with `email` and `password`. Returns the created user.                                                             |
| POST   | `/auth/login`           | No                      | Log in. Returns an access token and sets the `refreshToken` and `sessionId` cookies.                                        |
| POST   | `/auth/logout`          | Cookie (`sessionId`)    | Delete the session and clear both cookies. Returns `204`.                                                                   |
| GET    | `/auth/session`         | Cookie (`refreshToken`) | Rotate the session and return a fresh access token and the user.                                                            |
| POST   | `/auth/forgot-password` | No                      | Send a password-reset link to `email`. Always responds `200`, whether or not the account exists.                            |
| POST   | `/auth/reset-password`  | No                      | Set a new `password` using the `token` from the reset email. Invalidates all sessions.                                      |
| GET    | `/users/me`             | Bearer                  | Return the authenticated user's profile.                                                                                    |
| PATCH  | `/users/me`             | Bearer                  | Update any of `name`, `avatar`, `email`, `password`.                                                                        |
| GET    | `/notes`                | Bearer                  | List the user's notes. Query: `search`, `tag`, `page` (default `1`), `perPage` (default `10`). Returns pagination metadata. |
| POST   | `/notes`                | Bearer                  | Create a note from `title`, `content` and optional `tag`.                                                                   |
| GET    | `/notes/:noteId`        | Bearer                  | Return one note owned by the user.                                                                                          |
| PATCH  | `/notes/:noteId`        | Bearer                  | Update `title`, `content` or `tag`. At least one field is required.                                                         |
| DELETE | `/notes/:noteId`        | Bearer                  | Delete a note. Returns `204`.                                                                                               |

### Request constraints

- `email` must be a valid address; `password` is 6–100 characters.
- Note `title` is 1–50 characters, `content` is at least 1 character, `tag` is up to
  50 characters and may be null or empty.
- Profile `name` is 2–50 characters and `avatar` must be a URI.
- `:noteId` must be a valid MongoDB ObjectId, otherwise the API responds `400`.
- Password hashes and reset tokens are never included in a user payload.

## Tests

Unit tests run with [Vitest](https://vitest.dev), integration tests with
[supertest](https://github.com/ladjs/supertest) against an in-memory MongoDB.

```bash
npm test         # run the suite once
npm run test:watch   # watch mode
```

Unit tests cover the pure, dependency-free parts of the codebase:

- **Validation schemas** — `createNoteSchema` (title and content bounds, optional tag)
- **Middleware** — `isValidId` (ObjectId format check and the error it forwards)
- **Middleware** — `errorHandler` (log level by severity: a 401 or 404 is answered
  without logging, an error with no status is logged and answered as 500, and a 5xx is
  logged in production too)
- **Models** — the `sessions` TTL index (expires exactly at `refreshTokenValidUntil`,
  and `accessTokenValidUntil` is deliberately not indexed)
- **Utilities** — `ctrlWrapper` (error forwarding from async controllers)
- **Utilities** — `getAllowedOrigin` (origin normalisation: a trailing slash, a leftover
  path, host casing and a default port are all dropped, a non-default port and the scheme
  are kept, and an invalid or empty `FRONTEND_URL` throws with the variable and value named)
- **Startup and CORS** — `createApp` refuses to start on an invalid or empty
  `FRONTEND_URL`, and CORS answers the configured frontend with its own origin while
  never echoing a foreign `Origin` back

Integration tests exercise the full request chain — router, middleware, error
handler and database:

- **Authentication** — `POST /auth/register` (password is hashed before storage, never returned in the response, duplicate email rejected with 409)
- **Notes** — `GET /notes` without a token (401), and `PATCH /notes/:noteId` by a user who does not own the note (404, note left unchanged)

## Deployment

The API is deployed on [Render](https://render.com) as a web service running
`npm start`. Environment variables are configured in the Render dashboard rather
than from a `.env` file.
