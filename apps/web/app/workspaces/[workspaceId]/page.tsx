import Link from "next/link";
import { WorkspaceAnalytics } from "../../components/analytics-panel";
import { projectRoute, workspaceRoute } from "../../lib/workspace-routes";

export default async function WorkspaceOverview({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  return <section className="workspace-section"><p className="eyebrow">OVERVIEW</p><h1>Workspace overview</h1><p className="dashboard-intro">Manage projects and coordinate your team from one workspace.</p><div className="workspace-cards"><Link href={projectRoute(workspaceId)} className="workspace-card"><h2>Projects</h2><span>Plan and organize workspace initiatives →</span></Link><Link href={workspaceRoute(workspaceId, 'members')} className="workspace-card"><h2>Members</h2><span>Manage your team access →</span></Link><Link href={workspaceRoute(workspaceId, 'settings')} className="workspace-card"><h2>Settings</h2><span>Update workspace ownership and details →</span></Link></div><WorkspaceAnalytics workspaceId={workspaceId} /></section>;
}
