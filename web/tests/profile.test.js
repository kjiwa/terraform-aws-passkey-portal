import assert from "node:assert/strict";
import { test } from "node:test";

import { hostAndPort, profileOf } from "../profile.js";

test("profileOf reads the handle and the recovery email", () => {
  assert.deepEqual(profileOf({ "cognito:username": "ada", email: "ada@recovery.test" }), {
    handle: "ada",
    recovery: "ada@recovery.test",
  });
});

test("profileOf leaves the recovery email null when the token has none", () => {
  assert.deepEqual(profileOf({ "cognito:username": "ada" }), { handle: "ada", recovery: null });
  assert.deepEqual(profileOf({ "cognito:username": "ada", email: "" }), { handle: "ada", recovery: null });
});

test("profileOf tolerates a token with no username", () => {
  assert.deepEqual(profileOf({}), { handle: "", recovery: null });
});

test("hostAndPort captions the port", () => {
  assert.equal(hostAndPort("imap.example.test:993"), "imap.example.test, port 993");
  assert.equal(hostAndPort("dav.example.test"), "dav.example.test");
});
