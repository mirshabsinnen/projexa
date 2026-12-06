export type WorkspacePage = 'overview' | 'members' | 'settings';

export function workspaceRoute(workspaceId: string, page: WorkspacePage = 'overview'): string {
  const encodedId = encodeURIComponent(workspaceId);
  return page === 'overview' ? `/workspaces/${encodedId}` : `/workspaces/${encodedId}/${page}`;
}
