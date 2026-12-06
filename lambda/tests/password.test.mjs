import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { test } from "node:test";

import { generatePassword } from "../people/password.mjs";

test("generatePassword makes 28 alphanumeric characters", () => {
  for (let i = 0; i < 50; i++) {
    assert.match(generatePassword(randomInt), /^[A-Za-z0-9]{28}$/);
  }
});

test("generatePassword draws every character from the injected source", () => {
  assert.equal(generatePassword(() => 0), "A".repeat(28));
});
