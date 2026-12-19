"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { getWorkspaces, signOut, type WorkspaceSummary } from "../lib/auth-api";
import { projectRoute, workspaceRoute } from "../lib/workspace-routes";
import { NotificationCenter } from "./notification-center";

export function WorkspaceShell({ workspaceId, children }: { workspaceId: string; children: ReactNode }) {
  const router = useRouter(); const pathname = usePathname(); const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]); const [loading, setLoading] = useState(true); const [signingOut, setSigningOut] = useState(false);
  useEffect(() => { getWorkspaces().then(setWorkspaces).catch(() => router.replace('/sign-in')).finally(() => setLoading(false)); }, [router]);
  if (loading) return <main className="dashboard-page"><p className="loading-message">Loading workspace…</p></main>;
  const workspace = workspaces.find((item) => item.id === workspaceId);
  if (!workspace) return <main className="dashboard-page"><p className="form-error" role="alert">Workspace not found or access was removed.</p><Link className="text-button" href="/dashboard">Back to dashboard</Link></main>;
  async function handleSignOut() { setSigningOut(true); try { await signOut(); router.replace('/sign-in'); router.refresh(); } catch { setSigningOut(false); } }
  return <main className="workspace-page"><aside className="workspace-sidebar"><Link className="nav-brand" href="/dashboard"><span className="brand-mark small" aria-hidden="true">P</span> Projexa</Link><div className="workspace-notifications"><NotificationCenter /></div><label className="workspace-switcher"><span>Workspace</span><select value={workspaceId} onChange={(event) => router.push(workspaceRoute(event.target.value))}>{workspaces.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><nav className="workspace-nav" aria-label="Workspace navigation"><Link className={pathname === workspaceRoute(workspaceId) ? "active" : ""} href={workspaceRoute(workspaceId)}>Overview</Link><Link className={pathname.startsWith(projectRoute(workspaceId)) ? "active" : ""} href={projectRoute(workspaceId)}>Projects</Link><Link className={pathname === workspaceRoute(workspaceId, 'members') ? "active" : ""} href={workspaceRoute(workspaceId, 'members')}>Members</Link><Link className={pathname === workspaceRoute(workspaceId, 'settings') ? "active" : ""} href={workspaceRoute(workspaceId, 'settings')}>Settings</Link></nav><div className="workspace-account-links"><Link className="text-button" href="/settings">Account settings</Link><button className="text-button" type="button" onClick={handleSignOut} disabled={signingOut}>{signingOut ? 'Signing out…' : 'Sign out'}</button></div></aside><section className="workspace-main">{children}</section></main>;
}
