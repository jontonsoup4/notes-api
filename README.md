# Collaborative Notes API

A local REST service for small teams. Each team has one owner, a membership list and shared plain-text notes. Members can edit each other's work. The original author and team owner can delete it.

Built with Node.js 22, strict TypeScript, Express 5, SQLite, Prisma 6, Zod, bcryptjs and signed JWTs. Vitest and Supertest exercise the HTTP API against migrated SQLite databases.

## Run locally

Use Node.js 22.14 or newer in the 22.x line and npm 10. With nvm, run `nvm install` in the project directory. The first installation needs network access for npm packages and Prisma engines. No database server or Docker setup is required.

```sh
npm ci
npm run env:init
npm run db:migrate
npm run db:seed
npm run dev
```

Open a second terminal and run `curl -fsS http://127.0.0.1:3000/health`. Expect `{"data":{"status":"ok"}}`. This checks process liveness only. The server listens on loopback. Stop it with Ctrl+C. To run compiled JavaScript, use `npm run build` followed by `npm start`. On SIGINT or SIGTERM the server stops accepting requests, drains connections and disconnects Prisma, with a ten-second deadline.

### Configuration and database

`npm ci` generates Prisma Client. `npm run env:init` reads `.env.example` and writes a private `.env` with a random signing key and demo password. It refuses to overwrite an existing file. For manual setup, copy the example and fill in the blank values. Exported environment variables take precedence.

| Variable          | Local value or constraint                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`    | `file:./dev.db` resolves to `prisma/dev.db`                                                                        |
| `PORT`            | 3000 by default, range 1–65535                                                                                     |
| `JWT_SECRET`      | Required, 64 hex digits. Generate manually with `node -p "require('node:crypto').randomBytes(32).toString('hex')"` |
| `JWT_TTL_SECONDS` | 3600 by default, range 1–86400                                                                                     |
| `DEMO_PASSWORD`   | Used only by the development seed. Same rules as registration                                                      |

`npm run db:migrate` applies pending SQL migrations with `prisma migrate deploy`. Run it again after pulling schema changes. For schema development use `npx prisma migrate dev --name describe_change`, inspect the SQL, and commit the migration and schema together. Preserve the partial owner index and role check when rebuilding the membership table.

Seeding is optional. It runs in one transaction, skips any database with users and refuses to run under `NODE_ENV=production`. **Development credentials only.** Use the generated `DEMO_PASSWORD` in your local `.env` for all three accounts. Changing the file later does not reset stored passwords.

| Login           | Product | Support |
| --------------- | ------- | ------- |
| ada@example.com | Owner   | —       |
| ben@example.com | Member  | Member  |
| cam@example.com | —       | Owner   |

## Try a complete workflow

Use Bash with curl and jq. The example creates two fresh accounts with a temporary password, signs both in, adds a teammate, and reads back the teammate's note. It works with or without the seed.

```bash
set -euo pipefail
api=http://127.0.0.1:3000/api/v1
suffix=$(node -p "require('node:crypto').randomUUID()")
password=$(node -p "require('node:crypto').randomBytes(18).toString('hex')")
owner="owner-$suffix@example.com"
member="member-$suffix@example.com"

register_and_login() {
  local body
  body=$(jq -nc --arg e "$1" --arg p "$password" '{email:$e,password:$p}')
  curl -fsS "$api/auth/register" -H 'Content-Type: application/json' -d "$body" >/dev/null
  curl -fsS "$api/auth/login" -H 'Content-Type: application/json' -d "$body" | jq -er '.data.token'
}

owner_token=$(register_and_login "$owner")
member_token=$(register_and_login "$member")
owner_header="Authorization: Bearer $owner_token"
member_header="Authorization: Bearer $member_token"
json='Content-Type: application/json'

curl -fsS "$api/auth/me" -H "$owner_header" | jq .
team_id=$(curl -fsS "$api/teams" -H "$owner_header" -H "$json" \
  -d '{"name":"Research"}' | jq -er '.data.id')
team="$api/teams/$team_id"

curl -fsS "$team/members" -H "$owner_header" -H "$json" \
  -d "$(jq -nc --arg e "$member" '{email:$e}')" | jq .
curl -fsS "$team/notes" -H "$member_header" -H "$json" \
  -d '{"title":"Meeting notes","content":"Review interview questions."}' | jq .
