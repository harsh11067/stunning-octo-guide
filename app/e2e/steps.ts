import { type Page, expect } from "@playwright/test";

export const PASSWORD = "correct horse battery";
export const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

export async function sheet(page: Page, action: string): Promise<string> {
  const words = await page.getByTestId("words").locator("li").allTextContents();
  expect(words).toHaveLength(24);
  await button(page, "I wrote them down").click();
  for (const field of await page.getByLabel(/^Word \d+$/).all()) {
    const n = Number((await page.locator(`label[for="${await field.getAttribute("id")}"]`).textContent())!.slice(5));
    await field.fill(words[n - 1]!);
  }
  await button(page, action).click();
  return words.join(" ");
}
export const withPassword = (page: Page) => async () => {
  await page.getByRole("radio", { name: /A password/ }).check();
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("The same password again").fill(PASSWORD);
  await button(page, "Create my keys").click();
};
