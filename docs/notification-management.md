# Notification management

Projexa stores recipient-scoped notifications in the `notifications` table introduced by `20261219000000_add_persistent_notifications`. No historical notifications are fabricated; records are created only by successful application mutations.

## API

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/v1/notifications` | List the authenticated recipient's notifications. Supports `page`, `pageSize` and `unreadOnly=true`. |
| `GET` | `/api/v1/notifications/unread-count` | Return the visible unread count. |
| `PATCH` | `/api/v1/notifications/:notificationId/read` | Idempotently mark one visible notification read. |
| `PATCH` | `/api/v1/notifications/read-all` | Mark all visible unread notifications read. |

All endpoints require the opaque session cookie. Mutations also require the existing exact-Origin and session-aware CSRF protections. There is no public notification-creation endpoint; internal services derive recipients from trusted persisted state.

## Schema and lifecycle

Notifications contain a type, safe title/message, recipient, workspace, optional project/task references, creation time and nullable `readAt`. Recipient/time and recipient/read-state indexes support chronological lists and unread counts. User and workspace deletion cascades notifications; project and task deletion nulls their optional references.

Lists, counts and read mutations use the same predicate: the authenticated user is the recipient and remains a member of the referenced workspace. Removing membership therefore prevents old notifications from disclosing workspace content. Notification links are navigation hints only; destination endpoints enforce authorization again.

## Triggers

The implementation covers task assignment/unassignment, task status and due-date changes, new task comments, workspace membership additions and workspace role changes. Actors are excluded, recipients are deduplicated where multiple task relationships overlap, and unchanged assignment/role operations do not create notifications. Messages intentionally avoid comment bodies and unnecessary private data.

Task creation persists an assignment notification in the same transaction as task creation. Other existing mutations preserve their current transaction boundaries and publish notification invalidations only after their notification write succeeds. Realtime delivery is best-effort; REST and PostgreSQL state remain authoritative.

## Realtime delivery and frontend

The existing authenticated collaboration socket emits a recipient-specific `notification.invalidate` event. The event contains no private notification payload; the notification center refetches the recipient-scoped REST list. Session-cookie admission, exact Origin enforcement and session revocation from Phase 8 remain in force. Multiple tabs receive independent invalidations, and reconnecting fetches authoritative state.

The authenticated dashboard and workspace shell provide a notification bell with unread count, bounded chronological display, mark-read, mark-all-read, safe links, loading, empty and error states.

Google OAuth remains deferred and disabled. Email, SMS, push and scheduled notifications are out of scope.

