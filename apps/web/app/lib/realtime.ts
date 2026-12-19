"use client";

import { useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { API_BASE_URL } from "./auth-api";

export type CollaborationStatus = "connecting" | "subscribed" | "disconnected" | "unauthorized";
const events = ["task.created", "task.updated", "task.deleted", "task.moved", "comment.created", "comment.updated", "comment.deleted", "project.updated", "project.archived", "project.restored"];

export function useProjectRealtime(workspaceId: string, projectId: string, onInvalidate: () => void): CollaborationStatus {
  const callback = useRef(onInvalidate);
  useEffect(() => { callback.current = onInvalidate; }, [onInvalidate]);
  const [status, setStatus] = useState<CollaborationStatus>("connecting");
  useEffect(() => {
    const socket = io(`${API_BASE_URL}/collaboration`, { withCredentials: true, transports: ["websocket", "polling"] });
    const invalidate = () => callback.current();
    let active = true;
    socket.on("connect", () => {
      if (!active) return;
      setStatus("connecting");
      socket.timeout(5000).emit("project.subscribe", { workspaceId, projectId }, (error: Error | null, response: { ok?: boolean } | undefined) => {
        if (!active) return;
        if (error || !response?.ok) { setStatus("unauthorized"); return; }
        setStatus("subscribed");
      });
    });
    socket.on("disconnect", () => setStatus("disconnected"));
    socket.on("connect_error", () => setStatus("disconnected"));
    socket.on("project.access_revoked", () => { if (active) setStatus("unauthorized"); });
    for (const event of events) socket.on(event, invalidate);
    return () => { active = false; socket.emit("project.unsubscribe", { workspaceId, projectId }); for (const event of events) socket.off(event, invalidate); socket.disconnect(); };
  }, [workspaceId, projectId]);
  return status;
}
