import assert from "node:assert/strict";
import { test } from "node:test";

import { ApiError, createApi } from "../api.js";

function reply(status, body, { raw = false } = {}) {
  return async () => new Response(raw ? body : JSON.stringify(body), { status });
}

function build(fetchFn) {
  const calls = { expired: 0, banners: [], requests: [] };
  const api = createApi({
    fetchFn: async (path, init) => {
      calls.requests.push({ path, init });
      return fetchFn(path, init);
    },
    getToken: () => "access-token",
    onExpired: (banner) => {
      calls.expired += 1;
      calls.banners.push(banner);
    },
  });
  return { api, calls };
}

async function failure(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  assert.fail("expected the call to fail");
}

test("a call sends the access token as a bearer credential", async () => {
  const { api, calls } = build(reply(200, { handle: "ada", address: "ada@example.test", admin: true }));
  assert.deepEqual(await api.me(), { handle: "ada", address: "ada@example.test", admin: true });
  assert.equal(calls.requests[0].path, "/api/me");
  assert.equal(calls.requests[0].init.headers.Authorization, "Bearer access-token");
});

test("a 401 without admin_required is an expired session", async () => {
  const { api, calls } = build(reply(401, { error: { code: "unauthorized", message: "Sign in again." } }));
  const error = await failure(api.listPeople());
  assert.ok(error instanceof ApiError);
  assert.equal(error.code, "session_expired");
  assert.equal(calls.expired, 1);
});

test("a 401 account_disabled ends the session with a disabled-account banner", async () => {
  const { api, calls } = build(reply(401, { error: { code: "account_disabled", message: "This account is disabled." } }));
  const error = await failure(api.mailPassword());
  assert.equal(error.code, "session_expired");
  assert.equal(calls.expired, 1);
  assert.match(calls.banners[0], /disabled/);
  assert.match(calls.banners[0], /administrator/);
});

test("an expired session banner asks to sign in again", async () => {
  const { api, calls } = build(reply(401, { error: { code: "unauthorized", message: "Sign in again." } }));
  await failure(api.listPeople());
  assert.equal(calls.banners[0], "Your session has ended. Sign in again.");
});

test("a 401 with admin_required is not an expired session", async () => {
  const { api, calls } = build(reply(401, { error: { code: "admin_required", message: "This needs an administrator." } }));
  const error = await failure(api.listPeople());
  assert.equal(error.code, "admin_required");
  assert.equal(error.message, "This needs an administrator.");
  assert.equal(calls.expired, 0);
});

test("the server's error text reaches the caller, never raw JSON", async () => {
  const { api } = build(reply(409, { error: { code: "alias_target", message: "The alias a@example.test delivers to this mailbox." } }));
  const error = await failure(api.remove("bob"));
  assert.equal(error.status, 409);
  assert.equal(error.code, "alias_target");
  assert.equal(error.message, "The alias a@example.test delivers to this mailbox.");
});

test("an error body that is not the expected shape falls back to plain text", async () => {
  const { api } = build(reply(502, "<html>Bad gateway</html>", { raw: true }));
  const error = await failure(api.listPeople());
  assert.equal(error.status, 502);
  assert.match(error.message, /status 502/);
  assert.doesNotMatch(error.message, /html/);
});

test("a network failure is reported without an expired session", async () => {
  const { api, calls } = build(async () => {
    throw new TypeError("Failed to fetch");
  });
  const error = await failure(api.listPeople());
  assert.equal(error.code, "network");
  assert.equal(error.status, 0);
  assert.equal(calls.expired, 0);
});

test("me() returns null when the backend is absent", async () => {
  const missing = build(reply(404, "<html>Not found</html>", { raw: true }));
  assert.equal(await missing.api.me(), null);
  const unreachable = build(async () => {
    throw new TypeError("Failed to fetch");
  });
  assert.equal(await unreachable.api.me(), null);
  const html = build(reply(200, "<html></html>", { raw: true }));
  assert.equal(await html.api.me(), null);
});

test("me() still raises a server failure and an expired session", async () => {
  const failing = build(reply(502, { error: { code: "upstream_failure", message: "A backing service failed. Try again." } }));
  assert.equal((await failure(failing.api.me())).code, "upstream_failure");
  const expired = build(reply(401, { error: { code: "unauthorized", message: "Sign in again." } }));
  assert.equal((await failure(expired.api.me())).code, "session_expired");
  assert.equal(expired.calls.expired, 1);
});

test("each function maps to its route", async () => {
  const { api, calls } = build(reply(200, {}));
  await api.mailPassword();
  await api.rotateMailPassword();
  await api.listPeople();
  await api.addPerson({ handle: "ada", recovery_email: "a@example.test", admin: false });
  await api.resend("a b");
  await api.reset("ada");
  await api.disable("ada");
  await api.enable("ada");
  await api.grantAdmin("ada");
  await api.revokeAdmin("ada");
  await api.remove("ada");
  const seen = calls.requests.map(({ path, init }) => `${init.method} ${path}`);
  assert.deepEqual(seen, [
    "GET /api/me/mail-password",
    "POST /api/me/mail-password",
    "GET /api/people",
    "POST /api/people",
    "POST /api/people/a%20b/resend",
    "POST /api/people/ada/reset",
    "POST /api/people/ada/disable",
    "POST /api/people/ada/enable",
    "PUT /api/people/ada/admin",
    "DELETE /api/people/ada/admin",
    "DELETE /api/people/ada",
  ]);
  const add = calls.requests[3].init;
  assert.equal(add.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(add.body), { handle: "ada", recovery_email: "a@example.test", admin: false });
});

test("alias calls use the caller's own routes", async () => {
  const { api, calls } = build(reply(200, {}));
  await api.aliases();
  await api.addAlias("shop");
  await api.removeAlias("shop.k7f3q");
  assert.deepEqual(
    calls.requests.map(({ path, init }) => [init.method, path, init.body]),
    [
      ["GET", "/api/me/aliases", undefined],
      ["POST", "/api/me/aliases", JSON.stringify({ label: "shop" })],
      ["DELETE", "/api/me/aliases/shop.k7f3q", undefined],
    ],
  );
});

test("passkey calls use the caller's own routes and encode the id", async () => {
  const { api, calls } = build(reply(200, {}));
  await api.passkeys();
  await api.removePasskey("two_-=");
  assert.deepEqual(calls.requests.map(({ path, init }) => `${init.method} ${path}`), ["GET /api/me/passkeys", "DELETE /api/me/passkeys/two_-%3D"]);
});
