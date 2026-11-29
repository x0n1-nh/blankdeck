const { test, expect } = require("./launcher_fixture.cjs");

const LONGEST_DATE_DAY = "2026-09-30T10:20:00Z";
const STATUS_PARTS = ["#date", "#time"];

for (const [theme, language] of [
  ["classic", "en"],
  ["glass", "ar"],
]) {
  test(`${theme} ${language} header keeps the long date and the time clear of navigation`, async ({ page }) => {
    await page.route("https://**/*", (route) => route.fulfill({ body: "{}" }));
    await page.route("http://127.0.0.1:47790/**", (route) => route.fulfill({ body: "{}" }));
    await page.clock.setFixedTime(new Date(LONGEST_DATE_DAY));
    await page.addInitScript((settings) => localStorage.setItem("aerotizen.settings.v1", JSON.stringify(settings)), {
      home: ["demo0"],
      background: "black",
      clockLayout: "classic",
      dateFormat: "long",
      theme,
      language,
    });
    await page.goto("/");
    await page.waitForFunction(() => AeroTizen.apps.getSnapshot().ready);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    await expect(page.locator("#date")).toBeVisible();
    await expect(page.locator("#time")).toBeVisible();
    const nearestGap = await page.evaluate((parts) => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      const tabs = box("[data-header-tabs]");
      return Math.min(...parts.map((part) => Math.max(tabs.left - box(part).right, box(part).left - tabs.right)));
    }, STATUS_PARTS);
    expect(nearestGap).toBeGreaterThan(0);
    await expect(page.locator("[data-header-tabs]")).toBeInViewport();
  });
}
