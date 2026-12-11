// Renders the portal and asserts that named elements equal the suite kit's
// tokens, read from the rendered page, so the kit and the page cannot drift.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { chromium } from "playwright";
import { ALIASES, APPS, fakeSession, PASSKEYS, serve, STATUS_URL, SUITE_APPS } from "./serve.mjs";

const WIDTHS = [393, 1280];
const SCHEMES = ["light", "dark"];
const TOLERANCE = 0.51;

let server;
let browser;

before(async () => {
  server = await serve();
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

const added = (passkey) => new Date(passkey.created_at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });

async function open({ width, scheme, signedIn, path = "/", ready, origin = server.url, setup }) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme });
  if (signedIn) {
    await context.addInitScript(fakeSession());
  }
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await setup?.(page);
  await page.goto(`${origin}${path}`);
  await page.waitForSelector(ready ?? (signedIn ? ".tile" : "#sign-in:visible"));
  return page;
}

// Resolves a kit expression, such as "calc(var(--bar) + 1px)", to pixels in the page.
const px = (page, expression) =>
  page.evaluate((value) => {
    const probe = document.createElement("div");
    probe.style.cssText = `position:absolute;visibility:hidden;width:${value}`;
    document.body.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  }, expression);

const token = (page, name) => page.evaluate((key) => getComputedStyle(document.documentElement).getPropertyValue(key).trim(), name);

// The computed value of a property when it is set to a token, for comparison with an element's.
const resolved = (page, property, expression) =>
  page.evaluate(([name, value]) => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;visibility:hidden";
    probe.style[name] = value;
    document.body.append(probe);
    const result = getComputedStyle(probe)[name];
    probe.remove();
    return result;
  }, [property, expression]);

const rect = (page, selector) =>
  page.locator(selector).first().evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x, y, width, height };
  });

const style = (page, selector, property) => page.locator(selector).first().evaluate((node, name) => getComputedStyle(node)[name], property);

function near(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) <= TOLERANCE, `${message}: ${actual} is not ${expected}`);
}

async function assertToken(page, property, selector, expression) {
  assert.equal(await style(page, selector, property), await resolved(page, property, expression), `${selector} ${property} is ${expression}`);
}

test("a narrow bar hides the wordmark only when a mark stands in for it", async () => {
  const page = await open({ width: 320, scheme: "light", signedIn: false });
  const width = () => page.locator(".suite-name").evaluate((node) => node.getBoundingClientRect().width);
  assert.equal(await width(), 1, "hidden beside the mark");
  await page.locator(".suite-mark").evaluate((node) => node.remove());
  assert.ok((await width()) > 1, "shown without a mark");
});

