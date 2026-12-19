# Task management

Projexa provides workspace- and project-scoped task management, including persisted creator identity and Kanban ordering.

## Implemented API

All routes use `/api/v1`, require an authenticated workspace member, and apply the existing exact-Origin, CSRF, cookie and validation controls.

| Method | Route | Permission | Behavior |
| --- | --- | --- | --- |
| POST | `/workspaces/:workspaceId/projects/:projectId/tasks` | OWNER, ADMIN, MEMBER | Creates a task |
| GET | `/workspaces/:workspaceId/projects/:projectId/tasks` | Workspace member | Lists tasks with search, filters, sorting and pagination |
| GET | `/workspaces/:workspaceId/projects/:projectId/tasks/:taskId` | Workspace member | Retrieves one task |
| PATCH | `/workspaces/:workspaceId/projects/:projectId/tasks/:taskId` | OWNER/ADMIN; eligible creator/assignee MEMBER | Updates allowed task fields |
| DELETE | `/workspaces/:workspaceId/projects/:projectId/tasks/:taskId` | OWNER or ADMIN | Deletes a task; returns 204 |
| PATCH | `/workspaces/:workspaceId/projects/:projectId/tasks/:taskId/move` | OWNER/ADMIN; creator or assignee MEMBER | Moves or reorders a task |
| GET | `/workspaces/:workspaceId/projects/:projectId/tasks/summary` | Workspace member | Returns completion statistics |

Supported task statuses are `TODO`, `IN_PROGRESS`, `IN_REVIEW`, and `DONE`. Priorities are `LOW`, `MEDIUM`, `HIGH`, and `URGENT`. Assignees must be current members of the same workspace.

## Permissions

- OWNER and ADMIN can create, edit, assign, unassign, change status/priority, move/reorder, and delete tasks.
- MEMBER can create and view tasks, edit and move tasks they created or are assigned to, and self-assign an unassigned task. Members cannot assign tasks to other users or delete tasks.
- Archived projects remain readable, but all task mutations are rejected until restoration.

Creator identity is derived from the authenticated session and is not client-editable. Historical tasks may have a null creator and do not receive creator-based authorization.

## Progress and Kanban

The API calculates total, completed, remaining, percentage, and status distribution from persisted tasks. The frontend provides a status-column board and authorized status controls.

Migration `20261207100000_add_task_creator_and_ordering` adds nullable `creator_id` and integer `position`. Existing task creators remain unknown rather than being fabricated; existing positions are backfilled deterministically by project, status, creation time and ID. New tasks receive their creator from the authenticated user and append to their status column.

The move endpoint accepts a destination status and an optional same-project `beforeTaskId` or `afterTaskId`. The service reassigns positions transactionally, validates neighboring tasks, preserves deterministic ordering, and rejects movement in archived projects. The browser supports drag-and-drop between columns and within a column, then refreshes from server-authoritative state after a successful move. It does not maintain a separate client-only ordering source of truth.

Task creation, updates, assignment changes, status changes, deletion and movement are protected by the existing session, CSRF, exact-Origin, workspace-membership and archived-project checks. Creator identity is assigned from the authenticated request and cannot be supplied as a client-editable field. An assignee must be a current member of the same workspace. Members may self-assign an unassigned task but cannot assign it to another user.

## Frontend routes

- `/workspaces/[workspaceId]/projects/[projectId]/tasks` — Kanban task board, creation, status controls, assignment controls and project progress.
- `/workspaces/[workspaceId]/projects/[projectId]/tasks/[taskId]` — task detail and permission-aware editing.

Archived projects remain readable through these routes, but board and detail mutations are disabled and the API rejects them.

## Verification

```powershell
pnpm --filter api test
pnpm --filter api exec tsc --noEmit --allowImportingTsExtensions --pretty false
pnpm --filter api lint
pnpm --filter api build
pnpm --filter web exec tsc --noEmit
pnpm --filter web lint
pnpm --filter web build
```

For isolated PostgreSQL verification, validate the test database before running the full suite:

```powershell
pnpm --filter api test:db:check
pnpm --filter api test:e2e
```
