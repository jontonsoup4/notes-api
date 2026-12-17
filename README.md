# Collaborative Notes API

A local REST service for small teams. Each team has one owner, a membership list and shared plain-text notes. Members can edit each other's work and recover earlier revisions. The original author and team owner can delete and recover entire notes.

Built with Node.js 24, strict TypeScript, Express 5, SQLite, Prisma 8, Zod, bcryptjs and signed JWTs. Vitest and Supertest exercise the HTTP API against migrated SQLite databases.

## Run locally

Use Node.js 24.11 or newer in the 24.x line and npm. With nvm, run `nvm install` in the project directory. Prisma uses Node's built-in SQLite driver. No database server or Docker setup is required.

```sh
npm ci
npm run env:init
npm run db:migrate
npm run db:seed
npm run dev
```

Open a second terminal and run `curl -fsS http://127.0.0.1:3000/health`. Expect `{"data":{"status":"ok"}}`. This checks process liveness only. The server listens on loopback. Stop it with Ctrl+C. To run compiled JavaScript, use `npm run build` followed by `npm start`. On SIGINT or SIGTERM the server stops accepting requests, drains connections and disconnects Prisma, with a ten-second deadline.

### Test all 18 endpoints in your browser

Open [Folio at /demo/](http://127.0.0.1:3000/demo/) on the API port. Express serves a small Vite and React app on the same origin. **Use test data.** Actions change the configured database. The app stores the login token in the tab's session storage.

1. Create an account to exercise registration, login and profile lookup. Alternatively, select a seeded email and enter the `DEMO_PASSWORD` used when seeding. Click the connection badge to repeat the health check or your email to reload your profile.
2. Create a team. In **Members**, invite a second email. Copy the team ID and one-time token into **Join team** in a separate tab signed in as that user. The invitation appears only in the owner's dialog.
3. Create a note, search for it and open it in both tabs. Save different edits in each. The second save returns `409`. Compare the latest text with your draft, choose **Keep draft for review**, merge the edits and save.
4. Open **History** to restore an earlier revision. As the author or owner, move the note to **Trash**, select it there and use **Recover**. Finally, remove the second member from **Members** as the owner.
5. Open **API inspector** to see the last 25 requests, including method, path, status, elapsed time and JSON. Passwords, bearer credentials and invitation tokens are redacted. Note text and emails remain visible. **Endpoints** checks off each route on a successful response. Sign out and switch accounts in the same tab to cover both roles. Signing out clears request details but keeps the checklist until you clear it or reload.

`npm run dev` builds the UI once, then watches the API. After changing `web/`, run `npm run build:web` and refresh. Use `npm run dev:api` to skip the frontend build. `npm run build` includes both the backend and the demo.

### Configuration and database

`npm run env:init` reads `.env.example` and writes a private `.env` with a random signing key and demo password. It refuses to overwrite an existing file. For manual setup, copy the example and fill in the blank values. Exported environment variables take precedence.

| Variable          | Local value or constraint                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`    | `file:./dev.db` resolves to `prisma/dev.db`                                                                        |
| `PORT`            | 3000 by default, range 1–65535                                                                                     |
| `JWT_SECRET`      | Required, 64 hex digits. Generate manually with `node -p "require('node:crypto').randomBytes(32).toString('hex')"` |
| `JWT_TTL_SECONDS` | 3600 by default, range 1–86400                                                                                     |
| `DEMO_PASSWORD`   | Used only by the development seed. Same rules as registration                                                      |

`npm run db:migrate` runs `prisma db migrate` to create the SQLite file and apply pending migrations. Run it again after pulling database changes. The CLI and app share the same path resolution. Absolute URLs such as `file:/tmp/notes.db` also work.

Seeding is optional. It runs in one transaction, skips any database with users and refuses to run under `NODE_ENV=production`. **Development credentials only.** Use the generated `DEMO_PASSWORD` in your local `.env` for all three accounts. Changing the file later does not reset stored passwords.

| Login           | Product | Support |
| --------------- | ------- | ------- |
| ada@example.com | Owner   | —       |
| ben@example.com | Member  | Member  |
| cam@example.com | —       | Owner   |

### Change the Prisma contract

This project pins the Prisma CLI to `8.0.0-rc.43` and the `@prisma/orm-*` packages to `8.0.0-rc.28`. Prisma 8 is a release candidate and SQLite support is in Early Access. Check [Prisma's versioning guidance](https://www.prisma.io/docs/versioning-and-support) before upgrading these packages together.

The generated contract and types are checked in, so a clean install needs no generation step. After editing `prisma/contract.prisma`, run the following against your development database.

```sh
npm run db:generate
npx prisma migration plan --name describe-change
# Review the new migration under prisma/migrations/app/ before applying it.
npx prisma migration check
npm run db:migrate
npx prisma db verify
npm test
```

`npm run db:generate` runs `prisma contract emit`. Commit the contract, both files in `src/config/generated/` and the changes under `prisma/migrations/` together. The initial migration uses SQL for the role check, partial owner index and descending note index. Preserve them when rebuilding either table. If you edit a new `migration.ts` by hand, run `node path/to/migration.ts` to regenerate its artifacts before checking and applying it.

## Try a complete workflow

Use Bash with curl and jq. The example creates two fresh accounts with a temporary password, signs both in, issues and accepts an invitation, and reads back the teammate's note. It works with or without the seed.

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

invite_token=$(curl -fsS "$team/invitations" -H "$owner_header" -H "$json" \
  -d "$(jq -nc --arg e "$member" '{email:$e}')" | jq -er '.data.token')
curl -fsS "$team/invitations/accept" -H "$member_header" -H "$json" \
  -d "$(jq -nc --arg t "$invite_token" '{token:$t}')" | jq .
curl -fsS "$team/notes" -H "$member_header" -H "$json" \
  -d '{"title":"Meeting notes","content":"Review interview questions."}' | jq .
curl -fsS "$team/notes?search=meeting&page=1&limit=10" -H "$owner_header" | jq .
```

The last response should have one result with the member's `authorId` and `pagination.total` equal to 1.

### Edit without losing changes

New notes and notes upgrading from an unversioned schema start at version 1. Keep the version from the note you read. Send it in the PATCH body or as `?version=1` on DELETE. A missing or invalid version returns 400. Run this example in the same shell as the workflow above.

```bash
note=$(curl -fsS "$team/notes" -H "$member_header" | jq -er '.data[0]')
url="$team/notes/$(jq -r '.id' <<<"$note")"
patch=$(jq -c '{version, content:"Updated questions"}' <<<"$note")
edited=$(curl -fsS -X PATCH "$url" -H "$member_header" -H "$json" -d "$patch" | jq -er '.data')
jq '{title, content, version}' <<<"$edited"
```

The database checks the team, note ID and version in the write itself. Each successful edit increments the version, even for a single-field change. If two clients submit the same version, only one can save. A stale edit, delete or restore on an active note returns `409 VERSION_CONFLICT`. Fetch the note again, reconcile your draft with the latest text and submit the merged change with the new version. Blindly retrying with a newer number could overwrite the other editor's work.

### Recover a previous version

Continue the example above. The first edit saved the original title and content as revision 1. Restoring it creates version 3 and preserves version 2 in history.

```bash
history=$(curl -fsS "$url/revisions" -H "$member_header")
jq '.data' <<<"$history"
restore=$(jq -c '{version:.currentVersion}' <<<"$history")
curl -fsS -X POST "$url/revisions/1/restore" -H "$member_header" -H "$json" \
  -d "$restore" | jq '.data | {title, content, version}'
```

To recover a deleted note, find its ID and current version in `GET /teams/:teamId/notes?deleted=true`. Use the same history and restore calls with that ID. Choose the first revision in the list to recover the last active text. Only the original author and team owner can see or recover deleted notes, and both need current membership.

## Three design decisions

### 1. SQLite and Prisma

SQLite gives the service transactions, foreign keys and a single local file. Prisma 8's SQLite client uses the generated contract for typed queries. The app uses `db.transaction` to keep membership checks and protected operations together. The migration history captures the schema, including SQLite constraints that need handwritten SQL. Tests exercise these constraints against a freshly migrated file.

SQLite serializes writes. Long searches in transactions can delay other requests. I would move to PostgreSQL for multiple service instances or sustained write contention, then revisit isolation, locking and migration SQL. A provider switch alone would be insufficient.

### 2. Team access with durable authorship

I kept authorship separate from membership so removing a teammate preserves their notes and immediately ends their access. The owner can still delete those notes. A member can replace the entire text in one edit. I chose full snapshots because recovery takes a single lookup and works even if an older revision is later pruned. The tradeoff is an extra write and storage proportional to the size of each saved note.

I chose a separate invitation token because anyone can register an email address here. Claiming a teammate's email alone cannot grant access. The owner must deliver the token privately, which is practical for a local demo but shifts the responsibility for identifying the recipient to the owner.

Embedding roles in login tokens would let old memberships survive removal. Checking membership on every request costs one database read and keeps the authorization rule easy to test. I would consider per-note grants if the product added restricted drafts or guest access.

### 3. Feature modules with small HTTP handlers

Each router keeps its short controller functions beside the paths. Services own database operations and permission rules. This lets tests call the same Express app as the server and keeps a note change local to one feature. A global controller layer or repository per table would add indirection for this single data source. Services are coupled to Prisma and some parsing repeats. I would extract a storage boundary if a second backend or complex shared queries justified it.

## HTTP contract

Except for `GET /health`, all paths below start with `/api/v1`. Send JSON bodies with `Content-Type: application/json`. Register first, then log in and send `Authorization: Bearer <token>` on all remaining routes. Expired tokens require a fresh login. Registration and login share a limit of 30 requests per IP per 15 minutes.

| Method | Path                                                       | Input and successful result                                         |
| ------ | ---------------------------------------------------------- | ------------------------------------------------------------------- |
| POST   | `/auth/register`                                           | `email, password` → 201 public profile                              |
| POST   | `/auth/login`                                              | `email, password` → 200 `token, expiresIn` in seconds               |
| GET    | `/auth/me`                                                 | 200 public profile                                                  |
| POST   | `/teams`                                                   | `name` → 201 team with creator enrolled as owner                    |
| GET    | `/teams`                                                   | 200 joined teams                                                    |
| GET    | `/teams/:teamId`                                           | 200 team                                                            |
| GET    | `/teams/:teamId/members`                                   | 200 memberships with role, join date and public user                |
| POST   | `/teams/:teamId/invitations`                               | `email` → 201 `token, expiresAt`                                    |
| POST   | `/teams/:teamId/invitations/accept`                        | Invitation `token` → 201 membership                                 |
| DELETE | `/teams/:teamId/members/:userId`                           | 204 removes the membership                                          |
| POST   | `/teams/:teamId/notes`                                     | `title, content` → 201 note                                         |
| GET    | `/teams/:teamId/notes`                                     | Optional `search, page, limit, deleted` → 200 page                  |
| GET    | `/teams/:teamId/notes/:noteId`                             | 200 note                                                            |
| PATCH  | `/teams/:teamId/notes/:noteId`                             | `version` and at least one of `title, content` → 200 updated note   |
| DELETE | `/teams/:teamId/notes/:noteId`                             | Required `?version=N` → 204 moves the note to trash                 |
| GET    | `/teams/:teamId/notes/:noteId/revisions`                   | Optional `page, limit` → 200 previous versions and `currentVersion` |
| POST   | `/teams/:teamId/notes/:noteId/revisions/:revision/restore` | Current `version` in JSON → 200 restored note                       |

Public profiles contain `id, email, createdAt`. A note contains `id, title, content, teamId, authorId, version, createdAt, updatedAt, deletedAt`. Dates are UTC ISO timestamps. Team, user and note IDs are UUIDs. Revision numbers are positive integers. The API assigns IDs, roles, authors and timestamps. Unknown body fields and empty patches fail validation.

- Emails are trimmed, lowercased and capped at 254 characters. Passwords require at least 10 characters and at most 72 UTF-8 bytes to avoid bcrypt truncation. Hashing uses cost 12.
- Team names and titles are trimmed and must contain 1–100 and 1–200 characters respectively. Content preserves whitespace and may be empty, up to 50,000 characters. Team names, titles, content and search terms must be well-formed Unicode without NUL characters. The JSON body limit is 256 KiB.
- Search accepts 1–200 trimmed characters. Prisma uses SQLite `LIKE` on title or content with ASCII case folding. `%` and `_` act as pattern wildcards. Results sort by `updatedAt DESC, id ASC`. Pages start at 1 and run up to 1,000,000. Limit defaults to 20 and ranges from 1 to 100. The note list defaults to `deleted=false`. Set `deleted=true` to search only accessible deleted notes. Ordinary note reads, edits and deletes return 404 for deleted notes.

**Revision history** lists prior active versions newest first. Each entry includes `noteId, version, title, content, archivedAt, archivedById`. The archive fields record when and by whom the previous text was replaced or deleted. A new note starts with empty history. Migration preserves existing notes and cannot reconstruct earlier edits.

Edits, deletions and restores increment the current version. The conditional update and snapshot commit together. Restoring copies the chosen title and content into the same note, retains authorship and clears `deletedAt`. A deleted state has a version for conflict checks but adds no duplicate text to history, so revision numbers can have gaps. The restore URL identifies the historical version to read. The body identifies the current version to replace.

Success responses wrap the result in `data`. Deletion returns an empty body. A page beyond the last match returns an empty array with the original totals.

```json
{
  "data": [],
  "pagination": { "page": 2, "limit": 20, "total": 5, "totalPages": 1 }
}
```

Validation errors give a field path, machine-readable code and corrective message without echoing field values. `$` refers to the whole input. Up to ten unsupported fields are reported, with unusual or oversized names shown as `$`.

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request data",
    "details": [{ "path": "title", "code": "too_small", "message": "Provide a non-blank title." }]
  }
}
```

Other errors use the same envelope without `details`. Status codes include 400 for malformed input, 401 for authentication failure, 403 for denied actions within a team, 404 for missing or inaccessible resources, 409 for version conflicts, duplicate emails or memberships, 413 for oversized JSON, 415 for unsupported encodings, 429 for throttling and 500 for unexpected failures.

## Permissions and scope

| Operation                              | Owner | Member   | Signed-in outsider |
| -------------------------------------- | ----- | -------- | ------------------ |
| View team, roster and notes            | Yes   | Yes      | 404                |
| Create, edit or restore an active note | Yes   | Yes      | 404                |
| Delete a note or recover it from trash | Any   | Own only | 404                |
| Invite a teammate or remove a member   | Yes   | 403      | 404                |
| Remove the owner                       | 403   | 403      | 404                |

Anyone signed in can create a team. Members see each other's email addresses. Registration does not verify mailbox ownership. Treat email addresses as account labels. This local service has no mail delivery, ownership transfer, self-removal, user deletion or team deletion endpoint.

**Joining a team** requires two steps. The old direct `POST /teams/:teamId/members` route has been removed. Run `npm run db:migrate` on an existing Prisma 8 database before using invitations. Existing memberships are unchanged.

1. The owner creates an invitation for the intended email address and privately shares the team ID and one-time token with the teammate through a trusted channel. The response is the same whether the address is registered or available. Inviting a current member returns 409.
2. The recipient registers if needed, signs in with the matching account and accepts using the invitation token in the JSON body. Their login JWT stays in the Authorization header. A valid token grants the MEMBER role. A well-formed token that is expired, replaced, used, or supplied for another email or team returns 404.

Each invitation expires after one hour. Only its SHA-256 digest is stored alongside the team, email and expiration. Reissuing for the same team and email immediately invalidates the old token. Issuing also removes expired invitations for that team. Acceptance consumes the token and creates membership in one transaction.

JWTs identify the user by subject and expire after the configured lifetime. Middleware checks the HS256 signature, expiration and current user. Roles live in SQLite. A protected team operation reads membership in the same transaction as the work. All note lookups and mutations constrain both IDs, even for someone who belongs to both teams. The team list filters directly by membership. Removing a member takes effect on subsequent requests with the same token. Their notes retain attribution, and the owner can delete them.

## Schema and indexes

```mermaid
erDiagram
    User ||--o{ TeamMember : joins
    Team ||--|{ TeamMember : includes
    Team ||--o{ Invitation : issues
    Team ||--o{ Note : contains
    User ||--o{ Note : authors
    Note ||--o{ NoteRevision : retains
    User ||--o{ NoteRevision : archives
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
    Invitation {
        string teamId PK, FK
        string email PK
        string tokenHash
        datetime expiresAt
    }
    NoteRevision {
        string noteId PK, FK
        int version PK
        string title
        string content
        string archivedById FK
        datetime archivedAt
    }
    Note {
        string id PK
        string teamId FK
        string authorId FK
        string title
        string content
        int version
        datetime deletedAt
        datetime createdAt
        datetime updatedAt
    }
```

Prisma generates UUIDs independently of insert order. They cost more index space than integer keys. Access checks apply regardless of how a client obtained an ID.

- Unique normalized email handles duplicate registration, including concurrent attempts. The membership primary key `(teamId, userId)` prevents duplicates and supports roster reads. A separate `userId` index supports finding a user's teams.
- One transaction creates the team and owner atomically. The migration adds a role check and a partial unique index for `OWNER`. SQLite enforces at most one owner. The creation and removal rules keep at least one through the API.
- `(teamId, updatedAt DESC, id ASC)` matches the note filter and sort. The UUID breaks timestamp ties. `authorId` indexes the foreign key. Deleting a team at the database level cascades to notes and memberships. Users with either reference are protected by restrictive foreign keys. Notes reference users independently of membership.

## Project layout and checks

| Location                                       | Responsibility                                                                                  |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `src/app.ts`, `src/server.ts`                  | Express factory and separate process lifecycle                                                  |
| `src/config/`, `src/middleware/`, `src/utils/` | Validated settings, client, authentication and errors                                           |
| `src/modules/{auth,teams,notes}/`              | Route handlers, Zod schemas and business services. Team access checks live in `teams/access.ts` |
| `web/`                                         | Vite and React notes demo, typed API client and request inspector                               |
| `prisma.config.ts`                             | SQLite connection, contract source and generated output paths                                   |
| `prisma/`                                      | Prisma contract, migration history, legacy import and development seed                          |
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

Run `npm run format` to rewrite formatting. Tests need only `npm ci`. Each test file runs in a fork with a new temporary directory, generated signing secret and absolute SQLite URL set before application imports. The setup runs the committed migrations and removes only its own directory on teardown. Each scenario creates its own accounts and teams. Team and note fixtures issue signed tokens directly to avoid repeated password hashing. The auth suite exercises actual registration and login. The demo suite checks the built assets, calls every endpoint through the browser client and verifies credential redaction. Coverage measures `src` except process startup.

## Known limits and next steps

1. **Set retention rules.** The local service retains deleted notes and prior versions indefinitely. Removing sensitive text from an active note leaves it in history, accessible to current and future members. Define retention periods, storage quotas and permanent erasure before hosting.
2. **Before public deployment**, verify mailbox ownership, automate private invitation delivery and add revocable sessions with rotating refresh tokens, TLS termination, shared throttling and an audit trail. Today the limit is in memory per process and there is no individual token logout. These controls need session storage, delivery infrastructure and an explicit privacy policy.
3. **Automate releases** with CI for migrations, lint, types and tests. Add request IDs, latency and error metrics, readiness probes and tested backups before operating a hosted instance. The local assessment has no deployment target.
4. **Scale on evidence.** Offset pages can shift between requests and substring search can scan a team's notes. Introduce cursor pagination and full-text indexing when collections grow. Measure write contention before paying the operational cost of PostgreSQL.
