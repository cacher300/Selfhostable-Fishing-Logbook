const { test, expect } = require("@playwright/test");
const { stubExternalApis } = require("./helpers");

test("contour lines select zoom detail and remove their canvases when hidden", async ({ page }) => {
  const errors = [], details = [];
  page.on("pageerror", error => errors.push(error.message));
  await stubExternalApis(page);
  await page.route("**/api/bathymetry/contours/**", route => {
    details.push(new URL(route.request().url()).searchParams.get("detail"));
    return route.fulfill({ contentType: "application/geo+json", body: JSON.stringify({
      type: "FeatureCollection", features: [{ type: "Feature", properties: { DEPTH: 20 },
        geometry: { type: "LineString", coordinates: [[-78, 43.5], [-77.9, 43.5]] } }]
    }) });
  });
  await page.goto("/map");
  await expect(page).toHaveTitle("Statistical Angler");
  await page.locator(".map-layers-menu > summary").click();
  const checkboxLeftEdges = await page
    .locator(".map-layers-menu-panel .map-layer-options-grid input[type=checkbox]")
    .evaluateAll((checkboxes) => checkboxes.map((checkbox) => checkbox.getBoundingClientRect().left));
  expect(checkboxLeftEdges).toHaveLength(2);
  expect(new Set(checkboxLeftEdges).size).toBe(2);
  const toggle = page.locator("#mapDepthContoursToggle");
  await toggle.check();
  const canvases = page.locator(".leaflet-depthContours-pane canvas");
  await expect.poll(() => canvases.count()).toBeGreaterThan(0);
  await expect(page.locator("#mapDepthContoursStatus")).toHaveText("");
  const count = await canvases.count();
  expect(details.every(detail => ["6", "9", "12", "full"].includes(detail))).toBe(true);
  await toggle.uncheck();
  await expect(canvases).toHaveCount(0);
  await toggle.check();
  await expect(canvases).toHaveCount(count);
  expect(errors).toEqual([]);
});

test("depth shading is always under the map without remote depth contour tiles", async ({ page }) => {
  await stubExternalApis(page);
  await page.goto("/map");
  const shadingImages = page.locator(".leaflet-bathymetryShading-pane .noaa-bathymetry-overlay");
  await expect(shadingImages.first()).toBeAttached();
  expect(await page.locator(".leaflet-bathymetryShading-pane").evaluate((pane) => pane.style.zIndex)).toBe("210");
  await page.locator(".map-layers-menu > summary").click();
  await expect(page.getByRole("checkbox", { name: /depth shading/i })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Show depth contours", exact: true })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Show contour lines", exact: true })).toBeVisible();
});
