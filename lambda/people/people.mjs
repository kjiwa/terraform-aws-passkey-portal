import { generatePassword, randomString } from "./password.mjs";

const HANDLE = /^[a-z][a-z0-9-]{0,30}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MISSING = ["UserNotFoundException", "ParameterNotFound"];
const MAILBOX_FLAGS = {
  may_send: true,
  may_receive: true,
  may_access_imap: true,
  may_access_managesieve: true,
  may_access_pop3: false,
};
// An alias is an identity on the person's mailbox, named in the shape
// add_alias generates. Identities of any other shape are not the person's to delete.
const ALIAS_LOCAL_PART = /^[a-z0-9][a-z0-9-]{0,23}\.[a-z0-9]{5}$/;
const ALIAS_DELETE_BATCH = 10;
const ALIAS_LABEL = /^[a-z0-9][a-z0-9-]{0,23}$/;
const ALIAS_SUFFIX_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const ALIAS_SUFFIX_LENGTH = 5;
const ALIAS_LIMIT = 100;
const ALIAS_FLAGS = {
  may_send: true,
  may_receive: true,
  may_access_imap: false,
  may_access_pop3: false,
  may_access_managesieve: false,
  password_use: "none",
};
const CREDENTIAL_ID = /^[A-Za-z0-9_=-]{1,1364}$/;
const PASSKEY_LIMIT = 20;
const MAIL_ENDPOINTS = {
  imap: "imap.migadu.com:993",
  smtp: "smtp.migadu.com:465",
  dav: "cdav.migadu.com",
};

export class PeopleError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "PeopleError";
    this.status = status;
    this.code = code;
  }
}

const invalid = (code, message) => new PeopleError(400, code, message);
const conflict = (code, message) => new PeopleError(409, code, message);
const notFound = (code, message) => new PeopleError(404, code, message);

export function asPeopleError(error) {
  if (error instanceof PeopleError) {
    return error;
  }
  if (error?.name === "UserNotFoundException") {
    return notFound("user_not_found", "No such person.");
  }
  return new PeopleError(502, "upstream_failure", "A backing service failed. Try again.");
}

// For calls made with the caller's own token. A token issued without the
// self-service scope is replaced by signing in again.
function asPasskeyError(error) {
  if (error?.name === "NotAuthorizedException") {
    return new PeopleError(401, "unauthorized", "Sign in again.");
  }
  if (error?.name === "ResourceNotFoundException") {
    return notFound("passkey_not_found", "You have no such passkey.");
  }
  return error;
}

const rethrowAsPasskeyError = (error) => {
  throw asPasskeyError(error);
};

function isMissing(error) {
  return error?.status === 404 || MISSING.includes(error?.name);
}

async function tolerateMissing(promise) {
  try {
    return await promise;
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }
    throw error;
  }
}

async function collect(fetchPage, key, tokenKey) {
  const items = [];
  let token;
  do {
    const page = await fetchPage(token);
    items.push(...(page[key] ?? []));
    token = page[tokenKey];
  } while (token);
  return items;
}

function destinationsOf(alias) {
  const { destinations } = alias;
  return Array.isArray(destinations) ? destinations : String(destinations ?? "").split(",");
}

function statusOf(user) {
  if (!user.Enabled) {
    return "disabled";
  }
  return user.UserStatus === "FORCE_CHANGE_PASSWORD" ? "invited" : "active";
}

function recoveryEmail(user) {
  return (user.Attributes ?? []).find((attribute) => attribute.Name === "email")?.Value ?? null;
}

