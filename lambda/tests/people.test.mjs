import assert from "node:assert/strict";
import { test } from "node:test";

import { MigaduError } from "../people/migadu.mjs";
import { PeopleError } from "../people/people.mjs";
import { createWorld } from "./world.mjs";

const PASSWORD = /^[A-Za-z0-9]{28}$/;

test("add converges a new person in order", async () => {
  const world = createWorld();
  const result = await world.actions.add({ handle: "ada", recovery_email: "ada@recovery.test", admin: true });
  assert.deepEqual(result, { handle: "ada", address: "ada@example.test", created: true, admin: true });
  assert.deepEqual(world.calls, [
    "migadu.listAliases",
    "cognito.AdminGetUser",
    "cognito.AdminCreateUser",
    "migadu.getMailbox",
    "migadu.createMailbox",
    "ssm.PutParameter",
    "cognito.AdminAddUserToGroup",
  ]);
  const [{ fields }] = world.mailboxWrites;
  assert.equal(fields.name, "ada");
  assert.match(fields.password, PASSWORD);
  assert.deepEqual(
    [fields.may_send, fields.may_receive, fields.may_access_imap, fields.may_access_managesieve, fields.may_access_pop3],
    [true, true, true, true, false],
  );
  assert.equal(world.lastPut.Name, "/portal/mail/ada");
  assert.equal(world.lastPut.Type, "SecureString");
  assert.equal(world.lastPut.Overwrite, true);
  assert.equal(world.lastPut.Value, fields.password);
  const [create] = world.createdUserCalls;
  assert.deepEqual(create.UserAttributes, [
    { Name: "email", Value: "ada@recovery.test" },
    { Name: "email_verified", Value: "true" },
  ]);
  assert.deepEqual(create.DesiredDeliveryMediums, ["EMAIL"]);
  assert.equal(create.MessageAction, undefined);
});

test("add without admin skips the group", async () => {
  const world = createWorld();
  await world.actions.add({ handle: "ada", recovery_email: "ada@recovery.test" });
  assert.equal(world.calls.includes("cognito.AdminAddUserToGroup"), false);
});

test("add on an existing Cognito user sends no invitation and PUTs an existing mailbox", async () => {
  const world = createWorld({ users: { ada: {} }, mailboxes: ["ada"] });
  const result = await world.actions.add({ handle: "ada", recovery_email: "new@recovery.test" });
  assert.equal(result.created, false);
  assert.equal(world.createdUserCalls.length, 0);
  assert.equal(world.calls.includes("cognito.AdminCreateUser"), false);
  assert.equal(world.calls.includes("cognito.AdminUpdateUserAttributes"), true);
  assert.equal(world.calls.includes("migadu.createMailbox"), false);
  const [write] = world.mailboxWrites;
  assert.equal(write.method, "PUT");
  assert.equal(write.fields.may_access_pop3, false);
  assert.equal(world.users.get("ada").Attributes[0].Value, "new@recovery.test");
});

test("a failed Cognito create leaves no mailbox or stored password, and a retry converges", async () => {
  const world = createWorld();
  world.failures.set("cognito.AdminCreateUser", new Error("throttled"));
  await assert.rejects(world.actions.add({ handle: "ada", recovery_email: "ada@recovery.test" }));
  assert.equal(world.mailboxes.has("ada"), false);
  assert.equal(world.parameters.has("/portal/mail/ada"), false);
  assert.equal(world.mailboxWrites.length, 0);
  const result = await world.actions.add({ handle: "ada", recovery_email: "ada@recovery.test" });
  assert.equal(result.created, true);
  assert.equal(world.mailboxes.has("ada"), true);
  assert.equal(world.parameters.get("/portal/mail/ada"), world.mailboxWrites.at(-1).fields.password);
});

