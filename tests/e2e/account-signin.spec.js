const { expect, test } = require("@playwright/test");
const { freshLogbook, resetLogbook } = require("./helpers");

async function mockTripTransfers(page, { stale = false } = {}) {
  let deviceReads = 0;
  await page.route("**/api/trip-transfers/inventory*", route => route.fulfill({ json: { ok: true } }));
  await page.route("**/api/trip-transfers/devices*", route => {
    deviceReads += 1;
    const updatedAt = stale && deviceReads === 1 ? "2020-01-01T00:00:00Z" : new Date().toISOString();
    return route.fulfill({ json: { deviceId: "desktop", devices: [
      { id: "desktop", name: "Desktop", platform: "desktop", inventoryUpdatedAt: new Date().toISOString(), inventory: [] },
      { id: "phone", name: "Dock phone", platform: "mobile", inventoryUpdatedAt: updatedAt, inventory: [] },
    ] } });
  });
  await page.route("**/api/trip-transfers/local", route => route.fulfill({ json: { trips: [
    { localId: "local-trip", id: "origin-trip", version: "sha256:local", title: "Night trip", date: "2026-10-11" },
  ] } }));
  await page.route("**/api/trip-transfers/inbox", route => route.fulfill({ json: { transfers: [] } }));
  await page.route("**/api/trip-transfers/sent", route => route.fulfill({ json: { transfers: [] } }));
  return () => deviceReads;
}

async function openAccountTab(page) {
  await page.goto("/settings");
  await page.locator('[data-settings-group-button="Data & backups"]').click();
  await page.locator('[data-settings-tab="account"]').click();
}

test("the shared trip inbox shows a short date, fishing time, and fish totals", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/account", route => route.fulfill({ json: {
    signedIn: true, account: { accountId: "local|recipient", username: "Recipient" },
  } }));
  await page.route("**/api/account/friends", route => route.fulfill({ json: {} }));
  await page.route("**/api/account/trip-shares/inbox", route => route.fulfill({ json: { shares: [{
    shareId: "test-share", username: "me", title: "Night trip", date: "2026-10-11",
    durationMinutes: 165, caught: 4, missed: 0, expiresAt: Date.now() / 1000 + 172800,
  }] } }));
  await mockTripTransfers(page);

  await openAccountTab(page);
  const inbox = page.locator("#accountSharedTripInbox");
  await expect(inbox.locator("small")).toBeVisible();
  await expect(inbox.locator("small")).toHaveText("From @me · Oct 11 · 2 h 45 min · 4 caught · 0 missed");
});

test("account sign-in opens an in-app username and password form", async ({ page }) => {
  const pageErrors = [];
  let submittedCredentials;
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.route("**/api/account", route => route.fulfill({ json: { signedIn: false } }));
  await page.route("**/api/account/password-signin", async route => {
    submittedCredentials = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      status: "authorized", account: { accountId: "local|test-user", username: "TestUser" },
    }) });
  });
  await page.route("**/api/account/friends", route => route.fulfill({ json: {} }));
  await page.route("**/api/account/trip-shares/inbox", route => route.fulfill({ json: { shares: [] } }));
  await mockTripTransfers(page);

  await openAccountTab(page);
  await page.locator("#logbookAccountSignInButton").click();
  const dialog = page.locator("#logbookAccountSignInDialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Username or email")).toBeVisible();
  await expect(dialog.getByLabel("Password")).toBeVisible();
  await expect(dialog.locator("#logbookAccountGoogleSignInButton")).toBeVisible();
  await expect(dialog.locator("#logbookAccountAppleSignInButton")).toBeVisible();
  await expect(page).toHaveURL(/\/settings$/);
  await dialog.getByLabel("Username or email").fill("TestUser");
  await dialog.getByLabel("Password").fill("example passphrase");
  await dialog.locator("#logbookAccountSignInSubmit").click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator("#accountProfileHeading")).toHaveText("TestUser");
  await expect(page.locator("#tripTransferPanel")).toBeVisible();
  expect(submittedCredentials).toEqual({ username: "TestUser", password: "example passphrase" });
  expect(pageErrors).toEqual([]);
});

