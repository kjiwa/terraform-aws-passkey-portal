import assert from "node:assert/strict";
import { test } from "node:test";

import { parseGroups, parseRequest } from "../people/http.mjs";
import { MigaduError } from "../people/migadu.mjs";
import { adminClaims, createWorld, memberClaims } from "./world.mjs";

const ALLOWED_STATUSES = [200, 400, 401, 404, 409, 502];

const body = (response) => JSON.parse(response.body);

function seeded() {
  return createWorld({
    users: { root: {}, ada: {}, bob: { status: "FORCE_CHANGE_PASSWORD" } },
    admins: ["root"],
    mailboxes: ["root", "ada", "bob"],
    parameters: { "/portal/mail/root": "ROOTPASS", "/portal/mail/ada": "ADAPASS", "/portal/mail/bob": "BOBPASS" },
  });
}

test("parseGroups reads an array, a bracketed string and a bare string", () => {
  assert.deepEqual(parseGroups(["admins", "other"]), ["admins", "other"]);
  assert.deepEqual(parseGroups("[admins other]"), ["admins", "other"]);
  assert.deepEqual(parseGroups("admins"), ["admins"]);
  assert.deepEqual(parseGroups("[admins, other]"), ["admins", "other"]);
  assert.deepEqual(parseGroups(undefined), []);
});

test("an admin reaches the people routes with either claim form", async () => {
  for (const groups of [["admins"], "[admins other]"]) {
    const world = seeded();
    const response = await world.http("GET", "/api/people", { claims: adminClaims("root", groups) });
    assert.equal(response.statusCode, 200);
    assert.equal(body(response).people.length, 3);
    assert.equal(response.headers["cache-control"], "no-store");
  }
});

test("GET /api/me reports the token's own handle", async () => {
  const world = seeded();
  const response = await world.http("GET", "/api/me", { claims: memberClaims("ada") });
  assert.deepEqual(body(response), { handle: "ada", address: "ada@example.test", admin: false, mail_apps: true });
});

test("a non-admin gets 401 admin_required on every people route", async () => {
  const world = seeded();
  const routes = [
    ["GET", "/api/people"],
    ["POST", "/api/people"],
    ["POST", "/api/people/bob/resend"],
    ["POST", "/api/people/bob/reset"],
    ["POST", "/api/people/bob/disable"],
    ["POST", "/api/people/bob/enable"],
    ["PUT", "/api/people/bob/admin"],
    ["DELETE", "/api/people/bob/admin"],
    ["DELETE", "/api/people/bob"],
  ];
  for (const [method, path] of routes) {
    const response = await world.http(method, path, { claims: memberClaims("ada"), body: { handle: "zed", recovery_email: "z@z.test" } });
    assert.equal(response.statusCode, 401, `${method} ${path}`);
    assert.deepEqual(body(response).error.code, "admin_required");
  }
  assert.equal(world.users.has("zed"), false);
});

test("a claim that says admin is re-checked against the group", async () => {
  const world = seeded();
  const response = await world.http("GET", "/api/people", { claims: adminClaims("ada") });
  assert.equal(response.statusCode, 401);
  assert.equal(body(response).error.code, "admin_required");
  assert.equal(world.calls.includes("cognito.AdminListGroupsForUser"), true);
});

test("a request with no claims is 401", async () => {
  const world = seeded();
  const response = await world.http("GET", "/api/me");
  assert.equal(response.statusCode, 401);
  assert.equal(world.calls.length, 0);
});

