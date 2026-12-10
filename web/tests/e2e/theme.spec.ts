import { expect, test } from "@playwright/test";
import { open, reload } from "./helpers";

test("opens dark, switches to light, and remembers it after reload", async ({ page }) => {
  await open(page, "/login");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByTestId("theme-toggle").click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await reload(page);
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.getByTestId("theme-toggle").click();
  await expect(page.locator("html")).toHaveClass(/dark/);
});
