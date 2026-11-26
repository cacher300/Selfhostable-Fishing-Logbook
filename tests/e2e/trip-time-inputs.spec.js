const { expect, test } = require("@playwright/test");

test("keeps trip start and end times on the full minute range", async ({ page }) => {
  await page.goto("/trips");
  await page.getByRole("button", { name: "New Trip", exact: true }).click();

  for (const selector of ["#launchTime", "#linesPulledTime"]) {
    const input = page.locator(selector);
    await expect(input).toHaveAttribute("min", "00:00");
    await expect(input).toHaveAttribute("max", "23:59");
    await expect(input).toHaveAttribute("step", "60");
    const trigger = input.locator("xpath=..").locator("[data-time-picker-trigger]");
    await expect(trigger).toBeVisible();
    await trigger.click();
    const picker = page.locator(".time-picker-popover");
    await expect(picker).toBeVisible();
    expect(await picker.evaluate(element => getComputedStyle(element).position)).toBe("fixed");
    expect(await picker.evaluate(element => Boolean(element.closest("#tripDialog")))).toBe(true);
    await picker.locator('[data-time-hour="23"]').click();
    await picker.locator('[data-time-minute="59"]').click();
    await picker.getByRole("button", { name: "Done" }).click();
    await expect(input).toHaveValue("23:59");
  }
});

test("uses app theme colors for the time picker in light and dark modes", async ({ page }) => {
  await page.goto("/trips");
  await page.getByRole("button", { name: "New Trip", exact: true }).click();
  await page.locator("#launchTime").locator("xpath=..").locator("[data-time-picker-trigger]").click();
  const picker = page.locator(".time-picker-popover");
  await expect(picker).toBeVisible();
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" });

  for (const theme of ["light", "dark"]) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    const colors = await picker.evaluate(element => {
      const root = getComputedStyle(document.documentElement);
      const popup = getComputedStyle(element);
      const selected = getComputedStyle(element.querySelector('.time-picker-option[aria-pressed="true"]'));
      const done = getComputedStyle(element.querySelector("[data-time-done]"));
      const secondary = getComputedStyle(element.querySelector("[data-time-now]"));
      const reference = document.createElement("button");
      reference.className = "button primary";
      element.append(reference);
      const primary = getComputedStyle(reference);
      const result = {
        panel: popup.backgroundColor,
        panelToken: root.getPropertyValue("--panel").trim(),
        selected: selected.backgroundColor,
        selectedText: selected.color,
        active: root.getPropertyValue("--active-bg").trim(),
        activeText: root.getPropertyValue("--active-text").trim(),
        done: done.backgroundColor,
        doneText: done.color,
        primary: primary.backgroundColor,
        primaryText: primary.color,
        secondary: secondary.backgroundColor,
        panelSoft: root.getPropertyValue("--panel-soft").trim()
      };
      reference.remove();
      return result;
    });
    const toRgb = value => page.evaluate(color => {
      const probe = document.createElement("span");
      probe.style.color = color;
      document.body.append(probe);
      const resolved = getComputedStyle(probe).color;
      probe.remove();
      return resolved;
    }, value);
    expect(colors.panel, theme).toBe(await toRgb(colors.panelToken));
    expect(colors.selected, theme).toBe(await toRgb(colors.active));
    expect(colors.selectedText, theme).toBe(await toRgb(colors.activeText));
    expect(colors.done, theme).toBe(colors.primary);
    expect(colors.doneText, theme).toBe(colors.primaryText);
    expect(colors.secondary, theme).toBe(await toRgb(colors.panelSoft));
  }
});