test("self routes use only the token's handle", async () => {
  const world = seeded();
  const read = await world.http("GET", "/api/me/mail-password", { claims: memberClaims("ada"), body: { handle: "bob" } });
  assert.equal(body(read).password, "ADAPASS");
  const rotated = await world.http("POST", "/api/me/mail-password", { claims: memberClaims("ada") });
  assert.equal(rotated.statusCode, 200);
  assert.deepEqual(Object.keys(body(rotated)).sort(), ["address", "dav", "imap", "password", "smtp"]);
  assert.equal(body(rotated).address, "ada@example.test");
  assert.equal(world.parameters.get("/portal/mail/ada"), body(rotated).password);
  assert.equal(world.parameters.get("/portal/mail/bob"), "BOBPASS");
  assert.equal(world.parameters.get("/portal/mail/root"), "ROOTPASS");
  assert.deepEqual(world.mailboxWrites.map((write) => write.handle), ["ada"]);
});

test("people routes map to their actions", async () => {
  const world = seeded();
  const claims = adminClaims();
  const added = await world.http("POST", "/api/people", { claims, body: { handle: "cy", recovery_email: "cy@recovery.test", admin: true } });
  assert.equal(added.statusCode, 200);
  assert.deepEqual(body(added), { handle: "cy", address: "cy@example.test", created: true, admin: true });
  assert.equal((await world.http("POST", "/api/people/bob/resend", { claims })).statusCode, 200);
  assert.equal((await world.http("POST", "/api/people/ada/reset", { claims })).statusCode, 200);
  assert.equal((await world.http("POST", "/api/people/ada/disable", { claims })).statusCode, 200);
  assert.equal(world.users.get("ada").Enabled, false);
  assert.equal((await world.http("POST", "/api/people/ada/enable", { claims })).statusCode, 200);
  assert.equal((await world.http("PUT", "/api/people/ada/admin", { claims })).statusCode, 200);
  assert.equal(world.admins.has("ada"), true);
  assert.equal((await world.http("DELETE", "/api/people/ada/admin", { claims })).statusCode, 200);
  assert.equal(world.admins.has("ada"), false);
  assert.equal((await world.http("DELETE", "/api/people/ada", { claims })).statusCode, 200);
  assert.equal(world.users.has("ada"), false);
});

test("direct invoke runs an action on IAM trust alone", async () => {
  const world = seeded();
  const result = await world.invoke("add", { handle: "cy", recovery_email: "cy@recovery.test" });
  assert.equal(result.created, true);
  assert.deepEqual(await world.invoke("me", { handle: "root" }), { handle: "root", address: "root@example.test", admin: true, mail_apps: true });
  assert.equal((await world.invoke("rotate_mail_password", { handle: "ada" })).address, "ada@example.test");
  assert.equal(world.calls.includes("cognito.AdminListGroupsForUser"), true);
});

test("direct invoke reports errors as an error object", async () => {
  const world = seeded();
  assert.deepEqual(Object.keys((await world.invoke("nope")).error).sort(), ["code", "message"]);
  assert.equal((await world.invoke("toString")).error.code, "unknown_action");
  assert.equal((await world.handler({})).error.code, "unknown_action");
  assert.equal((await world.invoke("add", { handle: "admin", recovery_email: "a@b.test" })).error.code, "reserved_handle");
});

test("a Migadu 500 maps to 502 without leaking detail", async () => {
  const world = seeded();
  world.failures.set("migadu.listMailboxes", new MigaduError(500));
  const response = await world.http("GET", "/api/people", { claims: adminClaims() });
  assert.equal(response.statusCode, 502);
  assert.equal(body(response).error.code, "upstream_failure");
  assert.doesNotMatch(response.body, /500|Migadu/);
});

test("an unexpected failure maps to 502", async () => {
  const world = seeded();
  world.failures.set("cognito.ListUsers", new Error("boom"));
  const response = await world.http("GET", "/api/people", { claims: adminClaims() });
  assert.equal(response.statusCode, 502);
});

