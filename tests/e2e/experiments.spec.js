const { expect, test } = require("@playwright/test");
const { freshLogbook, readLogbook, resetLogbook, seededLocation, stubExternalApis } = require("./helpers");

test("compares experimental deployments and links back to the source trip", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const location = seededLocation();
  await resetLogbook(page, await freshLogbook(page, {
    experiments: [],
    locations: [location],
    trips: [{
      id: "experiment-trip", title: "Blade test trip", date: "2026-10-20", method: "Trolling",
      targetSpecies: "Walleye", location: location.name, locationId: location.id, launch: location.launches[0].name,
      launchId: location.launches[0].id, launchTime: "08:00", linesPulledTime: "10:00",
      gearUsed: [{ id: "test-rod", startTime: "08:00", endTime: "10:00", presentation: "downrigger" }],
      catches: [{ id: "landed", species: "Walleye", quantity: 2, setupLineId: "test-rod", time: "09:00" }],
      lostFish: [{ id: "missed", possibleSpecies: "Walleye", setupLineId: "test-rod", time: "09:15" }]
    }]
  }));
  await stubExternalApis(page);
  await page.goto("/experiments");
  await expect(page.getByRole("heading", { name: "A better setup starts with a simple test." })).toBeVisible();
  const guide = page.locator(".experiment-guide");
  await guide.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(guide.getByText("Fish them side by side", { exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(guide.getByText("Fish them side by side", { exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Create your first experiment" }).click();
  const experimentEditor = page.locator("#experimentEditor");
  await expect(experimentEditor.getByLabel("Experiment name")).toBeFocused();
  await experimentEditor.getByLabel("Experiment name").fill("Blade finish");
  await experimentEditor.getByLabel("Notes", { exact: true }).fill("Compare blade finishes at the same speed.");
  await experimentEditor.getByLabel("Variant 1").fill("Silver");
  await experimentEditor.getByLabel("Variant 2").fill("Gold");
  await experimentEditor.getByRole("button", { name: "Add variant" }).click();
  await experimentEditor.getByLabel("Variant 3").fill("Copper");
  await expect(experimentEditor.getByRole("button", { name: /Add .* field/i })).toHaveCount(0);
  const editorWidth = await experimentEditor.evaluate(element => element.clientWidth);
  const variantWidth = await experimentEditor.getByLabel("Variant 1").evaluate(element => element.getBoundingClientRect().width);
  const buttonWidth = await experimentEditor.getByRole("button", { name: "Add variant" }).evaluate(element => element.getBoundingClientRect().width);
  expect(variantWidth).toBeLessThan(editorWidth / 2);
  expect(buttonWidth).toBeLessThan(editorWidth / 2);
  await page.getByRole("button", { name: "Save experiment" }).click();
  await expect(page.getByRole("heading", { name: "Blade finish" })).toBeVisible();
  const unassigned = page.getByRole("region", { name: "Copper", exact: true });
  await expect(unassigned.getByText("No setups assigned to this variant.", { exact: false })).toBeVisible();
  await expect(unassigned.locator(".experiment-metrics")).toHaveCount(0);
  const [experiment] = (await readLogbook(page)).experiments;

  await page.getByRole("button", { name: "Trips", exact: true }).click();
  await page.getByText("Blade test trip", { exact: true }).click();
  await page.locator("#tripSummaryDialog").getByRole("button", { name: "Edit trip", exact: true }).click();
  await page.locator("#addExperimentFromTripButton").click();
  const quickCreate = page.locator("#experimentQuickCreateDialog");
  await quickCreate.getByLabel("Experiment name").fill("Trolling speed");
  await quickCreate.getByLabel("Variant 1").fill("Slow");
  await quickCreate.getByLabel("Variant 2").fill("Fast");
  await quickCreate.getByRole("button", { name: "Add variant" }).click();
  await quickCreate.getByLabel("Variant 3").fill("Medium");
  await quickCreate.getByRole("button", { name: "Create experiment" }).click();
  await expect(quickCreate).toBeHidden();
  const tripCreatedExperiment = (await readLogbook(page)).experiments.find(item => item.name === "Trolling speed");
  expect(tripCreatedExperiment.variants).toHaveLength(3);
  const picker = page.locator("#tripExperiment");
  await picker.locator("summary").click();
  await expect(picker.getByRole("checkbox", { name: "Trolling speed" })).toBeChecked();
  expect(await picker.getByRole("checkbox", { name: "Trolling speed" }).evaluate(input => input.offsetWidth)).toBeLessThan(30);
  await picker.getByRole("checkbox", { name: "Blade finish" }).check();
  await picker.getByRole("checkbox", { name: "Trolling speed" }).uncheck();
  await picker.getByRole("checkbox", { name: "Trolling speed" }).check();
  await picker.locator("summary").click();
  const rod = page.locator("#tripDialog .gear-used-row").first();
  const expand = rod.locator("[data-toggle-row]");
  if (await expand.getAttribute("aria-expanded") === "false") await expand.click();
  const bladeSetup = rod.locator(".experiment-assignment-list fieldset").filter({ hasText: "Blade finish" });
  const speedSetup = rod.locator(".experiment-assignment-list fieldset").filter({ hasText: "Trolling speed" });
  await bladeSetup.getByLabel("Variant").selectOption({ label: "Gold" });
  await speedSetup.getByLabel("Variant").selectOption({ label: "Slow" });
  page.on("dialog", dialog => dialog.accept());
  await page.locator("#tripDialog [data-trip-save]").first().click();
  await expect(page.locator("#tripDialog")).toBeHidden();
  const savedTrip = (await readLogbook(page)).trips[0];
  expect(savedTrip.experimentIds).toEqual([experiment.id, tripCreatedExperiment.id]);
  expect(savedTrip.gearUsed[0].experimentAssignments).toEqual([
    { experimentId: experiment.id, variantId: experiment.variants[1].id },
    { experimentId: tripCreatedExperiment.id, variantId: tripCreatedExperiment.variants[0].id }
  ]);
  await page.locator("#tripSummaryDialog").getByLabel("Close", { exact: true }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Experiments", exact: true }).click();
  const variant = page.getByRole("region", { name: "Gold", exact: true });
  await expect(variant.locator(".experiment-metrics dd")).toHaveText(["2", "2", "1", "1", "1.5", "66.67%"]);
  await variant.getByText("Deployments").click();
  await expect(page.getByRole("region", { name: "Slow", exact: true }).locator(".experiment-metrics dd")).toHaveText(["2", "2", "1", "1", "1.5", "66.67%"]);
  await expect(variant.getByText(/Missed · 1 × Walleye/)).toBeVisible();
  await variant.getByRole("button", { name: /Blade test trip/i }).click();
  await expect(page.locator("#tripSummaryDialog")).toBeVisible();
  expect(errors).toEqual([]);
});

test("keeps comparisons compact and distinguishes untimed evidence from measured zeroes", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const experiment = {
    id: "blade-comparison", name: "Blade comparison",
    notes: "Compare the same presentation, depth, and speed.",
    variants: [
      { id: "silver", name: "Silver" }, { id: "chartreuse", name: "Chartreuse" },
      { id: "untimed", name: "Untimed" }, { id: "quiet", name: "No bites" }
    ]
  };
  const line = (id, endTime = "10:00") => ({
    id, startTime: "08:00", endTime,
    experimentAssignments: [{ experimentId: experiment.id, variantId: id }]
  });
  await resetLogbook(page, await freshLogbook(page, {
    experiments: [experiment],
    trips: [{
      id: "comparison-trip", title: "Comparison source trip", date: "2026-10-20", method: "Trolling",
      gearUsed: [line("silver"), line("chartreuse"), line("untimed", ""), line("quiet")],
      catches: [
        { id: "silver-fish", setupLineId: "silver", species: "Walleye", quantity: 2 },
        { id: "chartreuse-fish", setupLineId: "chartreuse", species: "Walleye" },
        { id: "untimed-fish", setupLineId: "untimed", species: "Walleye", quantity: 3 }
      ],
      lostFish: [{ id: "missed-fish", setupLineId: "silver", possibleSpecies: "Walleye" }]
    }]
  }));
  await stubExternalApis(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/experiments");

  const card = page.getByRole("article", { name: experiment.name, exact: true });
  const silver = card.getByRole("region", { name: "Silver", exact: true });
  const chartreuse = card.getByRole("region", { name: "Chartreuse", exact: true });
  const untimed = card.getByRole("region", { name: "Untimed", exact: true });
  const quiet = card.getByRole("region", { name: "No bites", exact: true });
  await expect(card.locator(".experiment-context li")).toHaveText(["4 variants", "4 deployments", "1 source trip"]);
  await expect(silver.locator(".experiment-metrics dd")).toHaveText(["2", "2", "1", "1", "1.5", "66.67%"]);
  await expect(untimed.locator(".experiment-metrics dd")).toHaveText(["0", "3", "0", "—", "—", "100%"]);
  await expect(quiet.locator(".experiment-metrics dd")).toHaveText(["2", "0", "0", "0", "0", "—"]);
  await expect(untimed.locator(".experiment-timing-warning")).toContainText("Included in fish totals, excluded from hourly rates.");

  const silverBounds = await silver.boundingBox();
  const chartreuseBounds = await chartreuse.boundingBox();
  expect(Math.abs(silverBounds.y - chartreuseBounds.y)).toBeLessThan(1);
  expect(chartreuseBounds.x).toBeGreaterThanOrEqual(silverBounds.x + silverBounds.width);
  const silverBar = await silver.locator(".experiment-rate-track > span").boundingBox();
  const chartreuseBar = await chartreuse.locator(".experiment-rate-track > span").boundingBox();
  expect(Math.abs(chartreuseBar.width - silverBar.width / 2)).toBeLessThan(1);

  await silver.locator("summary").click();
  await expect(silver.getByText(/Missed · 1 × Walleye/)).toBeVisible();
  await card.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(card.locator(".experiment-status")).toHaveText("Archived");
  await expect(silver.getByRole("button", { name: "Comparison source trip", exact: true })).toBeVisible();
  expect((await readLogbook(page)).experiments[0].archived).toBe(true);
  await card.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(card.locator(".experiment-status")).toHaveText("Active");
  expect((await readLogbook(page)).experiments[0].archived).toBe(false);
  await silver.locator("summary").click();

  for (const theme of ["light", "dark"]) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    for (const width of [768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await page.locator("#experimentsPanel").evaluate(element => element.scrollWidth - element.clientWidth);
      expect(overflow, `${theme} experiments at ${width}px`).toBeLessThanOrEqual(1);
      const tracks = await card.locator(".experiment-rate-track").evaluateAll(elements => elements.map(element => element.getBoundingClientRect().width));
      expect(Math.abs(tracks[0] - tracks[1]), `Common rate scale at ${width}px`).toBeLessThan(1);
      await expect(card.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
      if (width <= 390) {
        const first = await silver.boundingBox();
        const second = await chartreuse.boundingBox();
        expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
      }
    }
  }

  await card.getByRole("button", { name: "Edit", exact: true }).click();
  const experimentEditor = page.locator("#experimentEditor");
  await expect(experimentEditor.getByLabel("Experiment name")).toBeFocused();
  await experimentEditor.getByLabel("Experiment name").fill("A very long experiment name for a narrow screen comparison");
  await experimentEditor.getByLabel("Variant 1", { exact: true }).fill("A-very-long-unbroken-variant-name-that-must-wrap-on-narrow-screens");
  await experimentEditor.getByRole("button", { name: "Save experiment" }).click();
  const renamed = page.getByRole("article", { name: "A very long experiment name for a narrow screen comparison", exact: true });
  await expect(renamed).toBeVisible();
  expect(await renamed.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  expect((await readLogbook(page)).experiments[0].variants[0].id).toBe("silver");
  expect(errors).toEqual([]);
});