test("add retried after a Migadu failure converges without a second invitation", async () => {
  const world = createWorld();
  world.failures.set("migadu.createMailbox", new MigaduError(500));
  await assert.rejects(world.actions.add({ handle: "ada", recovery_email: "ada@recovery.test", admin: true }));
  assert.equal(world.users.has("ada"), true);
  assert.equal(world.parameters.has("/portal/mail/ada"), false);
  const result = await world.actions.add({ handle: "ada", recovery_email: "ada@recovery.test", admin: true });
  assert.equal(result.created, false);
  assert.equal(world.createdUserCalls.length, 1);
  assert.equal(world.mailboxes.has("ada"), true);
  assert.equal(world.admins.has("ada"), true);
  assert.equal(world.parameters.get("/portal/mail/ada"), world.mailboxWrites.at(-1).fields.password);
});

test("add retried after an SSM failure converges", async () => {
  const world = createWorld();
  world.failures.set("ssm.PutParameter", new Error("throttled"));
  await assert.rejects(world.actions.add({ handle: "ada", recovery_email: "ada@recovery.test" }));
  assert.equal(world.users.has("ada"), true);
  await world.actions.add({ handle: "ada", recovery_email: "ada@recovery.test" });
  assert.equal(world.parameters.get("/portal/mail/ada"), world.mailboxWrites.at(-1).fields.password);
  assert.equal(world.createdUserCalls.length, 1);
});

test("add accepts only a real boolean for admin", async () => {
  const world = createWorld();
  for (const admin of ["false", "true", 0, 1, null, "", [], {}]) {
    await assert.rejects(
      world.actions.add({ handle: "ada", recovery_email: "ada@recovery.test", admin }),
      (error) => error.status === 400 && error.code === "invalid_body",
      JSON.stringify(admin),
    );
  }
  assert.deepEqual(world.calls, []);
  const result = await world.actions.add({ handle: "ada", recovery_email: "ada@recovery.test", admin: false });
  assert.equal(result.admin, false);
});

test("add rejects bad input before touching anything", async () => {
  const world = createWorld();
  const cases = [
    [{ handle: "Ada", recovery_email: "a@b.test" }, "invalid_handle"],
    [{ handle: "1ada", recovery_email: "a@b.test" }, "invalid_handle"],
    [{ handle: "a".repeat(32), recovery_email: "a@b.test" }, "invalid_handle"],
    [{ handle: "admin", recovery_email: "a@b.test" }, "reserved_handle"],
    [{ handle: "ada", recovery_email: "not-an-email" }, "invalid_email"],
    [{ handle: "ada" }, "invalid_email"],
  ];
  for (const [args, code] of cases) {
    await assert.rejects(world.actions.add(args), (error) => error.status === 400 && error.code === code);
  }
  assert.deepEqual(world.calls, []);
});

test("add rejects a handle that is an alias key", async () => {
  const world = createWorld({ aliases: [{ local_part: "info", destinations: ["ada@example.test"] }] });
  await assert.rejects(
    world.actions.add({ handle: "info", recovery_email: "a@b.test" }),
    (error) => error.status === 409 && error.code === "alias_conflict",
  );
  assert.equal(world.mailboxWrites.length, 0);
});

test("list joins users, admins and mailboxes across pages", async () => {
  const world = createWorld({
    users: {
      ada: {},
      bob: { status: "FORCE_CHANGE_PASSWORD" },
      cy: { enabled: false },
      di: {},
    },
    admins: ["ada", "di"],
    mailboxes: ["ada", "bob"],
  });
  const { people } = await world.actions.list();
  assert.deepEqual(
    people.map(({ handle, status, admin, mailbox }) => [handle, status, admin, mailbox]),
    [
      ["ada", "active", true, true],
      ["bob", "invited", false, true],
      ["cy", "disabled", false, false],
      ["di", "active", true, false],
    ],
  );
  assert.equal(people[0].recovery_email, "ada@recovery.test");
});

test("resend only reaches an invited person", async () => {
  const world = createWorld({ users: { ada: {}, bob: { status: "FORCE_CHANGE_PASSWORD" } } });
  await assert.rejects(world.actions.resend({ handle: "ada" }), (error) => error.status === 409 && error.code === "not_invited");
  await world.actions.resend({ handle: "bob" });
  assert.equal(world.createdUserCalls.at(-1).MessageAction, "RESEND");
  await assert.rejects(world.actions.resend({ handle: "zed" }), (error) => error.status === 404);
});