test("without a status URL neither card links to a status page", async () => {
  const unset = await serve(0, { statusUrl: null });
  try {
    for (const signedIn of [false, true]) {
      const page = await open({ width: 393, scheme: "light", signedIn, origin: unset.url });
      assert.equal(await page.locator("a.status-link, .gate-footer").count(), 0);
      assert.doesNotMatch(await page.locator("main").innerHTML(), /status_url|%\{|Service status/);
    }
  } finally {
    unset.close();
  }
});

test("without privacy lines Home shows no privacy section", async () => {
  const unset = await serve(0, { apps: APPS.map(({ privacy, ...app }) => app) });
  try {
    const page = await open({ width: 393, scheme: "light", signedIn: true, origin: unset.url });
    assert.equal(await page.locator("#privacy:visible").count(), 0);
    assert.equal(await page.locator("#privacy li").count(), 0);
  } finally {
    unset.close();
  }
});

for (const mailApps of [true, false]) {
  test(`with mail apps ${mailApps ? "on" : "off"}, Account and the disable warning match`, async () => {
    const host = await serve(0, { mailApps });
    try {
      const page = await open({ width: 393, scheme: "light", signedIn: true, origin: host.url });
      await page.goto(`${host.url}/#/account`);
      await page.waitForSelector("#aliases-title");
      await page.getByText(ALIASES[0].address).waitFor();
      assert.equal(await page.locator("#mail-title").count(), mailApps ? 1 : 0);
      assert.equal(await page.getByText("Add passkeys and security keys here, not in webmail.").count(), 1);
      await page.goto(`${host.url}/#/people`);
      await page.getByRole("button", { name: 'Actions for "kai"' }).click();
      await page.locator('[data-handle="kai"] [data-key="disable"]').click();
      const warning = await page.locator("#confirm-body").innerText();
      assert.equal(/copy the new password from their account page/.test(warning), mailApps, warning);
    } finally {
      host.close();
    }
  });
}

test("a confirmation that deletes or disables uses the danger button", async () => {
  for (const scheme of SCHEMES) {
    const page = await open({ width: 393, scheme, signedIn: true });
    await page.goto(`${server.url}/#/account`);
    await page.getByRole("button", { name: `Delete ${ALIASES[0].address}` }).click();
    await assertToken(page, "backgroundColor", "#confirm-ok", "var(--danger)");
    await assertToken(page, "color", "#confirm-ok", "var(--on-accent)");
  }
});

for (const [name, api, container] of [
  ["passkeys", "me/passkeys", 'section[aria-labelledby="passkeys-title"]'],
  ["aliases", "me/aliases", 'section[aria-labelledby="aliases-title"]'],
  ["mail settings", "me/mail-password", 'section[aria-labelledby="mail-title"]'],
]) {
  test(`the ${name} card is busy while it loads`, async () => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const page = await open({
      width: 393,
      scheme: "light",
      signedIn: true,
      path: "/#/account",
      ready: container,
      setup: (target) => target.route(`**/api/${api}`, async (route) => { await held; await route.continue(); }),
    });
    await page.locator(`${container} [aria-busy="true"]`).waitFor();
    release();
    await page.waitForFunction((selector) => !document.querySelector(`${selector} [aria-busy]`), container);
  });
}

for (const [name, reply, shown] of [
  ["with a passkey", { json: { passkeys: PASSKEYS } }, false],
  ["without a passkey", { json: { passkeys: [] } }, true],
  ["when the passkey list fails", { status: 502, json: { error: { code: "upstream_failure", message: "Failed." } } }, true],
]) {
  test(`Home ${shown ? "offers" : "does not offer"} to add a passkey ${name}`, async () => {
    const page = await open({
      width: 393,
      scheme: "light",
      signedIn: true,
      setup: (target) => target.route("**/api/me/passkeys", (route) => route.fulfill(reply)),
    });
    await page.waitForLoadState("networkidle");
    assert.equal(await page.locator("#home .gate-note:has([data-passkey])").isVisible(), shown);
  });
}

test("a slow passkey answer does not overwrite a newer one on Home", async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  const page = await open({
    width: 393,
    scheme: "light",
    signedIn: true,
    setup: (target) =>
      target.route("**/api/me/passkeys", async (route) => {
        calls += 1;
        if (calls === 1) {
          await held;
          return route.fulfill({ json: { passkeys: PASSKEYS } });
        }
        return route.fulfill({ json: { passkeys: [] } });
      }),
  });
  await page.evaluate(() => { location.hash = "#/account"; });
  await page.waitForSelector("#passkeys-title");
  await page.evaluate(() => { location.hash = "#/"; });
  await page.locator("#home .gate-note:has([data-passkey])").waitFor();
  release();
  await page.waitForTimeout(200);
  assert.equal(await page.locator("#passkey-note").isVisible(), true);
});

test("one theme-color follows the header, in both schemes and on both pages", async () => {
  for (const scheme of SCHEMES) {
    for (const [path, ready] of [["/", "#sign-in:visible"], ["/404.html", ".gate"]]) {
      const page = await open({ width: 393, scheme, signedIn: false, path, ready });
      const metas = await page.locator('meta[name="theme-color"]').evaluateAll((nodes) => nodes.map((node) => node.content));
      assert.deepEqual(metas, [await style(page, ".suite-bar", "backgroundColor")], `${path} ${scheme}`);
    }
  }
});

