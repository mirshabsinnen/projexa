import { ProjectList } from "../../../components/project-list";

export default async function ProjectsPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  return <ProjectList workspaceId={workspaceId} />;
}
