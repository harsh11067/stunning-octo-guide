import { AxeBuilder } from "@axe-core/playwright";
import { type Page, expect, test } from "@playwright/test";

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });

const PAGES = [
  ["Radar", "See what an address gives away"],
  ["Canary", "Two alarms nobody holds the key to"],
  ["Rescue", "They have your key. Not your money."],
  ["Lifeboat", "A way out for the account you have"],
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
  for (const width of [1010, 1100, 1280, 1920]) {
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