test("the loading card holds the place of the sign-in card", async () => {
  for (const width of WIDTHS) {
    const out = await open({ width, scheme: "light", signedIn: false });
    const card = await rect(out, "#signed-out");
    const art = await rect(out, "#signed-out .gate-art");
    const loading = await open({
      width,
      scheme: "light",
      signedIn: false,
      ready: "#loading:visible",
      setup: (target) => target.route("**/config.json", () => {}),
    });
    near((await rect(loading, "#loading")).width, card.width, "card width");
    near((await rect(loading, "#loading")).x, card.x, "card left edge");
    near((await rect(loading, "#loading .gate-art")).width, art.width, "art width");
    near((await rect(loading, "#loading .gate-art")).height, art.height, "art height");
  }
});

for (const scheme of SCHEMES) {
  test(`Home balances the art against the apps, with privacy below both (${scheme})`, async () => {
    const host = await serve(0, { apps: SUITE_APPS, theme: ":root { --hero-aspect: 1600 / 1289; }" });
    try {
      const page = await open({ width: 1280, scheme, signedIn: true, origin: host.url });
      await page.waitForLoadState("networkidle");
      const card = await rect(page, "#home");
      const art = await rect(page, "#home .gate-art");
      const body = await rect(page, "#home .gate-body");
      const privacy = await rect(page, "#privacy");
      const inset = (await px(page, "var(--space-4)")) + 1;
      assert.ok(Math.abs(art.height - body.height) <= (await px(page, "var(--space-5)")), `art ${art.height} and body ${body.height}`);
      assert.ok(privacy.y >= art.y + art.height, "privacy is below the art");
      assert.ok(privacy.y >= body.y + body.height, "privacy is below the body");
      near(privacy.x, card.x + inset, "privacy left edge");
      near(privacy.width, card.width - 2 * inset, "privacy spans the card");
    } finally {
      host.close();
    }
  });
}

test("a stacked Home shows the apps before the art, and sign-in shows the art first", async () => {
  const home = await open({ width: 393, scheme: "light", signedIn: true });
  const tile = await rect(home, "#home .tiles > li:last-child");
  assert.ok((await rect(home, "#home .gate-art")).y >= tile.y + tile.height, "art follows the last tile");
  const out = await open({ width: 393, scheme: "light", signedIn: false });
  assert.ok((await rect(out, "#signed-out .gate-art")).y < (await rect(out, "#signed-out h1")).y, "art leads sign-in");
});

test("deleting an alias warns that its mail bounces", async () => {
  const page = await open({ width: 393, scheme: "light", signedIn: true });
  await page.goto(`${server.url}/#/account`);
  await page.getByRole("button", { name: `Delete ${ALIASES[0].address}` }).click();
  assert.equal(await page.locator("#confirm-body").innerText(), `Mail sent to ${ALIASES[0].address} will bounce.`);
});

// Opens Account with the passkey API answered by `reply`, recording each call.
async function openPasskeys(reply, width = 320) {
  const page = await open({ width, scheme: "light", signedIn: true });
  const calls = [];
  await page.route("**/api/me/passkeys**", (route) => {
    const request = route.request();
    calls.push(`${request.method()} ${new URL(request.url()).pathname}`);
    return route.fulfill(reply(request.method(), calls));
  });
  await page.goto(`${server.url}/#/account`);
  await page.waitForSelector("#passkeys-title");
  return { page, calls, card: page.locator('section[aria-labelledby="passkeys-title"]') };
}

