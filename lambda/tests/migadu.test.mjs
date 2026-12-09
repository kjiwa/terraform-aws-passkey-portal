import assert from "node:assert/strict";
import { test } from "node:test";

import { createTokenCache } from "../people/handler.mjs";
import { createMigadu, MigaduError } from "../people/migadu.mjs";

function client(respond) {
  const requests = [];
  const fetch = async (url, init) => {
    requests.push({ url, ...init });
    return respond(init);
  };
  return { requests, migadu: createMigadu({ fetch, username: "ops@example.test", tokens: { get: async () => "tok", drop() {} }, domain: "example.test" }) };
}

const reply = (status, body) => ({ ok: status < 300, status, text: async () => (body === undefined ? "" : JSON.stringify(body)) });

test("requests use Basic auth, JSON and a timeout signal", async () => {
  const { requests, migadu } = client(() => reply(200, {}));
  await migadu.createMailbox({ local_part: "ada" });
  const [request] = requests;
  assert.equal(request.url, "https://api.migadu.com/v1/domains/example.test/mailboxes");
  assert.equal(request.method, "POST");
  assert.equal(request.headers.authorization, `Basic ${Buffer.from("ops@example.test:tok").toString("base64")}`);
  assert.equal(request.body, JSON.stringify({ local_part: "ada" }));
  assert.ok(request.signal instanceof AbortSignal);
});

test("a 404 is a MigaduError that carries its status", async () => {
  const { migadu } = client(() => reply(404, { error: "secret detail" }));
  await assert.rejects(migadu.getMailbox("ada"), (error) => {
    assert.ok(error instanceof MigaduError);
    assert.equal(error.status, 404);
    assert.doesNotMatch(error.message, /secret detail/);
    return true;
  });
});

test("listings unwrap their collections and tolerate an empty body", async () => {
  const { migadu } = client((init) => (init.method === "GET" ? reply(200, { mailboxes: [{ local_part: "ada" }], address_aliases: [{ local_part: "info" }] }) : reply(200)));
  assert.deepEqual(await migadu.listMailboxes(), [{ local_part: "ada" }]);
  assert.deepEqual(await migadu.listAliases(), [{ local_part: "info" }]);
  assert.deepEqual(await migadu.deleteMailbox("ada"), {});
});

const basic = (token) => `Basic ${Buffer.from(`ops@example.test:${token}`).toString("base64")}`;

function rotating() {
  const state = { stored: "old", reads: 0, now: 0, fetches: [] };
  const tokens = createTokenCache({
    read: async () => {
      state.reads += 1;
      return state.stored;
    },
    now: () => state.now,
    ttlMs: 300_000,
  });
  const fetch = async (_url, init) => {
    state.fetches.push(init.headers.authorization);
    return init.headers.authorization === basic("new") ? reply(200, {}) : reply(401);
  };
  state.migadu = createMigadu({ fetch, username: "ops@example.test", tokens, domain: "example.test" });
  return state;
}

test("the token is read once within its five minute lifetime and again after", async () => {
  const state = rotating();
  state.stored = "new";
  await state.migadu.getMailbox("ada");
  state.now = 299_999;
  await state.migadu.getMailbox("ada");
  assert.equal(state.reads, 1);
  state.now = 300_000;
  await state.migadu.getMailbox("ada");
  assert.equal(state.reads, 2);
});

test("a 401 drops the cached token and retries once with a fresh read", async () => {
  const state = rotating();
  await assert.rejects(state.migadu.getMailbox("ada"), (error) => error.status === 401);
  state.stored = "new";
  state.fetches.length = 0;
  state.reads = 0;
  await state.migadu.getMailbox("ada");
  assert.deepEqual(state.fetches, [basic("old"), basic("new")]);
  assert.equal(state.reads, 1);
});

test("a second 401 is reported without a third attempt", async () => {
  const state = rotating();
  await assert.rejects(state.migadu.getMailbox("ada"), (error) => error.status === 401);
  assert.equal(state.fetches.length, 2);
});

test("identities live under their mailbox", async () => {
  const { requests, migadu } = client((init) => (init.method === "GET" ? reply(200, { identities: [{ local_part: "shop.k7f3q" }] }) : reply(200, {})));
  assert.deepEqual(await migadu.listIdentities("ada"), [{ local_part: "shop.k7f3q" }]);
  await migadu.createIdentity("ada", { local_part: "shop.k7f3q" });
  await migadu.deleteIdentity("ada", "shop.k7f3q");
  const base = "https://api.migadu.com/v1/domains/example.test/mailboxes/ada/identities";
  assert.deepEqual(requests.map(({ method, url }) => [method, url]), [["GET", base], ["POST", base], ["DELETE", `${base}/shop.k7f3q`]]);
});
