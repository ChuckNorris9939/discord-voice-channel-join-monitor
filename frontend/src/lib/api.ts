// Thin fetch wrapper. Every backend endpoint answers {success, error?, ...};
// success:false becomes an ApiError even when the HTTP status is 200, which the
// Garmin endpoints do.

export interface ForbiddenInfo {
  area: string;
  allowed_groups: string[];
  user_groups: string[];
  username: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly forbidden?: ForbiddenInfo;

  constructor(message: string, status: number, forbidden?: ForbiddenInfo) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.forbidden = forbidden;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { credentials: "same-origin", ...init });
  } catch {
    throw new ApiError("Cannot reach the bot's web server.", 0);
  }

  let body: Record<string, unknown> | null = null;
  try {
    body = await response.json();
  } catch {
    // Non-JSON answer, e.g. the proxy's own error page
  }

  if (response.status === 403 && body?.error === "forbidden") {
    throw new ApiError("Access denied", 403, body as unknown as ForbiddenInfo);
  }
  if (!response.ok || !body || body.success === false) {
    const message = typeof body?.error === "string" ? body.error : `Request failed (HTTP ${response.status})`;
    throw new ApiError(message, response.status);
  }
  return body as T;
}

export function apiGet<T>(url: string): Promise<T> {
  return request<T>(url);
}

export function apiPost<T>(url: string, body?: unknown): Promise<T> {
  return request<T>(url, {
    method: "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
