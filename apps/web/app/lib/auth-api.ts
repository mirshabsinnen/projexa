const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001").replace(/\/$/, "");
const API_PREFIX = `${API_BASE_URL}/api/v1/auth`;

export interface SafeUser {
  id: string;
  email: string;
  displayName: string;
}

interface CsrfResponse {
  csrfToken: string;
}

interface AuthResponse {
  user: SafeUser;
  csrfToken: string;
}

interface ApiErrorBody {
  code?: string;
}

export class AuthApiError extends Error {
  readonly code?: string;
  readonly status: number;

  constructor(status: number, body?: ApiErrorBody) {
    super(body?.code ? errorMessage(body.code) : "Something went wrong. Please try again.");
    this.name = "AuthApiError";
    this.code = body?.code;
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_PREFIX}${path}`, {
      ...init,
      credentials: "include",
      headers: { Accept: "application/json", ...init.headers },
      cache: "no-store",
    });
  } catch {
    throw new Error("We could not reach the server. Check your connection and try again.");
  }

  if (!response.ok) {
    let body: ApiErrorBody | undefined;
    try {
      body = (await response.json()) as ApiErrorBody;
    } catch {
      body = undefined;
    }
    throw new AuthApiError(response.status, body);
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export function getCsrfToken(): Promise<CsrfResponse> {
  return request<CsrfResponse>("/csrf");
}

export async function register(input: { email: string; password: string; displayName: string }): Promise<SafeUser> {
  const { csrfToken } = await getCsrfToken();
  const response = await request<AuthResponse>("/register", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(input),
  });
  return response.user;
}

export async function signIn(input: { email: string; password: string }): Promise<SafeUser> {
  const { csrfToken } = await getCsrfToken();
  const response = await request<AuthResponse>("/sign-in", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(input),
  });
  return response.user;
}

export function getCurrentUser(): Promise<{ user: SafeUser }> {
  return request<{ user: SafeUser }>("/me");
}

export async function signOut(): Promise<void> {
  const { csrfToken } = await getCsrfToken();
  await request<void>("/sign-out", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: "{}",
  });
}

function errorMessage(code: string): string {
  switch (code) {
    case "EMAIL_ALREADY_REGISTERED": return "An account with this email already exists.";
    case "INVALID_CREDENTIALS": return "The email or password is incorrect.";
    case "INVALID_INPUT": return "Check the highlighted details and try again.";
    case "ALREADY_AUTHENTICATED": return "You are already signed in.";
    default: return "We could not complete that request. Please try again.";
  }
}
