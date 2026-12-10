import { expect, test } from "@playwright/test";
import { expectNoSideScroll, open } from "./helpers";

test("signed-out visitors are sent to the login page", async ({ page }) => {
  await open(page, "/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page).toHaveTitle(/Khasim's Dhamaka Studio/);
  await expect(page.getByText("Khasim's Dhamaka Studio").first()).toBeVisible();
  await expect(page.getByText("Private studio. Sign in with the email the owner added.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expectNoSideScroll(page);
});

test("link option swaps the form", async ({ page }) => {
  await open(page, "/login");
  await page.getByRole("button", { name: "Email me a sign-in link instead" }).click();
  await expect(page.getByRole("button", { name: "Email me a sign-in link" })).toBeVisible();
  await expect(page.getByLabel("Password")).toHaveCount(0);
});

test("setup page never shows a form when it is not available", async ({ page }) => {
  await open(page, "/setup");
  await expect(page.getByRole("button", { name: "Create owner login" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Go to sign in" })).toBeVisible();
  await expectNoSideScroll(page);
});

// Needs a local Supabase stack with a member login: set E2E_EMAIL and E2E_PASSWORD.
test("member signs in and reaches Home", async ({ page }) => {
  test.skip(!process.env.E2E_EMAIL || !process.env.E2E_PASSWORD, "No local Supabase user configured");
  await open(page, "/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL!);
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
});

test("a stranger gets the same message as a wrong password", async ({ page }) => {
  test.skip(!process.env.E2E_EMAIL, "No local Supabase configured");
  await open(page, "/login");
  await page.getByLabel("Email").fill("stranger@example.com");
  await page.getByLabel("Password").fill("whatever-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Email or password is not right.");
});
