import assert from 'node:assert/strict';
import { buildApiUrl, getProject, getProjects } from '../app/lib/auth-api.ts';
import { projectRoute } from '../app/lib/workspace-routes.ts';

const workspaceId = '123e4567-e89b-12d3-a456-426614174000';
const projectId = '123e4567-e89b-12d3-a456-426614174001';
assert.equal(projectRoute(workspaceId), `/workspaces/${workspaceId}/projects`);
assert.equal(projectRoute(workspaceId, projectId), `/workspaces/${workspaceId}/projects/${projectId}`);
assert.equal(buildApiUrl('auth', '/me'), 'http://localhost:3001/api/v1/auth/me');
assert.equal(buildApiUrl('workspaces', `/${workspaceId}/projects`), `http://localhost:3001/api/v1/workspaces/${workspaceId}/projects`);
assert.equal(getProjects.name, 'getProjects');
assert.equal(getProject.name, 'getProject');
