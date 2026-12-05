import { AuthForm } from "../components/auth-form";
import { Suspense } from "react";

export default function SignInPage() {
  return <Suspense fallback={<main className="auth-page"><p className="loading-message">Loading sign-in…</p></main>}><AuthForm mode="sign-in" /></Suspense>;
}
