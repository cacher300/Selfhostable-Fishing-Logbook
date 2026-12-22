const { expect, test } = require("@playwright/test");
const { readFile } = require("node:fs/promises");
const { openSettingsTab } = require("./helpers");

test("settings exports a valid .logbook archive", async ({ page }) => {
  await page.goto("/settings");
  await openSettingsTab(page, page.getByRole("tab", { name: "Database Archive" }));

  const exportButton = page.getByRole("button", { name: "Export .logbook" });
  await expect(exportButton).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await exportButton.click();

  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("fishing-logbook-archive.logbook");
  await expect(page.locator("#databaseBackupStatus")).toHaveText("Archive download started.");

  const archive = await readFile(await download.path());
  expect(archive.subarray(0, 4).toString("hex")).toBe("504b0304");
});
