import { TaskBoard } from "../../../../../components/task-board";

export default async function TasksPage({ params }: { params: Promise<{ workspaceId: string; projectId: string }> }) { const { workspaceId, projectId } = await params; return <TaskBoard workspaceId={workspaceId} projectId={projectId} />; }
