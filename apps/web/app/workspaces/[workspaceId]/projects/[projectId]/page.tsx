import { ProjectAnalytics } from "../../../../components/analytics-panel";
import { ProjectDetail } from "../../../../components/project-detail";

export default async function ProjectDetailPage({ params }: { params: Promise<{ workspaceId: string; projectId: string }> }) {
  const { workspaceId, projectId } = await params;
  return <><ProjectDetail workspaceId={workspaceId} projectId={projectId} /><ProjectAnalytics workspaceId={workspaceId} projectId={projectId} /></>;
}
