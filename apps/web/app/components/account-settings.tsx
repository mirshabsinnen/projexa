"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AuthApiError, beginGoogleSignIn, getAuthCapabilities, getLinkedAccounts, LinkedAccount, reauthenticate, unlinkGoogle } from "../lib/auth-api";

export function AccountSettings() {
  const searchParams = useSearchParams();
  const [accounts, setAccounts] = useState<LinkedAccount[]>([]);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(() => oauthSettingsMessage(searchParams.get("oauth") ?? undefined));
  const [password, setPassword] = useState("");

  useEffect(() => {
    Promise.all([getAuthCapabilities(), getLinkedAccounts()]).then(([capabilities, result]) => {
      setGoogleEnabled(capabilities.googleOAuthEnabled);
      setAccounts(result.accounts);
    }).catch(() => setError("We could not load account settings."));
  }, []);

  async function link() {
    setBusy(true); setError(null);
    try { await beginGoogleSignIn(true); }
    catch (caughtError) { setError(caughtError instanceof AuthApiError || caughtError instanceof Error ? caughtError.message : "We could not start Google linking."); setBusy(false); }
  }

  async function confirmPassword() {
    setBusy(true); setError(null);
    try { await reauthenticate(password); setPassword(""); setError("Recent authentication confirmed. You can now link or unlink Google for 10 minutes."); }
    catch (caughtError) { setError(caughtError instanceof AuthApiError || caughtError instanceof Error ? caughtError.message : "We could not confirm your password."); }
    finally { setBusy(false); }
  }

  async function unlink(account: LinkedAccount) {
    setBusy(true); setError(null);
    try { await unlinkGoogle(account.id); setAccounts((current) => current.filter((item) => item.id !== account.id)); }
    catch (caughtError) { setError(caughtError instanceof AuthApiError || caughtError instanceof Error ? caughtError.message : "We could not unlink Google."); }
    finally { setBusy(false); }
  }

  return <main className="dashboard-page"><nav className="dashboard-nav"><Link className="nav-brand" href="/dashboard"><span className="brand-mark small" aria-hidden="true">P</span> Projexa</Link></nav><section className="settings-content" aria-labelledby="settings-title"><p className="eyebrow">ACCOUNT SETTINGS</p><h1 id="settings-title">Your sign-in methods.</h1><p className="dashboard-intro">Manage how you access Projexa. Google linking never merges accounts automatically.</p><section className="settings-card"><h2>Recent authentication</h2><p className="muted-text">Confirm your password before linking or removing an external sign-in method.</p><div className="reauth-row"><input type="password" aria-label="Current password" placeholder="Current password" value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy} /><button className="text-button" type="button" onClick={confirmPassword} disabled={busy || !password}>Confirm</button></div></section><section className="settings-card"><h2>Connected accounts</h2>{accounts.length === 0 && <p className="muted-text">No external accounts are connected.</p>}{accounts.map((account) => <div className="account-row" key={account.id}><span>Google</span><button className="text-button" type="button" onClick={() => unlink(account)} disabled={busy}>Unlink</button></div>)}{googleEnabled && accounts.length === 0 && <button className="primary-button settings-button" type="button" onClick={link} disabled={busy}>{busy ? "Opening Google…" : "Link Google"}</button>}{!googleEnabled && <p className="muted-text">Google sign-in is not enabled in this environment.</p>}{error && <p className="form-error" role="alert">{error}</p>}</section></section></main>;
}

function oauthSettingsMessage(result?: string): string | null {
  switch (result) {
    case "linked": return "Google account linked successfully.";
    case "cancelled": return "Google account linking was cancelled.";
    case "callback_failed": return "Google account linking could not be completed.";
    default: return null;
  }
}
