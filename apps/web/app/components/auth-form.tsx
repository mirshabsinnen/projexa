"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FormEvent, useState } from "react";
import { useEffect } from "react";
import { AuthApiError, beginGoogleSignIn, getAuthCapabilities, getCurrentUser, register, signIn } from "../lib/auth-api";

type AuthMode = "register" | "sign-in";

export function AuthForm({ mode }: { mode: AuthMode }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isRegister = mode === "register";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(() => oauthErrorMessage(searchParams.get("oauth") ?? undefined));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  useEffect(() => {
    getAuthCapabilities().then(({ googleOAuthEnabled }) => setGoogleEnabled(googleOAuthEnabled)).catch(() => setGoogleEnabled(false));
  }, []);

  useEffect(() => {
    let isCurrent = true;
    getCurrentUser()
      .then(() => {
        if (isCurrent) router.replace("/dashboard");
      })
      .catch(() => {
        if (isCurrent) setIsCheckingSession(false);
      });
    return () => { isCurrent = false; };
  }, [router]);

  async function handleGoogle() {
    setError(null);
    setIsGoogleLoading(true);
    try { await beginGoogleSignIn(); }
    catch (caughtError) { setError(caughtError instanceof Error ? caughtError.message : "Google sign-in is unavailable."); setIsGoogleLoading(false); }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      if (isRegister) await register({ email, password, displayName });
      else await signIn({ email, password });
      router.push("/dashboard");
      router.refresh();
    } catch (caughtError) {
      if (caughtError instanceof AuthApiError && caughtError.code === "ALREADY_AUTHENTICATED") {
        try {
          await getCurrentUser();
          router.replace("/dashboard");
          return;
        } catch {
          // The session may have expired between the rejected mutation and this check.
        }
      }
      setError(caughtError instanceof AuthApiError || caughtError instanceof Error ? caughtError.message : "We could not complete that request. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-panel" aria-labelledby="auth-title">
        <div className="brand-mark" aria-hidden="true">P</div>
        <p className="eyebrow">PROJEXA / YOUR WORK, TOGETHER</p>
        <h1 id="auth-title">{isRegister ? "Make space for progress." : "Welcome back."}</h1>
        <p className="auth-intro">{isRegister ? "Create your account and bring the next idea into focus." : "Sign in to pick up where your team left off."}</p>
        {googleEnabled && <div className="oauth-option"><button className="google-button" type="button" onClick={handleGoogle} disabled={isSubmitting || isGoogleLoading}>{isGoogleLoading ? "Opening Googleâ€¦" : "Continue with Google"}</button><div className="auth-divider"><span>or use email</span></div></div>}
        {isCheckingSession ? <p className="loading-message">Checking your session…</p> : <form className="auth-form" onSubmit={handleSubmit}>
          {isRegister && <label><span>Display name</span><input name="displayName" autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} required disabled={isSubmitting} /></label>}
          <label><span>Email address</span><input name="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required disabled={isSubmitting} /></label>
          <label><span>Password</span><input name="password" type="password" autoComplete={isRegister ? "new-password" : "current-password"} minLength={isRegister ? 12 : undefined} value={password} onChange={(event) => setPassword(event.target.value)} required disabled={isSubmitting} />{isRegister && <small>Use at least 12 characters.</small>}</label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button" type="submit" disabled={isSubmitting}>{isSubmitting ? "Working…" : isRegister ? "Create account" : "Sign in"}</button>
        </form>}
        <p className="auth-switch">{isRegister ? "Already have an account?" : "New to Projexa?"}{" "}<Link href={isRegister ? "/sign-in" : "/register"}>{isRegister ? "Sign in" : "Create an account"}</Link></p>
      </section>
      <aside className="auth-aside" aria-label="Product introduction"><div className="orb orb-one" /><div className="orb orb-two" /><div className="aside-content"><p className="eyebrow">ONE CLEAR PLACE</p><h2>Turn scattered work into shared momentum.</h2><p>Projexa keeps the people, priorities, and progress that matter close at hand.</p></div></aside>
    </main>
  );
}

function oauthErrorMessage(result?: string): string | null {
  switch (result) {
    case "cancelled": return "Google sign-in was cancelled.";
    case "invalid_callback": return "Google returned an invalid authentication response. Please try again.";
    case "account_conflict": return "This Google email already has a Projexa account. Sign in with your password, then link Google from account settings.";
    case "callback_failed": return "Google sign-in could not be completed. Please try again.";
    default: return null;
  }
}
