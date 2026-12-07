import { ProjectDetail } from "../../../../components/project-detail";

export default async function ProjectDetailPage({ params }: { params: Promise<{ workspaceId: string; projectId: string }> }) {
  const { workspaceId, projectId } = await params;
  return <ProjectDetail workspaceId={workspaceId} projectId={projectId} />;
}