curl -fsS "$team/notes?search=meeting&page=1&limit=10" -H "$owner_header" | jq .
```

The last response should have one result with the member's `authorId` and `pagination.total` equal to 1.

## HTTP contract

Except for `GET /health`, all paths below start with `/api/v1`. Send JSON bodies with `Content-Type: application/json`. Register first, then log in and send `Authorization: Bearer <token>` on all remaining routes. Expired tokens require a fresh login. Registration and login share a limit of 30 requests per IP per 15 minutes.

| Method | Path                             | Input and successful result                           |
| ------ | -------------------------------- | ----------------------------------------------------- |
| POST   | `/auth/register`                 | `email, password` → 201 public profile                |
| POST   | `/auth/login`                    | `email, password` → 200 `token, expiresIn` in seconds |
| GET    | `/auth/me`                       | 200 public profile                                    |
| POST   | `/teams`                         | `name` → 201 team with creator enrolled as owner      |
| GET    | `/teams`                         | 200 joined teams                                      |
| GET    | `/teams/:teamId`                 | 200 team                                              |
| GET    | `/teams/:teamId/members`         | 200 memberships with role, join date and public user  |
| POST   | `/teams/:teamId/members`         | Registered `email` → 201 membership                   |
| DELETE | `/teams/:teamId/members/:userId` | 204 removes the membership                            |
| POST   | `/teams/:teamId/notes`           | `title, content` → 201 note                           |
| GET    | `/teams/:teamId/notes`           | Optional `search, page, limit` → 200 page             |
| GET    | `/teams/:teamId/notes/:noteId`   | 200 note                                              |
| PATCH  | `/teams/:teamId/notes/:noteId`   | `title`, `content` or both → 200 updated note         |
| DELETE | `/teams/:teamId/notes/:noteId`   | 204 permanently removes the note                      |

Public profiles contain `id, email, createdAt`. A note contains `id, title, content, teamId, authorId, createdAt, updatedAt`. Dates are UTC ISO timestamps. IDs in paths must be UUIDs. The API assigns IDs, roles, authors and timestamps. Unknown body fields and empty patches fail validation.

- Emails are trimmed, lowercased and capped at 254 characters. Passwords require at least 10 characters and at most 72 UTF-8 bytes to avoid bcrypt truncation. Hashing uses cost 12.
- Team names and titles are trimmed and must contain 1–100 and 1–200 characters respectively. Content preserves whitespace and may be empty, up to 50,000 characters. The JSON body limit is 256 KiB.
- Search accepts 1–200 trimmed characters. Prisma uses SQLite `LIKE` on title or content with ASCII case folding. `%` and `_` act as pattern wildcards. Results sort by `updatedAt DESC, id ASC`. Pages start at 1 and run up to 1,000,000. Limit defaults to 20 and ranges from 1 to 100. Only these three query keys are accepted on the note list.

Success responses wrap the result in `data`. Deletion returns an empty body. A page beyond the last match returns an empty array with the original totals.

```json
{
  "data": [],
  "pagination": { "page": 2, "limit": 20, "total": 5, "totalPages": 1 }
}
```

Validation errors identify the offending field without echoing its value.

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request data",
    "details": [{ "path": "title", "code": "too_small" }]
  }
}
```

Other errors use the same envelope without `details`. Status codes include 400 for malformed input, 401 for authentication failure, 403 for denied actions within a team, 404 for missing or inaccessible resources, 409 for duplicate emails or memberships, 413 for oversized JSON, 415 for unsupported encodings, 429 for throttling and 500 for unexpected failures.

## Permissions and scope

| Operation                               | Owner | Member   | Signed-in outsider |
| --------------------------------------- | ----- | -------- | ------------------ |
| View team, roster and notes             | Yes   | Yes      | 404                |
| Create or edit a note                   | Yes   | Yes      | 404                |
| Delete a note                           | Any   | Own only | 404                |
| Add an existing user or remove a member | Yes   | 403      | 404                |
| Remove the owner                        | 403   | 403      | 404                |

Anyone signed in can create a team. Members see each other's email addresses. Owners add registered users directly and can learn whether a supplied email exists. There is no invitation, ownership transfer, self-removal, user deletion or team deletion endpoint.

JWTs identify the user by subject and expire after the configured lifetime. Middleware checks the HS256 signature, expiration and current user. Roles live in SQLite. A protected team operation reads membership in the same transaction as the work. All note lookups and mutations constrain both IDs, even for someone who belongs to both teams. The team list filters directly by membership. Removing a member takes effect on subsequent requests with the same token. Their notes retain attribution, and the owner can delete them.

## Schema and indexes