for (const provider of ["google", "apple"]) {
  test(`${provider} sign-in returns to the app without a user code`, async ({ page }) => {
    let pollCount = 0;
    const state = "s".repeat(43);
    let approved = false;
    await page.route("**/api/account", route => route.fulfill({ json: { signedIn: false } }));
    await page.route("**/api/account/friends", route => route.fulfill({ json: {} }));
    await page.route("**/api/account/trip-shares/inbox", route => route.fulfill({ json: { shares: [] } }));
    await mockTripTransfers(page);
    await page.route("**/api/account/oauth/poll", async route => {
      expect(route.request().postDataJSON()).toEqual({ state });
      pollCount += 1;
      if (provider === "google" && pollCount === 1) {
        await route.fulfill({ status: 503, json: { error: "Test service interruption" } });
        return;
      }
      await route.fulfill({ json: approved
        ? { signedIn: true, account: { accountId: `${provider}|provider-user`, username: "ProviderUser" } }
        : { signedIn: false, status: "pending" } });
    });
    await page.route(`**/api/account/oauth/start/${provider}`, async route => {
      expect(route.request().method()).toBe("POST");
      const url = new URL(`/mock-provider/${provider}`, route.request().url()).href;
      await route.fulfill({ json: { url, state } });
    });
    await page.context().route(`**/mock-provider/${provider}`, route => route.fulfill({ status: 200, contentType: "text/html", body: "<title>Provider sign-in</title><script>setTimeout(() => window.close(), 100)</script>" }));

    await openAccountTab(page);
    await page.locator("#logbookAccountSignInButton").click();
    const dialog = page.locator("#logbookAccountSignInDialog");
    const popupPromise = page.waitForEvent("popup");
    await dialog.locator(`[data-account-provider-signin="${provider}"]`).click();
    const popup = await popupPromise;
    await expect(popup).toHaveURL(new RegExp(`/mock-provider/${provider}$`));
    if (provider === "google") {
      await expect(dialog.locator("#logbookAccountSignInStatus")).toContainText("Test service interruption");
      approved = true;
    } else {
      await page.reload();
      await page.locator('[data-settings-group-button="Data & backups"]').click();
      await page.locator('[data-settings-tab="account"]').click();
      approved = true;
    }
    await page.bringToFront();
    await expect(dialog).not.toBeVisible({ timeout: 12000 });
    await expect(page.locator("#accountProfileHeading")).toHaveText("ProviderUser");
    if (provider === "google") expect(popup.isClosed()).toBe(true);
    else await popup.close();
  });
}

test("trip transfer marks stale inventories unknown and sends only missing trips", async ({ page }) => {
  let stale = true;
  let deviceReads = 0;
  let sentBody;
  await page.route("**/api/account", route => route.fulfill({ json: {
    signedIn: true, account: { accountId: "local|recipient", username: "Recipient" },
  } }));
  await page.route("**/api/account/friends", route => route.fulfill({ json: {} }));
  await page.route("**/api/account/trip-shares/inbox", route => route.fulfill({ json: { shares: [] } }));
  await page.route("**/api/trip-transfers/inventory*", route => route.fulfill({ json: { ok: true } }));
  await page.route("**/api/trip-transfers/devices*", route => {
    deviceReads += 1;
    const updatedAt = stale ? "2020-01-01T00:00:00Z" : new Date().toISOString();
    return route.fulfill({ json: { deviceId: "desktop", devices: [
      { id: "desktop", name: "Desktop", platform: "desktop", inventoryUpdatedAt: new Date().toISOString(), inventory: [] },
      { id: "phone", name: "Dock phone", platform: "mobile", inventoryUpdatedAt: updatedAt, inventory: [] },
    ] } });
  });
  await page.route("**/api/trip-transfers/local", route => route.fulfill({ json: { trips: [
    { localId: "local-trip", id: "origin-trip", version: "sha256:local", title: "Night trip", date: "2026-10-11" },
  ] } }));
  await page.route("**/api/trip-transfers/inbox", route => route.fulfill({ json: { transfers: [] } }));
  await page.route("**/api/trip-transfers/sent", route => route.fulfill({ json: { transfers: [] } }));
  await page.route("**/api/trip-transfers/send", async route => {
    sentBody = route.request().postDataJSON();
    await route.fulfill({ json: { id: "transfer-1", tripId: "origin-trip", deliveries: [{ deviceId: "phone", status: "pending" }] } });
  });
  await openAccountTab(page);
  const row = page.locator(".trip-transfer-table tbody tr");
  await expect(row.locator(".trip-transfer-status--unknown")).toContainText("Unknown");
  await page.locator("#tripTransferDevices input[data-transfer-device='phone']").check();
  stale = false;
  await page.locator("#tripTransferRefresh").click();
  await expect(page.locator("#tripTransferRefresh")).toBeEnabled();
  await expect(page.locator("#tripTransferRefresh")).not.toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#tripTransferStatus")).toHaveText("Device inventories and receipts refreshed.");
  await expect(row.locator(".trip-transfer-status--missing")).toContainText("Missing");
  await page.locator("#tripTransferSendAllMissing").click();
  await expect.poll(() => sentBody).toEqual({ tripId: "local-trip", recipientIds: ["phone"] });
  expect(deviceReads).toBeGreaterThanOrEqual(2);
});