test("unknown routes and methods are 404, a bad body is 400", async () => {
  const world = seeded();
  const claims = adminClaims();
  assert.equal((await world.http("GET", "/api/nope", { claims })).statusCode, 404);
  assert.equal((await world.http("PATCH", "/api/people", { claims })).statusCode, 404);
  const response = await world.handler({
    rawPath: "/api/people",
    requestContext: { http: { method: "POST" }, authorizer: { jwt: { claims } } },
    body: "{not json",
  });
  assert.equal(response.statusCode, 400);
  assert.equal(body(response).error.code, "invalid_body");
});

test("no error path ever produces a 403", async () => {
  const admin = adminClaims();
  const member = memberClaims("ada");
  const fresh = [
    ["GET", "/api/me", {}],
    ["GET", "/api/me", { claims: member }],
    ["GET", "/api/me/mail-password", { claims: memberClaims("zed") }],
    ["POST", "/api/me/mail-password", { claims: memberClaims("zed") }],
    ["POST", "/api/me/mail-password", { claims: memberClaims("Bad Handle") }],
    ["GET", "/api/people", { claims: member }],
    ["GET", "/api/people", { claims: adminClaims("ada") }],
    ["GET", "/api/people", { claims: { "cognito:groups": ["admins"] } }],
    ["POST", "/api/people", { claims: admin, body: { handle: "Bad", recovery_email: "a@b.test" } }],
    ["POST", "/api/people", { claims: admin, body: { handle: "admin", recovery_email: "a@b.test" } }],
    ["POST", "/api/people", { claims: admin, body: { handle: "cy", recovery_email: "x" } }],
    ["POST", "/api/people", { claims: admin, body: { handle: "info", recovery_email: "a@b.test" } }],
    ["POST", "/api/people/zed/resend", { claims: admin }],
    ["POST", "/api/people/ada/resend", { claims: admin }],
    ["POST", "/api/people/zed/reset", { claims: admin }],
    ["POST", "/api/people/zed/disable", { claims: admin }],
    ["POST", "/api/people/zed/enable", { claims: admin }],
    ["PUT", "/api/people/zed/admin", { claims: admin }],
    ["DELETE", "/api/people/root/admin", { claims: admin }],
    ["DELETE", "/api/people/root", { claims: admin }],
    ["DELETE", "/api/people/ada", { claims: admin }],
    ["DELETE", "/api/people/BAD%20ONE", { claims: admin }],
    ["GET", "/api/elsewhere", { claims: admin }],
  ];
  const seen = new Set();
  for (const [method, path, options] of fresh) {
    const world = seeded();
    world.aliases.push({ local_part: "info", destinations: ["ada@example.test"] });
    const response = await world.http(method, path, options);
    assert.ok(ALLOWED_STATUSES.includes(response.statusCode), `${method} ${path} gave ${response.statusCode}`);
    seen.add(response.statusCode);
  }
  for (const status of [400, 401, 404, 409]) {
    assert.ok(seen.has(status), `table never produced ${status}`);
  }

  const failing = ["cognito.AdminGetUser", "cognito.ListUsers", "ssm.PutParameter", "migadu.listAliases", "migadu.updateMailbox"];
  for (const name of failing) {
    const world = seeded();
    world.failures.set(name, new MigaduError(403));
    for (const [method, path] of [["GET", "/api/people"], ["POST", "/api/people/ada/disable"], ["POST", "/api/me/mail-password"]]) {
      const response = await world.http(method, path, { claims: adminClaims("root") });
      assert.ok(ALLOWED_STATUSES.includes(response.statusCode), `${name} ${method} ${path} gave ${response.statusCode}`);
    }
  }
});