test("the passkeys card lists each passkey and wraps a long name", async () => {
  const { card } = await openPasskeys(() => ({ json: { passkeys: PASSKEYS } }));
  await card.getByText(PASSKEYS[1].name, { exact: true }).waitFor();
  assert.deepEqual(await card.locator(".row strong").allInnerTexts(), PASSKEYS.map((passkey) => passkey.name));
  assert.equal(await card.getByText(/^Added .*2026/).count(), 2);
  for (const node of await card.locator(".row, .row-main").all()) {
    assert.ok(await node.evaluate((el) => el.scrollWidth <= el.clientWidth), "passkey row wraps");
  }
  assert.equal(await card.getByRole("link", { name: "Add a passkey" }).count(), 1);
});

test("deleting a passkey confirms, calls the API and moves focus to the card heading", async () => {
  const { page, calls, card } = await openPasskeys((method, seen) => {
    if (method === "DELETE") {
      return { json: { id: PASSKEYS[1].id } };
    }
    return { json: { passkeys: seen.some((call) => call.startsWith("DELETE")) ? PASSKEYS.slice(0, 1) : PASSKEYS } };
  });
  await card.getByRole("button", { name: `Delete passkey "${PASSKEYS[1].name}"` }).click();
  assert.equal(await page.locator("#confirm-title").innerText(), "Delete this passkey?");
  assert.deepEqual(await page.locator("#confirm-body p").allInnerTexts(), [
    `"${PASSKEYS[1].name}", added ${added(PASSKEYS[1])}.`,
    "It stops signing you in here. Remove it from the password manager or device that holds it too.",
    "You can still sign in with your password.",
  ]);
  assert.ok(await page.locator("#confirm-dialog").evaluate((node) => node.scrollWidth <= node.clientWidth), "dialog wraps the name");
  await page.locator("#confirm-ok").click();
  await page.waitForFunction(() => document.activeElement.id === "passkeys-title");
  assert.deepEqual(calls, ["GET /api/me/passkeys", "DELETE /api/me/passkeys/long_two%3D", "GET /api/me/passkeys"]);
  assert.equal(await card.locator(".row").count(), 1);
});

test("passkeys that share a name are told apart by the date added", async () => {
  const twins = PASSKEYS.map((passkey) => ({ ...passkey, name: "Roaming passkey" }));
  const { page, card } = await openPasskeys(() => ({ json: { passkeys: twins } }));
  await card.getByText("Roaming passkey", { exact: true }).first().waitFor();
  const buttons = card.getByRole("button", { name: /^Delete passkey/ });
  assert.deepEqual(await buttons.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label"))), [
    `Delete passkey "Roaming passkey", added ${added(PASSKEYS[0])}`,
    `Delete passkey "Roaming passkey", added ${added(PASSKEYS[1])}`,
  ]);
  await buttons.nth(1).click();
  assert.equal(await page.locator("#confirm-body p").first().innerText(), `"Roaming passkey", added ${added(PASSKEYS[1])}.`);
});

test("without passkeys the card says the password signs you in", async () => {
  const { card } = await openPasskeys(() => ({ json: { passkeys: [] } }));
  await card.getByText("No passkeys yet. You sign in with your password.").waitFor();
  assert.equal(await card.getByRole("link", { name: "Add a passkey" }).count(), 1);
});

test("a failed passkey list offers a retry", async () => {
  const message = "A backing service failed. Try again.";
  const { calls, card } = await openPasskeys((_method, seen) =>
    seen.length === 1 ? { status: 502, json: { error: { code: "upstream_failure", message } } } : { json: { passkeys: PASSKEYS } },
  );
  await card.getByRole("alert").getByText(message).waitFor();
  await card.getByRole("button", { name: "Try again" }).click();
  await card.getByText(PASSKEYS[0].name, { exact: true }).waitFor();
  assert.equal(calls.length, 2);
});

for (const [list, heading] of [["passkeys", "passkeys-title"], ["aliases", "aliases-title"]]) {
  test(`retrying a failed ${list} list moves focus to the card heading`, async () => {
    const page = await open({ width: 393, scheme: "light", signedIn: true });
    await page.route(`**/api/me/${list}`, (route) => route.fulfill({ status: 502, json: { error: { code: "upstream_failure", message: "Failed." } } }), { times: 1 });
    await page.goto(`${server.url}/#/account`);
    const card = page.locator(`section[aria-labelledby="${heading}"]`);
    await card.getByRole("button", { name: "Try again" }).click();
    await card.locator(".row[data-id]").first().waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), heading);
  });
}

