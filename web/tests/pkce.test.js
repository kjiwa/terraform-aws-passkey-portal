import assert from "node:assert/strict";
import { test } from "node:test";

import { base64url, challengeFor, randomToken } from "../pkce.js";

// RFC 7636 appendix B.
test("challengeFor matches the RFC 7636 appendix B vector", async () => {
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  assert.equal(await challengeFor(verifier), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});

test("base64url uses the URL alphabet and no padding", () => {
  assert.equal(base64url(Uint8Array.of(0xfb, 0xff, 0xfe)), "-__-");
  assert.equal(base64url(Uint8Array.of(0x01)), "AQ");
});

test("randomToken is a 43 character verifier and never repeats", () => {
  const first = randomToken();
  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first, randomToken());
});
