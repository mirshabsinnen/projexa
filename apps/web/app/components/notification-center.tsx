"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import { apiErrorMessage, getNotifications, getUnreadNotificationCount, markAllNotificationsRead, markNotificationRead, type NotificationItem } from "../lib/auth-api";
import { API_BASE_URL } from "../lib/auth-api";
import { taskRoute, workspaceRoute } from "../lib/workspace-routes";

const socketOrigin = API_BASE_URL.replace(/\/api\/v1$/, "");

export function NotificationCenter() {
  const [items, setItems] = useState<NotificationItem[]>([]); const [unread, setUnread] = useState(0); const [open, setOpen] = useState(false); const [error, setError] = useState<string | null>(null);
  async function load() { try { const [result, count] = await Promise.all([getNotifications({ pageSize: 20 }), getUnreadNotificationCount()]); setItems(result.items); setUnread(count.unreadCount); setError(null); } catch (reason) { setError(apiErrorMessage(reason, 'Notifications are unavailable.')); } }
  useEffect(() => { void Promise.resolve().then(() => load()); const socket = io(`${socketOrigin}/collaboration`, { withCredentials: true, transports: ['websocket', 'polling'] }); const refresh = () => { void load(); }; socket.on('notification.invalidate', refresh); return () => { socket.off('notification.invalidate', refresh); socket.disconnect(); }; }, []);
  async function read(id: string) { try { const item = items.find((candidate) => candidate.id === id); await markNotificationRead(id); setItems((current) => current.map((entry) => entry.id === id ? { ...entry, readAt: new Date().toISOString() } : entry)); if (item && !item.readAt) setUnread((current) => Math.max(0, current - 1)); } catch (reason) { setError(apiErrorMessage(reason, 'We could not update that notification.')); } }
  async function readAll() { try { await markAllNotificationsRead(); setItems((current) => current.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() }))); setUnread(0); } catch (reason) { setError(apiErrorMessage(reason, 'We could not update notifications.')); } }
  return <div className="notification-center"><button className="notification-bell" type="button" aria-expanded={open} aria-label={`${unread} unread notifications`} onClick={() => setOpen((current) => !current)}>Notifications {unread > 0 && <span>{unread}</span>}</button>{open && <div className="notification-popover" role="region" aria-label="Notifications"><div className="notification-heading"><strong>Notifications</strong><button className="text-button" type="button" onClick={() => void readAll()} disabled={!unread}>Mark all read</button></div>{error && <p className="form-error" role="alert">{error}</p>}{items.length === 0 ? <p className="muted-text">No notifications yet.</p> : items.map((item) => <article className={item.readAt ? 'notification-item' : 'notification-item unread'} key={item.id}><div><strong>{item.title}</strong><p>{item.message}</p><small>{new Date(item.createdAt).toLocaleString()}</small></div>{!item.readAt && <button className="text-button" type="button" onClick={() => void read(item.id)}>Mark read</button>}{item.taskId && item.projectId ? <Link href={taskRoute(item.workspaceId, item.projectId, item.taskId)} onClick={() => void read(item.id)}>Open</Link> : <Link href={workspaceRoute(item.workspaceId)} onClick={() => void read(item.id)}>Open</Link>}</article>)}</div>}</div>;
}