test("a generated password appears only in the mail-password success body", async () => {
  const world = createWorld({ users: { root: {}, ada: {} }, admins: ["root"], mailboxes: ["ada"] });
  const responses = [];
  const send = async (...args) => {
    const response = await world.http(...args);
    responses.push(response);
    return response;
  };
  const claims = adminClaims();
  await send("POST", "/api/people", { claims, body: { handle: "cy", recovery_email: "cy@recovery.test" } });
  await send("POST", "/api/people/ada/disable", { claims });
  await send("GET", "/api/people", { claims });
  world.failures.set("cognito.AdminGetUser", new Error("boom"));
  await send("POST", "/api/people", { claims, body: { handle: "di", recovery_email: "di@recovery.test" } });
  world.failures.set("ssm.PutParameter", new MigaduError(500));
  await send("POST", "/api/people/ada/disable", { claims });
  await send("POST", "/api/people/zed/disable", { claims });
  const rotated = await send("POST", "/api/me/mail-password", { claims: memberClaims("cy") });

  const passwords = world.passwords();
  assert.ok(passwords.length >= 2);
  const leaks = (text) => passwords.filter((password) => text.includes(password));
  for (const response of responses) {
    if (response === rotated) {
      continue;
    }
    assert.deepEqual(leaks(response.body), [], "response leaked a password");
  }
  assert.deepEqual(leaks(world.logs.join("\n")), [], "log leaked a password");
  assert.equal(leaks(rotated.body).length, 1);
  assert.ok(world.logs.length > 0);
});

test("a disabled person's still-valid token is refused with 401 account_disabled", async () => {
  const world = seeded();
  world.users.get("ada").Enabled = false;
  world.users.get("root").Enabled = false;
  const calls = [
    ["GET", "/api/me", memberClaims("ada")],
    ["GET", "/api/me/mail-password", memberClaims("ada")],
    ["POST", "/api/me/mail-password", memberClaims("ada")],
    ["GET", "/api/people", adminClaims("root")],
    ["POST", "/api/people/bob/disable", adminClaims("root")],
  ];
  for (const [method, path, claims] of calls) {
    const response = await world.http(method, path, { claims });
    assert.equal(response.statusCode, 401, `${method} ${path}`);
    assert.equal(body(response).error.code, "account_disabled");
  }
  assert.equal(world.mailboxWrites.length, 0);
  assert.equal(world.users.get("bob").Enabled, true);
});

test("a deleted person's still-valid token is refused with 401 account_disabled, not a 404", async () => {
  const world = seeded();
  world.users.delete("ada");
  for (const [method, path] of [["GET", "/api/me"], ["GET", "/api/me/mail-password"]]) {
    const response = await world.http(method, path, { claims: memberClaims("ada") });
    assert.equal(response.statusCode, 401, `${method} ${path}`);
    assert.equal(body(response).error.code, "account_disabled");
  }
});

test("an enabled person passes the account check by asking Cognito first", async () => {
  const world = seeded();
  await world.http("GET", "/api/me", { claims: memberClaims("ada") });
  assert.equal(world.calls[0], "cognito.AdminGetUser");
  world.calls.length = 0;
  await world.http("GET", "/api/people", { claims: adminClaims("root") });
  assert.equal(world.calls[0], "cognito.AdminGetUser");
});

test("direct invoke does not check whether the person is enabled", async () => {
  const world = seeded();
  world.users.get("ada").Enabled = false;
  assert.equal((await world.invoke("me", { handle: "ada" })).handle, "ada");
});

test("alias routes act on the caller, whatever handle the request names", async () => {
  const world = createWorld({ users: { ada: {}, bob: {} }, mailboxes: ["ada", "bob"], identities: { bob: ["news.zzzzz"] } });
  const claims = memberClaims("ada");
  const added = await world.http("POST", "/api/me/aliases", { claims, body: { label: "shop", handle: "bob" } });
  assert.equal(added.statusCode, 200);
  const { local_part } = body(added);
  assert.deepEqual(world.identities.get("ada").map((identity) => identity.local_part), [local_part]);
  assert.equal(body(await world.http("GET", "/api/me/aliases", { claims })).aliases.length, 1);
  const foreign = await world.http("DELETE", "/api/me/aliases/news.zzzzz", { claims, body: { handle: "bob" } });
  assert.equal(foreign.statusCode, 404);
  assert.equal(world.identities.get("bob").length, 1);
  assert.equal((await world.http("DELETE", `/api/me/aliases/${local_part}`, { claims })).statusCode, 200);
  assert.deepEqual(world.identities.get("ada"), []);
});

