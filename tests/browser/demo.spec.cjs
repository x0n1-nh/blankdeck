const { test, expect } = require("@playwright/test");
const { openCategory } = require("./drawer_helpers.cjs");
const DEMO_URL = "http://127.0.0.1:8174/demo/";
const HOME_APP_COUNT = 6;
// Disconnected HDMI ports are hidden by default, so two of the demo's four inputs show.
const INPUT_CARD_COUNT = 2;
test("static demo loads its own sample data and assets from a project subpath", async ({ page }) => {
  const launcher = page.frameLocator("iframe");
  const errors = [];
  const bridgeRequests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("response", (response) => {
    if (response.url().startsWith(DEMO_URL) && !response.ok()) errors.push(response.url());
  });
  page.on("request", (request) => {
    if (new URL(request.url()).port === "47790") bridgeRequests.push(request.url());
  });
  await page.goto(DEMO_URL);
  await expect(page).toHaveTitle("BlankDeck");
  await expect(launcher.locator("#grid > [data-id]")).toHaveCount(HOME_APP_COUNT);
  // Continue Watching is removed.
  await expect(launcher.locator("#continue-items > [data-key]")).toHaveCount(0);
  await expect(launcher.locator("#inputs [data-input-card]")).toHaveCount(INPUT_CARD_COUNT);
  await expect(launcher.locator("vite-error-overlay")).toHaveCount(0);
  await expect(launcher.locator('script[src="js/launcher-ui.js"]')).toHaveCount(1);
  await expect(launcher.locator('script[src*="/src/"]')).toHaveCount(0);
  const styles = await page.request.get(DEMO_URL + "js/launcher-ui.css");
  await expect(styles).toBeOK();
  const css = await styles.text();
  expect(css).toMatch(/margin-inline-start:\s*var\(--home-side-padding\)/);
  expect(css).not.toContain("-webkit-margin-start");
  expect(css).not.toContain("-webkit-margin-end");
  await expect(launcher.locator("#grid > [data-id]").first()).toHaveAttribute("data-focused", "true");
  await page.keyboard.press("ArrowRight");
  await expect(launcher.locator("#grid > [data-id]").nth(1)).toHaveAttribute("data-focused", "true");
  await page.keyboard.press("Enter");
  await expect(launcher.locator("#toast-root")).toContainText("Would open Netflix");
  await launcher.locator("#samsung-home-shortcut").click();
  await expect(launcher.locator("#toast")).toHaveText("Would open Samsung Home");
  await launcher.locator("#gear").click();
  await expect(launcher.locator("#editor")).toBeVisible();
  await expect(launcher.locator("#toast")).toBeHidden();
  await launcher.locator("#escape").click();
  await expect(launcher.locator("#toast")).toHaveText("Would open Samsung Home");
  // The HDMI row on Home is off by default.
  await launcher.locator("body").evaluate(() => window.AeroTizen.settings.update({ showInputsRow: true }));
  await openCategory(launcher, "sources");
  await launcher.getByRole("button", { name: "Find input" }).click();
  await expect(launcher.locator("#toast")).toHaveText("HDMI 5 added to Home.");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(launcher.locator("#editor")).toBeHidden();
  const learnedInput = launcher.getByRole("button", { name: "HDMI 5", exact: true });
  await expect(learnedInput).toBeVisible();
  await learnedInput.click();
  await expect(launcher.locator("#toast")).toHaveText("Would switch to HDMI 5");
  expect(bridgeRequests).toEqual([]);
  expect(errors).toEqual([]);
});
