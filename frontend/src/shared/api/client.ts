
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function readCookie(name: string): string | null {
  const prefix = `${name}=`;
  const match = document.cookie.split("; ").find((item) => item.startsWith(prefix));
  return match ? decodeURIComponent(match.slice(prefix.length)) : null;
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const method = (init.method ?? "GET").toUpperCase();
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  // The session cookie is HttpOnly. The separate CSRF cookie is intentionally
  // readable by this same-origin frontend and must be echoed in a custom header.
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && path !== "/api/auth/login") {
    const csrfToken = readCookie("spi_csrf");
    if (csrfToken) headers.set("X-SPI-CSRF", csrfToken);
  }

  const response = await fetch(path, {
    ...init,
    method,
    headers,
    credentials: "include",
    cache: "no-store",
  });

  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      // Keep the HTTP status message if the response isn't JSON.
    }
    if (response.status === 401 && !["/api/auth/me", "/api/auth/login", "/api/auth/status"].includes(path)) {
      window.dispatchEvent(new Event("spi:unauthorized"));
    }
    throw new ApiError(detail, response.status);
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
