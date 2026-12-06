import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../src/bootstrap.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { TEST_WEB_ORIGIN } from './support/e2e-config.js';

const API = '/api/v1';
const PASSWORD = 'correct horse battery staple';

describe('workspaces and RBAC (PostgreSQL e2e)', () => {
  let app: INestApplication; let prisma: PrismaService;
  const userIds: string[] = []; const workspaceIds: string[] = [];
  beforeAll(async () => { app = await createApplication(); await app.init(); prisma = app.get(PrismaService); });
  afterAll(async () => { const { validateTestDatabase } = await import('./support/test-database.mjs'); await validateTestDatabase(); if (workspaceIds.length) await prisma.workspace.deleteMany({ where: { id: { in: workspaceIds } } }); if (userIds.length) { await prisma.session.deleteMany({ where: { userId: { in: userIds } } }); await prisma.user.deleteMany({ where: { id: { in: userIds } } }); } await app.close(); });

  it('creates atomically, lists only accessible workspaces, and enforces roles', async () => {
    const owner = await register(); const member = await register(); const outsider = await register();
    const workspace = await createWorkspace(owner.agent, 'Design team'); workspaceIds.push(workspace.id);
    const membership = await prisma.workspaceMembership.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId: workspace.id, userId: owner.id } } });
    expect(membership.role).toBe('OWNER');
    expect((await owner.agent.get(`${API}/workspaces`).expect(200)).body).toEqual(expect.arrayContaining([expect.objectContaining({ id: workspace.id, role: 'OWNER' })]));
    expect((await outsider.agent.get(`${API}/workspaces`).expect(200)).body).toEqual([]);
    await owner.agent.patch(`${API}/workspaces/${workspace.id}`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ name: 'Updated team' }).expect(200);
    await outsider.agent.get(`${API}/workspaces/${workspace.id}`).expect(404);
    await addMember(owner.agent, workspace.id, member.email);
    await member.agent.patch(`${API}/workspaces/${workspace.id}`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(member.agent)).send({ name: 'Nope' }).expect(403);
    await owner.agent.patch(`${API}/workspaces/${workspace.id}/members/${member.id}`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ role: 'ADMIN' }).expect(200);
    await member.agent.patch(`${API}/workspaces/${workspace.id}`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(member.agent)).send({ name: 'Admin update' }).expect(200);
    await addMember(member.agent, workspace.id, outsider.email);
    await member.agent.delete(`${API}/workspaces/${workspace.id}/members/${outsider.id}`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(member.agent)).send({}).expect(204);
    await owner.agent.patch(`${API}/workspaces/${workspace.id}/members/${member.id}`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ role: 'MEMBER' }).expect(200);
    await member.agent.patch(`${API}/workspaces/${workspace.id}/members/${owner.id}`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(member.agent)).send({ role: 'MEMBER' }).expect(403);
  });

  it('transfers ownership atomically and protects the last owner', async () => {
    const owner = await register(); const target = await register(); const workspace = await createWorkspace(owner.agent, 'Ownership team'); workspaceIds.push(workspace.id);
    await addMember(owner.agent, workspace.id, target.email);
    await owner.agent.post(`${API}/workspaces/${workspace.id}/transfer-ownership`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ memberId: target.id }).expect(201);
    const owners = await prisma.workspaceMembership.count({ where: { workspaceId: workspace.id, role: 'OWNER' } });
    expect(owners).toBe(1);
    await target.agent.post(`${API}/workspaces/${workspace.id}/leave`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(target.agent)).send({}).expect(403);
    await owner.agent.post(`${API}/workspaces/${workspace.id}/leave`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({}).expect(204);
  });

  it('rejects cross-workspace identifiers and preserves one owner under concurrent transfers', async () => {
    const owner = await register(); const otherOwner = await register(); const firstTarget = await register(); const secondTarget = await register();
    const firstWorkspace = await createWorkspace(owner.agent, 'Isolation team'); const secondWorkspace = await createWorkspace(otherOwner.agent, 'Other team');
    workspaceIds.push(firstWorkspace.id, secondWorkspace.id);
    await addMember(owner.agent, firstWorkspace.id, firstTarget.email);
    await addMember(owner.agent, firstWorkspace.id, secondTarget.email);
    await otherOwner.agent.get(`${API}/workspaces/${firstWorkspace.id}`).expect(404);
    await owner.agent.patch(`${API}/workspaces/${secondWorkspace.id}`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ name: 'Cross-workspace mutation' }).expect(404);
    await owner.agent.patch(`${API}/workspaces/${firstWorkspace.id}/members/${otherOwner.id}`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(owner.agent)).send({ role: 'ADMIN' }).expect(404);

    const firstToken = await csrf(owner.agent); const secondToken = await csrf(owner.agent);
    const [firstTransfer, secondTransfer] = await Promise.all([
      owner.agent.post(`${API}/workspaces/${firstWorkspace.id}/transfer-ownership`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', firstToken).send({ memberId: firstTarget.id }),
      owner.agent.post(`${API}/workspaces/${firstWorkspace.id}/transfer-ownership`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', secondToken).send({ memberId: secondTarget.id }),
    ]);
    const transferStatuses = [firstTransfer.status, secondTransfer.status];
    expect(transferStatuses.filter((status) => status === 201)).toHaveLength(1);
    expect(transferStatuses.filter((status) => status === 403 || status === 409)).toHaveLength(1);
    expect(await prisma.workspaceMembership.count({ where: { workspaceId: firstWorkspace.id, role: 'OWNER' } })).toBe(1);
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
      .send({ email, password: PASSWORD, displayName: 'Workspace tester' })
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
  async function createWorkspace(agent: ReturnType<typeof request.agent>, name: string) { return (await agent.post(`${API}/workspaces`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(agent)).send({ name }).expect(201)).body as { id: string; role: string }; }
  async function addMember(agent: ReturnType<typeof request.agent>, workspaceId: string, email: string) { return agent.post(`${API}/workspaces/${workspaceId}/members`).set('Origin', TEST_WEB_ORIGIN).set('X-CSRF-Token', await csrf(agent)).send({ email }).expect(201); }
});
