# Project management

Projexa currently provides a focused, workspace-scoped project metadata feature. Projects are always queried with their workspace identifier and all access decisions are made by the NestJS API from the authenticated session and current `WorkspaceMembership`.

## Current API

All routes use the `/api/v1` prefix and require an authenticated session. State-changing requests also require the existing exact `Origin`, JSON content type, credentialed cookie and CSRF protections.

| Method | Route | Permission | Behavior |
| --- | --- | --- | --- |
| POST | `/workspaces/:workspaceId/projects` | OWNER or ADMIN | Creates a project in the selected workspace |
| GET | `/workspaces/:workspaceId/projects` | Any member | Lists projects with `search`, `page`, `pageSize`, `sortBy` and `sortOrder` |
| GET | `/workspaces/:workspaceId/projects/:projectId` | Any member | Retrieves a project only from the selected workspace |
| PATCH | `/workspaces/:workspaceId/projects/:projectId` | OWNER or ADMIN | Updates name, description, and status |
| POST | `/workspaces/:workspaceId/projects/:projectId/archive` | OWNER or ADMIN | Sets `archivedAt`; idempotent |
| POST | `/workspaces/:workspaceId/projects/:projectId/restore` | OWNER or ADMIN | Clears `archivedAt`; idempotent |

List responses contain `items`, `page`, `pageSize`, `total`, and `totalPages`. Supported sort fields are `name`, `createdAt`, and `updatedAt`. Pagination is bounded to a maximum page size of 100. `status` filters by `PLANNING`, `IN_PROGRESS`, `ON_HOLD`, or `COMPLETED`; `archived` accepts `active` (default), `archived`, or `all`.

## Authorization

| Role | View/search | Create | Edit |
| --- | --- | --- | --- |
| OWNER | Yes | Yes | Yes, archive, restore |
| ADMIN | Yes | Yes | Yes, archive, restore |
| MEMBER | Yes | No | No |

The API scopes every project lookup and update by both `workspaceId` and `projectId`. A project identifier from another workspace therefore cannot be used to read or mutate that project. The frontend hides management controls for members, but the backend remains authoritative.

## Lifecycle

The eighth additive migration adds `ProjectStatus` and nullable `archivedAt`. New projects default to `PLANNING`. Archiving is independent of status, so restoration preserves the previous status. Active listings exclude archived records unless `archived=all` or `archived=archived` is requested. Ordinary metadata/status edits are rejected while archived; restore first.

Archive and restore are permission-protected, workspace-scoped, idempotent mutations. Permanent deletion remains out of scope.

## Frontend routes

- `/workspaces/[workspaceId]/projects` — searchable and paginated project list plus creation for OWNER/ADMIN.
- `/workspaces/[workspaceId]/projects/[projectId]` — project details and metadata editing for OWNER/ADMIN.

Navigation uses the shared workspace route helper so the active workspace identifier is retained across nested routes and workspace switching.

## Verification

```powershell
pnpm --filter api test
pnpm --filter api build
pnpm --filter api lint
pnpm --filter web exec tsc --noEmit
pnpm --filter web lint
pnpm --filter web build
node --experimental-strip-types apps/web/scripts/project-routes-regression.mjs
```

The PostgreSQL project suite uses the existing isolated test database only. Validate its identity before running the consolidated e2e command; never allow `DATABASE_URL` fallback:

```powershell
pnpm --filter api test:db:check
pnpm --filter api test:e2e
```
