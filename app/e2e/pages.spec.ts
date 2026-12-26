import { AxeBuilder } from "@axe-core/playwright";
import { type Page, expect, test } from "@playwright/test";

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });

const PAGES = [
  ["Radar", "See what an address gives away"],
  ["Canary", "Two alarms nobody holds the key to"],
  ["Rescue", "They have your key. Not your money."],
  ["Lifeboat", "A way out for the account you have"],
  ["Lab", "Real thefts, run again"],
  ["Shield", "What may your signature mean?"],
  ["Releases", "New code has to ask you"],
  ["Recovery", "Lose the key, keep the account"],
  ["Network", "What is happening right now"],
  ["Learn", "Why any of this"],
  ["Build", "Build on it"],
  ["Proof", "Check it yourself"],
] as const;

test("every page opens from the menu, names itself and passes the accessibility rules", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  for (const [name, title] of PAGES) {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeFocused();
    await expect(page).toHaveTitle(`${name} · QuantaSwitch`);
    await expect(page.getByRole("link", { name, exact: true }).first()).toHaveAttribute("aria-current", "page");
    // The canvas behind the page has no colours that axe could compare with.
    const { violations } = await new AxeBuilder({ page }).include(".console").include(".top").analyze();
    expect(violations.map((v) => `${name}: ${v.id} ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  }
  await page.goto("/#/nowhere");
  await expect(page.getByRole("heading", { level: 1, name: "No star here" })).toBeVisible();
  await page.getByRole("link", { name: "Go to the front page" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Commit today." })).toBeVisible();
  expect(errors).toEqual([]);
});

test("on a phone the menu opens, closes and leads to a page that fits", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav).toBeHidden();
  await button(page, "Menu").click();
  await expect(nav).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(nav).toBeHidden();
  for (const [name, title] of PAGES) {
    await button(page, "Menu").click();
    await nav.getByRole("link", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(nav).toBeHidden();
    const over = await page.locator(".console").evaluate((e) => e.scrollWidth - e.clientWidth);
    expect(over, `${name} is wider than the screen`).toBeLessThanOrEqual(0);
  }
});

test("the menu fits next to the name at every width that shows it", async ({ page }) => {
  for (const width of [1200, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/#/proof");
    const nav = await page.getByRole("navigation", { name: "Main" }).boundingBox();
    const brand = await page.locator(".brand").boundingBox();
    if (!nav || !brand) throw new Error(`no menu at ${width}`);
    expect(nav.x, `at ${width}`).toBeGreaterThan(brand.x + brand.width);
    expect(nav.height, `at ${width}`).toBeLessThan(60);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
});

test("the lab shows both recorded sides of every theft, and links to each transaction", async ({ page }) => {
  await page.goto("/#/lab");
  const cases = page.getByRole("navigation", { name: "Replays" }).getByRole("link");
  await expect(cases).toHaveCount(12);
  for (const [name, lost, kept] of [["Coincheck", "1,000", "0"], ["Binance", "100", "40"], ["Bybit", "900", "0"]] as const) {
    await cases.filter({ hasText: name }).click();
    await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
    await expect(page.getByTestId("side-baseline")).toContainText(`${lost} of 1,000 XLM stolen`);
    await expect(page.getByTestId("side-shielded")).toContainText(`${kept} of 1,000 XLM stolen`);
    await expect(page.getByTestId("side-shielded")).toContainText("Refused.");
    await expect(page.getByTestId("replay").getByRole("link", { name: "See transaction" }).first()).toHaveAttribute("href", /stellar\.expert\/explorer\/testnet\/tx\/[0-9a-f]{64}$/);
  }
  // Bybit needs the separate verifier, so the button leads there.
  await page.getByRole("link", { name: "Try this one by hand" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("What may your signature mean?");
  await page.getByRole("link", { name: "See the replay of Coincheck" }).click();
  await expect(page).toHaveURL(/#\/lab\/coincheck$/);
});

test("the shield page explains lookalike addresses and refuses a key that isn't one", async ({ page }) => {
  await page.goto("/#/shield");
  const twins = page.locator(".twins li");
  await expect(twins).toHaveCount(2);
  expect(await twins.nth(0).innerText()).toBe(await twins.nth(1).innerText());
  await button(page, "Show all of it").click();
  expect(await twins.nth(0).innerText()).not.toBe(await twins.nth(1).innerText());
  await page.getByLabel("What keygen has printed").fill("not a key");
  await button(page, "Build the account").click();
  await expect(page.getByText("That isn't what keygen prints.")).toBeVisible();
});
