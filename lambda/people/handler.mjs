import { randomInt } from "node:crypto";

import { errorBody, httpResponse, isHttpEvent, parseRequest, SELF_ACTIONS } from "./http.mjs";
import { createMigadu } from "./migadu.mjs";
import { asPeopleError, createPeople, PeopleError } from "./people.mjs";

const COGNITO_OPERATIONS = [
  "AdminAddUserToGroup",
  "AdminCreateUser",
  "AdminDeleteUser",
  "AdminDisableUser",
  "AdminEnableUser",
  "AdminGetUser",
  "AdminListGroupsForUser",
  "AdminRemoveUserFromGroup",
  "AdminResetUserPassword",
  "AdminUpdateUserAttributes",
  "AdminUserGlobalSignOut",
  "DeleteWebAuthnCredential",
  "ListUsers",
  "ListUsersInGroup",
  "ListWebAuthnCredentials",
];
const SSM_OPERATIONS = ["DeleteParameter", "GetParameter", "PutParameter"];

function bind(sdk, client, operations) {
  return Object.fromEntries(
    operations.map((name) => [name, (input) => client.send(new sdk[`${name}Command`](input))]),
  );
}

const TOKEN_TTL_MS = 300_000;

export function createTokenCache({ read, now = Date.now, ttlMs = TOKEN_TTL_MS }) {
  let cached;
  return {
    async get() {
      if (!cached || now() - cached.at >= ttlMs) {
        cached = { value: await read(), at: now() };
      }
      return cached.value;
    },
    drop() {
      cached = undefined;
    },
  };
}

async function buildPeople(env) {
  const [cognitoSdk, ssmSdk] = await Promise.all([
    import("@aws-sdk/client-cognito-identity-provider"),
    import("@aws-sdk/client-ssm"),
  ]);
  const cognito = bind(cognitoSdk, new cognitoSdk.CognitoIdentityProviderClient({}), COGNITO_OPERATIONS);
  const ssm = bind(ssmSdk, new ssmSdk.SSMClient({}), SSM_OPERATIONS);
  const tokens = createTokenCache({
    read: async () => (await ssm.GetParameter({ Name: env.MIGADU_TOKEN_PARAMETER, WithDecryption: true })).Parameter.Value,
  });
  const migadu = createMigadu({ username: env.MIGADU_USERNAME, tokens, domain: env.DOMAIN });
  return createPeople({ cognito, ssm, migadu, env, random: randomInt });
}

let cachedPeople;

function realPeople() {
  cachedPeople ??= buildPeople(process.env).catch((error) => {
    cachedPeople = undefined;
    throw error;
  });
  return cachedPeople;
}

async function runHttp(people, event, adminGroup) {
  const { action, args, caller } = parseRequest(event, adminGroup);
  if (SELF_ACTIONS.has(action)) {
    await people.requireEnabled(caller.handle);
    return people.actions[action]({ ...args, handle: caller.handle, token: caller.token });
  }
  await people.requireAdmin(caller.handle, caller.admin);
  return people.actions[action](args);
}

async function runDirect(people, event) {
  if (typeof event?.action !== "string" || !Object.hasOwn(people.actions, event.action)) {
    throw new PeopleError(400, "unknown_action", "No such action.");
  }
  return people.actions[event.action](event.args ?? {});
}

export function createHandler({ getPeople, adminGroup, log = console.log }) {
  return async (event) => {
    const http = isHttpEvent(event);
    try {
      const people = await getPeople();
      const result = http ? await runHttp(people, event, adminGroup) : await runDirect(people, event);
      return http ? httpResponse(200, result) : result;
    } catch (error) {
      const failure = asPeopleError(error);
      log(JSON.stringify({ code: failure.code, status: failure.status, cause: error?.name }));
      return http ? httpResponse(failure.status, errorBody(failure)) : errorBody(failure);
    }
  };
}

export const handler = createHandler({ getPeople: realPeople, adminGroup: process.env.ADMIN_GROUP });
