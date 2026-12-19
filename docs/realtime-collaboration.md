# Real-time collaboration

Phase 8 adds single-instance Socket.IO collaboration for authenticated project views. It is an invalidation channel, not a second persistence or authorization layer.

## Architecture

- The NestJS `CollaborationGateway` serves the `/collaboration` Socket.IO namespace.
- Engine.IO `allowRequest` rejects the configured Origin and validates the session cookie before transport admission. Socket.IO namespace middleware repeats Origin and session validation as a defensive layer.
- The browser connects with `withCredentials: true`; the existing HTTP-only `projexa_session` cookie is used during the handshake.
- The configured frontend origin is checked during connection handling. Credentialed wildcard origins are not used.
- A client may subscribe only to a server-derived `workspace:<workspaceId>:project:<projectId>` room after the session, workspace membership and project relationship are revalidated. Each socket has one active project subscription; switching leaves the previous room, and subscription operations are serialized.
- The gateway revalidates active sessions and room membership periodically. Invalid sessions or removed access are disconnected or removed from the room.

## Events

After successful database operations, the API publishes lightweight events containing only safe identifiers:

`task.created`, `task.updated`, `task.deleted`, `task.moved`, `comment.created`, `comment.updated`, `comment.deleted`, `project.updated`, `project.archived`, and `project.restored`.

Events are emitted after the relevant persistence operation. They contain workspace, project, task and/or comment identifiers, never cookies, tokens, credentials or private records. The frontend treats events as invalidation signals and performs an authorized REST refresh, preserving the server-authoritative Kanban ordering and project progress calculations.

## Lifecycle and recovery

The task board and task detail view create one project-scoped client connection each, subscribe after connection, remove listeners and disconnect on cleanup, and resubscribe after reconnecting. A disconnected client is not presented as synchronized. REST remains available when real-time delivery is unavailable.

Session sign-out/revocation and workspace membership removal notify the in-process realtime registry immediately after the database mutation. Affected sockets are disconnected or removed from their room. Periodic revalidation remains a secondary safeguard. The gateway also revalidates each recipient immediately before emitting an event and fails closed if authorization cannot be established.

Authorization and event delivery are serialized per socket in this single process. A mutation committed through this API cannot be followed by an authorized event delivery after the invalidation/revalidation boundary, although an event already transmitted or queued by the network cannot be recalled. The frontend waits for the `project.subscribe` acknowledgement before displaying the project subscription as active and treats rejected or timed-out acknowledgements as unauthorized.

Transport admission and application authorization are distinct: Engine.IO rejects Origin/session failures before transport establishment; namespace middleware and gateway subscription checks defend the application namespace and resource boundary. The gateway does not provide historical event replay; reconnecting clients refetch current REST state.

## Deployment limitation

This implementation is intentionally single-instance. Socket.IO rooms and event delivery are held in process memory. Horizontal scaling requires a shared Socket.IO adapter or event-broker design, which is deferred. Personal notification invalidations reuse the authenticated collaboration connection and never expose notification payloads through project rooms.

## Local verification

Start the API and web applications using the existing development scripts, sign in with two browser sessions, and open the same project task board. Create, edit, move and delete tasks and create, edit and delete comments from one session; the other authorized session should refresh its project state after each event. Also verify that a signed-out or removed member loses the project subscription. This is a browser verification procedure, not a claim that it has already been executed.
