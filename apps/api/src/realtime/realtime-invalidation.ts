type InvalidationListener = {
  session: (sessionId: string) => void;
  membership: (workspaceId: string, userId: string) => void;
};

let listener: InvalidationListener | undefined;

export function registerRealtimeInvalidationListener(next: InvalidationListener): void { listener = next; }
export function notifySessionRevoked(sessionId: string): void { listener?.session(sessionId); }
export function notifyWorkspaceMembershipRemoved(workspaceId: string, userId: string): void { listener?.membership(workspaceId, userId); }
