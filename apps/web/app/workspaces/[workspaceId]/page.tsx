import Link from "next/link";
import { workspaceRoute } from "../../lib/workspace-routes";

export default async function WorkspaceOverview({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  return <section className="workspace-section"><p className="eyebrow">OVERVIEW</p><h1>Workspace overview</h1><p className="dashboard-intro">This is your shared home. Projects and tasks will be added in the next product phase.</p><div className="workspace-cards"><Link href={workspaceRoute(workspaceId, 'members')} className="workspace-card"><h2>Members</h2><span>Manage your team access →</span></Link><Link href={workspaceRoute(workspaceId, 'settings')} className="workspace-card"><h2>Settings</h2><span>Update workspace ownership and details →</span></Link></div></section>;
}
