/** Passkeys on Chrome's virtual authenticators, which can be told to stay silent or to lack PRF. Needs no network. */
import { type Page, expect, test } from "@playwright/test";
import { button, withPassword } from "./steps.ts";

async function genesis(page: Page, authenticator: object) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true, ...authenticator },
  });
  await page.goto("/#/account");
  await button(page, "Skip, I only want a new account").click();
}
const choose = (page: Page, name: RegExp) => page.getByRole("radio", { name }).check();
const sheetShown = (page: Page) => expect(page.getByRole("heading", { name: "Print your recovery sheet" })).toBeVisible();

test("a passkey that never answers can be stopped, and says what happened", async ({ page }) => {
  await genesis(page, { automaticPresenceSimulation: false });
  await choose(page, /This device/);
  await button(page, "Create with this device").click();
  await expect(page.getByText("Step 1 of 2, create the passkey.")).toBeVisible();
  await button(page, "Stop waiting").click();
  await expect(page.getByText("You stopped waiting for the passkey. Nothing was saved.")).toBeVisible();
  await page.getByText("What was checked").click();
  await expect(page.getByText("Browser supports PRF: yes")).toBeVisible();
  await expect(page.getByText(/^Create: no answer after/)).toBeVisible();
  // It never turns into a password by itself.
  await expect(page.getByRole("radio", { name: /This device/ })).toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem("quantaswitch.vault"))).toBeNull();
});

test("choosing a password while the passkey hangs works at once", async ({ page }) => {
  await genesis(page, { automaticPresenceSimulation: false });
  await choose(page, /This device/);
  await button(page, "Create with this device").click();
  await expect(page.getByText("Step 1 of 2, create the passkey.")).toBeVisible();
  await withPassword(page)();
  await sheetShown(page);
  await expect(page.getByText("What was checked")).toHaveCount(0);
});

test("a passkey without PRF is refused by name", async ({ page }) => {
  await genesis(page, { hasPrf: false });
  await choose(page, /This device/);
  await button(page, "Create with this device").click();
  await expect(page.getByText("can't derive keys from it (no PRF support)")).toBeVisible();
  await page.getByText("What was checked").click();
  await expect(page.getByText(/^Passkey reports PRF: no/)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("quantaswitch.vault"))).toBeNull();
});

test("a passkey on a phone makes the keys and opens them again", async ({ page }) => {
  await genesis(page, { transport: "cable" });
  await choose(page, /Your phone/);
  await button(page, "Create with my phone").click();
  await sheetShown(page);
  await page.reload();
  await button(page, "Unlock with your phone").click();
  await sheetShown(page);
});
