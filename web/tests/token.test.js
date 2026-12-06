import assert from "node:assert/strict";
import { test } from "node:test";

import { decodeClaims, isExpired } from "../token.js";

function tokenFor(claims) {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `header.${payload}.signature`;
}

test("decodeClaims reads a payload with non-ASCII text", () => {
  const claims = { "cognito:username": "handle", email: "handle@example.com", name: "Zoë" };
  assert.deepEqual(decodeClaims(tokenFor(claims)), claims);
});

test("decodeClaims rejects a value that is not a JWT", () => {
  assert.throws(() => decodeClaims("not-a-jwt"), /not a JWT/);
});

test("isExpired treats a missing or past exp as expired", () => {
  assert.equal(isExpired({}), true);
  assert.equal(isExpired({ exp: 100 }, 200), true);
  assert.equal(isExpired({ exp: 300 }, 200), false);
});