for (const [name, api, hash, retried, heading] of [
  ["mail card", "me/mail-password", "account", "section[aria-labelledby=\"mail-title\"] dt", "#mail-title"],
  ["people list", "people", "people", "#people-body .row[data-handle]", "#people h1"],
]) {
  test(`retrying a failed ${name} moves focus to its heading`, async () => {
    const page = await open({ width: 393, scheme: "light", signedIn: true });
    await page.route(`**/api/${api}`, (route) => route.fulfill({ status: 502, json: { error: { code: "upstream_failure", message: "Failed." } } }), { times: 1 });
    await page.goto(`${server.url}/#/${hash}`);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.locator(retried).first().waitFor();
    assert.equal(await page.evaluate((selector) => document.activeElement === document.querySelector(selector), heading), true);
  });
}

test("the kit file is self-contained and portable", async () => {
  const css = await (await fetch(`${server.url}/suite.css`)).text();
  assert.equal(css.split("\n")[0], "/* suite-kit 1 */");
  assert.match(css, /:root,\s*:host\s*{/);
  assert.doesNotMatch(css, /@media[^{]*[<>]/, "media queries use max-width and min-width");
  assert.doesNotMatch(css, /\bmin\(|\bmax\(|\bclamp\(/, "no math functions a LESS build would evaluate");
  assert.doesNotMatch(css, /^\s+&|[^\w-]&\s*[.:\[]/m, "no nesting");
  assert.doesNotMatch(css, /\.suite-links/, "the inline link list is gone");
});

// 480px is the narrowest width that shows the wordmark beside the switcher.
for (const width of [480, 1280]) {
  test(`a long suite name gives way to the bar's buttons at ${width}`, async () => {
    const page = await open({ width, scheme: "light", signedIn: true });
    await page.locator(".suite-name").evaluate((node) => { node.textContent = "A suite name at the forty character limit"; });
    assert.ok((await rect(page, ".suite-name")).width > 1, "wordmark shows");
    const bar = await rect(page, ".suite-bar");
    const avatar = await rect(page, ".suite-avatar");
    near(avatar.width, await px(page, "var(--target)"), "avatar width");
    near(bar.x + bar.width - avatar.x - avatar.width, await px(page, "var(--space-3)"), "avatar inset");
    assert.ok(await page.locator(".suite-switch .menu-text").evaluate((node) => node.scrollWidth <= node.clientWidth), "switcher label is whole");
    assert.ok(await page.locator(".suite-bar").evaluate((node) => node.scrollWidth <= node.clientWidth), "bar does not overflow");
  });
}

for (const width of WIDTHS) {
  for (const scheme of SCHEMES) {
    describe(`${width}px ${scheme}`, () => {
      test("the kit declares its scale", async () => {
        const page = await open({ width, scheme, signedIn: true });
        for (const name of ["--space-3", "--text-md", "--text-sm", "--radius", "--mark", "--bar", "--target", "--menu-width", "--gate-width", "--sidebar", "--control", "--text-control", "--gate-wide", "--nav-hover", "--nav-current", "--nav-current-text"]) {
          assert.notEqual(await token(page, name), "", `${name} is declared`);
        }
        assert.equal(await token(page, "--sidebar"), "16rem");
        assert.equal(await token(page, "--gate-wide"), "56rem");
        assert.equal(await token(page, "--control"), "2rem");
        assert.equal(await token(page, "--text-control"), await token(page, "--text-sm"));
      });

      test("the bar matches the kit", async () => {
        const page = await open({ width, scheme, signedIn: true });
        near((await rect(page, ".suite-bar")).height, await px(page, "calc(var(--bar) + 1px)"), "bar height includes its border");
        assert.equal(await style(page, ".suite-bar", "borderBottomWidth"), "1px");
        for (const side of ["paddingLeft", "paddingRight"]) {
          near(parseFloat(await style(page, ".suite-bar", side)), await px(page, "var(--space-3)"), `bar ${side}`);
        }
        const mark = await rect(page, ".suite-mark");
        near(mark.width, await px(page, "var(--mark)"), "mark width");
        near(mark.height, await px(page, "var(--mark)"), "mark height");
        await assertToken(page, "fontSize", ".suite-name", "var(--text-md)");
        assert.equal(await style(page, ".suite-name", "fontWeight"), "700");
        await assertToken(page, "backgroundColor", ".suite-bar", "var(--surface)");
        await assertToken(page, "backgroundColor", "body", "var(--bg)");
      });

      test("the switcher is one button that names the current app", async () => {
        const page = await open({ width, scheme, signedIn: true });
        const button = ".suite-switch";
        assert.equal((await page.locator(button).innerText()).trim(), "Home");
        await assertToken(page, "minHeight", button, "var(--target)");
        near((await rect(page, button)).height, await px(page, "var(--target)"), "switcher height");
        assert.equal(await page.locator(".suite-links").count(), 0);
        await page.locator(button).click();
        const list = "#switcher-menu";
        near((await rect(page, list)).width, await px(page, "var(--menu-width)"), "switcher panel width");
        assert.equal(await page.locator(`${list} .menu-item[aria-current="page"]`).innerText(), "Home");
        assert.equal(await page.locator(`${list} .menu-item`).count(), 6);
      });

      test("the account button is initials and its panel opens with the identity", async () => {
        const page = await open({ width, scheme, signedIn: true });
        const button = ".suite-avatar";
        assert.equal((await page.locator(button).innerText()).trim().toUpperCase(), "KA");
        assert.equal(await page.locator(button).getAttribute("aria-label"), "Account menu for kai");
        const box = await rect(page, button);
        near(box.width, await px(page, "var(--target)"), "avatar width");
        near(box.height, await px(page, "var(--target)"), "avatar height");
        assert.equal(await style(page, button, "borderTopWidth"), "1px");
        await assertToken(page, "borderTopLeftRadius", button, "var(--radius)");
        await page.locator(button).click();
        const list = "#account-menu";
        near((await rect(page, list)).width, await px(page, "var(--menu-width)"), "account panel width");
        await assertToken(page, "borderTopLeftRadius", list, "var(--radius)");
        assert.equal(await style(page, list, "boxShadow"), "none");
        const rows = page.locator(`${list} > li`);
        assert.equal(await rows.first().locator("a, button").count(), 0, "the identity row is not interactive");
        assert.match(await rows.first().innerText(), /kai/);
        assert.equal((await rows.last().innerText()).trim(), "Sign out");
        for (const item of await page.locator(`${list} .menu-item`).all()) {
          assert.ok((await item.boundingBox()).height >= (await px(page, "var(--target)")) - TOLERANCE, "item height");
          assert.equal(await item.evaluate((node) => getComputedStyle(node).minHeight), await resolved(page, "minHeight", "var(--target)"));
        }
      });

      test("the primary button follows the kit", async () => {
        const page = await open({ width, scheme, signedIn: false });
        await assertToken(page, "borderTopLeftRadius", "#sign-in", "var(--radius)");
        await assertToken(page, "fontSize", "#sign-in", "var(--text-control)");
      });

      test("the signed-out bar is the home link only", async () => {
        const page = await open({ width, scheme, signedIn: false });
        assert.equal(await page.locator(".suite-bar button:visible").count(), 0);
        near((await rect(page, ".suite-bar")).height, await px(page, "calc(var(--bar) + 1px)"), "bar height");
      });

      test("the wordmark gives way to the switcher on a phone", async () => {
        const wordmark = async (signedIn) => (await rect(await open({ width, scheme, signedIn }), ".suite-name")).width;
        const signedInWidth = await wordmark(true);
        if (width < 480) {
          assert.equal(signedInWidth, 1, "hidden beside the switcher");
        } else {
          assert.ok(signedInWidth > 1, "shown with room to spare");
        }
        assert.ok((await wordmark(false)) > 1, "shown while the bar has no switcher");
      });

      test("one footer link to the status page sits below the sign-in and Home cards", async () => {
        for (const [signedIn, card] of [[false, "#signed-out"], [true, "#home"]]) {
          const page = await open({ width, scheme, signedIn });
          assert.equal(await page.locator("a.status-link").count(), 1, `${card} has one status link`);
          const link = page.locator(".gate-footer a.status-link");
          assert.equal(await link.getAttribute("href"), STATUS_URL);
          assert.equal(await link.innerText(), "Service status");
          assert.equal(await page.locator(".gate a.status-link").count(), 0, "the link is outside the card");
          const box = await rect(page, card);
          const footer = await rect(page, ".gate-footer");
          near(footer.y - box.y - box.height, await px(page, "var(--space-3)"), "footer sits below the card");
          near(footer.x + footer.width / 2, box.x + box.width / 2, "footer is centered under the card");
          assert.ok((await link.boundingBox()).height >= (await px(page, "var(--target)")) - TOLERANCE, "link height");
          await assertToken(page, "color", ".gate-footer a.status-link", "var(--muted)");
          await assertToken(page, "fontSize", ".gate-footer a.status-link", "var(--text-sm)");
        }
      });

      test("the status footer shows on no other view", async () => {
        for (const view of ["account", "people", "nope"]) {
          const ready = view === "nope" ? "#not-found:visible" : `#${view}:visible`;
          const page = await open({ width, scheme, signedIn: true, path: `/#/${view}`, ready });
          assert.equal(await page.locator(".gate-footer:visible").count(), 0, `${view} has no footer`);
        }
      });

      test("a gate view without art stays a narrow centered card", async () => {
        const page = await open({ width, scheme, signedIn: true, path: "/#/nope", ready: "#not-found:visible" });
        const card = await rect(page, "#not-found");
        const frame = await rect(page, "main");
        near(card.width, Math.min(await px(page, "var(--gate-width)"), width - 2 * (await px(page, "var(--space-3)"))), "card width");
        near(card.y - frame.y, frame.y + frame.height - card.y - card.height, "card is centered");
      });

      test("the cards with art split from 60rem and stack below it", async () => {
        for (const [signedIn, card] of [[false, "#signed-out"], [true, "#home"]]) {
          const page = await open({ width, scheme, signedIn });
          const art = await rect(page, `${card} .gate-art`);
          const body = await rect(page, `${card} .gate-body`);
          if (width < 960) {
            if (card === "#signed-out") {
              near(body.y, art.y + art.height, `${card} body is below the art`);
            } else {
              assert.ok(art.y >= body.y + body.height, `${card} art is below the body`);
            }
            near(body.x, art.x, `${card} body and art share an edge`);
          } else {
            near((await rect(page, card)).width, await px(page, "var(--gate-wide)"), `${card} width`);
            near(body.x - art.x - art.width, await px(page, "var(--space-5)"), `${card} body is beside the art`);
            near(body.width, art.width, `${card} columns are equal`);
            near(body.y + body.height / 2, art.y + art.height / 2, `${card} columns are centered on each other`);
            await assertToken(page, "borderBottomLeftRadius", `${card} .gate-art`, "var(--radius)");
          }
        }
      });

      test("Home says who can read what, one line per app that has one", async () => {
        const page = await open({ width, scheme, signedIn: true });
        assert.equal(await page.locator("#home #privacy h2").innerText(), "Who can read what");
        const expected = APPS.filter((app) => app.privacy).map((app) => `${app.name}: ${app.privacy}`);
        assert.deepEqual(await page.locator("#privacy li").allInnerTexts(), expected);
        await assertToken(page, "color", "#privacy li", "var(--muted)");
        await assertToken(page, "fontSize", "#privacy li", "var(--text-sm)");
        for (const line of await page.locator("#privacy li").all()) {
          assert.ok(await line.evaluate((node) => node.scrollWidth <= node.clientWidth), "privacy line wraps");
        }
        assert.equal(await page.locator("#privacy :is(a, button)").count(), 0);
      });

      test("the passkey note reads as one paragraph", async () => {
        const page = await open({ width, scheme, signedIn: true, setup: (target) => target.route("**/api/me/passkeys", (route) => route.fulfill({ json: { passkeys: [] } })) });
        const note = "#home .gate-note:has([data-passkey])";
        await page.locator(note).waitFor();
        const lineHeight = parseFloat(await page.locator(note).evaluate((el) => getComputedStyle(el).lineHeight));
        const { height } = await rect(page, note);
        near(height, Math.round(height / lineHeight) * lineHeight, "the link adds no height to its line");
        const link = await rect(page, `${note} .link`);
        assert.ok(link.height >= (await px(page, "var(--target)")) - TOLERANCE, "link height");
      });

      test("a heading focused by a view change shows no ring", async () => {
        for (const signedIn of [false, true]) {
          const page = await open({ width, scheme, signedIn });
          const heading = await page.evaluate(() => ({
            tag: document.activeElement.tagName,
            inGate: Boolean(document.activeElement.closest(".gate")),
            outline: getComputedStyle(document.activeElement).outlineStyle,
          }));
          assert.deepEqual(heading, { tag: "H1", inGate: true, outline: "none" });
        }
      });

      test("the 404 page is a gate page", async () => {
        const gate = await open({ width, scheme, signedIn: false, path: "/404.html", ready: ".gate" });
        assert.equal(await gate.locator(".suite-bar button, .suite-bar nav").count(), 0);
        near((await rect(gate, ".suite-bar")).height, await px(gate, "calc(var(--bar) + 1px)"), "bar height");
      });

      test("Home is the sign-in card with the tiles in place of the button", async () => {
        const out = await open({ width, scheme, signedIn: false });
        const signIn = { card: await rect(out, ".gate:not([hidden])"), art: await rect(out, ".gate:not([hidden]) .gate-art") };
        const home = await open({ width, scheme, signedIn: true });
        const card = await rect(home, "#home");
        const art = await rect(home, "#home .gate-art");
        assert.equal(await home.locator("#home").evaluate((node) => node.classList.contains("gate")), true);
        near(card.width, signIn.card.width, "card width");
        near(card.x, signIn.card.x, "card left edge");
        near(art.width, signIn.art.width, "art width");
        near(art.height, signIn.art.height, "art height");
        const frame = await rect(out, "main");
        const footer = await rect(out, ".gate-footer");
        near(signIn.card.y - frame.y, frame.y + frame.height - footer.y - footer.height, "sign-in card and footer are centered");
        assert.equal(await home.locator("#home .gate-art").getAttribute("alt"), "");
        assert.match(await home.locator("#home h1").innerText(), /^Welcome, kai$/);
        assert.equal(await home.locator("#home-account").count(), 0, "the email line is gone");
        assert.equal(await home.locator("#home .gate-note:has([data-passkey])").count(), 1);
        const tiles = await home.locator("#home .tile").all();
        assert.equal(tiles.length, 5);
        const columns = new Set();
        for (const tile of tiles) {
          const box = await tile.boundingBox();
          columns.add(Math.round(box.x));
          assert.ok(box.x >= card.x - TOLERANCE && box.x + box.width <= card.x + card.width + TOLERANCE, "tile inside the card");
          assert.ok(await tile.evaluate((node) => node.scrollWidth <= node.clientWidth), "tile text wraps");
        }
        assert.equal(columns.size, 1, "tiles sit in one column");
      });
    });
  }
}
