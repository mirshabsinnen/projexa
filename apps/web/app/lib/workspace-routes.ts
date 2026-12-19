export type WorkspacePage = 'overview' | 'projects' | 'members' | 'settings';

export function workspaceRoute(workspaceId: string, page: WorkspacePage = 'overview'): string {
  const encodedId = encodeURIComponent(workspaceId);
  return page === 'overview' ? `/workspaces/${encodedId}` : `/workspaces/${encodedId}/${page}`;
}

export function projectRoute(workspaceId: string, projectId?: string): string {
  const base = `${workspaceRoute(workspaceId, 'projects')}`;
  return projectId ? `${base}/${encodeURIComponent(projectId)}` : base;
}

export function taskRoute(workspaceId: string, projectId: string, taskId?: string): string {
  const base = `${projectRoute(workspaceId, projectId)}/tasks`;
  return taskId ? `${base}/${encodeURIComponent(taskId)}` : base;
}
