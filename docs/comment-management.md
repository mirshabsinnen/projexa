# Comment management

Projexa comments are task-scoped, plain-text discussions. The existing `Comment` model stores the task, authenticated author, body, creation time and update time; no schema migration was required for Phase 8.

## API

All routes use the `/api/v1` prefix and require an authenticated workspace member. Mutations require the existing JSON, CSRF-token and exact-Origin protections.

| Method | Route | Permission |
| --- | --- | --- |
| GET | `/workspaces/:workspaceId/projects/:projectId/tasks/:taskId/comments` | Any member with access to the task |
| POST | `/workspaces/:workspaceId/projects/:projectId/tasks/:taskId/comments` | Any member; archived projects rejected |
| PATCH | `/workspaces/:workspaceId/projects/:projectId/tasks/:taskId/comments/:commentId` | Comment author only |
| DELETE | `/workspaces/:workspaceId/projects/:projectId/tasks/:taskId/comments/:commentId` | Author, OWNER or ADMIN; returns 204 |

The request body is `{ "body": "plain text" }`. Content is trimmed, must be non-empty, and is limited to 5,000 characters. Author identity is always derived from the opaque authenticated session. The API returns safe author fields only: id, email and display name.

Workspace, project, task and comment identifiers are validated together to prevent cross-resource access. Archived projects remain readable, but comment creation, editing and deletion are rejected. The frontend renders comment content as text rather than interpreting HTML.

## Real-time behavior

Successful comment mutations publish lightweight project-room invalidation events. Clients refetch authorized REST state, so PostgreSQL and the REST API remain authoritative. If the socket is unavailable, comments continue to work through REST.
