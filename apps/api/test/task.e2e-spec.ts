import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../src/bootstrap.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { TEST_WEB_ORIGIN } from './support/e2e-config.js';

const API = '/api/v1'; const PASSWORD = 'correct horse battery staple';

describe('tasks (PostgreSQL e2e)', () => {
  let app: INestApplication; let prisma: PrismaService; const userIds: string[] = []; const workspaceIds: string[] = []; const projectIds: string[] = [];
  beforeAll(async () => { app = await createApplication(); await app.init(); prisma = app.get(PrismaService); });
  afterAll(async () => { const { validateTestDatabase } = await import('./support/test-database.mjs'); await validateTestDatabase(); if (workspaceIds.length) await prisma.workspace.deleteMany({ where: { id: { in: workspaceIds } } }); if (userIds.length) { await prisma.session.deleteMany({ where: { userId: { in: userIds } } }); await prisma.user.deleteMany({ where: { id: { in: userIds } } }); } await app.close(); });

  it('creates, filters, updates and summarizes tasks with safe assignment', async () => {
    const owner = await register(); const member = await register(); const workspace = await createWorkspace(owner.agent, 'Task team'); workspaceIds.push(workspace.id); await addMember(owner.agent, workspace.id, member.email); const project = await createProject(owner.agent, workspace.id, 'Delivery'); projectIds.push(project.id);
    const created = await expectStatus(owner.agent.post(`${API}/workspaces/${workspace.id}/projects/${project.id}/tasks`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ title: 'Ship feature', assigneeId: member.id, priority: 'HIGH', dueDate: '2026-12-20' }), 201, 'create task');
    expect(created.body).toEqual(expect.objectContaining({ title: 'Ship feature', status: 'TODO', priority: 'HIGH', creatorId: owner.id, creator: expect.objectContaining({ id: owner.id }), assignee: expect.objectContaining({ id: member.id }) }));
    const second = await expectStatus(owner.agent.post(`${API}/workspaces/${workspace.id}/projects/${project.id}/tasks`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ title: 'Second task' }), 201, 'create second task');
    await owner.agent.patch(`${API}/workspaces/${workspace.id}/projects/${project.id}/tasks/${second.body.id}/move`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ destinationStatus: 'IN_PROGRESS' }).expect(200);
    await owner.agent.patch(`${API}/workspaces/${workspace.id}/projects/${project.id}/tasks/${created.body.id}/move`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ destinationStatus: 'IN_PROGRESS', beforeTaskId: second.body.id }).expect(200);
    const ordered = await owner.agent.get(`${API}/workspaces/${workspace.id}/projects/${project.id}/tasks?status=IN_PROGRESS&sortBy=position`).expect(200); expect(ordered.body.items.map((item: { id: string }) => item.id)).toEqual([created.body.id, second.body.id]);
    await member.agent.patch(`${API}/workspaces/${workspace.id}/projects/${project.id}/tasks/${created.body.id}`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(member.agent)).send({ title: 'Ship updated' }).expect(200);
    await member.agent.patch(`${API}/workspaces/${workspace.id}/projects/${project.id}/tasks/${created.body.id}`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(member.agent)).send({ status: 'DONE' }).expect(200);
    const list = await member.agent.get(`${API}/workspaces/${workspace.id}/projects/${project.id}/tasks?status=DONE`).expect(200); expect(list.body.total).toBe(1); const summary = await member.agent.get(`${API}/workspaces/${workspace.id}/projects/${project.id}/tasks/summary`).expect(200); expect(summary.body).toEqual(expect.objectContaining({ total: 2, completed: 1, remaining: 1, completionPercentage: 50, byStatus: { DONE: 1, IN_PROGRESS: 1 } }));
  });

  it('rejects cross-project access, invalid assignments and archived mutations', async () => {
    const owner = await register(); const outsider = await register(); const workspace = await createWorkspace(owner.agent, 'Isolated tasks'); const otherWorkspace = await createWorkspace(outsider.agent, 'Other tasks'); workspaceIds.push(workspace.id, otherWorkspace.id); const project = await createProject(owner.agent, workspace.id, 'Private'); projectIds.push(project.id); const otherProject = await createProject(outsider.agent, otherWorkspace.id, 'Other'); projectIds.push(otherProject.id);
    await owner.agent.post(`${API}/workspaces/${workspace.id}/projects/${project.id}/tasks`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ title: 'Private task' }).expect(201);
    await outsider.agent.get(`${API}/workspaces/${otherWorkspace.id}/projects/${project.id}/tasks`).expect(404);
    await owner.agent.post(`${API}/workspaces/${workspace.id}/projects/${project.id}/tasks`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ title: 'Bad assignee', assigneeId: outsider.id }).expect(400);
    await owner.agent.post(`${API}/workspaces/${workspace.id}/projects/${project.id}/archive`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({}).expect(201);
    await owner.agent.post(`${API}/workspaces/${workspace.id}/projects/${project.id}/tasks`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ title: 'Blocked' }).expect(409);
  });

  async function register() { const agent = request.agent(app.getHttpServer()); const email = `${randomUUID()}@example.com`; const token = await csrf(agent); await agent.post(`${API}/auth/register`).set('Origin', TEST_WEB_ORIGIN).set('Content-Type', 'application/json').set('X-CSRF-Token', token).send({ email, password: PASSWORD, displayName: 'Task tester' }).expect(201); const user = await prisma.user.findUniqueOrThrow({ where: { email } }); userIds.push(user.id); return { agent, id: user.id, email }; }
  async function csrf(agent: ReturnType<typeof request.agent>) { const response = await agent.get(`${API}/auth/csrf`).set('Origin', TEST_WEB_ORIGIN).expect(200); expect(response.headers['cache-control']).toBe('no-store'); expect(response.body.csrfToken).toEqual(expect.any(String)); expect(response.body.csrfToken.length).toBeGreaterThan(0); return response.body.csrfToken as string; }
  async function createWorkspace(agent: ReturnType<typeof request.agent>, name: string) { return (await agent.post(`${API}/workspaces`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(agent)).send({ name }).expect(201)).body as { id: string }; }
  async function addMember(agent: ReturnType<typeof request.agent>, workspaceId: string, email: string) { await agent.post(`${API}/workspaces/${workspaceId}/members`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(agent)).send({ email }).expect(201); }
  async function createProject(agent: ReturnType<typeof request.agent>, workspaceId: string, name: string) { return (await agent.post(`${API}/workspaces/${workspaceId}/projects`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(agent)).send({ name }).expect(201)).body as { id: string }; }
  async function expectStatus<T extends { status: number; body?: unknown }>(promise: PromiseLike<T>, expected: number, operation: string) { const response = await promise; if (response.status !== expected) { const body = response.body && typeof response.body === 'object' ? response.body as { code?: unknown; message?: unknown } : {}; throw new Error(`${operation}: expected ${expected}, got ${response.status}; code=${typeof body.code === 'string' ? body.code : 'unknown'}; message=${typeof body.message === 'string' ? body.message : 'none'}`); } return response; }
});
