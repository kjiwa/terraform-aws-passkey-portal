import assert from "node:assert/strict";
import { test } from "node:test";

import { fieldForError, labelError, validatePerson } from "../validate.js";

test("a well-formed person has no errors", () => {
  assert.deepEqual(validatePerson({ handle: "ada-1", email: "ada@recovery.test" }), {});
  assert.deepEqual(validatePerson({ handle: "a".repeat(31), email: "a@b.test" }), {});
});

test("handles must match the server's pattern", () => {
  for (const handle of ["", "Ada", "1ada", "-ada", "a_b", "a b", "a".repeat(32), "ada@x"]) {
    assert.ok(validatePerson({ handle, email: "a@b.test" }).handle, JSON.stringify(handle));
  }
});

test("the recovery email needs an at sign and a dotted domain", () => {
  for (const email of ["", "ada", "ada@", "ada@host", "a da@b.test", "@b.test"]) {
    assert.ok(validatePerson({ handle: "ada", email }).email, JSON.stringify(email));
  }
});

test("both fields can fail together", () => {
  assert.deepEqual(Object.keys(validatePerson({ handle: "", email: "" })).sort(), ["email", "handle"]);
});

test("server error codes map to the field they describe", () => {
  assert.equal(fieldForError("invalid_handle"), "handle");
  assert.equal(fieldForError("reserved_handle"), "handle");
  assert.equal(fieldForError("alias_conflict"), "handle");
  assert.equal(fieldForError("invalid_email"), "email");
  assert.equal(fieldForError("upstream_failure"), null);
});

test("alias labels must match the server's pattern", () => {
  for (const label of ["a", "7", "shop-", "a".repeat(24)]) {
    assert.equal(labelError(label), "", label);
  }
  for (const label of ["", "-shop", "Shop", "sh.op", "sh op", "a".repeat(25)]) {
    assert.notEqual(labelError(label), "", label);
  }
});
