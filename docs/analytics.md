# Analytics

Projexa now exposes read-only, workspace-scoped analytics derived from persisted projects and tasks. Analytics use the existing session authentication and workspace membership checks; the frontend does not grant access by hiding links.

## API

| Method | Path | Access |
| --- | --- | --- |
| `GET` | `/api/v1/workspaces/:workspaceId/analytics` | Any current workspace member |
| `GET` | `/api/v1/workspaces/:workspaceId/projects/:projectId/analytics` | Any member of the containing workspace |

`includeArchived=true` includes archived projects in the workspace response. By default, archived projects are excluded from operational metrics. Project analytics describe the requested project, including when it is archived.

## Metrics

The response includes project totals and status counts, task totals, completed/open counts, completion percentage, task status and priority distributions, overdue and upcoming task lists, assigned/unassigned counts, project progress, and current-member workload.

- Completed tasks use the persisted `DONE` status.
- Completion is `completed / total * 100`; zero-task projects report `0%`.
- Overdue means an incomplete task with a due date before evaluation time.
- Upcoming means an incomplete task due after evaluation time and within the next seven days.
- Workload counts persisted tasks by current workspace member and separates unassigned work.
- Timestamps are serialized from the server's UTC `DateTime` values; clients localize display formatting.

Analytics are calculated from current database state and do not invent historical activity. The workspace overview and project detail pages load the corresponding endpoint with bounded result sets for deadline details.

## Refresh behavior

The current frontend strategy is an authorized REST fetch when the overview or project page loads. Existing Phase 8 realtime task/project events remain authoritative for board/detail synchronization, but analytics do not claim a durable notification stream. Navigate back to the page to obtain a fresh aggregate after mutations; a future bounded invalidation integration can refresh the panel without changing the API contract.

## Verification

Run API checks from the repository root with the existing package scripts. Database-backed verification must use the isolated `DATABASE_URL_TEST` harness and must never fall back to `DATABASE_URL`.