export function createPeople({ cognito, ssm, migadu, env, random }) {
  const pool = env.USER_POOL_ID;
  const adminGroup = env.ADMIN_GROUP;
  const reserved = new Set(JSON.parse(env.RESERVED_HANDLES ?? "[]"));
  const mailApps = env.MAIL_APPS !== "false";
  const addressOf = (handle) => `${handle}@${env.DOMAIN}`;
  const parameterOf = (handle) => `${env.MAIL_PARAMETER_PREFIX}/${handle}`;

  const userCall = (operation, handle, extra = {}) =>
    cognito[operation]({ UserPoolId: pool, Username: handle, ...extra });

  async function userOrNotFound(operation, handle, extra) {
    try {
      return await userCall(operation, handle, extra);
    } catch (error) {
      throw asPeopleError(error);
    }
  }

  function requireHandle(handle) {
    if (typeof handle !== "string" || !HANDLE.test(handle)) {
      throw invalid("invalid_handle", "A handle starts with a letter and has up to 31 lowercase letters, digits or hyphens.");
    }
    return handle;
  }

  const groupsOf = async (handle) =>
    (await userCall("AdminListGroupsForUser", handle, { Limit: 60 })).Groups ?? [];

  const adminHandles = async () =>
    (
      await collect(
        (NextToken) => cognito.ListUsersInGroup({ UserPoolId: pool, GroupName: adminGroup, NextToken }),
        "Users",
        "NextToken",
      )
    ).map((user) => user.Username);

  async function requireEnabled(handle) {
    const gone = new PeopleError(401, "account_disabled", "This account is disabled.");
    const user = await userOrNotFound("AdminGetUser", handle).catch((error) => {
      throw error.status === 404 ? gone : error;
    });
    if (!user.Enabled) {
      throw gone;
    }
  }

  async function requireAdmin(handle, claimedAdmin) {
    const denied = new PeopleError(401, "admin_required", "This needs an administrator.");
    if (!claimedAdmin || typeof handle !== "string") {
      throw denied;
    }
    await requireEnabled(handle);
    const groups = await groupsOf(handle);
    if (!groups.some((group) => group.GroupName === adminGroup)) {
      throw denied;
    }
  }

  async function refuseLastAdmin(handle) {
    const admins = await adminHandles();
    if (admins.length === 1 && admins[0] === handle) {
      throw conflict("last_admin", "This is the last administrator. Make another person an administrator first.");
    }
  }

  async function storePassword(handle, password) {
    await ssm.PutParameter({
      Name: parameterOf(handle),
      Value: password,
      Type: "SecureString",
      Overwrite: true,
    });
  }

  async function requireMailbox(promise) {
    try {
      return await promise;
    } catch (error) {
      if (error?.status === 404) {
        throw notFound("mailbox_not_found", "This person has no mailbox.");
      }
      throw error;
    }
  }

  async function replaceMailPassword(handle) {
    const password = generatePassword(random);
    await requireMailbox(migadu.updateMailbox(handle, { password, ...MAILBOX_FLAGS }));
    await storePassword(handle, password);
    return password;
  }

  async function tolerateNoMailbox(promise) {
    try {
      await promise;
    } catch (error) {
      if (error?.code !== "mailbox_not_found") {
        throw error;
      }
    }
  }

  function mailAccess(handle, password) {
    return { address: addressOf(handle), password, ...MAIL_ENDPOINTS };
  }

  async function me({ handle }) {
    requireHandle(handle);
    const admin = (await groupsOf(handle)).some((group) => group.GroupName === adminGroup);
    return { handle, address: addressOf(handle), admin, mail_apps: mailApps };
  }

  function requireMailApps() {
    if (!mailApps) {
      throw conflict("mail_apps_off", "Mail apps are turned off. Read your mail in webmail.");
    }
  }

  async function mail_password({ handle }) {
    requireHandle(handle);
    requireMailApps();
    const stored = await tolerateMissing(
      ssm.GetParameter({ Name: parameterOf(handle), WithDecryption: true }),
    );
    if (!stored) {
      throw notFound("mailbox_not_found", "This person has no mail password yet.");
    }
    return mailAccess(handle, stored.Parameter.Value);
  }

  async function rotate_mail_password({ handle }) {
    requireHandle(handle);
    requireMailApps();
    return mailAccess(handle, await replaceMailPassword(handle));
  }

  const aliasOf = (localPart) => ({ local_part: localPart, address: addressOf(localPart) });

  async function aliasLocalParts(handle) {
    const identities = await requireMailbox(migadu.listIdentities(handle));
    return identities.map((identity) => identity.local_part).filter((localPart) => ALIAS_LOCAL_PART.test(localPart)).sort();
  }

  async function aliases({ handle }) {
    requireHandle(handle);
    return { aliases: (await aliasLocalParts(handle)).map(aliasOf) };
  }

  async function add_alias({ handle, label }) {
    requireHandle(handle);
    if (typeof label !== "string" || !ALIAS_LABEL.test(label)) {
      throw invalid("invalid_label", "A label has up to 24 lowercase letters, digits or hyphens and does not start with a hyphen.");
    }
    if ((await aliasLocalParts(handle)).length >= ALIAS_LIMIT) {
      throw conflict("alias_limit", `You have ${ALIAS_LIMIT} aliases, the most allowed. Delete one first.`);
    }
    const localPart = `${label}.${randomString(random, ALIAS_SUFFIX_ALPHABET, ALIAS_SUFFIX_LENGTH)}`;
    await migadu.createIdentity(handle, { local_part: localPart, name: label, ...ALIAS_FLAGS });
    return aliasOf(localPart);
  }

  async function remove_alias({ handle, local_part }) {
    requireHandle(handle);
    if (!(await aliasLocalParts(handle)).includes(local_part)) {
      throw notFound("alias_not_found", "You have no such alias.");
    }
    await tolerateMissing(migadu.deleteIdentity(handle, local_part));
    return aliasOf(local_part);
  }

  const passkeyOf = (credential) => ({
    id: credential.CredentialId,
    name: credential.FriendlyCredentialName,
    created_at: credential.CreatedAt.toISOString(),
    attachment: credential.AuthenticatorAttachment ?? null,
  });

  async function passkeys({ token }) {
    const { Credentials = [] } = await cognito
      .ListWebAuthnCredentials({ AccessToken: token, MaxResults: PASSKEY_LIMIT })
      .catch(rethrowAsPasskeyError);
    return { passkeys: Credentials.map(passkeyOf) };
  }

  async function remove_passkey({ token, credential_id }) {
    if (typeof credential_id !== "string" || !CREDENTIAL_ID.test(credential_id)) {
      throw invalid("invalid_credential", "That is not a passkey id.");
    }
    await cognito.DeleteWebAuthnCredential({ AccessToken: token, CredentialId: credential_id }).catch(rethrowAsPasskeyError);
    return { id: credential_id };
  }

  async function list() {
    const [users, admins, mailboxes] = await Promise.all([
      collect(
        (PaginationToken) => cognito.ListUsers({ UserPoolId: pool, PaginationToken }),
        "Users",
        "PaginationToken",
      ),
      adminHandles(),
      migadu.listMailboxes(),
    ]);
    const mailboxHandles = new Set(mailboxes.map((mailbox) => mailbox.local_part));
    return {
      people: users.map((user) => ({
        handle: user.Username,
        status: statusOf(user),
        admin: admins.includes(user.Username),
        recovery_email: recoveryEmail(user),
        mailbox: mailboxHandles.has(user.Username),
      })),
    };
  }

  async function upsertMailbox(handle, password) {
    const existing = await tolerateMissing(migadu.getMailbox(handle));
    if (existing) {
      await migadu.updateMailbox(handle, { password, ...MAILBOX_FLAGS });
    } else {
      await migadu.createMailbox({ name: handle, local_part: handle, password, ...MAILBOX_FLAGS });
    }
  }

  async function ensureUser(handle, email) {
    const attributes = [
      { Name: "email", Value: email },
      { Name: "email_verified", Value: "true" },
    ];
    const existing = await tolerateMissing(userCall("AdminGetUser", handle));
    if (existing) {
      await userCall("AdminUpdateUserAttributes", handle, { UserAttributes: attributes });
      return false;
    }
    await userCall("AdminCreateUser", handle, {
      UserAttributes: attributes,
      DesiredDeliveryMediums: ["EMAIL"],
    });
    return true;
  }

  async function add({ handle, recovery_email, admin = false }) {
    if (typeof admin !== "boolean") {
      throw invalid("invalid_body", "admin must be true or false.");
    }
    requireHandle(handle);
    if (reserved.has(handle)) {
      throw invalid("reserved_handle", "This handle is reserved.");
    }
    if (typeof recovery_email !== "string" || !EMAIL.test(recovery_email)) {
      throw invalid("invalid_email", "The recovery email is not a valid address.");
    }
    const aliases = await migadu.listAliases();
    if (aliases.some((alias) => alias.local_part === handle)) {
      throw conflict("alias_conflict", "An alias already uses this handle.");
    }
    const created = await ensureUser(handle, recovery_email);
    const password = generatePassword(random);
    await upsertMailbox(handle, password);
    await storePassword(handle, password);
    if (admin) {
      await userCall("AdminAddUserToGroup", handle, { GroupName: adminGroup });
    }
    return { handle, address: addressOf(handle), created, admin };
  }

  async function resend({ handle }) {
    requireHandle(handle);
    const user = await userOrNotFound("AdminGetUser", handle);
    if (user.UserStatus !== "FORCE_CHANGE_PASSWORD") {
      throw conflict("not_invited", "Only a person who has not signed in yet can be sent the invitation again.");
    }
    await userOrNotFound("AdminCreateUser", handle, {
      MessageAction: "RESEND",
      DesiredDeliveryMediums: ["EMAIL"],
    });
    return { handle };
  }

  async function reset({ handle }) {
    requireHandle(handle);
    await userOrNotFound("AdminResetUserPassword", handle);
    return { handle };
  }

  async function disable({ handle }) {
    requireHandle(handle);
    await refuseLastAdmin(handle);
    await userOrNotFound("AdminDisableUser", handle);
    await userCall("AdminUserGlobalSignOut", handle);
    await tolerateNoMailbox(replaceMailPassword(handle));
    return { handle };
  }

  async function enable({ handle }) {
    requireHandle(handle);
    await userOrNotFound("AdminEnableUser", handle);
    return { handle };
  }

  async function grant_admin({ handle }) {
    requireHandle(handle);
    await userOrNotFound("AdminAddUserToGroup", handle, { GroupName: adminGroup });
    return { handle, admin: true };
  }

  async function revoke_admin({ handle }) {
    requireHandle(handle);
    await refuseLastAdmin(handle);
    await userOrNotFound("AdminRemoveUserFromGroup", handle, { GroupName: adminGroup });
    await userCall("AdminUserGlobalSignOut", handle);
    return { handle, admin: false };
  }

  async function refuseAliasTarget(handle) {
    const address = addressOf(handle);
    const alias = (await migadu.listAliases()).find((candidate) =>
      destinationsOf(candidate).includes(address),
    );
    if (alias) {
      throw conflict("alias_target", `The alias ${addressOf(alias.local_part)} delivers to this mailbox. Remove it first.`);
    }
  }

  async function removeIdentities(handle) {
    const identities = (await tolerateMissing(migadu.listIdentities(handle))) ?? [];
    for (let start = 0; start < identities.length; start += ALIAS_DELETE_BATCH) {
      const batch = identities.slice(start, start + ALIAS_DELETE_BATCH);
      await Promise.all(batch.map((identity) => tolerateMissing(migadu.deleteIdentity(handle, identity.local_part))));
    }
  }

  async function remove({ handle }) {
    requireHandle(handle);
    await refuseAliasTarget(handle);
    await refuseLastAdmin(handle);
    await removeIdentities(handle);
    await tolerateMissing(userCall("AdminDeleteUser", handle));
    await tolerateMissing(migadu.deleteMailbox(handle));
    await tolerateMissing(ssm.DeleteParameter({ Name: parameterOf(handle) }));
    return { handle };
  }

  return {
    requireEnabled,
    requireAdmin,
    actions: {
      me,
      mail_password,
      rotate_mail_password,
      aliases,
      add_alias,
      remove_alias,
      passkeys,
      remove_passkey,
      list,
      add,
      resend,
      reset,
      disable,
      enable,
      grant_admin,
      revoke_admin,
      delete: remove,
    },
  };
}
