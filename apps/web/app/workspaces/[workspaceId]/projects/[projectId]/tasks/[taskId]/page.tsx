import { TaskDetail } from "../../../../../../components/task-detail";

export default async function TaskDetailPage({ params }: { params: Promise<{ workspaceId: string; projectId: string; taskId: string }> }) { const { workspaceId, projectId, taskId } = await params; return <TaskDetail workspaceId={workspaceId} projectId={projectId} taskId={taskId} />; }
