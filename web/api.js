// Calls to the people API, which the same origin serves under /api.

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

const ENDED = "Your session has ended. Sign in again.";
const DISABLED = "This account is disabled. Ask an administrator.";
const ABSENT = new Set([0, 404]);

async function errorFor(response) {
  let body;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const { code, message } = body?.error ?? {};
  if (typeof code === "string" && typeof message === "string") {
    return new ApiError(response.status, code, message);
  }
  return new ApiError(response.status, "unexpected", `Something went wrong on the server (status ${response.status}). Try again.`);
}

export function createApi({ fetchFn = fetch, getToken, onExpired }) {
  async function call(method, path, body) {
    const headers = { Authorization: `Bearer ${getToken()}` };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    let response;
    try {
      response = await fetchFn(path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store",
      });
    } catch {
      throw new ApiError(0, "network", "The server could not be reached. Check your connection and try again.");
    }
    if (!response.ok) {
      const error = await errorFor(response);
      // admin_required is a refusal; every other 401 means the token is no longer good.
      if (response.status === 401 && error.code !== "admin_required") {
        const banner = error.code === "account_disabled" ? DISABLED : ENDED;
        onExpired(banner);
        throw new ApiError(401, "session_expired", banner);
      }
      throw error;
    }
    try {
      return await response.json();
    } catch {
      throw new ApiError(response.status, "bad_response", "The server sent an answer this page cannot read.");
    }
  }

  const person = (handle) => `/api/people/${encodeURIComponent(handle)}`;

  // Without the backend CloudFront answers 404 with an HTML page, or the request fails.
  async function me() {
    try {
      return await call("GET", "/api/me");
    } catch (error) {
      if (ABSENT.has(error.status) || error.code === "bad_response") {
        return null;
      }
      throw error;
    }
  }

  return {
    me,
    mailPassword: () => call("GET", "/api/me/mail-password"),
    rotateMailPassword: () => call("POST", "/api/me/mail-password"),
    aliases: () => call("GET", "/api/me/aliases"),
    addAlias: (label) => call("POST", "/api/me/aliases", { label }),
    removeAlias: (localPart) => call("DELETE", `/api/me/aliases/${encodeURIComponent(localPart)}`),
    passkeys: () => call("GET", "/api/me/passkeys"),
    removePasskey: (id) => call("DELETE", `/api/me/passkeys/${encodeURIComponent(id)}`),
    listPeople: () => call("GET", "/api/people"),
    addPerson: (details) => call("POST", "/api/people", details),
    resend: (handle) => call("POST", `${person(handle)}/resend`),
    reset: (handle) => call("POST", `${person(handle)}/reset`),
    disable: (handle) => call("POST", `${person(handle)}/disable`),
    enable: (handle) => call("POST", `${person(handle)}/enable`),
    grantAdmin: (handle) => call("PUT", `${person(handle)}/admin`),
    revokeAdmin: (handle) => call("DELETE", `${person(handle)}/admin`),
    remove: (handle) => call("DELETE", person(handle)),
  };
}
