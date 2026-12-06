import { WorkspaceMembers } from "../../../components/workspace-members";

export default async function MembersPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  return <WorkspaceMembers workspaceId={workspaceId} />;
}
