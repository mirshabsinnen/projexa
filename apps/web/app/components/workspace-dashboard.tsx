"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createWorkspace, getWorkspaces, type WorkspaceSummary } from "../lib/auth-api";
import { workspaceRoute } from "../lib/workspace-routes";
import { useRouter } from "next/navigation";

export function WorkspaceDashboard() {
  const router = useRouter();
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]); const [name, setName] = useState(""); const [error, setError] = useState<string | null>(null); const [loading, setLoading] = useState(true); const [creating, setCreating] = useState(false);
  useEffect(() => { getWorkspaces().then(setWorkspaces).catch(() => setError("We could not load your workspaces.")).finally(() => setLoading(false)); }, []);
  async function submit(event: React.FormEvent) { event.preventDefault(); setCreating(true); setError(null); try { const workspace = await createWorkspace(name); setName(""); router.push(workspaceRoute(workspace.id)); } catch { setError("We could not create that workspace."); } finally { setCreating(false); } }
  return <div className="workspace-dashboard"><p className="eyebrow">YOUR WORKSPACES</p>{loading ? <p className="loading-message">Loading workspaces…</p> : workspaces.length === 0 ? <div className="empty-state"><h2>No workspaces yet</h2><p>Create your first workspace to start collaborating.</p></div> : <div className="workspace-grid">{workspaces.map((workspace) => <Link className="workspace-card" key={workspace.id} href={workspaceRoute(workspace.id)}><span className="eyebrow">{workspace.role}</span><h2>{workspace.name}</h2><span>Open workspace →</span></Link>)}</div>}<form className="workspace-create-form" onSubmit={submit}><label><span>Create a workspace</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} placeholder="e.g. Product team" required /></label><button className="primary-button" type="submit" disabled={creating}>{creating ? "Creating…" : "Create workspace"}</button></form>{error && <p className="form-error" role="alert">{error}</p>}</div>;
}
