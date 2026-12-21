const { expect, test } = require("@playwright/test");

test("the shared trip inbox shows a short date, fishing time, and fish totals", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/sync", route => route.fulfill({ json: { connected: true, accountOwned: true } }));
  await page.route("**/api/sync/account", route => route.fulfill({ json: {
    signedIn: true, account: { accountId: "local|recipient", username: "Recipient" },
  } }));
  await page.route("**/api/sync/account/friends", route => route.fulfill({ json: {} }));
  await page.route("**/api/sync/account/trip-shares/inbox", route => route.fulfill({ json: { shares: [{
    shareId: "test-share", username: "me", title: "Night trip", date: "2026-10-11",
    durationMinutes: 165, caught: 4, missed: 0, expiresAt: Date.now() / 1000 + 172800,
  }] } }));

  await page.goto("/settings");
  await page.locator('[data-settings-group-button="Data & backups"]').click();
  await page.locator('[data-settings-tab="sync"]').click();
  const inbox = page.locator("#accountSharedTripInbox");
  await expect(inbox.locator("small")).toBeVisible();
  await expect(inbox.locator("small")).toHaveText("From @me · Oct 11 · 2 h 45 min · 4 caught · 0 missed");
});

test("account sign-in opens an in-app username and password form", async ({ page }) => {
  const pageErrors = [];
  let submittedCredentials;
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.route("**/api/sync/account/password-signin", async (route) => {
    submittedCredentials = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "authorized",
        account: { accountId: "local|test-user", username: "TestUser", needsUsername: false },
      }),
    });
  });

  await page.goto("/settings");
  await page.locator('[data-settings-group-button="Data & backups"]').click();
  await page.locator('[data-settings-tab="sync"]').click();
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
  await expect(page.locator("#logbookAccountStatus")).toContainText("Signed in as TestUser");
  expect(submittedCredentials).toEqual({ username: "TestUser", password: "example passphrase" });
  expect(pageErrors).toEqual([]);
});

for (const provider of ["google", "apple"]) {
  test(`${provider} sign-in returns to the app without a user code`, async ({ page }) => {
    let accountStatusRequests = 0;
    const state = "s".repeat(43);
    let approved = false;
    await page.route("**/api/sync/account/oauth/poll", async (route) => {
      expect(route.request().postDataJSON()).toEqual({ state });
      accountStatusRequests += 1;
      if (provider === "google" && accountStatusRequests === 1) {
        await route.fulfill({ status: 503, json: { error: "Test service interruption" } });
        return;
      }
      const signedIn = approved;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(signedIn
          ? { signedIn: true, account: { accountId: `${provider}|provider-user`, username: "ProviderUser", needsUsername: false } }
          : { signedIn: false }),
      });
    });
    await page.route(`**/api/sync/account/oauth/start/${provider}`, async (route) => {
      expect(route.request().method()).toBe("POST");
      const url = new URL(`/mock-provider/${provider}`, route.request().url()).href;
      await route.fulfill({ json: { url, state } });
    });
    await page.context().route(`**/mock-provider/${provider}`, async (route) => {
      await route.fulfill({ status: 200, contentType: "text/html", body: "<title>Provider sign-in</title>" });
    });

    await page.goto("/settings");
    await page.locator('[data-settings-group-button="Data & backups"]').click();
    await page.locator('[data-settings-tab="sync"]').click();
    await page.locator("#logbookAccountSignInButton").click();

    const dialog = page.locator("#logbookAccountSignInDialog");
    const popupPromise = page.waitForEvent("popup");
    await dialog.locator(`[data-account-provider-signin="${provider}"]`).click();
    const popup = await popupPromise;

    await expect(popup).toHaveURL(new RegExp(`/mock-provider/${provider}$`));
    if (provider === "google") {
      await expect(dialog.locator("#logbookAccountSignInStatus")).toContainText("Still connecting");
      approved = true;
    } else {
      // The provider remains open while the main Logbook tab is reloaded.
      await page.reload();
      await page.locator('[data-settings-group-button="Data & backups"]').click();
      await page.locator('[data-settings-tab="sync"]').click();
      approved = true;
    }
    await page.bringToFront();
    await expect(dialog).not.toBeVisible({ timeout: 12000 });
    await expect(page.locator("#logbookAccountStatus")).toContainText("Signed in as ProviderUser");
    if (provider === "google") expect(popup.isClosed()).toBe(true);
    else await popup.close();
  });
}

test("connected sync card hides the service URL and clearly shows this device", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.route("**/api/sync", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        connected: true,
        deviceName: "Desktop",
        serverUrl: "https://greatlakestrolling.com",
        lastSyncAt: "2026-12-20T12:00:00Z",
        lastResult: { pushed: true, pulled: true },
      }),
    });
  });

  await page.goto("/settings");
  await page.locator('[data-settings-group-button="Data & backups"]').click();
  await page.locator('[data-settings-tab="sync"]').click();

  const connected = page.locator("#logbookSyncConnected");
  await expect(connected).toBeVisible();
  await expect(connected).toContainText("Desktop");
  await expect(connected).toContainText("Last synced");
  await expect(connected).not.toContainText("greatlakestrolling.com");
  await expect(connected.locator("#logbookSyncNowButton")).toBeVisible();
  await expect(connected.locator("#logbookSyncDisconnectButton")).toBeVisible();
  expect(pageErrors).toEqual([]);
});
