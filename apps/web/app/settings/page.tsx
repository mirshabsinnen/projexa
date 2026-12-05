import { AccountSettings } from "../components/account-settings";
import { Suspense } from "react";

export default function SettingsPage() {
  return <Suspense fallback={<main className="dashboard-page"><p className="loading-message">Loading settings…</p></main>}><AccountSettings /></Suspense>;
}
