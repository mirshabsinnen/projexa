import { AuthForm } from "../components/auth-form";
import { Suspense } from "react";

export default function RegisterPage() {
  return <Suspense fallback={<main className="auth-page"><p className="loading-message">Loading registration…</p></main>}><AuthForm mode="register" /></Suspense>;
}
