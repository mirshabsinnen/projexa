"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiErrorMessage, getProjectAnalytics, getWorkspaceAnalytics, type AnalyticsResponse } from "../lib/auth-api";
import { taskRoute } from "../lib/workspace-routes";

const label = (value: string) => value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());

export function WorkspaceAnalytics({ workspaceId }: { workspaceId: string }) { return <AnalyticsPanel workspaceId={workspaceId} title="Workspace analytics" />; }
export function ProjectAnalytics({ workspaceId, projectId }: { workspaceId: string; projectId: string }) { return <AnalyticsPanel workspaceId={workspaceId} projectId={projectId} title="Project analytics" />; }

function AnalyticsPanel({ workspaceId, projectId, title }: { workspaceId: string; projectId?: string; title: string }) {
  const [data, setData] = useState<AnalyticsResponse | null>(null); const [error, setError] = useState<string | null>(null); const [loading, setLoading] = useState(true);
  useEffect(() => { let active = true; const request = projectId ? getProjectAnalytics(workspaceId, projectId) : getWorkspaceAnalytics(workspaceId); request.then((result) => { if (active) setData(result); }).catch((reason) => { if (active) setError(apiErrorMessage(reason, 'We could not load analytics.')); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [workspaceId, projectId]);
  if (loading) return <section className="analytics-panel"><p className="loading-message">Loading analytics…</p></section>;
  if (!data) return <section className="analytics-panel"><p className="form-error" role="alert">{error ?? 'Analytics are unavailable.'}</p></section>;
  const statusEntries = Object.entries(data.tasks.byStatus);
  return <section className="analytics-panel" aria-labelledby="analytics-title"><div className="analytics-heading"><div><p className="eyebrow">INSIGHTS</p><h2 id="analytics-title">{title}</h2></div><span className="muted-text">Updated {new Date(data.generatedAt).toLocaleString()}</span></div><div className="analytics-kpis"><div><strong>{data.tasks.total}</strong><span>Total tasks</span></div><div><strong>{data.tasks.completed}</strong><span>Completed</span></div><div><strong>{data.tasks.completionPercentage}%</strong><span>Progress</span></div><div><strong>{data.projects.active}</strong><span>Active projects</span></div><div><strong>{data.tasks.overdue}</strong><span>Overdue</span></div></div><div className="analytics-grid"><section><h3>Task status</h3>{statusEntries.length === 0 ? <p className="muted-text">No tasks yet.</p> : statusEntries.map(([status, count]) => <div className="metric-row" key={status}><span>{label(status)}</span><strong>{count}</strong></div>)}</section><section><h3>Team workload</h3>{data.workload.filter((member) => member.totalTasks > 0).map((member) => <div className="metric-row" key={member.userId ?? 'unassigned'}><span>{member.displayName}</span><strong>{member.openTasks} open</strong></div>)}{data.workload.every((member) => member.totalTasks === 0) && <p className="muted-text">No assigned work yet.</p>}</section></div><section><h3>Upcoming deadlines</h3>{data.upcomingTasks.length === 0 ? <p className="muted-text">No deadlines in the next seven days.</p> : <div className="deadline-list">{data.upcomingTasks.map((task) => <Link key={task.id} href={taskRoute(workspaceId, task.projectId, task.id)}><span>{task.title}</span><small>{new Date(task.dueDate).toLocaleDateString()} · {task.projectName}</small></Link>)}</div>}</section>{error && <p className="form-error" role="alert">{error}</p>}</section>;
}
