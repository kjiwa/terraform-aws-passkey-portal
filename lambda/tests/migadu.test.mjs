import assert from "node:assert/strict";
import { test } from "node:test";

import { createMigadu, MigaduError } from "../people/migadu.mjs";

function client(respond) {
  const requests = [];
  const fetch = async (url, init) => {
    requests.push({ url, ...init });
    return respond(init);
  };
  return { requests, migadu: createMigadu({ fetch, username: "ops@example.test", token: "tok", domain: "example.test" }) };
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
