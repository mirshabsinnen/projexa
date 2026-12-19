export const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001").replace(/\/$/, "");
export const API_V1_BASE_URL = `${API_BASE_URL}/api/v1`;
const AUTH_API_PREFIX = `${API_V1_BASE_URL}/auth`;
const WORKSPACE_API_PREFIX = `${API_V1_BASE_URL}/workspaces`;
const NOTIFICATION_API_PREFIX = `${API_V1_BASE_URL}/notifications`;
export type ApiResource = 'auth' | 'workspaces' | 'notifications';

export function buildApiUrl(resource: ApiResource, path = ''): string {
  const prefix = resource === 'auth' ? AUTH_API_PREFIX : resource === 'workspaces' ? WORKSPACE_API_PREFIX : NOTIFICATION_API_PREFIX;
  return `${prefix}${path}`;
}

export interface SafeUser {
  id: string;
  email: string;
  displayName: string;
}

interface CsrfResponse {
  csrfToken: string;
}

interface AuthResponse {
  user: SafeUser;
  csrfToken: string;
}

export interface GoogleCapabilityResponse { googleOAuthEnabled: boolean }
export interface LinkedAccount { id: string; provider: 'GOOGLE' }
export type WorkspaceRole = 'OWNER' | 'ADMIN' | 'MEMBER';
export interface WorkspaceSummary { id: string; name: string; role: WorkspaceRole; createdAt: string; updatedAt: string }
export interface WorkspaceMember { id: string; email: string; displayName: string; role: WorkspaceRole; joinedAt: string }
export type ProjectStatus = 'PLANNING' | 'IN_PROGRESS' | 'ON_HOLD' | 'COMPLETED';
export interface ProjectSummary { id: string; workspaceId: string; name: string; description: string | null; status: ProjectStatus; archivedAt: string | null; createdAt: string; updatedAt: string }
export interface ProjectListResponse { items: ProjectSummary[]; page: number; pageSize: number; total: number; totalPages: number }
export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'IN_REVIEW' | 'DONE';
export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export interface TaskSummary { id: string; projectId: string; creatorId: string | null; assigneeId: string | null; title: string; description: string | null; status: TaskStatus; priority: TaskPriority; dueDate: string | null; position: number; createdAt: string; updatedAt: string; creator: SafeUser | null; assignee: SafeUser | null }
export interface TaskListResponse { items: TaskSummary[]; page: number; pageSize: number; total: number; totalPages: number }
export interface TaskSummaryResponse { total: number; completed: number; remaining: number; completionPercentage: number; byStatus: Partial<Record<TaskStatus, number>> }
export interface AnalyticsTaskItem { id: string; title: string; dueDate: string; projectId: string; projectName: string }
export interface AnalyticsResponse { generatedAt: string; projects: { total: number; active: number; archived: number; byStatus: Record<string, number> }; tasks: { total: number; completed: number; open: number; completionPercentage: number; byStatus: Record<string, number>; byPriority: Record<string, number>; overdue: number; upcoming: number; assigned: number; unassigned: number }; projectProgress: Array<{ projectId: string; name: string; status: string; archivedAt: string | null; total: number; completed: number; remaining: number; completionPercentage: number }>; workload: Array<{ userId: string | null; email: string | null; displayName: string; openTasks: number; totalTasks: number }>; overdueTasks: AnalyticsTaskItem[]; upcomingTasks: AnalyticsTaskItem[] }
export type NotificationType = 'TASK_ASSIGNED' | 'TASK_UNASSIGNED' | 'TASK_STATUS_CHANGED' | 'TASK_DUE_DATE_CHANGED' | 'COMMENT_CREATED' | 'WORKSPACE_MEMBER_ADDED' | 'WORKSPACE_ROLE_CHANGED';
export interface NotificationItem { id: string; type: NotificationType; title: string; message: string; workspaceId: string; projectId: string | null; taskId: string | null; readAt: string | null; createdAt: string }
export interface NotificationListResponse { items: NotificationItem[]; page: number; pageSize: number; total: number; totalPages: number }
export interface CommentAuthor { id: string; email: string; displayName: string }
export interface TaskComment { id: string; taskId: string; authorId: string; body: string; createdAt: string; updatedAt: string; author: CommentAuthor }
export interface CommentListResponse { items: TaskComment[]; page: number; pageSize: number; total: number; totalPages: number }

interface ApiErrorBody {
  code?: string;
}

export class ApiResponseFormatError extends Error {
  constructor() {
    super('The server returned an invalid response.');
    this.name = 'ApiResponseFormatError';
  }
}

export class AuthApiError extends Error {
  readonly code?: string;
  readonly status: number;

