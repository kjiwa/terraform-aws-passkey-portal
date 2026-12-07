import assert from "node:assert/strict";
import { test } from "node:test";

import { isSignOut, navLinks, resolveRoute } from "../router.js";

const admin = { api: true, admin: true };
const member = { api: true, admin: false };
const standalone = { api: false, admin: false };

test("the empty hash and #/ are the tiles", () => {
  for (const hash of ["", "#", "#/"]) {
    assert.equal(resolveRoute(hash, member).view, "home");
  }
});

test("known routes resolve with a title", () => {
  assert.deepEqual(resolveRoute("#/account", member), { view: "account", title: "Account" });
  assert.deepEqual(resolveRoute("#/people", admin), { view: "people", title: "People" });
});

test("people is unknown to a non-admin", () => {
  assert.equal(resolveRoute("#/people", member).view, "not-found");
});

test("account and people are unknown when the backend is absent", () => {
  assert.equal(resolveRoute("#/account", standalone).view, "not-found");
  assert.equal(resolveRoute("#/people", standalone).view, "not-found");
  assert.equal(resolveRoute("#/", standalone).view, "home");
});

test("an unknown hash is the not-found state", () => {
  assert.deepEqual(resolveRoute("#/nope", admin), { view: "not-found", title: "Page not found" });
  assert.equal(resolveRoute("#/people/extra", admin).view, "not-found");
  assert.equal(resolveRoute("#people", admin).view, "not-found");
});

test("the account menu lists only what the session can open, without Home", () => {
  assert.deepEqual(navLinks(admin).map((link) => link.label), ["Account", "People"]);
  assert.deepEqual(navLinks(member).map((link) => link.label), ["Account"]);
  assert.deepEqual(navLinks(standalone), []);
  assert.deepEqual(navLinks(admin).map((link) => link.href), ["#/account", "#/people"]);
});

test("#/sign-out is the sign-out request, whoever asks", () => {
  assert.equal(isSignOut("#/sign-out"), true);
  for (const hash of ["", "#/", "#/account", "#/sign-out/extra", "#sign-out"]) {
    assert.equal(isSignOut(hash), false);
  }
});