const passkeyEvent = (method, rawPath, headers) => ({
  rawPath,
  headers,
  requestContext: { http: { method }, authorizer: { jwt: { claims: memberClaims("ada") } } },
});

test("passkey routes map to their actions and carry the bearer token", () => {
  const list = parseRequest(passkeyEvent("GET", "/api/me/passkeys", { authorization: "Bearer abc.def" }), "admins");
  assert.deepEqual([list.action, list.args, list.caller.token], ["passkeys", {}, "abc.def"]);
  const remove = parseRequest(passkeyEvent("DELETE", "/api/me/passkeys/one", { authorization: "abc.def" }), "admins");
  assert.deepEqual([remove.action, remove.args, remove.caller.token], ["remove_passkey", { credential_id: "one" }, "abc.def"]);
});

test("passkey routes act with the caller's token, whatever the request body names", async () => {
  const world = createWorld({
    users: { ada: {} },
    passkeys: { "ada-token": [{ CredentialId: "one", CreatedAt: new Date(0) }], "bob-token": [{ CredentialId: "two", CreatedAt: new Date(0) }] },
  });
  const options = { claims: memberClaims("ada"), token: "ada-token", body: { token: "bob-token" } };
  const listed = await world.http("GET", "/api/me/passkeys", options);
  assert.deepEqual(body(listed).passkeys.map((passkey) => passkey.id), ["one"]);
  assert.equal((await world.http("DELETE", "/api/me/passkeys/one", options)).statusCode, 200);
  assert.deepEqual(world.passkeys.get("ada-token"), []);
  assert.equal(world.passkeys.get("bob-token").length, 1);
});

test("a disabled person cannot reach the passkey routes", async () => {
  const world = createWorld({ users: { ada: { enabled: false } }, passkeys: { "ada-token": [] } });
  const response = await world.http("GET", "/api/me/passkeys", { claims: memberClaims("ada"), token: "ada-token" });
  assert.equal(body(response).error.code, "account_disabled");
  assert.equal(world.calls.includes("cognito.ListWebAuthnCredentials"), false);
});

test("only the passkey actions read Cognito's refusals as the person's own", async () => {
  const world = createWorld({ users: { ada: {}, bob: {} }, admins: ["ada"] });
  for (const name of ["NotAuthorizedException", "ResourceNotFoundException"]) {
    world.failures.set("cognito.AdminAddUserToGroup", Object.assign(new Error(name), { name }));
    const response = await world.http("PUT", "/api/people/bob/admin", { claims: { username: "ada", "cognito:groups": "[admins]" } });
    assert.deepEqual([response.statusCode, body(response).error.code], [502, "upstream_failure"], name);
  }
});

test("a passkey id arrives URL-decoded", async () => {
  const world = createWorld({ users: { ada: {} }, passkeys: { "ada-token": [{ CredentialId: "two=", CreatedAt: new Date(0) }] } });
  const options = { claims: memberClaims("ada"), token: "ada-token" };
  assert.equal((await world.http("DELETE", "/api/me/passkeys/two%3D", options)).statusCode, 200);
  assert.deepEqual(world.passkeys.get("ada-token"), []);
});

test("a malformed passkey id encoding is 400 invalid_credential", async () => {
  const world = createWorld({ users: { ada: {} }, passkeys: { "ada-token": [] } });
  const response = await world.http("DELETE", "/api/me/passkeys/%E0%A4%A", { claims: memberClaims("ada"), token: "ada-token" });
  assert.deepEqual([response.statusCode, body(response).error.code], [400, "invalid_credential"]);
  assert.equal(world.calls.includes("cognito.DeleteWebAuthnCredential"), false);
});
