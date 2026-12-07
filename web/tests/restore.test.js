import assert from "node:assert/strict";
import { test } from "node:test";

import { createRestore } from "../restore.js";

function storage() {
  const items = new Map();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: (key) => items.delete(key),
  };
}

// A browser: one localStorage, and a sessionStorage per tab.
function browser() {
  const local = storage();
  return () => createRestore({ local, tab: storage() });
}

test("a first visit does not ask Cognito", () => {
  assert.equal(browser()().shouldAttempt(), false);
});

test("after a sign-in, a new tab asks Cognito without prompting", () => {
  const openTab = browser();
  openTab().signedIn();
  assert.equal(openTab().shouldAttempt(), true);
});

test("login_required stops further silent attempts without signing other tabs out", () => {
  const openTab = browser();
  openTab().signedIn();
  const tab = openTab();
  tab.attempt();
  assert.equal(tab.refused("login_required"), true);
  assert.equal(openTab().shouldAttempt(), false);
  assert.equal(openTab().isSignedOut(), false);
});

test("any error answering a silent attempt shows the card and keeps the marker", () => {
  const openTab = browser();
  openTab().signedIn();
  const tab = openTab();
  tab.attempt();
  assert.equal(tab.refused("server_error"), true);
  assert.equal(openTab().shouldAttempt(), true);
});

test("an error answering an interactive sign-in is reported", () => {
  const tab = browser()();
  tab.prompted();
  assert.equal(tab.refused("access_denied"), false);
});

test("an interactive sign-in supersedes an unanswered silent attempt", () => {
  const openTab = browser();
  openTab().signedIn();
  const tab = openTab();
  tab.attempt();
  tab.prompted();
  assert.equal(tab.refused("access_denied"), false);
});

test("one tab attempts once, so a failing redirect cannot loop", () => {
  const openTab = browser();
  openTab().signedIn();
  const tab = openTab();
  tab.attempt();
  assert.equal(tab.shouldAttempt(), false);
  tab.refused("server_error");
  assert.equal(tab.shouldAttempt(), false);
});

test("a completed sign-in lets the tab attempt again later", () => {
  const tab = browser()();
  tab.attempt();
  tab.signedIn();
  assert.equal(tab.shouldAttempt(), true);
});

test("sign out clears the marker", () => {
  const openTab = browser();
  const tab = openTab();
  tab.signedIn();
  tab.signedOut();
  assert.equal(tab.shouldAttempt(), false);
  assert.equal(openTab().shouldAttempt(), false);
});

test("only another tab removing the marker ends this tab's session", () => {
  const tab = browser()();
  assert.equal(tab.endedElsewhere({ key: "signed_in", newValue: null }), true);
  assert.equal(tab.endedElsewhere({ key: "signed_in", newValue: "yes" }), false);
  assert.equal(tab.endedElsewhere({ key: "other", newValue: null }), false);
});

test("an unsolicited login_required leaves the marker alone", () => {
  const openTab = browser();
  openTab().signedIn();
  assert.equal(openTab().refused("login_required"), true);
  assert.equal(openTab().shouldAttempt(), true);
});

test("a sign-out in any tab marks the whole browser signed out", () => {
  const openTab = browser();
  openTab().signedIn();
  openTab().signedOut();
  assert.equal(openTab().isSignedOut(), true);
});
