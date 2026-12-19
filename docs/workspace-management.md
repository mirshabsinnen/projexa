# Workspace management and RBAC

Projexa workspaces are the authorization boundary for team collaboration. A user may belong to many workspaces, and the role is stored on that specific `WorkspaceMembership`.

## Roles

| Operation | OWNER | ADMIN | MEMBER |
| --- | --- | --- | --- |
| View workspace and members | Yes | Yes | Yes |
| Update workspace | Yes | Yes | No |
| Add an existing registered user | Yes | Yes | No |
| Promote/demote members | Yes | No | No |
| Remove members | Members and admins | Regular members | No |
| Transfer ownership | Yes | No | No |
| Leave workspace | After transfer | Yes | Yes |

Workspace creation creates the workspace and its initial OWNER membership in one serializable transaction. Ownership transfer updates the previous owner to ADMIN and the target member to OWNER in one serializable transaction. Owners cannot be removed, demoted, or leave before transferring ownership.

Adding a member by email is direct assignment of an already registered account. It is not an invitation workflow: no invitation token or email is sent, and unknown emails are not provisioned.

## API

All routes are under `/api/v1/workspaces` and require the existing opaque session. Mutations require the existing signed CSRF token, exact configured Origin, and `application/json` content type.

- `POST /workspaces` — create a workspace; the caller becomes OWNER.
- `GET /workspaces` — list only the caller's memberships.
- `GET /workspaces/:workspaceId` — retrieve an accessible workspace.
- `PATCH /workspaces/:workspaceId` — OWNER or ADMIN updates the name.
- `GET /workspaces/:workspaceId/members` — list members in that workspace.
- `POST /workspaces/:workspaceId/members` — OWNER or ADMIN adds an existing account as MEMBER.
- `PATCH /workspaces/:workspaceId/members/:memberId` — OWNER changes ADMIN/MEMBER roles.
- `DELETE /workspaces/:workspaceId/members/:memberId` — OWNER removes members/admins; ADMIN removes regular members.
- `POST /workspaces/:workspaceId/transfer-ownership` — OWNER transfers to an existing member.
- `POST /workspaces/:workspaceId/leave` — ADMIN or MEMBER leaves.

Unknown or inaccessible workspace IDs return the same not-found behavior as other missing resources. Backend membership checks are authoritative; frontend action visibility is only a usability aid.

## Frontend routes

- `/dashboard` lists accessible workspaces and creates new ones.
- `/workspaces/:workspaceId` shows the workspace overview.
- `/workspaces/:workspaceId/members` manages members according to the current role.
- `/workspaces/:workspaceId/settings` updates the name, transfers ownership, or leaves when eligible.

Projects and tasks are implemented as workspace-scoped features. Task permissions, creator/assignee rules, persistent Kanban ordering and project progress are documented in [task-management.md](./task-management.md). Workspace and project analytics are available through the read-only endpoints documented in [analytics.md](./analytics.md). Invitation workflows, permanent deletion and persistent notifications remain deferred. Google OAuth also remains disabled and deferred pending live provider verification.