test("reset and enable reach Cognito and report a missing person as 404", async () => {
  const world = createWorld({ users: { ada: { enabled: false } } });
  await world.actions.reset({ handle: "ada" });
  await world.actions.enable({ handle: "ada" });
  assert.equal(world.users.get("ada").Enabled, true);
  for (const action of ["reset", "enable", "disable", "grant_admin"]) {
    await assert.rejects(world.actions[action]({ handle: "zed" }), (error) => error.status === 404);
  }
});

test("disable signs the person out, then rotates the mail password", async () => {
  const world = createWorld({ users: { ada: {}, bob: {} }, admins: ["bob"], mailboxes: ["ada"], parameters: { "/portal/mail/ada": "OLD" } });
  await world.actions.disable({ handle: "ada" });
  assert.deepEqual(world.calls, [
    "cognito.ListUsersInGroup",
    "cognito.AdminDisableUser",
    "cognito.AdminUserGlobalSignOut",
    "migadu.updateMailbox",
    "ssm.PutParameter",
  ]);
  assert.equal(world.users.get("ada").Enabled, false);
  assert.notEqual(world.parameters.get("/portal/mail/ada"), "OLD");
  assert.equal(world.parameters.get("/portal/mail/ada"), world.mailboxWrites[0].fields.password);
});

test("disable retried after a Migadu failure converges", async () => {
  const world = createWorld({ users: { ada: {}, bob: {} }, admins: ["bob"], mailboxes: ["ada"] });
  world.failures.set("migadu.updateMailbox", new MigaduError(500));
  await assert.rejects(world.actions.disable({ handle: "ada" }));
  assert.equal(world.users.get("ada").Enabled, false);
  assert.equal(world.calls.includes("cognito.AdminUserGlobalSignOut"), true);
  world.calls.length = 0;
  await world.actions.disable({ handle: "ada" });
  assert.equal(world.calls.at(-1), "ssm.PutParameter");
});

test("disable of the last admin is refused before anything changes", async () => {
  const world = createWorld({ users: { ada: {} }, admins: ["ada"], mailboxes: ["ada"] });
  await assert.rejects(world.actions.disable({ handle: "ada" }), (error) => error.status === 409 && error.code === "last_admin");
  assert.equal(world.users.get("ada").Enabled, true);
  assert.equal(world.calls.includes("cognito.AdminUserGlobalSignOut"), false);
});

test("disable of a person with no mailbox still disables and signs out, leaving their parameter alone", async () => {
  const world = createWorld({ users: { ada: {}, bob: {} }, admins: ["bob"], parameters: { "/portal/mail/ada": "KEEP" } });
  assert.deepEqual(await world.actions.disable({ handle: "ada" }), { handle: "ada" });
  assert.equal(world.users.get("ada").Enabled, false);
  assert.equal(world.calls.includes("cognito.AdminUserGlobalSignOut"), true);
  assert.equal(world.calls.includes("ssm.PutParameter"), false);
  assert.equal(world.parameters.get("/portal/mail/ada"), "KEEP");
});

test("grant and revoke admin change the group; revoke signs the person out", async () => {
  const world = createWorld({ users: { ada: {}, bob: {} }, admins: ["bob"] });
  assert.deepEqual(await world.actions.grant_admin({ handle: "ada" }), { handle: "ada", admin: true });
  assert.equal(world.admins.has("ada"), true);
  world.calls.length = 0;
  assert.deepEqual(await world.actions.revoke_admin({ handle: "ada" }), { handle: "ada", admin: false });
  assert.equal(world.admins.has("ada"), false);
  assert.equal(world.calls.at(-1), "cognito.AdminUserGlobalSignOut");
});

test("revoking the last admin is refused", async () => {
  const world = createWorld({ users: { ada: {} }, admins: ["ada"] });
  await assert.rejects(world.actions.revoke_admin({ handle: "ada" }), (error) => error.status === 409 && error.code === "last_admin");
  assert.equal(world.admins.has("ada"), true);
});