  constructor(status: number, body?: ApiErrorBody) {
    super(body?.code ? errorMessage(body.code) : "Something went wrong. Please try again.");
    this.name = "AuthApiError";
    this.code = body?.code;
    this.status = status;
  }
}

export function apiErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof AuthApiError)) return fallback;
  switch (error.code) {
    case 'FORBIDDEN': return 'You do not have permission for this workspace operation.';
    case 'CSRF_VALIDATION_FAILED': return 'This request could not be verified. Refresh the page and try again.';
    case 'CSRF_TOKEN_EXPIRED': return 'Your security token expired. Refresh the page and try again.';
    case 'WORKSPACE_NOT_FOUND': return 'Workspace not found or access was removed.';
    case 'MEMBERSHIP_EXISTS': return 'That user is already a workspace member.';
    case 'INVALID_INPUT': return 'Check the highlighted details and try again.';
    case 'PROJECT_ARCHIVED': return 'Restore the project before changing its tasks.';
    case 'INVALID_ASSIGNEE': return 'Choose a current member of this workspace.';
    case 'TASK_CONFLICT': return 'This task changed concurrently. Refresh and try again.';
    default: return fallback;
  }
}

export async function parseApiResponse<T>(response: Response, allowEmpty: boolean): Promise<T> {
  if (response.status === 204) {
    if (allowEmpty) return undefined as T;
    throw new ApiResponseFormatError();
  }
  const body = await response.text();
  if (!body.trim()) {
    if (allowEmpty) return undefined as T;
    throw new ApiResponseFormatError();
  }
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new ApiResponseFormatError();
  }
}

async function request<T>(path: string, init: RequestInit = {}, resource: ApiResource = 'auth', allowEmpty = false): Promise<T> {
  let response: Response;
  try {
    response = await fetch(buildApiUrl(resource, path), {
      ...init,
      credentials: "include",
      headers: { Accept: "application/json", ...init.headers },
      cache: "no-store",
    });
  } catch {
    throw new Error("We could not reach the server. Check your connection and try again.");
  }

  if (!response.ok) {
    let body: ApiErrorBody | undefined;
    try {
      body = (await response.json()) as ApiErrorBody;
    } catch {
      body = undefined;
    }
    throw new AuthApiError(response.status, body);
  }

  return parseApiResponse<T>(response, allowEmpty);
}

async function workspaceRequest<T>(path: string, init: RequestInit = {}, allowEmpty = false): Promise<T> {
  return request<T>(path, init, 'workspaces', allowEmpty);
}

export function getCsrfToken(): Promise<CsrfResponse> {
  return request<CsrfResponse>("/csrf");
}

export function getAuthCapabilities(): Promise<GoogleCapabilityResponse> {
  return request<GoogleCapabilityResponse>('/capabilities');
}

export async function beginGoogleSignIn(link = false): Promise<void> {
  const { csrfToken } = await getCsrfToken();
  const response = await request<{ authorizationUrl: string }>(link ? '/google/link' : '/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: '{}',
  });
  const url = new URL(response.authorizationUrl);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'accounts.google.com')) {
    throw new Error('The Google sign-in destination was rejected.');
  }
  window.location.assign(url.toString());
}

export function getLinkedAccounts(): Promise<{ accounts: LinkedAccount[] }> {
  return request<{ accounts: LinkedAccount[] }>('/accounts');
}

export async function unlinkGoogle(accountId: string): Promise<void> {
  const { csrfToken } = await getCsrfToken();
  await request<void>('/google/unlink', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ accountId }),
  }, 'auth', true);
}

export async function reauthenticate(password: string): Promise<void> {
  const { csrfToken } = await getCsrfToken();
  await request('/reauthenticate', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify({ password }) }, 'auth', true);
}

export async function register(input: { email: string; password: string; displayName: string }): Promise<SafeUser> {
  const { csrfToken } = await getCsrfToken();
  const response = await request<AuthResponse>("/register", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(input),
  });
  return response.user;
}

export async function signIn(input: { email: string; password: string }): Promise<SafeUser> {
  const { csrfToken } = await getCsrfToken();
  const response = await request<AuthResponse>("/sign-in", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(input),
  });
  return response.user;
}

export function getCurrentUser(): Promise<{ user: SafeUser }> {
  return request<{ user: SafeUser }>("/me");
}

