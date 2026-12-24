import { expect, test } from "@playwright/test";

test("the 3D scene starts, and the browser has nothing to complain about", async ({ page }) => {
  const bad: string[] = [];
  page.on("pageerror", (e) => bad.push(e.message));
  page.on("console", (m) => m.type() === "error" && bad.push(m.text()));
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Commit today.");
  await expect(page.getByText("Lighting the observatory")).toHaveCount(0);
  await expect(page.locator(".root.flat")).toHaveCount(0);
  expect(bad).toEqual([]);
});
