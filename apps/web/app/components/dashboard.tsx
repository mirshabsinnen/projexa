"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useState } from "react";
import { getCurrentUser, SafeUser, signOut } from "../lib/auth-api";

export function Dashboard() {
  const router = useRouter();
  const [user, setUser] = useState<SafeUser | null>(null);
  const [status, setStatus] = useState<"loading" | "ready">("loading");
  const [error, setError] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    getCurrentUser().then(({ user: currentUser }) => {
      if (!isCurrent) return;
      setUser(currentUser);
      setStatus("ready");
    }).catch(() => {
      if (isCurrent) router.replace("/sign-in");
    });
    return () => { isCurrent = false; };
  }, [router]);

  async function handleSignOut() {
    setIsSigningOut(true);
    setError(null);
    try {
      await signOut();
      router.replace("/sign-in");
      router.refresh();
    } catch {
      setError("We could not sign you out. Please try again.");
      setIsSigningOut(false);
    }
  }

  if (status === "loading") return <main className="dashboard-page"><p className="loading-message">Checking your session…</p></main>;
  if (!user) return null;

  return (
    <main className="dashboard-page">
      <nav className="dashboard-nav" aria-label="Main navigation"><div className="nav-brand"><span className="brand-mark small" aria-hidden="true">P</span> Projexa</div><div className="nav-actions"><Link className="text-button" href="/settings">Account settings</Link><button className="text-button" type="button" onClick={handleSignOut} disabled={isSigningOut}>{isSigningOut ? "Signing out…" : "Sign out"}</button></div></nav>
      <section className="dashboard-content" aria-labelledby="dashboard-title"><p className="eyebrow">YOUR SPACE</p><h1 id="dashboard-title">Good to see you, {user.displayName}.</h1><p className="dashboard-intro">Your workspace is ready when you are.</p><div className="empty-state"><div className="empty-icon" aria-hidden="true">✦</div><h2>Nothing here yet</h2><p>Projects and team spaces will appear here as you build them.</p></div>{error && <p className="form-error" role="alert">{error}</p>}</section>
    </main>
  );
}
