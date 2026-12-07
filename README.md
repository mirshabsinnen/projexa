# Projexa

## Workspace-centered project management for collaborative teams

Projexa is a full-stack project management and team collaboration platform built as a production-oriented software engineering portfolio project. The current product slice provides secure email/password access, multi-workspace collaboration with backend-enforced role-based access control, and workspace-scoped project metadata management. Tasks, Kanban workflows, comments, and real-time collaboration remain planned.

[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)](https://nextjs.org/)
[![NestJS](https://img.shields.io/badge/NestJS-12-E0234E?logo=nestjs)](https://nestjs.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5%2B-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Prisma](https://img.shields.io/badge/Prisma-7.10.1-2D3748?logo=prisma)](https://www.prisma.io/)
[![pnpm](https://img.shields.io/badge/pnpm-12-F69220?logo=pnpm&logoColor=white)](https://pnpm.io/)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](./LICENSE)

> This is an actively developed portfolio application. It is not presented as production-ready software or as having undergone an independent security audit.

## Contents

- [Why Projexa](#why-projexa)
- [Current capabilities](#current-capabilities)
- [Technology stack](#technology-stack)
- [Architecture](#architecture)
- [Repository structure](#repository-structure)
- [Database design](#database-design)
- [Authentication and security](#authentication-and-security)
- [Workspace RBAC](#workspace-rbac)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [API](#api)
- [Testing and quality](#testing-and-quality)
- [Development workflow](#development-workflow)
- [Roadmap](#roadmap)
- [Screenshots and demonstration](#screenshots-and-demonstration)
- [License](#license)

## Why Projexa

Project work is often split across task lists, chat threads, documents, and ad-hoc access decisions. That fragmentation makes progress difficult to see, ownership ambiguous, and collaboration inconsistent.

Projexa is designed around a workspace boundary: users belong to workspaces, roles belong to those memberships, and workspace-scoped operations are authorized on the server. The planned product will extend that foundation into projects, tasks, discussions, and progress views without moving authorization responsibility into the browser.

## Current capabilities

### Implemented

- Email/password registration, sign-in, sign-out, and session validation.
- Argon2id password hashing and opaque database-backed sessions.
- HTTP-only session cookies, expiry, revocation, signed CSRF tokens, exact-origin validation, and credential-aware CORS.
- Workspace creation, listing, switching, settings, and member management.
- OWNER, ADMIN, and MEMBER workspace roles.
- Backend-enforced role changes, member removal, ownership transfer, and workspace departure.
- Atomic initial ownership and ownership transfer with last-owner protection.
- Workspace-level data isolation.
- Workspace-scoped project creation, listing, search, sorting, pagination, retrieval, and metadata editing.
- Responsive Next.js authentication and workspace interfaces.
- Unit, API, regression, and isolated PostgreSQL integration-test infrastructure.

Google OAuth code and its database foundation are present, but Google authentication is intentionally deferred and disabled locally. It is not an operational sign-in method at this checkpoint.

### Planned

- Project status management, active/archived views, and archive/restore workflows.
- Task assignment, priority, status, filtering, and comments.
- Kanban boards.
- Real-time collaboration using Socket.IO.
- Notifications, analytics, and richer dashboards.
- Deployment and operational documentation.

## Technology stack

| Layer | Technology | Current role |
| --- | --- | --- |
| Frontend | Next.js 16, React 19, TypeScript | App Router pages and browser interactions |
| Styling | Tailwind CSS tooling and project CSS | Responsive presentation |
| Backend | NestJS 12, TypeScript, Node.js 22+ | Modular REST API and business rules |
| Database | PostgreSQL 17 | Relational integrity and transactions |
| ORM | Prisma 7.10.1 | Typed database access and migrations |
| Monorepo | pnpm 12 workspaces | Dependency and script orchestration |
| Local infrastructure | Docker Compose | Development and isolated test PostgreSQL |
| Testing | Vitest and Supertest | Unit and HTTP/integration testing |
| Password security | Argon2id via argon2 | Password hashing and verification |
| OAuth foundation | openid-client 6.9.1 | Present but disabled/deferred |

Socket.IO, Redis, BullMQ, cloud services, and message queues are not implemented application components.

## Architecture

The browser communicates with the NestJS REST API. PostgreSQL is the source of truth. State-changing requests include credentials, a signed CSRF header, JSON content type, and the exact configured Origin.

```
flowchart LR
    Browser[User browser]
    Web[Next.js frontend<br/>apps/web]
    API[NestJS REST API<br/>/api/v1]
    Auth[Authentication and sessions]
    Workspace[Workspace management<br/>and RBAC]
    Projects[Project metadata<br/>and workspace-scoped queries]
    Prisma[Prisma 7.10.1]
    DB[(PostgreSQL 17)]

    Browser --> Web
    Web -->|Credentialed REST + CSRF + exact Origin| API
    API --> Auth
    API --> Workspace
    API --> Projects
    Auth --> Prisma
    Workspace --> Prisma
    Prisma --> DB
    Auth -.->|HTTP-only session cookie| Browser
```

Controllers handle HTTP concerns, authentication guards establish the current user, workspace services enforce membership policy, and Prisma performs database operations. Frontend authorization controls are usability aids; backend policy is authoritative.

Next.js is used for application routing and rendering. NestJS separates controllers, authentication, Prisma access, and workspace policy. PostgreSQL provides relational and transactional guarantees. Prisma provides typed access and migration management. pnpm workspaces keep the applications cohesive, Docker makes local databases reproducible, and Vitest/Supertest support focused and real HTTP testing.

## Repository structure

```
projexa/
├── apps/
│   ├── api/
│   │   ├── prisma/migrations/       # Seven intentional migrations
│   │   ├── prisma/schema.prisma     # Relational model
│   │   ├── src/auth/                # Sessions, CSRF, password, OAuth foundation
│   │   ├── src/prisma/              # Prisma NestJS provider
│   │   ├── src/workspace/           # Workspace controller/service/module
│   │   └── test/                    # HTTP and PostgreSQL integration tests
│   └── web/
│       ├── app/components/           # Auth, dashboard, account, workspace UI
│       ├── app/lib/                  # API client and route helpers
│       ├── app/workspaces/            # Dynamic workspace routes
│       └── scripts/                  # Frontend regression scripts
├── docs/workspace-management.md
├── docker/postgres-test/
├── compose.yaml
├── compose.test.yaml
├── package.json
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
├── LICENSE
└── README.md
```

Generated output, dependency directories, and local environment files are intentionally omitted.

## Database design

The Prisma schema contains the core product entities plus the authentication foundation. Existing models do not by themselves mean that every future product workflow is implemented.

```
erDiagram
    User ||--o{ WorkspaceMembership : joins
    Workspace ||--o{ WorkspaceMembership : contains
    Workspace ||--o{ Project : contains
    Project ||--o{ Task : contains
    User o|--o{ Task : assigned
    Task ||--o{ Comment : has
    User ||--o{ Comment : authors
    User ||--o{ Session : owns
    User ||--o{ AuthAccount : links
    Session o|--o{ OAuthTransaction : initiates

    User {
        uuid id PK
        string email UK
        string passwordHash nullable
        string displayName
    }
    Workspace {
        uuid id PK
        string name
    }
    WorkspaceMembership {
        uuid workspaceId PK
        uuid userId PK
        WorkspaceRole role
    }
    Project {
        uuid id PK
        uuid workspaceId FK
        string name
    }
    Task {
        uuid id PK
        uuid projectId FK
        uuid assigneeId nullable FK
        TaskStatus status
        TaskPriority priority
    }
    Comment {
        uuid id PK
        uuid taskId FK
        uuid authorId FK
    }
    Session {
        uuid id PK
        uuid userId FK
        string tokenHash UK
        datetime expiresAt
        datetime revokedAt nullable
    }
    AuthAccount {
        uuid id PK
        uuid userId FK
        AuthProvider provider
        string providerAccountId
    }
    OAuthTransaction {
        uuid id PK
        AuthProvider provider
        OAuthIntent intent
        string stateHash UK
        uuid initiatingSessionId nullable FK
        datetime expiresAt
    }
```

Important constraints include unique memberships per user/workspace, unique external identities, unique session-token hashes, unique OAuth state hashes, foreign keys, workspace/project/task relationships, nullable task assignees with SetNull behavior, and OAuth SIGN_IN/LINK session-binding checks. Projects now persist status and nullable archival timestamps in the eighth additive migration. The repository contains eight migrations in [apps/api/prisma/migrations](./apps/api/prisma/migrations).

## Authentication and security

The password/session lifecycle is:

```
sequenceDiagram
    participant B as Browser
    participant W as Next.js
    participant A as NestJS API
    participant P as PostgreSQL

    B->>W: Submit registration or sign-in
    W->>A: GET /api/v1/auth/csrf
    A-->>W: Signed CSRF token and cookie behavior
    W->>A: POST /api/v1/auth/register or /sign-in
    A->>P: Verify password and create session record
    P-->>A: Persisted token hash
    A-->>B: HTTP-only session cookie and safe user response
    B->>A: Credentialed /me or workspace request
    A->>P: Hash cookie token and validate session
    A-->>B: Safe user or authorized workspace response
```

The implementation uses Argon2id password hashing, random opaque session tokens with only SHA-256 token hashes persisted, HTTP-only cookies, a 30-day absolute session lifetime, server-side revocation, signed session-aware CSRF tokens, exact Origin validation, credential-aware CORS, input validation, safe response shapes, backend-derived workspace roles, and transactional ownership changes.

Google OAuth configuration, cryptographic services, browser binding, and transaction models exist, but Google sign-in/linking is disabled by default and deferred pending live runtime verification. No credentials, raw tokens, or CSRF values belong in the repository.

## Workspace RBAC

Roles belong to WorkspaceMembership, not User, so one person can have different roles in different workspaces and cannot self-assign a privileged role during public registration.

| Operation | OWNER | ADMIN | MEMBER |
| --- | :---: | :---: | :---: |
| View workspace and members | Yes | Yes | Yes |
| Update workspace settings | Yes | Yes | No |
| Add an existing account as MEMBER | Yes | Yes | No |
| Promote or demote members | Yes | No | No |
| Remove regular members | Yes | Yes | No |
| Remove administrators | Yes | No | No |
| Remove an owner | No | No | No |
| Transfer ownership | Yes | No | No |
| Leave workspace | After transfer | Yes | Yes |

Workspace creation atomically creates the creator's OWNER membership. Ownership transfer atomically demotes the previous owner to ADMIN and promotes an existing member to OWNER. Direct member addition is assignment of an existing account, not an email invitation workflow. See [workspace management notes](./docs/workspace-management.md).

## Getting started

### Prerequisites

- Node.js 22 or later.
- pnpm 12.21.0.
- Docker Desktop with Docker Compose.
- Git.

### Clone, install, and start PostgreSQL

```
git clone https://github.com/mirshabsinnen/projexa.git
Set-Location projexa
pnpm install
docker compose up -d
```

The development Compose file publishes PostgreSQL 17 at 127.0.0.1:5433 so it does not conflict with a local service on port 5432.

### Configure local applications

```
Copy-Item apps/api/.env.example apps/api/.env
Copy-Item apps/web/.env.example apps/web/.env.local
```

Replace placeholders locally. Do not commit actual environment files, passwords, signing keys, or OAuth credentials. Google OAuth remains disabled unless explicitly enabled and fully configured.

### Generate Prisma, migrate, and run

```
pnpm --filter api exec prisma generate
pnpm --filter api exec prisma migrate deploy
pnpm dev
```

Use migrate deploy for the committed migration history. Do not use db push or a destructive reset as normal setup.

- Frontend: http://localhost:3000
- API: http://localhost:3001/api/v1

The root scripts also support pnpm dev:web and pnpm dev:api.

## Configuration

Templates: [apps/api/.env.example](./apps/api/.env.example) and [apps/web/.env.example](./apps/web/.env.example). Actual environment files are ignored.

| Variable | Used by | Required | Purpose |
| --- | --- | --- | --- |
| DATABASE_URL | API/Prisma | Yes | Development PostgreSQL connection, normally port 5433 |
| WEB_ORIGIN | API | Yes | Exact allowed browser origin, normally http://localhost:3000 |
| CSRF_SIGNING_KEY | API | Yes | At least 32 bytes for signed CSRF tokens |
| NEXT_PUBLIC_API_URL | Web | Yes | API origin, normally http://localhost:3001 |
| GOOGLE_OAUTH_ENABLED | API | No | Defaults to disabled; exactly true or false when provided |
| GOOGLE_OAUTH_CLIENT_ID | API | Conditional | Required only when OAuth is enabled |
| GOOGLE_OAUTH_CLIENT_SECRET | API | Conditional | Required only when OAuth is enabled |
| GOOGLE_OAUTH_REDIRECT_URI | API | Conditional | Local callback: http://localhost:3001/api/v1/auth/google/callback |
| OAUTH_ENCRYPTION_KEY | API | Conditional | Canonical Base64 encoding of exactly 32 bytes, independent from the CSRF key |

The isolated test environment uses root .env.test.local, a separate Compose project, and DATABASE_URL_TEST. The harness validates host, port, database, role, and privileges and refuses development-database fallback. Secret values are intentionally not reproduced.

## API

All endpoints use the /api/v1 prefix. Authenticated endpoints require the opaque session cookie. Browser mutations additionally require the signed CSRF header, exact configured Origin, and application/json content type.

### Application and authentication

| Method | Path | Description | Auth |
| --- | --- | --- | --- |
| GET | /api/v1/ | Basic application response | No |
| GET | /api/v1/auth/csrf | Session-aware or anonymous CSRF token | Session-aware |
| POST | /api/v1/auth/register | Register and create a password session | Anonymous CSRF |
| POST | /api/v1/auth/sign-in | Verify credentials and create a session | Anonymous CSRF |
| POST | /api/v1/auth/sign-out | Revoke current session; 204 | Session + CSRF |
| GET | /api/v1/auth/me | Return safe authenticated user | Session |
| GET | /api/v1/auth/capabilities | Report optional OAuth availability | No |
| POST | /api/v1/auth/reauthenticate | Refresh recent authentication | Session + CSRF |
| GET | /api/v1/auth/accounts | List linked accounts | Session |
| POST | /api/v1/auth/google/unlink | Remove an allowed link; 204 | Session + CSRF |

Google initiation and callback routes exist but are intentionally unavailable while OAuth is disabled: POST /api/v1/auth/google, POST /api/v1/auth/google/link, and GET /api/v1/auth/google/callback.

### Workspace

| Method | Path | Description | Authorization |
| --- | --- | --- | --- |
| POST | /api/v1/workspaces | Create and become OWNER | Authenticated user |
| GET | /api/v1/workspaces | List accessible workspaces | Membership |
| GET | /api/v1/workspaces/:workspaceId | Retrieve workspace | Membership |
| PATCH | /api/v1/workspaces/:workspaceId | Rename workspace | OWNER or ADMIN |
| GET | /api/v1/workspaces/:workspaceId/members | List members | Membership |
| POST | /api/v1/workspaces/:workspaceId/members | Add existing account as MEMBER | OWNER or ADMIN |
| PATCH | /api/v1/workspaces/:workspaceId/members/:memberId | Change ADMIN/MEMBER role | OWNER |
| DELETE | /api/v1/workspaces/:workspaceId/members/:memberId | Remove eligible member; 204 | Eligible OWNER or ADMIN |
| POST | /api/v1/workspaces/:workspaceId/transfer-ownership | Transfer to existing member | OWNER |
| POST | /api/v1/workspaces/:workspaceId/leave | Leave; 204 | ADMIN or MEMBER |

### Projects

| Method | Path | Description | Authorization |
| --- | --- | --- | --- |
| POST | /api/v1/workspaces/:workspaceId/projects | Create a project | OWNER or ADMIN |
| GET | /api/v1/workspaces/:workspaceId/projects | List/search/sort/paginate projects | Workspace member |
| GET | /api/v1/workspaces/:workspaceId/projects/:projectId | Retrieve a project | Workspace member |
| PATCH | /api/v1/workspaces/:workspaceId/projects/:projectId | Edit project name/description | OWNER or ADMIN |
| POST | /api/v1/workspaces/:workspaceId/projects/:projectId/archive | Archive a project | OWNER or ADMIN |
| POST | /api/v1/workspaces/:workspaceId/projects/:projectId/restore | Restore a project | OWNER or ADMIN |

Project creation and editing support `PLANNING`, `IN_PROGRESS`, `ON_HOLD`, and `COMPLETED`. Active listings exclude archived projects by default; archived listings are explicit.

Project, task, comment, and analytics endpoints are not implemented.

## Testing and quality

### Offline checks

```
pnpm test
pnpm --filter api exec tsc --noEmit -p tsconfig.build.json
pnpm --filter api exec tsc --noEmit -p tsconfig.test.json
pnpm --filter api lint
pnpm --filter api build
pnpm --filter web exec tsc --noEmit
pnpm --filter web lint
pnpm --filter web build
```

The API unit suite covers password hashing, session tokens, CSRF, OAuth configuration, and cryptographic helpers. Regression scripts cover API empty-response parsing and workspace routes.

### Isolated PostgreSQL integration tests

Use the separate projexa-test Compose project, its own volume, PostgreSQL 17, and host port 55433:

```
docker compose --env-file .env.test.local -f compose.test.yaml --project-name projexa-test up -d
pnpm --filter api test:db:check
pnpm --filter api test:db:prepare
pnpm --filter api test:e2e
```

test:db:check validates the target identity and role before database work. test:db:prepare deploys committed migrations to the validated test database. The e2e suites cover authentication, CSRF/CORS, OAuth database and transaction behavior, workspace RBAC, isolation, and concurrent ownership operations.

Never point these tests at the development database, use db push, reset a database, or expose test credentials.

```
node --experimental-strip-types apps/web/scripts/auth-api-response-regression.mjs
node --experimental-strip-types apps/web/scripts/workspace-routes-regression.mjs
git diff --check
```

## Development workflow

- Use short-lived feature branches rather than working directly on the stable branch.
- Keep commits focused and use descriptive Conventional Commit-style messages.
- Inspect staged and unstaged changes separately before a checkpoint.
- Never commit environment files, credentials, generated Prisma output, build output, or unrelated tooling files.
- Treat schema changes as intentional migration changes and preserve applied migrations.
- Run relevant offline and isolated integration checks before review.
- Use pull requests for review. Repository-specific branch protection or CI enforcement is not documented here.

## Roadmap

- [x] Phase 1 — Requirements and system design
- [x] Phase 2 — Project initialization and pnpm monorepo setup
- [x] Phase 3 — PostgreSQL and Prisma database foundation
- [x] Phase 4 — Core email/password authentication and session management
- [x] Phase 5 — Workspace management and backend-enforced RBAC
- [ ] Phase 6 — Project management
- [ ] Phase 7 — Task management and Kanban
- [ ] Phase 8 — Real-time collaboration and comments
- [ ] Phase 9 — Analytics and dashboards
- [ ] Phase 10 — Deployment and operational documentation

Google OAuth remains deferred and disabled, requiring live provider/runtime verification before enablement. The application does not claim operational Google sign-in.

## Screenshots and demonstration

No verified screenshots or live demo URL are stored in the repository. Recommended future screenshots:

- Sign-in and registration.
- Authenticated dashboard and workspace cards.
- Workspace switcher and overview.
- Workspace member management with role-aware actions.
- Workspace settings and ownership transfer.
- Project dashboard and Kanban board after those phases are implemented.

## License

Projexa is licensed under the [MIT License](./LICENSE).