```mermaid
erDiagram
    User ||--o{ TeamMember : joins
    Team ||--|{ TeamMember : includes
    Team ||--o{ Note : contains
    User ||--o{ Note : authors
    User {
        string id PK
        string email UK
        string passwordHash
        datetime createdAt
        datetime updatedAt
    }
    Team {
        string id PK
        string name
        datetime createdAt
        datetime updatedAt
    }
    TeamMember {
        string teamId PK, FK
        string userId PK, FK
        string role
        datetime createdAt
        datetime updatedAt
    }
    Note {
        string id PK
        string teamId FK
        string authorId FK
        string title
        string content
        datetime createdAt
        datetime updatedAt
    }
```

Prisma generates UUIDs independently of insert order. They cost more index space than integer keys. Access checks apply regardless of how a client obtained an ID.

- Unique normalized email handles duplicate registration, including concurrent attempts. The membership primary key `(teamId, userId)` prevents duplicates and supports roster reads. A separate `userId` index supports finding a user's teams.
- One nested write creates the team and owner atomically. The migration adds a role check and a partial unique index for `OWNER`. SQLite enforces at most one owner. The creation and removal rules keep at least one through the API.
- `(teamId, updatedAt DESC, id ASC)` matches the note filter and sort. The UUID breaks timestamp ties. `authorId` indexes the foreign key. Deleting a team at the database level cascades to notes and memberships. Users with either reference are protected by restrictive foreign keys. Notes reference users independently of membership.

## Project layout and checks

| Location                                       | Responsibility                                                                                  |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `src/app.ts`, `src/server.ts`                  | Express factory and separate process lifecycle                                                  |
| `src/config/`, `src/middleware/`, `src/utils/` | Validated settings, client, authentication and errors                                           |
| `src/modules/{auth,teams,notes}/`              | Route handlers, Zod schemas and business services. Team access checks live in `teams/access.ts` |
| `prisma/`                                      | Schema, versioned SQL migrations and development seed                                           |
| `scripts/init-env.mjs`                         | Exclusive creation of local configuration                                                       |
| `tests/`                                       | Database setup, fixture helpers and HTTP suites                                                 |

```sh
npm run typecheck
npm run build
npm run lint
npm run format:check
npm test
npm run test:coverage
```

Run `npm run format` to rewrite formatting. Tests need only `npm ci`. Each test file runs in a fork with a new temporary directory, generated signing secret and absolute SQLite URL set before application imports. The setup runs the committed migrations and removes only its own directory on teardown. Each scenario creates its own accounts and teams. Team and note fixtures issue signed tokens directly to avoid repeated password hashing. The auth suite exercises actual registration and login. Coverage measures `src` except process startup.

## Three design decisions

### 1. SQLite and Prisma

The reviewer needs persistent relational data on a laptop. SQLite gives transactions, foreign keys and a single local file. Prisma generates typed queries and captures migration history. Handwritten SQL would reduce tooling and expose SQLite features directly, at the cost of manual result mapping. Prisma adds an engine download and the custom owner constraint still needs reviewed SQL. Two scoped npm overrides keep Prisma 6's configuration dependencies on patched releases. Recheck them when upgrading Prisma.

SQLite serializes writes. Long searches in transactions can delay other requests. I would move to PostgreSQL for multiple service instances or sustained write contention, then revisit isolation, locking and migration SQL. A provider switch alone would be insufficient.

### 2. Team access with durable authorship

Small teams need shared editing and predictable deletion. Per-note grants would support private notes but add a second permissions lifecycle. Embedding roles in tokens would let old memberships survive removal. A current membership lookup costs a database read and keeps the authorization rule easy to test. Per-note grants become useful if the product adds restricted drafts or guest access.

### 3. Feature modules with small HTTP handlers

Each router keeps its short controller functions beside the paths. Services own database operations and permission rules. This lets tests call the same Express app as the server and keeps a note change local to one feature. A global controller layer or repository per table would add indirection for this single data source. Services are coupled to Prisma and some parsing repeats. I would extract a storage boundary if a second backend or complex shared queries justified it.

## Known limits and next steps

1. **Prevent lost edits first.** Concurrent updates to the same field are last-write-wins. Add a version column and conditional updates so stale editors see a conflict. Add revision history and recoverable deletion once retention and cleanup rules are defined. Current deletion is permanent.
2. **Before public deployment**, add verified invitations, revocable sessions with rotating refresh tokens, TLS termination, shared throttling and an audit trail. Today the limit is in memory per process and there is no individual token logout. These controls need session storage, delivery infrastructure and an explicit privacy policy.
3. **Automate releases** with CI for migrations, lint, types and tests. Add request IDs, latency and error metrics, readiness probes and tested backups before operating a hosted instance. The local assessment has no deployment target.
4. **Scale on evidence.** Offset pages can shift between requests and substring search can scan a team's notes. Introduce cursor pagination and full-text indexing when collections grow. Measure write contention before paying the operational cost of PostgreSQL.
