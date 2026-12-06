import assert from 'node:assert/strict';
import { workspaceRoute } from '../app/lib/workspace-routes.ts';

assert.equal(workspaceRoute('123e4567-e89b-12d3-a456-426614174000'), '/workspaces/123e4567-e89b-12d3-a456-426614174000');
assert.equal(workspaceRoute('123e4567-e89b-12d3-a456-426614174000', 'members'), '/workspaces/123e4567-e89b-12d3-a456-426614174000/members');
assert.equal(workspaceRoute('123e4567-e89b-12d3-a456-426614174000', 'settings'), '/workspaces/123e4567-e89b-12d3-a456-426614174000/settings');
assert.equal(workspaceRoute('workspace/id', 'settings'), '/workspaces/workspace%2Fid/settings');
