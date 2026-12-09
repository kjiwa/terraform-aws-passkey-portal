import { MigaduError } from "../people/migadu.mjs";
import { createHandler } from "../people/handler.mjs";
import { createPeople } from "../people/people.mjs";

export const ENV = {
  DOMAIN: "example.test",
  USER_POOL_ID: "pool-1",
  ADMIN_GROUP: "admins",
  MAIL_PARAMETER_PREFIX: "/portal/mail",
  RESERVED_HANDLES: JSON.stringify(["admin", "postmaster"]),
};

const notFound = (name) => Object.assign(new Error(name), { name });

function userRecord(handle, { status = "CONFIRMED", enabled = true, email = `${handle}@recovery.test` } = {}) {
  return {
    Username: handle,
    UserStatus: status,
    Enabled: enabled,
    Attributes: [{ Name: "email", Value: email }],
  };
}

export function createWorld({ users = {}, admins = [], mailboxes = [], aliases = [], identities = {}, parameters = {}, passkeys = {}, env = {} } = {}) {
  const world = {
    calls: [],
    users: new Map(Object.entries(users).map(([handle, options]) => [handle, userRecord(handle, options)])),
    admins: new Set(admins),
    mailboxes: new Map(mailboxes.map((handle) => [handle, { local_part: handle }])),
    aliases,
    identities: new Map(Object.entries(identities).map(([handle, parts]) => [handle, parts.map((local_part) => ({ local_part }))])),
    parameters: new Map(Object.entries(parameters)),
    passkeys: new Map(Object.entries(passkeys)),
    mailboxWrites: [],
    createdUserCalls: [],
    failures: new Map(),
    logs: [],
  };

  function track(name, implementation) {
    return async (...input) => {
      world.calls.push(name);
      const failure = world.failures.get(name);
      if (failure) {
        world.failures.delete(name);
        throw failure;
      }
      return implementation(...input);
    };
  }

  const requireUser = (input) => {
    const user = world.users.get(input.Username);
    if (!user) {
      throw notFound("UserNotFoundException");
    }
    return user;
  };

  // A token absent from passkeys stands for one issued without the self-service scope.
  const passkeysOf = (input) => {
    const credentials = world.passkeys.get(input.AccessToken);
    if (!credentials) {
      throw notFound("NotAuthorizedException");
    }
    return credentials;
  };

  const cognito = {
    ListWebAuthnCredentials: track("cognito.ListWebAuthnCredentials", (input) => ({
      Credentials: passkeysOf(input).slice(0, input.MaxResults),
    })),
    DeleteWebAuthnCredential: track("cognito.DeleteWebAuthnCredential", (input) => {
      const credentials = passkeysOf(input);
      const kept = credentials.filter((credential) => credential.CredentialId !== input.CredentialId);
      if (kept.length === credentials.length) {
        throw notFound("ResourceNotFoundException");
      }
      world.passkeys.set(input.AccessToken, kept);
      return {};
    }),
    AdminGetUser: track("cognito.AdminGetUser", (input) => requireUser(input)),
    AdminCreateUser: track("cognito.AdminCreateUser", (input) => {
      world.createdUserCalls.push(input);
      if (input.MessageAction === "RESEND") {
        requireUser(input);
        return {};
      }
      const email = input.UserAttributes.find((attribute) => attribute.Name === "email").Value;
      world.users.set(input.Username, userRecord(input.Username, { status: "FORCE_CHANGE_PASSWORD", email }));
      return {};
    }),
    AdminUpdateUserAttributes: track("cognito.AdminUpdateUserAttributes", (input) => {
      const user = requireUser(input);
      user.Attributes = input.UserAttributes;
      return {};
    }),
    AdminAddUserToGroup: track("cognito.AdminAddUserToGroup", (input) => {
      requireUser(input);
      world.admins.add(input.Username);
      return {};
    }),
    AdminRemoveUserFromGroup: track("cognito.AdminRemoveUserFromGroup", (input) => {
      requireUser(input);
      world.admins.delete(input.Username);
      return {};
    }),
    AdminListGroupsForUser: track("cognito.AdminListGroupsForUser", (input) => ({
      Groups: world.admins.has(input.Username) ? [{ GroupName: "admins" }] : [],
    })),
    AdminDisableUser: track("cognito.AdminDisableUser", (input) => {
      requireUser(input).Enabled = false;
      return {};
    }),
    AdminEnableUser: track("cognito.AdminEnableUser", (input) => {
      requireUser(input).Enabled = true;
      return {};
    }),
    AdminResetUserPassword: track("cognito.AdminResetUserPassword", (input) => {
      requireUser(input);
      return {};
    }),
    AdminUserGlobalSignOut: track("cognito.AdminUserGlobalSignOut", (input) => {
      requireUser(input);
      return {};
    }),
    AdminDeleteUser: track("cognito.AdminDeleteUser", (input) => {
      requireUser(input);
      world.users.delete(input.Username);
      world.admins.delete(input.Username);
      return {};
    }),
    ListUsers: track("cognito.ListUsers", (input) => {
      const all = [...world.users.values()];
      const start = Number(input.PaginationToken ?? 0);
      const page = all.slice(start, start + 2);
      return { Users: page, PaginationToken: start + 2 < all.length ? String(start + 2) : undefined };
    }),
    ListUsersInGroup: track("cognito.ListUsersInGroup", (input) => {
      const all = [...world.admins].map((handle) => ({ Username: handle }));
      const start = Number(input.NextToken ?? 0);
      const page = all.slice(start, start + 1);
      return { Users: page, NextToken: start + 1 < all.length ? String(start + 1) : undefined };
    }),
  };

  const ssm = {
    PutParameter: track("ssm.PutParameter", (input) => {
      world.parameters.set(input.Name, input.Value);
      world.lastPut = input;
      return {};
    }),
    GetParameter: track("ssm.GetParameter", (input) => {
      if (!world.parameters.has(input.Name)) {
        throw notFound("ParameterNotFound");
      }
      return { Parameter: { Value: world.parameters.get(input.Name) } };
    }),
    DeleteParameter: track("ssm.DeleteParameter", (input) => {
      if (!world.parameters.has(input.Name)) {
        throw notFound("ParameterNotFound");
      }
      world.parameters.delete(input.Name);
      return {};
    }),
  };

  const identitiesOf = (handle) => {
    if (!world.mailboxes.has(handle)) {
      throw new MigaduError(404);
    }
    return world.identities.get(handle) ?? [];
  };

  const migadu = {
    getMailbox: track("migadu.getMailbox", (handle) => {
      if (!world.mailboxes.has(handle)) {
        throw new MigaduError(404);
      }
      return world.mailboxes.get(handle);
    }),
    createMailbox: track("migadu.createMailbox", (fields) => {
      world.mailboxWrites.push({ method: "POST", fields });
      world.mailboxes.set(fields.local_part, fields);
      return {};
    }),
    updateMailbox: track("migadu.updateMailbox", (handle, fields) => {
      if (!world.mailboxes.has(handle)) {
        throw new MigaduError(404);
      }
      world.mailboxWrites.push({ method: "PUT", handle, fields });
      return {};
    }),
    deleteMailbox: track("migadu.deleteMailbox", (handle) => {
      if (!world.mailboxes.has(handle)) {
        throw new MigaduError(404);
      }
      world.mailboxes.delete(handle);
      return {};
    }),
    listMailboxes: track("migadu.listMailboxes", () => [...world.mailboxes.values()]),
    listAliases: track("migadu.listAliases", () => world.aliases),
    listIdentities: track("migadu.listIdentities", (handle) => identitiesOf(handle)),
    createIdentity: track("migadu.createIdentity", (handle, fields) => {
      world.identities.set(handle, [...identitiesOf(handle), fields]);
      return fields;
    }),
    deleteIdentity: track("migadu.deleteIdentity", (handle, localPart) => {
      const kept = identitiesOf(handle).filter((identity) => identity.local_part !== localPart);
      world.identities.set(handle, kept);
      return {};
    }),
  };

  let counter = 0;
  const random = (max) => (counter++ * 7 + 3) % max;
  world.migadu = migadu;
  world.people = createPeople({ cognito, ssm, migadu, env: { ...ENV, ...env }, random });
  world.handler = createHandler({
    getPeople: async () => world.people,
    adminGroup: ENV.ADMIN_GROUP,
    log: (line) => world.logs.push(line),
  });
  world.actions = world.people.actions;
  world.invoke = (action, args = {}) => world.handler({ action, args });
  world.http = (method, path, { claims, body, token } = {}) =>
    world.handler({
      rawPath: path,
      headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
      requestContext: { http: { method }, authorizer: claims ? { jwt: { claims } } : undefined },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  world.passwords = () => [...world.parameters.values()];
  return world;
}

export const adminClaims = (handle = "root", groups = ["admins"]) => ({ username: handle, "cognito:groups": groups });
export const memberClaims = (handle) => ({ username: handle });