test("trip transfer refresh imports one pending delivery and completes with a result", async ({ page }) => {
  let inventoryWrites = 0;
  let inboxReads = 0;
  await page.route("**/api/account", route => route.fulfill({ json: {
    signedIn: true, account: { accountId: "local|recipient", username: "Recipient" },
  } }));
  await page.route("**/api/account/friends", route => route.fulfill({ json: {} }));
  await page.route("**/api/account/trip-shares/inbox", route => route.fulfill({ json: { shares: [] } }));
  await page.route("**/api/trip-transfers/inventory*", route => {
    inventoryWrites += route.request().method() === "PUT" ? 1 : 0;
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/trip-transfers/devices*", route => route.fulfill({ json: { deviceId: "desktop", devices: [
    { id: "desktop", name: "Desktop", platform: "desktop", inventoryUpdatedAt: new Date().toISOString(), inventory: [] },
    { id: "phone", name: "Dock phone", platform: "mobile", inventoryUpdatedAt: new Date().toISOString(), inventory: [] },
  ] } }));
  await page.route("**/api/trip-transfers/local", route => route.fulfill({ json: { trips: [] } }));
  await page.route("**/api/trip-transfers/inbox", route => {
    inboxReads += 1;
    return route.fulfill({ json: { transfers: inboxReads === 1 ? [{
      id: "incoming-trip", title: "Morning trip", date: "2026-10-10",
      deliveries: [{ deviceId: "desktop", status: "pending" }],
    }] : [] } });
  });
  await page.route("**/api/shared-trip-archive/import", async route => {
    expect(route.request().method()).toBe("POST");
    await route.fulfill({ json: { imported: true } });
  });

  await openAccountTab(page);
  await expect(page.locator("#tripTransferStatus")).toHaveText("Added 1 incoming trip automatically.");
  await expect(page.locator("#tripTransferRefresh")).toBeEnabled();
  await expect(page.locator("#tripTransferRefresh")).not.toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#tripTransferInbox")).toContainText("No pending trips.");
  expect(inventoryWrites).toBe(2);
  expect(inboxReads).toBe(2);
});

test("trip transfers do not compare versions before sending a selected trip", async ({ page }) => {
  let sendBody;
  await page.route("**/api/account", route => route.fulfill({ json: {
    signedIn: true, account: { accountId: "local|recipient", username: "Recipient" },
  } }));
  await page.route("**/api/account/friends", route => route.fulfill({ json: {} }));
  await page.route("**/api/account/trip-shares/inbox", route => route.fulfill({ json: { shares: [] } }));
  await page.route("**/api/trip-transfers/inventory*", route => route.fulfill({ json: { ok: true } }));
  await page.route("**/api/trip-transfers/devices*", route => route.fulfill({ json: { deviceId: "desktop", devices: [
    { id: "desktop", name: "Desktop", platform: "desktop", inventoryUpdatedAt: new Date().toISOString(), inventory: [] },
    { id: "phone", name: "Dock phone", platform: "mobile", inventoryUpdatedAt: new Date().toISOString(), inventory: [
      { id: "origin-trip", version: "sha256:phone-copy" },
    ] },
  ] } }));
  await page.route("**/api/trip-transfers/local", route => route.fulfill({ json: { trips: [{
    localId: "local-trip", id: "origin-trip", version: "sha256:desktop-copy", title: "Evening trip", date: "2026-10-11",
  }] } }));
  await page.route("**/api/trip-transfers/inbox", route => route.fulfill({ json: { transfers: [] } }));
  await page.route("**/api/trip-transfers/send", async route => {
    sendBody = route.request().postDataJSON();
    await route.fulfill({ json: { id: "sent-transfer" } });
  });

  await openAccountTab(page);
  await expect(page.locator(".trip-transfer-status--present")).toContainText("On device");
  await expect(page.locator(".trip-transfer-field-diff")).toHaveCount(0);
  await page.locator('[data-transfer-device="phone"]').check();
  await page.locator('[data-transfer-trip="local-trip"]').check();
  await expect(page.locator("#tripTransferSendSelected")).toBeEnabled();
  await page.locator("#tripTransferSendSelected").click();
  await expect.poll(() => sendBody).toEqual({ tripId: "local-trip", recipientIds: ["phone"] });
});

test("a trip transfer row opens its trip without toggling the selection checkbox", async ({ page }) => {
  const document = await freshLogbook(page, { trips: [{
    id: "local-trip",
    title: "Night trip",
    date: "2026-10-11",
    location: "Lake Erie",
    targetSpecies: "Walleye",
    method: "Casting",
    gearUsed: [],
    catches: [],
    lostFish: [],
    notePhotos: [],
  }] });
  await resetLogbook(page, document);
  await page.route("**/api/account", route => route.fulfill({ json: {
    signedIn: true, account: { accountId: "local|recipient", username: "Recipient" },
  } }));
  await page.route("**/api/account/friends", route => route.fulfill({ json: {} }));
  await page.route("**/api/account/trip-shares/inbox", route => route.fulfill({ json: { shares: [] } }));
  await mockTripTransfers(page);

  try {
    await openAccountTab(page);
    const row = page.locator(".trip-transfer-table tbody tr");
    const summary = page.locator("#tripSummaryDialog");
    await expect(row).toContainText("Night trip");
    await row.locator("[data-transfer-trip]").check();
    await expect(summary).toBeHidden();

    await row.locator(".trip-transfer-date").click();
    await expect(summary).toBeVisible();
    await expect(summary).toContainText("Night Trip");
    await expect(row.locator("[data-transfer-trip]")).toBeChecked();
    await summary.locator("[data-close-dialog]").first().click();

    const titleButton = row.locator("[data-open-transfer-trip]");
    await titleButton.focus();
    await page.keyboard.press("Enter");
    await expect(summary).toBeVisible();
    await expect(summary).toContainText("Night Trip");
  } finally {
    await resetLogbook(page, await freshLogbook(page));
  }
});
