# Collaborative Notes API

A local REST service for small teams. Each team has one owner, a membership list and shared plain-text notes. Members can edit each other's work and recover earlier revisions. The original author and team owner can move notes to trash and recover them for up to 30 days. Only the owner can empty the team's trash early.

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

For the API alone, replace `npm run dev` with `npm run dev:api`. You can skip the seed if you plan to register your own accounts.

Open a second terminal and run `curl -fsS http://127.0.0.1:3000/health`. Expect `{"data":{"status":"ok"}}`. After startup, `/health` reports process liveness only.

Before listening, the server checks file access, compares the stored Prisma `app` storage and profile hashes with the generated contract, verifies every expected table and column name, and runs a Prisma query. A missing or incompatible signature stops startup. Check `DATABASE_URL` and file permissions, apply pending migrations with `npm run db:migrate` and use `npx prisma db verify` for a deeper schema check.

The server listens on loopback. Stop it with Ctrl+C. To run compiled JavaScript, use `npm run build` followed by `npm start`. On SIGINT or SIGTERM the server stops accepting requests, drains connections and disconnects Prisma, with a ten-second deadline.

### Test in your browser

Open the demo app ([/demo/](http://127.0.0.1:3000/demo/)) on the API port. Express serves a small Vite and React app on the same origin. **Use test data.** Actions change the configured database. The app stores the login token in the tab's session storage.

1. Create an account to exercise registration, login and profile lookup. Alternatively, select a seeded email and enter the `DEMO_PASSWORD` used when seeding. Click the connection badge to repeat the health check or your email to reload your profile.
2. Create a team. Open **Manage team → Invitations**. Create a test invitation, reissue it and revoke it, then invite a second email. Copy the team ID and one-time token into **Join team** in a separate tab signed in as that user. The invitation appears only in the owner's dialog.
3. Create a note, search for it and open it in both tabs. Save different edits in each. The second save returns `409`. Compare the latest text with your draft, choose **Keep draft for review**, merge the edits and save.
4. Open **History** and compare the current text with a saved revision. If a teammate saves again before you confirm, the dialog refreshes and asks you to review the new version. Restoring an older revision of an active note asks before discarding a draft. As the author or owner, move the note to **Trash**, select it there and choose **Recover** → **Recover latest version**. Check that the version stays the same and **History** becomes available again. To test concurrent recovery, leave an unsaved draft open as the author and trash the note from the owner’s tab. In the author’s tab, open **History** and recover the note. The demo keeps the draft and shows the recovered text for comparison before you save.
5. In a disposable team, trash the test note again. As the owner, open **Trash** and confirm **Empty Trash**. This permanently removes every trashed note in that team, including all revisions. Members can recover their own notes until deletion, but only owners see this button. Use **Manage team → Members** to remove a member. Reinvite them and have them rejoin.
6. In **Manage team → Settings**, rename the disposable team and transfer ownership to the other member. The former owner can now leave. In the new owner’s tab, reopen **Manage team** to refresh the role, then expand **Delete team** in **Settings** and type the current team name to confirm permanent deletion.
7. Open **API inspector** to see the last 25 requests, including method, path, status, elapsed time and JSON. Passwords, bearer credentials and invitation tokens are redacted. Note text and emails remain visible. **Endpoints** checks off each route on a successful response. Sign out and switch accounts in the same tab to cover both roles. Signing out clears request details but keeps the checklist until you clear it or reload.

`npm run dev` builds the UI once, then watches the API. After changing `web/`, run `npm run build:web` and refresh. `npm run build` includes both the backend and the demo.

## Design decisions

### 1. SQLite with a typed database contract

I chose SQLite so reviewers can start a transactional service with one local file. Prisma 8 gives me typed queries, a contract signature to check at startup and a SQLite driver built into Node. Its release-candidate status and early SQLite support add upgrade risk. For this local project I pinned the versions, committed the generated contract and tested migrations on empty databases. I would reassess the driver before hosting.

The migration includes handwritten SQL for the role check, the single-owner index and the note sort order. That gives SQLite the final say on those constraints, at the cost of maintaining them during table rebuilds.

### 2. Live membership and durable authorship

A login token identifies a user. Each team operation checks current membership in the same transaction as the work. This costs a read per operation and lets an owner revoke access immediately. A note keeps its author even after removal. If the author rejoins, they regain access and their original deletion rights.

Anyone can register an email label here. I require a separate one-time invitation so claiming someone's email alone cannot grant team access. Delivering the token privately is the owner's responsibility.

### 3. Concurrent editing and recovery

Two teammates can open the same note at once. The version tracks changes to the title or content. Each write checks the current version in the database update. The first save wins and the other editor gets a conflict so they can merge their draft. This adds a step for clients but prevents silent overwrites.

Moving a note to trash and recovering it leave the text unchanged. I track these transitions with a separate counter, `trashGeneration`. Otherwise a delayed delete could trash a note again just after someone recovered it. Checking both counters on deletes and restores works even when two transitions have identical timestamps.

An authorized edit can still erase useful work. I store the previous text in the same transaction as the change. Full snapshots make restoration a single lookup and let the database roll back an edit if archiving fails. I keep the newest 100 snapshots per note to bound storage while preserving recent edits. This costs an extra write per change and trades older history for a predictable limit.

## Running the tests

After `npm ci`, run `npm test`. The suite creates and migrates temporary SQLite databases, so it needs no `.env` or running server. It covers concurrent registration and edits, team isolation, ownership transfer and rollback, invitation revocation, leaving, team deletion, member removal and rejoining, version bounds, unchanged saves, version preservation and delayed requests across repeated trash cycles, revision pruning, stale restore confirmations, trash expiry, owner-only purging, write throttling, rollback, startup failures and all 25 endpoints through the dashboard client.

For all checks, run the following from the project root.

```sh
npm run typecheck
npm run build
npm run lint
npm run format:check
npm run test:coverage
```

Coverage measures `src` except the server entry point, which is tested in child processes. Each test file runs in a fork with its own signing key and database. Team and note fixtures sign tokens directly to avoid repeated password hashing. The authentication and demo suites exercise registration and login over HTTP. A React Testing Library test renders the workspace in jsdom against the real API and checks that an author can review and merge an unsaved draft after recovery.

## What I would change with more time

1. **Extend data retention controls.** Active notes retain up to 100 revisions with no time cutoff. Sensitive text can remain in history for current and future members. Before hosting, I would define an expiry window for those revisions and backups, add team storage quotas and share rate limits across instances.
2. **Verify identities and support sign-out across devices.** Registration returns 409 for a duplicate email, which discloses registered addresses. I would verify mailbox ownership, deliver invitations directly and introduce revocable sessions. Today, signing out clears the tab's token and a copied token remains valid until expiry.
3. **Automate checks and measure contention.** I would run the clean install, migrations, build and tests in CI. SQLite serializes writes and substring search can scan an entire team's notes. I would measure lock waits and search latency before adopting PostgreSQL or full-text indexing.

## Configuration and database

`npm run env:init` reads `.env.example` and writes a private `.env` with a random signing key and demo password. It refuses to overwrite an existing file. For manual setup, copy the example and fill in the blank values. Exported environment variables take precedence.

| Variable          | Local value or constraint                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`    | `file:./dev.db` resolves to `prisma/dev.db`                                                                        |
| `PORT`            | 3000 by default, range 1–65535                                                                                     |
| `JWT_SECRET`      | Required, 64 hex digits. Generate manually with `node -p "require('node:crypto').randomBytes(32).toString('hex')"` |
| `JWT_TTL_SECONDS` | 3600 by default, range 1–86400                                                                                     |
| `DEMO_PASSWORD`   | Used only by the development seed. Same rules as registration                                                      |

`npm run db:migrate` runs `prisma db migrate` to create the SQLite file and apply pending migrations. Run it again after pulling database changes. The CLI and app share the same path resolution. Absolute URLs such as `file:/tmp/notes.db` also work. On POSIX systems the Prisma CLI creates new databases with owner-only permissions. For a pre-existing local database, check its permissions and use `chmod 600 prisma/dev.db` if it should be private.

Seeding is optional. It runs in one transaction and skips any database with users. **Development credentials only.** All three accounts use the value of `DEMO_PASSWORD` at seed time.

| Login           | Product | Support |
| --------------- | ------- | ------- |
| ada@example.com | Owner   | —       |
| ben@example.com | Member  | Member  |
| cam@example.com | —       | Owner   |

### Reset the development database

**`npm run db:reset` permanently deletes all users, teams, memberships, invitations, notes, trash and revisions in the database selected by `DATABASE_URL`.** It keeps the schema and migration history. Check the target and back up anything you want to keep before running it.

To start fresh with the current `DEMO_PASSWORD`, run these commands in order. Skip the second command to leave the database empty. Both commands refuse to run under `NODE_ENV=production`.

```sh
npm run db:reset
npm run db:seed
```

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

New notes and notes upgrading from an unversioned schema start at version 1. Keep the version from the note you read. Send it in the PATCH body. Deleting or restoring a note also requires the `trashGeneration` you read. A missing or invalid version returns 400. Run this example in the same shell as the workflow above.

```bash
note=$(curl -fsS "$team/notes" -H "$member_header" | jq -er '.data[0]')
url="$team/notes/$(jq -r '.id' <<<"$note")"
patch=$(jq -c '{version, content:"Updated questions"}' <<<"$note")
edited=$(curl -fsS -X PATCH "$url" -H "$member_header" -H "$json" -d "$patch" | jq -er '.data')
jq '{title, content, version}' <<<"$edited"
```

The database checks the team, note ID and version in the write itself. A change to the title or content increments the version. A PATCH that leaves the trimmed title and exact content unchanged returns 200 with the existing note, timestamp and version. Restoring identical text to an active note behaves the same way. Both still require the current version. If two clients submit different edits against the same version, only one can save. A stale edit, delete or restore on an active note returns `409 VERSION_CONFLICT`. Fetch the note again, reconcile your draft with the latest text and submit the merged change with the new version. Blindly retrying with a newer number could overwrite the other editor's work.

### Recover a previous version

Continue the example above. The first edit saved the original title and content as revision 1. Restoring it creates version 3 and preserves version 2 in history.

```bash
history=$(curl -fsS "$url/revisions" -H "$member_header")
jq '{currentVersion, current, data}' <<<"$history"
restore=$(jq -c '{version:.currentVersion, trashGeneration:.current.trashGeneration}' <<<"$history")
curl -fsS -X POST "$url/revisions/1/restore" -H "$member_header" -H "$json" \
  -d "$restore" | jq '.data | {title, content, version}'
```

The history response includes `currentVersion` and `current` (title, content, deletion timestamp and `trashGeneration`) from the same transaction as the revision list. Review that text before confirming a restore. On a 409, reload history and confirm again. The demo never retries a write automatically.

### Recover a note from trash

Moving a note to trash and recovering it keep its version and history intact. Only the original author and team owner can see or recover a trashed note, and both need current membership. While the note is in trash, the revisions endpoint returns its latest text in `current`, its unchanged `currentVersion` and an empty list of earlier versions. Trying to recover an older revision returns 409.

For DELETE, send both values from the active note in the query string. For recovery, read the latest state from `GET /teams/:teamId/notes?deleted=true` or the revisions endpoint. Use the current version in the restore URL and send both values in the JSON body. Continue the Bash example above to trash and recover version 3.

```bash
state=$(curl -fsS "$url" -H "$member_header" | jq -er '.data | "version=\(.version)&trashGeneration=\(.trashGeneration)"')
curl -fsS -X DELETE "$url?$state" -H "$member_header"
history=$(curl -fsS "$url/revisions" -H "$member_header")
version=$(jq -er '.currentVersion' <<<"$history")
recover=$(jq -c '{version:.currentVersion, trashGeneration:.current.trashGeneration}' <<<"$history")
curl -fsS -X POST "$url/revisions/$version/restore" -H "$member_header" -H "$json" \
  -d "$recover" | jq '.data | {version, trashGeneration, deletedAt}'
```

The note returns at version 3 with `trashGeneration` 3 and `deletedAt` null. Replaying the original DELETE would now return `409 VERSION_CONFLICT`. After another deletion, the earlier recovery request also returns 409. Reload and review the note before confirming a new action.

### Trash retention and permanent deletion

A note expires 30 × 24 hours after its most recent move to trash. At that instant it disappears from trash searches and its history and restore endpoints return 404. Restoring before expiry cancels deletion. Moving the restored note to trash starts a fresh 30-day window.

The server removes expired rows at startup and every hour. If the service was offline, cleanup catches up on the next start. A failed sweep logs an error and retries at the next interval. **This policy also applies to existing trash.** Recover any older notes you want to keep before starting the updated server.

The team owner can send `DELETE /api/v1/teams/:teamId/trash` to empty the entire team's trash immediately. Send no body or query parameters. The operation covers all authors and pages and returns 204 even when the trash is already empty. The demo requires confirmation and disables the button while a search filter is applied.

Both deletion paths remove the note and cascade to all its revisions in SQLite. The API cannot undo this. Existing backups and responses already delivered to clients are outside this cleanup.

## HTTP contract

Except for `GET /health`, all paths below start with `/api/v1`. Send JSON bodies with `Content-Type: application/json`. Register first, then log in and send `Authorization: Bearer <token>` on all remaining routes. Expired tokens require a fresh login.

Registration and login share an in-memory limit of 30 requests per IP per 15 minutes. Authenticated team and note writes share a separate limit of 120 attempts per user per minute across all teams, including unchanged and rejected writes that reach the limiter. Reads remain available. A 429 includes `Retry-After` in seconds. Both counters reset on process restart. All `/api/v1` responses carry `Cache-Control: no-store`, including errors.

| Method | Path                                                       | Input and successful result                                       |
| ------ | ---------------------------------------------------------- | ----------------------------------------------------------------- |
| POST   | `/auth/register`                                           | `email, password` → 201 public profile                            |
| POST   | `/auth/login`                                              | `email, password` → 200 `token, expiresIn` in seconds             |
| GET    | `/auth/me`                                                 | 200 public profile                                                |
| POST   | `/teams`                                                   | `name` → 201 team with creator enrolled as owner                  |
| GET    | `/teams`                                                   | 200 joined teams                                                  |
| GET    | `/teams/:teamId`                                           | 200 team                                                          |
| PATCH  | `/teams/:teamId`                                           | Owner sends `name` → 200 renamed team                             |
| DELETE | `/teams/:teamId`                                           | Owner sends `confirmName` → 204 permanently deletes team          |
| POST   | `/teams/:teamId/ownership`                                 | Owner sends member `userId` → 204 transfers ownership             |
| DELETE | `/teams/:teamId/membership`                                | Member leaves the team → 204                                      |
| GET    | `/teams/:teamId/invitations`                               | Owner only → 200 pending invitations with email and expiry        |
| DELETE | `/teams/:teamId/invitations`                               | Owner sends `email` in JSON → 204 revokes current invitation      |
| GET    | `/teams/:teamId/members`                                   | 200 memberships with role, join date and public user              |
| POST   | `/teams/:teamId/invitations`                               | `email` → 201 `token, expiresAt`                                  |
| POST   | `/teams/:teamId/invitations/accept`                        | Invitation `token` → 201 membership                               |
| DELETE | `/teams/:teamId/members/:userId`                           | 204 removes the membership                                        |
| DELETE | `/teams/:teamId/trash`                                     | Owner only → 204 permanently empties the team's trash             |
| POST   | `/teams/:teamId/notes`                                     | `title, content` → 201 note                                       |
| GET    | `/teams/:teamId/notes`                                     | Optional `search, page, limit, deleted` → 200 page                |
| GET    | `/teams/:teamId/notes/:noteId`                             | 200 note                                                          |
| PATCH  | `/teams/:teamId/notes/:noteId`                             | `version` and at least one of `title, content` → 200 updated note |
| DELETE | `/teams/:teamId/notes/:noteId`                             | `?version=N&trashGeneration=G` → 204 moves the note to trash      |
| GET    | `/teams/:teamId/notes/:noteId/revisions`                   | Optional `page, limit` → 200 history, `currentVersion`, `current` |
| POST   | `/teams/:teamId/notes/:noteId/revisions/:revision/restore` | `version, trashGeneration` in JSON → 200 restored note            |

Public profiles contain `id, email, createdAt`. A note contains `id, title, content, teamId, authorId, version, trashGeneration, createdAt, updatedAt, deletedAt`. Dates are UTC ISO timestamps. Team, user and note IDs are UUIDs. Revision numbers are positive integers. The API assigns IDs, roles, authors and timestamps. Unknown body fields and empty patches fail validation.

- Emails are trimmed, lowercased and capped at 254 characters. Passwords require at least 10 characters and at most 72 UTF-8 bytes to avoid bcrypt truncation. Hashing uses cost 12.
- Team names and titles are trimmed and must contain 1–100 and 1–200 characters respectively. Content preserves whitespace and may be empty, up to 50,000 characters. Team names, titles, content and search terms must be well-formed Unicode without NUL characters. The JSON body limit is 256 KiB.
- Search accepts 1–200 trimmed characters. Prisma uses SQLite `LIKE` on title or content with ASCII case folding. `%` and `_` act as pattern wildcards. Results sort by `updatedAt DESC, id ASC`. Pages start at 1 and run up to 1,000,000. Limit defaults to 20 and ranges from 1 to 100. The note list defaults to `deleted=false`. Set `deleted=true` to search only accessible deleted notes. Ordinary note reads, edits and deletes return 404 for deleted notes.

**Revision history** lists prior active versions newest first. Each entry includes `noteId, version, title, content, archivedAt, archivedById`. The archive fields record when and by whom the previous text was replaced. A new note starts with empty history. Migration preserves existing notes and cannot reconstruct earlier edits.

**Retention.** When saving a new snapshot, the service keeps the newest 100 for that note and prunes the rest in the same transaction. Older snapshots are permanently removed and return 404 on restore. The limit counts saved snapshots, so gaps in version numbers do not shorten the history. Existing longer histories are trimmed when the next snapshot is saved for that note. Startup and reads never trim the history of active notes. Moving a note to trash or recovering it never creates or prunes a snapshot.

A note PATCH requires `version`. Moving a note to trash and all revision restores require both `version` and `trashGeneration`. Each counter accepts integers from 1 through 9,007,199,254,740,990 so the next increment stays within JavaScript’s safe integer range. Missing or invalid counters return 400. A stale counter on an otherwise valid write returns 409. A content change and its snapshot commit together. Restoring an earlier revision of an active note preserves authorship. Trash and recovery update `deletedAt` and `updatedAt` and increment only `trashGeneration`.

**Upgrading an existing database.** Run `npm run db:migrate` before starting the updated server. The migration initializes `trashGeneration` to 1 for every existing note, including notes in trash. Content versions and saved snapshots keep their original numbers. Rebuild the demo and refresh any open tabs so clients send both counters.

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
| Permanently empty team trash           | Yes   | 403      | 404                |
| Invite a teammate or remove a member   | Yes   | 403      | 404                |
| View, reissue or revoke invitations    | Yes   | 403      | 404                |
| Rename or delete the team              | Yes   | 403      | 404                |
| Transfer ownership to a member         | Yes   | 403      | 404                |
| Leave the team                         | 403   | Yes      | 404                |
| Remove the owner                       | 403   | 403      | 404                |

Anyone signed in can create a team. Members see each other's email addresses. Registration does not verify mailbox ownership. Treat email addresses as account labels. This local service has no mail delivery or user deletion endpoint.

**Managing a team.** Select the team in the sidebar and open **Manage team**. Members can view the roster and copy the team ID. Owners can also remove members, manage invitations and change the team name. Opening the dialog refreshes the team name and roles without replacing an open note draft.

- **Transfer ownership** promotes an existing member and makes the previous owner a member in the same transaction. A missing target returns 404 and rolls back the change. The old owner loses owner permissions immediately. Pending invitations stay with the team.
- **Leave team** removes only the caller’s membership. Their notes and authorship remain. The owner must transfer ownership first. Rejoining requires a fresh invitation.
- **Delete team** requires a JSON body containing `confirmName` equal to the exact current team name. A mismatch returns 409. Deletion permanently removes the team, all memberships, invitations, active and trashed notes, and all revisions. User accounts and other teams remain intact. The 30-day trash window does not apply to team deletion.

**Joining a team** requires two steps.

1. The owner creates an invitation for the intended email address and privately shares the team ID and one-time token with the teammate through a trusted channel. The response is the same whether the address is registered or available. Inviting a current member returns 409.
2. The recipient registers if needed, signs in with the matching account and accepts using the invitation token in the JSON body. Their login JWT stays in the Authorization header. A valid token grants the MEMBER role. A well-formed token that is expired, replaced, used, or supplied for another email or team returns 404.

Each invitation expires after one hour. Only its SHA-256 digest is stored alongside the team, email and expiration. Reissuing for the same team and email immediately invalidates the old token. The pending list excludes expired invitations and never exposes tokens or their hashes. Revoking by email invalidates the current invitation for that team. Issuing also removes expired invitations for that team. Acceptance consumes the token and creates membership in one transaction.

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
        int trashGeneration
        datetime deletedAt
        datetime createdAt
        datetime updatedAt
    }
```

Prisma generates UUIDs independently of insert order. They cost more index space than integer keys. Access checks apply regardless of how a client obtained an ID.

- Unique normalized email handles duplicate registration, including concurrent attempts. The membership primary key `(teamId, userId)` prevents duplicates and supports roster reads. A separate `userId` index supports finding a user's teams.
- One transaction creates the team and owner atomically. The migration adds a role check and a partial unique index for `OWNER`. SQLite enforces at most one owner. Team creation, transactional ownership transfer and the membership rules keep exactly one owner while a team exists.
- `(teamId, updatedAt DESC, id ASC)` matches the note filter and sort. The UUID breaks timestamp ties. `authorId` indexes the foreign key. Deleting a team at the database level cascades to notes and memberships. Users with either reference are protected by restrictive foreign keys. Notes reference users independently of membership.

## Project layout

| Location                                       | Responsibility                                                                                  |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `src/app.ts`, `src/server.ts`                  | Express factory and separate process lifecycle                                                  |
| `src/config/`, `src/middleware/`, `src/utils/` | Validated settings, client, authentication and errors                                           |
| `src/modules/{auth,teams,notes}/`              | Route handlers, Zod schemas and business services. Team access checks live in `teams/access.ts` |
| `web/`                                         | Vite and React notes demo, typed API client and request inspector                               |
| `prisma.config.ts`                             | SQLite connection, contract source and generated output paths                                   |
| `prisma/`                                      | Prisma contract, migration history and development seed                                         |
| `scripts/init-env.mjs`                         | Exclusive creation of local configuration                                                       |
| `tests/`                                       | Database setup, fixture helpers and HTTP suites                                                 |