export function getWorkspaces(): Promise<WorkspaceSummary[]> { return workspaceRequest<WorkspaceSummary[]>(''); }
export function getWorkspace(workspaceId: string): Promise<WorkspaceSummary> { return workspaceRequest<WorkspaceSummary>(`/${workspaceId}`); }
export function getWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> { return workspaceRequest<WorkspaceMember[]>(`/${workspaceId}/members`); }
export async function createWorkspace(name: string): Promise<WorkspaceSummary> { const { csrfToken } = await getCsrfToken(); return workspaceRequest<WorkspaceSummary>('', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify({ name }) }); }
export async function updateWorkspace(workspaceId: string, name: string): Promise<WorkspaceSummary> { const { csrfToken } = await getCsrfToken(); return workspaceRequest<WorkspaceSummary>(`/${workspaceId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify({ name }) }); }
export async function addWorkspaceMember(workspaceId: string, email: string): Promise<WorkspaceMember> { const { csrfToken } = await getCsrfToken(); return workspaceRequest<WorkspaceMember>(`/${workspaceId}/members`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify({ email }) }); }
export async function changeWorkspaceMemberRole(workspaceId: string, memberId: string, role: WorkspaceRole): Promise<WorkspaceMember> { const { csrfToken } = await getCsrfToken(); return workspaceRequest<WorkspaceMember>(`/${workspaceId}/members/${memberId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify({ role }) }); }
export async function removeWorkspaceMember(workspaceId: string, memberId: string): Promise<void> { const { csrfToken } = await getCsrfToken(); await workspaceRequest<void>(`/${workspaceId}/members/${memberId}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: '{}' }, true); }
export async function transferWorkspaceOwnership(workspaceId: string, memberId: string): Promise<void> { const { csrfToken } = await getCsrfToken(); await workspaceRequest<void>(`/${workspaceId}/transfer-ownership`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify({ memberId }) }); }
export async function leaveWorkspace(workspaceId: string): Promise<void> { const { csrfToken } = await getCsrfToken(); await workspaceRequest<void>(`/${workspaceId}/leave`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: '{}' }, true); }

export function getProjects(workspaceId: string, query: { search?: string; page?: number; pageSize?: number; sortBy?: 'name' | 'createdAt' | 'updatedAt'; sortOrder?: 'asc' | 'desc'; status?: ProjectStatus; archived?: 'active' | 'archived' | 'all' } = {}): Promise<ProjectListResponse> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params.set(key, String(value));
  return workspaceRequest<ProjectListResponse>(`/${workspaceId}/projects${params.size ? `?${params.toString()}` : ''}`);
}
export function getProject(workspaceId: string, projectId: string): Promise<ProjectSummary> { return workspaceRequest<ProjectSummary>(`/${workspaceId}/projects/${projectId}`); }
export async function createProject(workspaceId: string, input: { name: string; description?: string; status?: ProjectStatus }): Promise<ProjectSummary> { const { csrfToken } = await getCsrfToken(); return workspaceRequest<ProjectSummary>(`/${workspaceId}/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify(input) }); }
export async function updateProject(workspaceId: string, projectId: string, input: { name?: string; description?: string | null; status?: ProjectStatus }): Promise<ProjectSummary> { const { csrfToken } = await getCsrfToken(); return workspaceRequest<ProjectSummary>(`/${workspaceId}/projects/${projectId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify(input) }); }
export async function archiveProject(workspaceId: string, projectId: string): Promise<ProjectSummary> { const { csrfToken } = await getCsrfToken(); return workspaceRequest<ProjectSummary>(`/${workspaceId}/projects/${projectId}/archive`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: '{}' }); }
export async function restoreProject(workspaceId: string, projectId: string): Promise<ProjectSummary> { const { csrfToken } = await getCsrfToken(); return workspaceRequest<ProjectSummary>(`/${workspaceId}/projects/${projectId}/restore`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: '{}' }); }

export function getTasks(workspaceId: string, projectId: string, query: { search?: string; status?: TaskStatus; priority?: TaskPriority; assigneeId?: string; page?: number; pageSize?: number; sortBy?: 'title' | 'createdAt' | 'updatedAt' | 'dueDate' | 'position'; sortOrder?: 'asc' | 'desc' } = {}): Promise<TaskListResponse> { const params = new URLSearchParams(); for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params.set(key, String(value)); return workspaceRequest<TaskListResponse>(`/${workspaceId}/projects/${projectId}/tasks${params.size ? `?${params.toString()}` : ''}`); }
export function getTask(workspaceId: string, projectId: string, taskId: string): Promise<TaskSummary> { return workspaceRequest<TaskSummary>(`/${workspaceId}/projects/${projectId}/tasks/${taskId}`); }
export function getTaskSummary(workspaceId: string, projectId: string): Promise<TaskSummaryResponse> { return workspaceRequest<TaskSummaryResponse>(`/${workspaceId}/projects/${projectId}/tasks/summary`); }
export function getWorkspaceAnalytics(workspaceId: string, includeArchived = false): Promise<AnalyticsResponse> { return workspaceRequest<AnalyticsResponse>(`/${workspaceId}/analytics?includeArchived=${includeArchived ? 'true' : 'false'}`); }
export function getProjectAnalytics(workspaceId: string, projectId: string): Promise<AnalyticsResponse> { return workspaceRequest<AnalyticsResponse>(`/${workspaceId}/projects/${projectId}/analytics`); }
export function getNotifications(query: { page?: number; pageSize?: number; unreadOnly?: boolean } = {}): Promise<NotificationListResponse> { const params = new URLSearchParams(); if (query.page) params.set('page', String(query.page)); if (query.pageSize) params.set('pageSize', String(query.pageSize)); if (query.unreadOnly) params.set('unreadOnly', 'true'); return request<NotificationListResponse>(`${params.size ? `?${params.toString()}` : ''}`, {}, 'notifications'); }
export function getUnreadNotificationCount(): Promise<{ unreadCount: number }> { return request<{ unreadCount: number }>('/unread-count', {}, 'notifications'); }
export async function markNotificationRead(notificationId: string): Promise<void> { const { csrfToken } = await getCsrfToken(); await request<void>(`/${notificationId}/read`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: '{}' }, 'notifications', true); }
export async function markAllNotificationsRead(): Promise<{ updated: number }> { const { csrfToken } = await getCsrfToken(); return request<{ updated: number }>('/read-all', { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: '{}' }, 'notifications'); }
export async function createTask(workspaceId: string, projectId: string, input: { title: string; description?: string; status?: TaskStatus; priority?: TaskPriority; assigneeId?: string | null; dueDate?: string | null }): Promise<TaskSummary> { const { csrfToken } = await getCsrfToken(); return workspaceRequest<TaskSummary>(`/${workspaceId}/projects/${projectId}/tasks`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify(input) }); }
export async function updateTask(workspaceId: string, projectId: string, taskId: string, input: Partial<{ title: string; description: string | null; status: TaskStatus; priority: TaskPriority; assigneeId: string | null; dueDate: string | null }>): Promise<TaskSummary> { const { csrfToken } = await getCsrfToken(); return workspaceRequest<TaskSummary>(`/${workspaceId}/projects/${projectId}/tasks/${taskId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify(input) }); }
export async function deleteTask(workspaceId: string, projectId: string, taskId: string): Promise<void> { const { csrfToken } = await getCsrfToken(); await workspaceRequest<void>(`/${workspaceId}/projects/${projectId}/tasks/${taskId}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: '{}' }, true); }
export async function moveTask(workspaceId: string, projectId: string, taskId: string, input: { destinationStatus: TaskStatus; beforeTaskId?: string; afterTaskId?: string }): Promise<TaskSummary> { const { csrfToken } = await getCsrfToken(); return workspaceRequest<TaskSummary>(`/${workspaceId}/projects/${projectId}/tasks/${taskId}/move`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify(input) }); }
export function getTaskComments(workspaceId: string, projectId: string, taskId: string): Promise<CommentListResponse> { return workspaceRequest<CommentListResponse>(`/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`); }
export async function createTaskComment(workspaceId: string, projectId: string, taskId: string, body: string): Promise<TaskComment> { const { csrfToken } = await getCsrfToken(); return workspaceRequest<TaskComment>(`/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify({ body }) }); }
export async function updateTaskComment(workspaceId: string, projectId: string, taskId: string, commentId: string, body: string): Promise<TaskComment> { const { csrfToken } = await getCsrfToken(); return workspaceRequest<TaskComment>(`/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments/${commentId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify({ body }) }); }
export async function deleteTaskComment(workspaceId: string, projectId: string, taskId: string, commentId: string): Promise<void> { const { csrfToken } = await getCsrfToken(); await workspaceRequest<void>(`/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments/${commentId}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: '{}' }, true); }

export async function signOut(): Promise<void> {
  const { csrfToken } = await getCsrfToken();
  await request<void>("/sign-out", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: "{}",
  }, 'auth', true);
}

function errorMessage(code: string): string {
  switch (code) {
    case "EMAIL_ALREADY_REGISTERED": return "An account with this email already exists.";
    case "INVALID_CREDENTIALS": return "The email or password is incorrect.";
    case "INVALID_INPUT": return "Check the highlighted details and try again.";
    case "ALREADY_AUTHENTICATED": return "You are already signed in.";
    case "GOOGLE_ACCOUNT_LINK_REQUIRED": return "This email already has a Projexa account. Sign in with your password, then link Google from settings.";
    case "GOOGLE_ACCOUNT_ALREADY_LINKED": return "That Google account is already linked to another account.";
    case "LAST_AUTH_METHOD": return "Add another sign-in method before unlinking this account.";
    default: return "We could not complete that request. Please try again.";
  }
}
