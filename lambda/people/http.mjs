import { PeopleError } from "./people.mjs";

export const SELF_ACTIONS = new Set([
  "me",
  "mail_password",
  "rotate_mail_password",
  "aliases",
  "add_alias",
  "remove_alias",
  "passkeys",
  "remove_passkey",
]);

// Malformed encoding yields no value, which the action refuses.
function decodeSegment(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

const ROUTES = [
  ["GET", /^\/api\/me$/, () => ({ action: "me" })],
  ["GET", /^\/api\/me\/mail-password$/, () => ({ action: "mail_password" })],
  ["POST", /^\/api\/me\/mail-password$/, () => ({ action: "rotate_mail_password" })],
  ["GET", /^\/api\/me\/aliases$/, () => ({ action: "aliases" })],
  ["POST", /^\/api\/me\/aliases$/, (_match, body) => ({ action: "add_alias", args: body })],
  ["DELETE", /^\/api\/me\/aliases\/([^/]+)$/, (match) => ({ action: "remove_alias", args: { local_part: match[1] } })],
  ["GET", /^\/api\/me\/passkeys$/, () => ({ action: "passkeys" })],
  ["DELETE", /^\/api\/me\/passkeys\/([^/]+)$/, (match) => ({ action: "remove_passkey", args: { credential_id: decodeSegment(match[1]) } })],
  ["GET", /^\/api\/people$/, () => ({ action: "list" })],
  ["POST", /^\/api\/people$/, (_match, body) => ({ action: "add", args: body })],
  ["POST", /^\/api\/people\/([^/]+)\/(resend|reset|disable|enable)$/, (match) => ({ action: match[2], args: { handle: match[1] } })],
  ["PUT", /^\/api\/people\/([^/]+)\/admin$/, (match) => ({ action: "grant_admin", args: { handle: match[1] } })],
  ["DELETE", /^\/api\/people\/([^/]+)\/admin$/, (match) => ({ action: "revoke_admin", args: { handle: match[1] } })],
  ["DELETE", /^\/api\/people\/([^/]+)$/, (match) => ({ action: "delete", args: { handle: match[1] } })],
];

export function isHttpEvent(event) {
  return typeof event?.rawPath === "string";
}

export function parseGroups(value) {
  if (Array.isArray(value)) {
    return value;
  }
  return String(value ?? "")
    .replace(/^\[|\]$/g, "")
    .split(/[\s,]+/)
    .filter(Boolean);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parseBody(event) {
  if (!event.body) {
    return {};
  }
  const text = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
  const body = parseJson(text);
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new PeopleError(400, "invalid_body", "The request body is not a JSON object.");
  }
  return body;
}

function parseCaller(event, adminGroup) {
  const claims = event.requestContext?.authorizer?.jwt?.claims ?? {};
  if (typeof claims.username !== "string" || !claims.username) {
    throw new PeopleError(401, "unauthorized", "Sign in again.");
  }
  return {
    handle: claims.username,
    admin: parseGroups(claims["cognito:groups"]).includes(adminGroup),
    token: event.headers?.authorization?.replace(/^Bearer /, ""),
  };
}

export function parseRequest(event, adminGroup) {
  const method = event.requestContext?.http?.method;
  for (const [routeMethod, pattern, build] of ROUTES) {
    const match = method === routeMethod ? pattern.exec(event.rawPath) : null;
    if (match) {
      const caller = parseCaller(event, adminGroup);
      const route = build(match, parseBody(event));
      return { action: route.action, args: route.args ?? {}, caller };
    }
  }
  throw new PeopleError(404, "not_found", "No such route.");
}

export function httpResponse(statusCode, body) {
  return {
    statusCode,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
    body: JSON.stringify(body),
  };
}

export function errorBody(error) {
  return { error: { code: error.code, message: error.message } };
}
