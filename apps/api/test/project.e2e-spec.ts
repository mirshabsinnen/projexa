import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../src/bootstrap.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { TEST_WEB_ORIGIN } from './support/e2e-config.js';

const API = '/api/v1';
const PASSWORD = 'correct horse battery staple';

describe('projects (PostgreSQL e2e)', () => {
  let app: INestApplication; let prisma: PrismaService;
  const userIds: string[] = []; const workspaceIds: string[] = []; const projectIds: string[] = [];
  beforeAll(async () => { app = await createApplication(); await app.init(); prisma = app.get(PrismaService); });
  afterAll(async () => { const { validateTestDatabase } = await import('./support/test-database.mjs'); await validateTestDatabase(); if (projectIds.length) await prisma.project.deleteMany({ where: { id: { in: projectIds } } }); if (workspaceIds.length) await prisma.workspace.deleteMany({ where: { id: { in: workspaceIds } } }); if (userIds.length) { await prisma.session.deleteMany({ where: { userId: { in: userIds } } }); await prisma.user.deleteMany({ where: { id: { in: userIds } } }); } await app.close(); });

  it('creates, lists, searches, retrieves and updates projects within a workspace', async () => {
    const owner = await register(); const member = await register(); const workspace = await createWorkspace(owner.agent, 'Project team'); workspaceIds.push(workspace.id);
    await addMember(owner.agent, workspace.id, member.email);
    const created = await expectStatus(owner.agent.post(`${API}/workspaces/${workspace.id}/projects`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ name: 'Alpha', description: 'First delivery' }), 201, 'create Alpha project');
    projectIds.push(created.body.id);
    expect(created.body).toEqual(expect.objectContaining({ workspaceId: workspace.id, name: 'Alpha', description: 'First delivery', status: 'PLANNING', archivedAt: null }));
    expect((await member.agent.get(`${API}/workspaces/${workspace.id}/projects`).expect(200)).body.items).toHaveLength(1);
    expect((await member.agent.get(`${API}/workspaces/${workspace.id}/projects?search=first&page=1&pageSize=10`).expect(200)).body.total).toBe(1);
    expect((await member.agent.get(`${API}/workspaces/${workspace.id}/projects/${created.body.id}`).expect(200)).body.id).toBe(created.body.id);
    await member.agent.patch(`${API}/workspaces/${workspace.id}/projects/${created.body.id}`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(member.agent)).send({ name: 'Nope' }).expect(403);
    await owner.agent.patch(`${API}/workspaces/${workspace.id}/projects/${created.body.id}`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ name: 'Updated', description: null }).expect(200);
    expect((await owner.agent.get(`${API}/workspaces/${workspace.id}/projects/${created.body.id}`).expect(200)).body.name).toBe('Updated');
  });

  it('prevents cross-workspace project access and mutation', async () => {
    const first = await register(); const second = await register(); const firstWorkspace = await createWorkspace(first.agent, 'First'); const secondWorkspace = await createWorkspace(second.agent, 'Second'); workspaceIds.push(firstWorkspace.id, secondWorkspace.id);
    const created = await expectStatus(first.agent.post(`${API}/workspaces/${firstWorkspace.id}/projects`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(first.agent)).send({ name: 'Private' }), 201, 'create isolated project'); projectIds.push(created.body.id);
    await second.agent.get(`${API}/workspaces/${secondWorkspace.id}/projects/${created.body.id}`).expect(404);
    await second.agent.patch(`${API}/workspaces/${firstWorkspace.id}/projects/${created.body.id}`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(second.agent)).send({ name: 'Crossed' }).expect(404);
  });

  it('supports status filtering, archive and restore without losing status', async () => {
    const owner = await register(); const member = await register(); const workspace = await createWorkspace(owner.agent, 'Lifecycle team'); workspaceIds.push(workspace.id); await addMember(owner.agent, workspace.id, member.email);
    const created = await expectStatus(owner.agent.post(`${API}/workspaces/${workspace.id}/projects`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ name: 'Lifecycle', status: 'IN_PROGRESS' }), 201, 'create lifecycle project'); projectIds.push(created.body.id);
    expect(created.body.status).toBe('IN_PROGRESS'); expect(created.body.archivedAt).toBeNull();
    await member.agent.post(`${API}/workspaces/${workspace.id}/projects/${created.body.id}/archive`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(member.agent)).send({}).expect(403);
    await owner.agent.post(`${API}/workspaces/${workspace.id}/projects/${created.body.id}/archive`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({}).expect(201);
    expect((await member.agent.get(`${API}/workspaces/${workspace.id}/projects`).expect(200)).body.total).toBe(0);
    const archived = await member.agent.get(`${API}/workspaces/${workspace.id}/projects?archived=archived&status=IN_PROGRESS`).expect(200); expect(archived.body.total).toBe(1); expect(archived.body.items[0].status).toBe('IN_PROGRESS');
    await member.agent.post(`${API}/workspaces/${workspace.id}/projects/${created.body.id}/restore`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(member.agent)).send({}).expect(403);
    await owner.agent.post(`${API}/workspaces/${workspace.id}/projects/${created.body.id}/restore`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({}).expect(201);
    const restored = await member.agent.get(`${API}/workspaces/${workspace.id}/projects/${created.body.id}`).expect(200); expect(restored.body.status).toBe('IN_PROGRESS'); expect(restored.body.archivedAt).toBeNull();
  });

  async function register() {
    const agent = request.agent(app.getHttpServer());
    const email = `${randomUUID()}@example.com`;
    const csrfToken = await csrf(agent);
    const response = await agent
      .post(`${API}/auth/register`)
      .set('Origin', TEST_WEB_ORIGIN)
      .set('Content-Type', 'application/json')
      .set('X-CSRF-Token', csrfToken)
      .send({ email, password: PASSWORD, displayName: 'Project tester' })
      .expect(201);
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    userIds.push(user.id);
    return { agent, id: user.id, email, response };
  }
  async function csrf(agent: ReturnType<typeof request.agent>) {
    const response = await agent.get(`${API}/auth/csrf`).set('Origin', TEST_WEB_ORIGIN).expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(typeof response.body.csrfToken).toBe('string');
    expect(response.body.csrfToken.length).toBeGreaterThan(0);
    return response.body.csrfToken as string;
  }
  async function expectStatus<T extends { status: number; body?: unknown }>(responsePromise: PromiseLike<T>, expected: number, operation: string): Promise<T> {
    const response = await responsePromise;
    if (response.status !== expected) {
      const body = response.body && typeof response.body === 'object' ? response.body as { code?: unknown; message?: unknown } : {};
      const code = typeof body.code === 'string' ? body.code : 'unknown';
      const message = typeof body.message === 'string' ? body.message : 'no response message';
      throw new Error(`${operation}: expected ${expected}, got ${response.status}; code=${code}; message=${message}`);
    }
    return response;
  }
  async function createWorkspace(agent: ReturnType<typeof request.agent>, name: string) { return (await agent.post(`${API}/workspaces`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(agent)).send({ name }).expect(201)).body as { id: string; role: string }; }
  async function addMember(agent: ReturnType<typeof request.agent>, workspaceId: string, email: string) { await agent.post(`${API}/workspaces/${workspaceId}/members`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(agent)).send({ email }).expect(201); }
});