test("delete removes the user, mailbox and parameter", async () => {
  const world = createWorld({ users: { ada: {}, bob: {} }, admins: ["bob"], mailboxes: ["ada"], parameters: { "/portal/mail/ada": "x" } });
  await world.actions.delete({ handle: "ada" });
  assert.equal(world.users.has("ada"), false);
  assert.equal(world.mailboxes.has("ada"), false);
  assert.equal(world.parameters.has("/portal/mail/ada"), false);
});

test("delete retried after a partial failure converges", async () => {
  const world = createWorld({ users: { ada: {}, bob: {} }, admins: ["bob"], mailboxes: ["ada"], parameters: { "/portal/mail/ada": "x" } });
  world.failures.set("migadu.deleteMailbox", new MigaduError(500));
  await assert.rejects(world.actions.delete({ handle: "ada" }));
  assert.equal(world.users.has("ada"), false);
  await world.actions.delete({ handle: "ada" });
  assert.equal(world.mailboxes.has("ada"), false);
  assert.equal(world.parameters.has("/portal/mail/ada"), false);
});

test("delete of a person with nothing left still succeeds", async () => {
  const world = createWorld({ users: { bob: {} }, admins: ["bob"] });
  assert.deepEqual(await world.actions.delete({ handle: "ada" }), { handle: "ada" });
});

test("delete is refused while an alias delivers to the mailbox", async () => {
  const world = createWorld({
    users: { ada: {}, bob: {} },
    admins: ["bob"],
    mailboxes: ["ada"],
    aliases: [
      { local_part: "other", destinations: ["bob@example.test"] },
      { local_part: "info", destinations: ["zed@example.test", "ada@example.test"] },
    ],
  });
  await assert.rejects(world.actions.delete({ handle: "ada" }), (error) => {
    assert.equal(error.status, 409);
    assert.equal(error.code, "alias_target");
    assert.match(error.message, /info@example\.test/);
    return true;
  });
  assert.equal(world.users.has("ada"), true);
});

test("delete reads a comma-separated destination list", async () => {
  const world = createWorld({
    users: { ada: {}, bob: {} },
    admins: ["bob"],
    aliases: [{ local_part: "info", destinations: "zed@example.test,ada@example.test" }],
  });
  await assert.rejects(world.actions.delete({ handle: "ada" }), (error) => error.code === "alias_target");
});

test("delete of the last admin is refused", async () => {
  const world = createWorld({ users: { ada: {} }, admins: ["ada"], mailboxes: ["ada"] });
  await assert.rejects(world.actions.delete({ handle: "ada" }), (error) => error.status === 409 && error.code === "last_admin");
  assert.equal(world.users.has("ada"), true);
});

test("me reports the handle, address and group membership from Cognito", async () => {
  const world = createWorld({ users: { ada: {} }, admins: ["ada"] });
  assert.deepEqual(await world.actions.me({ handle: "ada" }), { handle: "ada", address: "ada@example.test", admin: true });
});

test("mail_password reads the stored password and rotate replaces it", async () => {
  const world = createWorld({ users: { ada: {} }, mailboxes: ["ada"], parameters: { "/portal/mail/ada": "stored" } });
  const read = await world.actions.mail_password({ handle: "ada" });
  assert.deepEqual(read, {
    address: "ada@example.test",
    password: "stored",
    imap: "imap.migadu.com:993",
    smtp: "smtp.migadu.com:465",
    dav: "cdav.migadu.com",
  });
  const rotated = await world.actions.rotate_mail_password({ handle: "ada" });
  assert.match(rotated.password, PASSWORD);
  assert.notEqual(rotated.password, "stored");
  assert.equal(world.parameters.get("/portal/mail/ada"), rotated.password);
  assert.equal(world.mailboxWrites[0].fields.password, rotated.password);
});

test("mail_password with no stored value is a 404", async () => {
  const world = createWorld({ users: { ada: {} } });
  await assert.rejects(world.actions.mail_password({ handle: "ada" }), (error) => error instanceof PeopleError && error.status === 404);
  await assert.rejects(world.actions.rotate_mail_password({ handle: "ada" }), (error) => error.status === 404);
});
