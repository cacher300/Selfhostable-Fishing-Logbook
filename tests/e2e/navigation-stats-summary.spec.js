const { expect, test } = require("@playwright/test");
const {
  freshLogbook,
  resetLogbook,
  seededLocation,
  stubExternalApis
} = require("./helpers");

async function statsSeed(page, summaryFields = {}, { lureName = "Gold Spoon" } = {}) {
  const document = await freshLogbook(page, {
    locations: [seededLocation()],
    lures: [{ id: "lure-gold", name: lureName, type: "Spoon", color: "Gold", media: [] }],
    people: [{ id: "person-avery", name: "Avery" }],
    trips: [
      {
        id: "trip-summary",
        title: "Summary Charter",
        date: "2026-08-05",
        location: "Lake Erie",
        locationId: "loc-lake-erie",
        launch: "Port Clinton Launch",
        launchId: "launch-port-clinton",
        launchTime: "06:00",
        linesPulledTime: "10:00",
        hours: 4,
        targetSpecies: "Walleye",
        method: "Trolling",
        people: [{ id: "person-avery", name: "Avery" }],
        gearUsed: [{
          id: "gear-summary",
          startTime: "06:00",
          endTime: "10:00",
          side: "Port",
          presentation: "Downrigger",
          lureId: "lure-gold",
          lureMinutes: 240
        }],
        catches: [
          {
            id: "catch-big",
            personId: "person-avery",
            species: "Walleye",
            length: "27 in",
            weight: "7 lb",
            time: "07:15",
            setupLineId: "gear-summary",
            lureId: "lure-gold",
            photos: []
          },
          {
            id: "catch-perch",
            personId: "person-avery",
            species: "Perch",
            length: "10 in",
            weight: "1 lb",
            time: "08:15",
            setupLineId: "gear-summary",
            lureId: "lure-gold",
            photos: []
          }
        ],
        lostFish: [{
          id: "lost-summary",
          personId: "person-avery",
          possibleSpecies: "Walleye",
          time: "09:00",
          setupLineId: "gear-summary",
          photos: []
        }],
        ...summaryFields
      },
      {
        id: "trip-second",
        title: "Short evening",
        date: "2026-08-06",
        location: "Lake Erie",
        locationId: "loc-lake-erie",
        launchTime: "18:00",
        linesPulledTime: "20:00",
        hours: 2,
        targetSpecies: "Walleye",
        method: "Casting",
        people: [{ id: "person-avery", name: "Avery" }],
        gearUsed: [],
        catches: [{
          id: "catch-small",
          personId: "person-avery",
          species: "Walleye",
          length: "20 in",
          weight: "3 lb",
          time: "19:00",
          photos: []
        }],
        lostFish: []
      }
    ]
  });
  await resetLogbook(page, document);
  await stubExternalApis(page);
}

test.describe("navigation, stats, and summary characterization", () => {
  test.describe.configure({ timeout: 90_000 });
  test.afterEach(async ({ page }) => {
    await resetLogbook(page, await freshLogbook(page));
  });

  test("primary nav buttons and direct routes show matching panels and titles", async ({ page }) => {
    await statsSeed(page);
    await page.goto("/", { waitUntil: "domcontentloaded" });

    const navButtons = [
      ["Trips", "trips", "Trips", "#tripListPanel"],
      ["Expeditions", "expeditions", "Expeditions", "#expeditionsPanel"],
      ["Stats", "stats", "Stats", "#basicStatsPanel"],
      ["Map", "map", "Map", "#mapPanel"],
      ["Gear", "gear", "Gear", "#gearPanel"],
      ["Gallery", "gallery", "Gallery", "#galleryPanel"],
      ["Checklists", "checklists", "Checklists", "#checklistsPanel"],
      ["Settings", "settings", "Settings", "#settingsPanel"]
    ];

    for (const [button, view, title, panel] of navButtons) {
      await page.getByRole("button", { name: button, exact: true }).click();
      await expect(page.locator("body")).toHaveAttribute("data-active-view", view);
      await expect(page.locator(".topbar h2")).toHaveText(title);
      await expect(page.locator(panel)).toBeVisible();
    }

    await page.getByRole("button", { name: "Stats", exact: true }).click();
    await page.getByRole("button", { name: "Personal Bests", exact: true }).click();
    await expect(page.locator(".topbar h2")).toHaveText("Personal Bests");
    await expect(page.locator("#personalBestsPanel")).toBeVisible();
    await page.getByRole("button", { name: "Stats", exact: true }).click();
    await page.getByRole("button", { name: "Leaderboard", exact: true }).click();
    await expect(page.locator(".topbar h2")).toHaveText("Leaderboard");
    await expect(page.locator("#leaderboardPanel")).toBeVisible();

    const routes = [
      ["/trips", "Trips", "#tripListPanel"],
      ["/stats", "Stats", "#basicStatsPanel"],
      ["/map", "Map", "#mapPanel"],
      ["/gear", "Gear", "#gearPanel"],
      ["/settings", "Settings", "#settingsPanel"],
      ["/bests", "Personal Bests", "#personalBestsPanel"],
      ["/expeditions", "Expeditions", "#expeditionsPanel"],
      ["/leaderboard", "Leaderboard", "#leaderboardPanel"],
      ["/gallery", "Gallery", "#galleryPanel"],
      ["/checklists", "Checklists", "#checklistsPanel"]
    ];

    for (const [route, title, panel] of routes) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await expect(page.locator(".topbar h2")).toHaveText(title);
      await expect(page.locator(panel)).toBeVisible();
    }
  });

  test("completed trip and catch names open read-only angler stats without closing the report", async ({ page }) => {
    await statsSeed(page);
    await page.goto("/trips");
    await page.locator('.table-row[data-view-trip="trip-summary"]').click();
    const report = page.locator("#tripSummaryDialog");
    const card = page.getByRole("dialog", { name: "Avery" });
    await report.locator(".report-overview-row").getByRole("button", { name: "View stats for Avery" }).press("Enter");
    const scope = name => card.locator("section").filter({ has: page.getByRole("heading", { name, exact: true }) });
    await expect(scope("This trip").locator("dd")).toHaveText(["2", "1", "67%"]);
    await expect(scope("All completed trips").locator("dd")).toHaveText(["2", "3", "1", "75%"]);
    await card.getByRole("button", { name: "Close" }).click();
    await report.locator('tr[data-summary-catch-index="0"][data-summary-catch-type="catch"]').locator("td").first().click();
    const catchDetail = page.locator("#catchDetailPopout");
    await catchDetail.getByRole("button", { name: "View stats for Avery" }).click();
    await expect(card).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(card).not.toBeVisible();
    await expect(catchDetail).toBeVisible();
  });

  test("stats and personal bests render seeded calculations", async ({ page }) => {
    await statsSeed(page);
    await page.goto("/stats", { waitUntil: "domcontentloaded" });

    const metric = label => page.locator("#statsMetricGrid .metric-card").filter({has:page.getByText(label,{exact:true})}).locator("strong");
    await expect(metric("Trips")).toHaveText("2");
    await expect(metric("Landed fish")).toHaveText("3");
    await expect(metric("Fish / hour")).toHaveText("0.5");

    await page.getByRole("button", { name: "Personal Bests", exact: true }).click();
    await expect(page.locator("#personalBestsGrid")).toContainText("Walleye");
    await expect(page.locator("#personalBestsGrid")).toContainText("7 lb");
    await expect(page.locator("#personalBestsGrid")).toContainText("27 in");
  });

  test("one Stats page keeps the overview above independently collapsible sections", async ({ page }) => {
    await statsSeed(page, { waveChop: "light chop" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/stats");
    const basic = page.locator("#basicStatsPanel");
    const advanced = page.locator("#advancedStatsPanel");
    const basicHeading = basic.locator(":scope > summary");
    const advancedHeading = advanced.locator(":scope > summary");
    const heatmap = page.locator(".stats-activity-card");
    await expect(page.locator(".work-scope + #statsMetricGrid + .stats-activity-card + #statsTimeTrends + #basicStatsPanel + #customStatsPanel + #advancedStatsPanel")).toHaveCount(1);
    await expect(basic).not.toHaveAttribute("open", "");
    await expect(advanced).not.toHaveAttribute("open", "");
    await page.locator("#statsMethodFilter").selectOption("Trolling");
    const landed = page.locator("#statsMetricGrid .metric-card")
      .filter({ has: page.getByText("Landed fish", { exact: true }) }).locator("strong");
    await expect(landed).toHaveText("2");
    await basicHeading.press("Enter");
    await expect(basic).toHaveAttribute("open", "");
    const species = basic.getByRole("table", { name: "Top species" });
    await expect(species.getByRole("rowheader")).toHaveText(["Perch", "Walleye"]);
    await expect(species.getByRole("rowheader", { name: "Perch", exact: true })).toBeVisible();
    await expect(basic.getByRole("heading", { name: "Patterns & rates" })).toBeVisible();
    await expect(basic.getByRole("heading", { name: "Weather", exact: true })).toBeVisible();
    await expect(basic.getByRole("table", { name: "Wave chop" }).getByRole("rowheader")).toHaveText(["Light Chop"]);
    const bites = basic.getByRole("table", { name: "Bites by species" });
    await expect(bites.getByRole("row", { name: /^Walleye/ }).getByRole("cell")).toHaveText(["2", "1", "50%"]);
    const totalWeight = basic.getByRole("table", { name: "Total weight by species" });
    await expect(totalWeight.getByRole("row", { name: /^Walleye/ }).getByRole("cell")).toHaveText(["7", "1", "7"]);
    const averageWeight = basic.getByRole("table", { name: "Average weight by species" });
    await expect(averageWeight.getByRole("rowheader")).toHaveText(["Walleye", "Perch"]);
    await expect(averageWeight.getByRole("row", { name: /^Perch/ }).getByRole("cell")).toHaveText(["1", "1", "1"]);
    const productive = basic.getByRole("table", { name: "Most productive trips" });
    await expect(productive.getByRole("rowheader")).toContainText("Summary Charter");
    const luresByRate = basic.getByRole("table", { name: "Top lures by rate" });
    await expect(luresByRate.getByRole("cell")).toHaveText(["0.5", "2", "4"]);
    const size = label => basic.locator(".metric-card").filter({has:page.getByText(label,{exact:true})}).locator("strong");
    await expect(size("Longest fish")).toHaveText("27 in");
    await expect(size("Shortest fish")).toHaveText("10 in");
    await expect(size("Species landed")).toHaveText("2");
    await expect(basic.locator(".metric-card").filter({has:page.getByText("Species landed",{exact:true})}).locator("small")).toHaveText("Perch");
    await expect(basic.locator(".metric-card").filter({has:page.getByText("Peak bite hour",{exact:true})}).locator("small")).toHaveText(/catches$/);
    await expect(basic.locator("[data-view-trip], a[href]")).toHaveCount(0);
    await advancedHeading.click();
    await expect(advanced).toHaveAttribute("open", "");
    await expect(basic).toHaveAttribute("open", "");
    await expect(page).toHaveURL(/advanced=1/);
    await page.getByText("More filters", { exact: true }).click();
    await expect(page.getByLabel("Weather", { exact: true })).toBeVisible();
    await page.locator("#statsSpeciesFilter").selectOption("Walleye");
    await expect(landed).toHaveText("1");
    await basicHeading.click();
    await expect(species).toBeHidden();
    await expect(advanced).toHaveAttribute("open", "");
    await expect(heatmap).toBeVisible();
    await advancedHeading.click();
    await expect(advanced).not.toHaveAttribute("open", "");
    await expect(page).toHaveURL(/advanced=0/);
    await page.reload();
    await expect(advanced).not.toHaveAttribute("open", "");
    await expect(landed).toHaveText("1");
    await page.getByRole("button", { name: "Reset filters" }).click();
    await expect(page).toHaveURL(/\/stats$/);
    await expect(landed).toHaveText("3");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test("Basic rankings expand to all filtered results and restore focus", async ({ page }) => {
    const catches = Array.from({length:7}, (_, index) => ({
      id:`fish-${index}`, species:`Fish ${index + 1}`, weight:`${index + 1} lb`, photos:[]
    }));
    await statsSeed(page, { catches, lostFish:[] });
    await page.setViewportSize({ width:390, height:844 });
    await page.goto("/stats");
    await page.locator("#statsMethodFilter").selectOption("Trolling");
    const basic = page.locator("#basicStatsPanel");
    await basic.locator(":scope > summary").click();
    await expect(basic.locator(".basic-expand")).toHaveCount(await basic.locator(".basic-ranking").count());
    const species = basic.getByRole("table", { name:"Top species" });
    await expect(species.getByRole("rowheader")).toHaveCount(5);
    const expand = basic.getByRole("button", { name:"Expand Top species" });
    await expand.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name:"Top species" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("rowheader")).toHaveCount(7);
    await expect(dialog.getByRole("rowheader", { name:"Fish 7", exact:true })).toBeVisible();
    await expect(dialog).toContainText("7 results");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(expand).toBeFocused();
    await basic.getByRole("button", { name:"Expand Total weight by species" }).click();
    const weights = page.getByRole("dialog", { name:"Total weight by species" });
    await expect(weights.getByRole("rowheader")).toHaveCount(7);
    await expect(weights.getByRole("rowheader").first()).toHaveText("Fish 7");
    await expect(weights.getByRole("row", { name: /^Fish 7/ }).getByRole("cell")).toHaveText(["7", "1", "7"]);
    await weights.getByRole("button", { name:"Close expanded table" }).click();
    await basic.getByRole("button", { name:"Expand Lost fish by possible species" }).click();
    const empty = page.getByRole("dialog", { name:"Lost fish by possible species" });
    await expect(empty).toContainText("No recorded results.");
    await empty.getByRole("button", { name:"Close expanded table" }).click();
    await page.getByText("More filters", { exact:true }).click();
    await page.locator("#statsSpeciesFilter").selectOption("Fish 7");
    await basic.getByRole("button", { name:"Expand Top species" }).click();
    await expect(dialog.getByRole("rowheader")).toHaveText(["Fish 7"]);
    await expect(dialog).toContainText("1 result");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test("Basic table columns sort all matching results in preview and expanded views", async ({ page }) => {
    const catches = Array.from({length:7}, (_, index) => ({
      id:`sorted-${index}`,species:`Fish ${index + 1}`,quantity:index + 1,photos:[]
    }));
    await statsSeed(page,{catches,lostFish:[]});
    await page.setViewportSize({width:390,height:844});
    await page.goto("/stats");
    await page.locator("#statsMethodFilter").selectOption("Trolling");
    const basic = page.locator("#basicStatsPanel");
    await basic.locator(":scope > summary").click();
    const preview = basic.getByRole("table",{name:"Top species"});
    const species = preview.getByRole("button",{name:"Species"});
    await expect(species.locator(".sort-icon-neutral")).toHaveCSS("display","inline");
    const arrowsBesideLabels = table => table.locator("thead button").evaluateAll(buttons => buttons.length > 0 && buttons.every(button => {
      const label = button.querySelector("span")?.getBoundingClientRect();
      const arrow = button.querySelector("svg")?.getBoundingClientRect();
      return label && arrow && arrow.width > 0 && arrow.left >= label.right &&
        arrow.top < label.bottom && arrow.bottom > label.top;
    }));
    expect(await arrowsBesideLabels(preview)).toBe(true);
    await species.click();
    await expect(preview.getByRole("rowheader")).toHaveText(["Fish 1","Fish 2","Fish 3","Fish 4","Fish 5"]);
    await expect(preview.getByRole("columnheader",{name:"Species"})).toHaveAttribute("aria-sort","ascending");
    await expect(species.locator(".sort-icon-up")).toHaveCSS("display","inline");
    await expect(species).toBeFocused();
    await basic.getByRole("button",{name:"Expand Top species"}).click();
    const dialog = page.getByRole("dialog",{name:"Top species"});
    await expect(dialog.getByRole("rowheader")).toHaveCount(7);
    expect(await arrowsBesideLabels(dialog)).toBe(true);
    await expect(dialog.getByRole("rowheader").first()).toHaveText("Fish 1");
    await dialog.getByRole("button",{name:"Landed"}).click();
    await expect(dialog.getByRole("rowheader").first()).toHaveText("Fish 7");
    await dialog.getByRole("button",{name:"Landed"}).click();
    await expect(dialog.getByRole("rowheader").first()).toHaveText("Fish 1");
    await dialog.getByRole("button",{name:"Close expanded table"}).click();
    await expect(preview.getByRole("columnheader",{name:"Landed"})).toHaveAttribute("aria-sort","ascending");
    await expect(preview.getByRole("rowheader")).toHaveText(["Fish 1","Fish 2","Fish 3","Fish 4","Fish 5"]);
  });

  test("tracked effort, historical rankings and an optional fish-per-hour map share the same trip", async ({ page }) => {
    const start = Date.parse("2026-08-05T08:00:00Z");
    const points = [[43,-79],[43.0002,-79],[43.0002,-79.0003]].map(([latitude,longitude],i) => ({
      latitude,longitude,timestamp:start + 60000 * i,segmentId:"first"
    }));
    await resetLogbook(page, await freshLogbook(page, {
      spots:[{id:"reef",name:"Quiet reef",coordinates:{latitude:43,longitude:-79},radiusMeters:100}],
      lures:[{id:"spoon",name:"Gold spoon",type:"Spoon"}],
      trips:[{id:"gps",date:"2026-08-05",method:"Trolling",launchTime:"08:00",linesPulledTime:"08:02",
        track:{recording:false,segmentId:"first",segmentStartedAt:start,utcOffsetMinutes:0,points},
        gearUsed:[{id:"rod",lureId:"spoon",side:"Port",presentation:"Downrigger",startTime:"08:00",endTime:"08:02"}],
        catches:[{id:"one",species:"Trout",time:"08:01",setupLineId:"rod",length:22,photos:[]}],lostFish:[]}]
    }));
    await page.goto("/stats");
    const basic = page.locator("#basicStatsPanel");
    await basic.locator(":scope > summary").click();
    await expect(basic.locator('[data-basic-table="spotEffort"] tbody td').first()).toHaveText("30");
    for (const id of ["lureRates","bayesianLures","spread"]) await expect(basic.locator(`[data-basic-table="${id}"]`)).toContainText("Gold spoon");
    await expect(basic.locator('[data-basic-table="turns"]')).toContainText("Inside");
    await expect(basic.locator('[data-basic-table="quality"]')).toContainText("Fish without weight");
    await page.goto("/map");
    await page.locator(".map-layers-menu > summary").click();
    const toggle = page.getByRole("checkbox",{name:"Effort heatmap"});
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await expect(page.locator("#mapLegend")).toContainText("3+ fish/hr");
    await expect(page.locator(".effort-cell")).toHaveCount(1);
    await toggle.uncheck();
    await expect(page.locator(".effort-cell")).toHaveCount(0);
  });

  test("spread rod count updates the preview and expanded table, including after sorting", async ({ page }) => {
    const lures = Array.from({length:7},(_,i) => ({id:`lure-${i}`,name:`Spoon ${i}`,type:"Spoon"}));
    await resetLogbook(page, await freshLogbook(page, {
      lures, trips:[{id:"spread",date:"2026-08-05",method:"Trolling",launchTime:"08:00",linesPulledTime:"10:00",
        gearUsed:lures.map(lure => ({id:`rod-${lure.id}`,lureId:lure.id,presentation:"Downrigger",startTime:"08:00",endTime:"10:00"})),
        catches:[],lostFish:[]}]
    }));
    await page.goto("/stats");
    const basic = page.locator("#basicStatsPanel");
    await basic.locator(":scope > summary").click();
    const field = basic.getByRole("spinbutton",{name:"Number of rods"});
    const preview = basic.getByRole("table",{name:"Spread optimizer"});
    await expect(field).toHaveValue("4");
    await expect(preview.getByRole("rowheader")).toHaveCount(4);
    const goal = basic.getByRole("combobox",{name:"Optimize for"});
    await goal.selectOption("size");
    await expect(basic.getByText(/Log a length or weight/)).toBeVisible();
    await goal.selectOption("numbers");
    await field.clear();
    await expect(basic.getByRole("alert")).toContainText("whole number");
    await expect(field).toBeFocused();
    await field.fill("6");
    await expect(preview.getByRole("rowheader")).toHaveCount(5);
    await expect(basic.getByRole("region",{name:"Spread optimizer",exact:true})).toContainText("5 of 6");
    await basic.getByRole("button",{name:"Expand Spread optimizer"}).click();
    const dialog = page.getByRole("dialog",{name:"Spread optimizer"});
    await expect(dialog.getByRole("spinbutton")).toHaveValue("6");
    await expect(dialog.getByRole("rowheader")).toHaveCount(6);
    await dialog.getByRole("spinbutton").fill("0");
    await expect(dialog.getByRole("alert")).toContainText("whole number");
    await dialog.getByRole("spinbutton").fill("2");
    await dialog.getByRole("button",{name:"Setup"}).click();
    await expect(dialog.getByRole("rowheader")).toHaveCount(2);
    await dialog.getByRole("button",{name:"Close expanded table"}).click();
    await expect(field).toHaveValue("2");
    await expect(preview.getByRole("rowheader")).toHaveCount(2);
    await basic.getByRole("button",{name:"Expand Spread optimizer"}).click();
    await expect(dialog.getByRole("spinbutton")).toHaveValue("2");
    await expect(dialog.getByRole("rowheader")).toHaveCount(2);
  });

  test("spread goals change the selected setup and stay in sync with the expanded report", async ({page}) => {
    const lures = ["Blue","Gold","Red"].map(name => ({id:name,name,type:"Spoon"}));
    await resetLogbook(page, await freshLogbook(page, {
      lures, trips:[{id:"spread",date:"2026-08-05",method:"Trolling",launchTime:"08:00",linesPulledTime:"10:00",
        gearUsed:lures.map(l => ({id:`rod-${l.id}`,lureId:l.id,presentation:"Downrigger",startTime:"08:00",endTime:"10:00"})),
        catches:lures.map((l,i) => ({id:`catch-${i}`,species:"Trout",time:"09:00",setupLineId:`rod-${l.id}`,
          quantity:[10,1,8][i],length:[10,30,26][i],photos:[]})),lostFish:[]}]
    }));
    await page.setViewportSize({width:390,height:844});
    await page.goto("/stats");
    const basic = page.locator("#basicStatsPanel");
    await basic.locator(":scope > summary").click();
    const goal = basic.getByRole("combobox",{name:"Optimize for"});
    const preview = basic.getByRole("table",{name:"Spread optimizer"});
    await basic.getByRole("spinbutton",{name:"Number of rods"}).fill("1");
    await expect(goal).toHaveValue("numbers");
    await expect(preview.getByRole("rowheader")).toContainText("Blue");
    await goal.selectOption("size");
    await expect(preview.getByRole("rowheader")).toContainText("Gold");
    await basic.getByRole("button",{name:"Expand Spread optimizer"}).click();
    const dialog = page.getByRole("dialog",{name:"Spread optimizer"});
    const expandedGoal = dialog.getByRole("combobox",{name:"Optimize for"});
    await expect(expandedGoal).toHaveValue("size");
    await dialog.getByRole("button",{name:/Adjusted length/}).click();
    await expandedGoal.selectOption("mix");
    await expect(dialog.getByRole("rowheader")).toContainText("Red");
    await expect(dialog.getByRole("button",{name:"Mix score"})).toBeVisible();
    await expect(dialog.locator("th[aria-sort]")).toHaveCount(0);
    await dialog.getByRole("button",{name:"Close expanded table"}).click();
    await expect(goal).toHaveValue("mix");
    await expect(preview.getByRole("rowheader")).toContainText("Red");
    await basic.getByRole("spinbutton",{name:"Number of rods"}).fill("2");
    await expect(preview.getByRole("rowheader")).toHaveCount(2);
    await expect(goal).toHaveValue("mix");
  });

  test("Basic trips and places ranks assigned spots and drifts", async ({ page }) => {
    const spots = Array.from({length:6}, (_, index) => ({
      id:`spot-${index}`, name:`Spot ${index + 1}`,
      coordinates:{latitude:43 + index * 0.01,longitude:-79}, radiusMeters:50
    }));
    const drift = {id:"drift-1",name:"North drift",polygon:[
      {latitude:43,longitude:-79},{latitude:43.01,longitude:-79},{latitude:43,longitude:-78.99}
    ]};
    await resetLogbook(page, await freshLogbook(page, {
      spots, drifts:[drift],
      trips:[{
        id:"trip-areas",date:"2026-08-05",method:"Drifting",hours:2,
        catches:spots.map((spot,index) => ({id:`fish-${index}`,species:"Walleye",spotId:spot.id,driftId:drift.id,photos:[]})),
        lostFish:[{id:"lost-area",possibleSpecies:"Walleye",spotId:spots[0].id,driftId:drift.id,photos:[]}]
      }]
    }));
    await page.goto("/stats");
    const basic = page.locator("#basicStatsPanel");
    await basic.locator(":scope > summary").click();
    const section = basic.locator(".basic-section").filter({has:page.getByRole("heading",{name:"Trips & places"})});
    const spotTable = section.getByRole("table", {name:"Spots"});
    await expect(spotTable.getByRole("rowheader")).toHaveCount(5);
    await expect(spotTable.getByRole("row", {name:/^Spot 1/}).getByRole("cell")).toHaveText(["1","1","1"]);
    const driftTable = section.getByRole("table", {name:"Drifts"});
    await expect(driftTable.getByRole("row", {name:/^North drift/}).getByRole("cell")).toHaveText(["6","1","1"]);
    await section.getByRole("button", {name:"Expand Spots"}).click();
    const dialog = page.getByRole("dialog", {name:"Spots"});
    await expect(dialog.getByRole("rowheader")).toHaveCount(6);
    await expect(dialog.getByRole("rowheader",{name:"Spot 6",exact:true})).toBeVisible();
    await expect(dialog.getByRole("row", { name: /^Spot 1/ }).getByRole("cell")).toHaveText(["1", "1", "1"]);
  });

  test("personal bests feature the top catch, keep timeline rows compact, and fit narrow screens", async ({ page }) => {
    await statsSeed(page);
    await page.goto("/bests", { waitUntil: "domcontentloaded" });

    const cards = page.locator("#personalBestsGrid .personal-best-card");
    await expect(cards).toHaveCount(2);
    const [gridBox, topBox, otherBox] = await Promise.all([
      page.locator("#personalBestsGrid").boundingBox(),
      cards.first().boundingBox(),
      cards.nth(1).boundingBox()
    ]);
    expect(topBox.width).toBeGreaterThan(gridBox.width - 2);
    expect(otherBox.width).toBeLessThan(topBox.width);

    const entry = page.locator(".personal-best-timeline li").first();
    const [metaBox, actionBox] = await Promise.all([
      entry.locator(".personal-best-timeline-meta").boundingBox(),
      entry.getByRole("button", { name: "View Trip" }).boundingBox()
    ]);
    expect(actionBox.y).toBeLessThan(metaBox.y + metaBox.height);

    for (const width of [768, 390, 320]) {
      await page.setViewportSize({ width, height: 840 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  });

  test("gallery viewer prefers saved captions and describes catches without file details", async ({ page }) => {
    const fish = { category: "catch-photos", filename: "stored-id.jpeg", name: "IMG_3475.jpeg", mimeType: "image/jpeg", size: 3240000 };
    const sky = { category: "trip-photos", filename: "sky.jpeg" };
    const caption = "Last light & calm water <after the rain>. ".repeat(10).trim();
    await statsSeed(page, {
      catches: [{ id: "fish", species: "Chinook Salmon", personId: "person-avery", weight: "12 lb", photos: [{ ...fish, id: "photo" }] }],
      notePhotos: [{ ...sky, id: "sunset", caption }]
    });
    await page.route("**/api/gallery?*", route => route.fulfill({ json: { media: [
      { ...fish, captureDate: "2026-08-05", captureTime: "07:15", caption: "  " },
      { ...sky, captureDate: "2026-08-04", captureTime: "18:30" },
      { category: "trip-photos", filename: "unlinked.jpeg", captureDate: "2026-08-03", captureTime: "06:30" }
    ] } }));
    await page.route("**/uploads/**/*.jpeg", route => route.fulfill({
      contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1600"/>'
    }));
    await page.goto("/gallery");
    await page.locator(".gallery-thumb-button").first().click();
    const viewer = page.getByRole("dialog", { name: "Media viewer" });
    await expect(viewer.getByRole("heading")).toHaveText("Chinook Salmon · 12 lb · Avery · Lake Erie · Aug 5, 2026");
    await expect(viewer).not.toContainText(/IMG_3475|stored-id|jpeg|file size|MIME|filename|source|captured|MB/i);
    await expect(viewer.getByRole("button", { name: "Delete" })).toBeVisible();
    await viewer.getByRole("button", { name: "Next media" }).click();
    await expect(viewer.getByRole("heading")).toHaveText(caption);
    await page.setViewportSize({ width: 360, height: 640 });
    await viewer.locator("img").evaluate(img => img.decode());
    const image = await viewer.locator("img").boundingBox();
    const footer = await viewer.locator(".gallery-lightbox-details").boundingBox();
    expect(image.y + image.height).toBeLessThanOrEqual(footer.y);
    expect(footer.x + footer.width).toBeLessThanOrEqual(360);
    await page.keyboard.press("ArrowRight");
    await expect(viewer.getByRole("heading")).toHaveText(/^Trip · Aug 3, 2026 /);
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
  });

  test("trip photos share a row without cropping and enlarge with their full caption", async ({ page }) => {
    const caption = "Rain coming across the lake just before we headed back to the launch.";
    await statsSeed(page, { notePhotos: [
      { id: "sky", category: "trip-photos", filename: "sky.png", caption },
      { id: "lake", category: "trip-photos", filename: "lake.png", caption: "Lake" }
    ] });
    await page.route("**/uploads/trip-photos/*.png", route => {
      const portrait = route.request().url().endsWith("sky.png");
      return route.fulfill({ contentType: "image/svg+xml", body:
        `<svg xmlns="http://www.w3.org/2000/svg" width="${portrait ? 900 : 1200}" height="${portrait ? 1200 : 900}"/>` });
    });
    await page.setViewportSize({ width: 924, height: 735 });
    await page.goto("/trips");
    await page.locator('.table-row[data-view-trip="trip-summary"]').click();
    const gallery = page.locator(".report-photos");
    const images = gallery.locator("img");
    await expect(images).toHaveCount(2);
    await images.evaluateAll(items => Promise.all(items.map(item => item.decode())));
    const [portrait, landscape] = await images.evaluateAll(items => items.map(item => item.getBoundingClientRect()));
    expect(portrait.y).toBeCloseTo(landscape.y, 0);
    expect(portrait.height).toBeCloseTo(landscape.height, 0);
    expect(portrait.width / portrait.height).toBeCloseTo(3 / 4);
    expect(landscape.width / landscape.height).toBeCloseTo(4 / 3);

    await page.setViewportSize({ width: 390, height: 740 });
    expect(await gallery.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    const open = gallery.getByRole("button", { name: `Enlarge ${caption}` });
    await open.click();
    const viewer = page.locator(".report-photo-lightbox");
    await expect(viewer.locator("figcaption")).toHaveText(caption);
    await expect(viewer.locator("img")).toBeInViewport({ ratio: 0.99 });
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await expect(open).toBeFocused();
  });

  test("timeline column choices stay above the fish map", async ({ page }) => {
    await statsSeed(page, {
      catches: [{ id: "mapped", species: "Walleye", time: "07:15", personId: "person-avery",
        setupLineId: "gear-summary", weight: "7 lb", waterDepth: "83", depthDown: "55",
        notes: "First pass", coordinates: { latitude: 43, longitude: -79 } }],
      lostFish: []
    });
    await page.route("**/*.basemaps.cartocdn.com/**", route => route.fulfill({
      contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="magenta"/></svg>'
    }));
    await page.goto("/trips");
    await page.locator('.table-row[data-view-trip="trip-summary"]').click();
    const map = page.locator("#tripSummaryMap");
    await expect(map.locator(".leaflet-tile-loaded").first()).toHaveCSS("opacity", "1");
    const picker = page.locator(".report-column-picker");
    await picker.locator("summary").click();
    const notes = picker.getByRole("checkbox", { name: "Notes" });
    await notes.scrollIntoViewIfNeeded();
    expect((await notes.boundingBox()).y).toBeGreaterThan((await map.boundingBox()).y);
    const label = picker.locator("label").filter({ hasText: "Notes" });
    const overMap = await label.screenshot();
    const withoutMap = await label.screenshot({ style: "#tripSummaryMap { visibility: hidden; }" });
    expect(overMap.equals(withoutMap)).toBe(true);
    await expect(notes).toBeChecked();
    await notes.click();
    await expect(page.locator('[data-report-sort="notes"]')).toHaveCount(0);
  });

  test("trip summary keeps stats in full rows as the report narrows", async ({ page }) => {
    await statsSeed(page);
    await page.goto("/trips");
    await page.locator('.table-row[data-view-trip="trip-summary"]').click();
    const strip = page.locator("#tripSummaryBody .report-stat-strip");
    await expect(strip).toBeVisible();
    for (const [width, columns] of [[1440, 6], [1140, 6], [900, 3], [768, 3], [390, 2], [320, 2]]) {
      await page.setViewportSize({ width, height: 800 });
      const layout = await strip.evaluate(element => {
        const cards = [...element.children];
        const shell = element.closest(".trip-summary-shell");
        return {
          rows: [...new Set(cards.map(card => card.offsetTop))].map(top => cards.filter(card => card.offsetTop === top).length),
          overflow: shell.scrollWidth > shell.clientWidth || cards.some(card => card.scrollWidth > card.clientWidth)
        };
      });
      expect.soft(layout, `${width}px viewport`).toEqual({ rows: Array(6 / columns).fill(columns), overflow: false });
    }
  });

  test("trip summary report renders title, catch counts, and species rows", async ({ page }) => {
    await statsSeed(page);
    await page.goto("/trips", { waitUntil: "domcontentloaded" });

    await page.locator('.table-row[data-view-trip="trip-summary"]').click();
    await expect(page.locator("#tripSummaryDialog")).toBeVisible();
    await expect(page.locator("#tripSummaryTitle")).toHaveText("Summary Charter");
    await expect(page.locator("#tripSummaryBody")).toContainText("Landed");
    await expect(page.locator("#tripSummaryBody")).toContainText("2");
    await expect(page.locator("#tripSummaryBody")).toContainText("Missed / lost");
    await expect(page.locator("#tripSummaryBody")).toContainText("1");
    await expect(page.locator("#tripSummaryBody")).toContainText("Walleye");
    await expect(page.locator("#tripSummaryBody")).toContainText("Perch");
  });

  test("wrapped timeline gear links underline every line instead of drawing one box border", async ({ page }) => {
    await statsSeed(page, {}, { lureName: "Whitr 3/4 Ounce Paddle Tail" });
    await page.goto("/trips");
    await page.locator('.table-row[data-view-trip="trip-summary"]').click();
    const link = page.locator("#tripSummaryBody .report-gear-link[data-report-lure-id]").first();
    await expect(link).toHaveText("Whitr 3/4 Ounce Paddle Tail");
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const style = await link.evaluate(element => {
        const computed = getComputedStyle(element);
        return {
          lines: Math.round(element.getBoundingClientRect().height / parseFloat(computed.lineHeight)),
          borderBottom: computed.borderBottomStyle,
          decoration: computed.textDecorationLine
        };
      });
      expect(style, `${theme} theme`).toEqual({ lines: 2, borderBottom: "none", decoration: "underline" });
    }
  });

  test("the selected catch thumbnail has a visible green ring on all four sides", async ({ page }) => {
    const photos = Array.from({ length: 7 }, (_, i) => ({ id: `photo-${i}`, category: "catch-photos", filename: `ring-${i}.png` }));
    await statsSeed(page, { catches: [{ id: "with-photos", species: "Walleye", photos }], lostFish: [] });
    await page.route("**/uploads/catch-photos/ring-*.png", route => route.fulfill({
      contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="#777"/></svg>'
    }));
    await page.goto("/trips");
    await page.locator('.table-row[data-view-trip="trip-summary"]').click();
    await page.getByRole("button", { name: "Open details for Walleye", exact: true }).click();
    const gallery = page.locator("#catchDetailPopout .catch-media-gallery");
    const featured = await gallery.locator(".featured-image-wrap").boundingBox();
    expect((await gallery.locator(".thumbnail-column").boundingBox()).y).toBeGreaterThanOrEqual(featured.y + featured.height);
    for (const [width, theme, index] of [[1307, "dark", 0], [900, "light", 6], [390, "dark", 0], [320, "light", 6]]) {
      await page.setViewportSize({ width, height: 912 });
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const thumb = gallery.locator(".thumbnail-button").nth(index);
      if (await thumb.getAttribute("aria-pressed") !== "true") await thumb.click();
      await expect(thumb).toHaveAttribute("aria-pressed", "true");
      await expect(thumb).toBeInViewport({ ratio: 0.99 });
      await expect(gallery.locator(".featured-image")).toHaveAttribute("src", `/uploads/catch-photos/ring-${index}.png`);
      const png = await thumb.screenshot();
      const sides = await page.evaluate(async encoded => {
        const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
        const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const { width: w, height: h } = image;
        const ctx = new OffscreenCanvas(w, h).getContext("2d");
        ctx.drawImage(image, 0, 0);
        ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--green");
        ctx.fillRect(0, 0, 1, 1);
        const pixel = (x, y) => ctx.getImageData(x, y, 1, 1).data.join(",");
        const green = pixel(0, 0);
        return [[1, h / 2], [w - 2, h / 2], [w / 2, 1], [w / 2, h - 2]].map(([x, y]) => pixel(x, y) === green);
      }, png.toString("base64"));
      expect(sides, `${width}px ${theme} theme: left, right, top, bottom`).toEqual([true, true, true, true]);
    }
  });

  test("catch timeline and catch detail show larger fish photos in a compact responsive layout", async ({ page }, testInfo) => {
    const photo = { id: "photo-preview", category: "catch-photos", filename: "test-fish.png" };
    await statsSeed(page, { weather: "Overcast", wind: "NE 28 kph, gust 31 kph", waterTemp: "70 °F", waterClarity: "Clear", waveHeight: "0.1 ft", catches: [
      { id: "with-photo", species: "Walleye", length: "27 in", weight: "7 lb", photos: [photo],
        time: "15:25", personId: "person-avery", lureId: "lure-gold", waterDepth: "83", depthDown: "55",
        weatherData: { hourly: { temperatureC: 14, apparentTemperatureC: 9.1, cloudCoverPercent: 1 } },
        notes: "Caught on the first pass." },
      { id: "no-photo", species: "Perch", photos: [] }
    ] }, { lureName: "White 3/4 Ounce Paddle Tail" });
    await page.route("**/uploads/catch-photos/test-fish.png", route => route.fulfill({
      contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="480"><rect width="360" height="480" fill="#518580"/></svg>'
    }));
    await page.goto("/trips");
    await page.locator('.table-row[data-view-trip="trip-summary"]').click();
    const timeline = page.locator(".report-timeline-section");
    const preview = timeline.locator(".report-row-photo");
    const plainRow = timeline.getByRole("button", { name: "Open details for Perch" });
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 840 });
      await expect(preview).toBeVisible();
      const box = await preview.boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(80);
      expect(box.height).toBeGreaterThanOrEqual(60);
      expect((await plainRow.boundingBox()).height).toBeLessThan(box.height);
    }
    await preview.click();
    const detail = page.locator("#catchDetailPopout");
    const panel = detail.locator(".catch-detail-panel");
    await expect(detail.getByRole("heading", { name: "Walleye", exact: true })).toBeVisible();
    await expect(detail.locator(".catch-detail-header .report-result")).toHaveText("Kept");
    await expect(detail.locator(".catch-detail-header").getByRole("button", { name: "View stats for Avery" })).toBeVisible();
    await expect(detail.locator(".thumbnail-button")).toHaveCount(0);
    await expect(detail.locator(".catch-detail-group-overview")).toContainText("Length");
    await expect(detail.locator(".catch-detail-group-overview")).toContainText("27 in");
    const overviewGroup = detail.locator(".catch-detail-group-overview");
    const detailFields = await detail.locator(".catch-detail-fields-wrap").boundingBox();
    expect((await overviewGroup.boundingBox()).width).toBeGreaterThan(detailFields.width * 0.8);
    await expect.poll(() => detail.locator(".featured-image").evaluate(image => image.getBoundingClientRect().width))
      .toBeGreaterThan(240);

    await page.setViewportSize({ width: 1280, height: 840 });
    const desktopPhoto = await detail.locator(".featured-image-wrap").boundingBox();
    const desktopFacts = await detail.locator(".catch-detail-fields-wrap").boundingBox();
    expect(desktopFacts.x).toBeGreaterThan(desktopPhoto.x + desktopPhoto.width / 2);
    await testInfo.attach("catch-detail-desktop", { body: await panel.screenshot(), contentType: "image/png" });

    await page.setViewportSize({ width: 920, height: 735 });
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await testInfo.attach("catch-detail-compact", { body: await panel.screenshot(), contentType: "image/png" });
    for (const width of [920, 740, 390, 320]) {
      await page.setViewportSize({ width, height: 735 });
      expect(await detail.locator(".catch-detail-body").evaluate(body => body.scrollWidth <= body.clientWidth)).toBe(true);
      await detail.getByText("Caught on the first pass.").scrollIntoViewIfNeeded();
      await expect(detail.locator(".catch-detail-close")).toBeInViewport();
    }
    await detail.getByRole("button", { name: "Show Walleye location on map" }).click();
    await expect(page.locator("#catchDetailLocationPopout")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#catchDetailLocationPopout")).toHaveCount(0);
    await expect(detail.getByRole("button", { name: "Show Walleye location on map" })).toBeFocused();
    await expect(detail).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    const mobilePhoto = await detail.locator(".featured-image-wrap").boundingBox();
    const mobileFacts = await detail.locator(".catch-detail-fields-wrap").boundingBox();
    expect(mobileFacts.y).toBeGreaterThan(mobilePhoto.y);
    expect((await panel.boundingBox()).x).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);
    await expect(timeline).toBeVisible();
  });

  test("probe profile distinguishes fishing depth from water depth and opens the original catch", async ({ page }) => {
    await statsSeed(page, {
      probeTemperatureProfile: [{ depthFeet: 0, temperature: "68" }, { depthFeet: 100, temperature: "42" }],
      catches: [
        { id: "bottom", species: "Walleye", waterDepth: "83", depth_ft: 80, notes: "Water only" },
        { id: "unknown", species: "Perch", lineOut: "150" },
        { id: "lure", species: "Perch", estimatedLureDepth: "45 ft", fowCaught: "100" },
        { id: "diver", species: "Walleye", estimatedDepth: "45" }
      ],
      lostFish: [{ id: "lost", possibleSpecies: "Perch", depthDown: "10" }]
    });
    await page.goto("/trips");
    await page.locator('.table-row[data-view-trip="trip-summary"]').click();
    const chart = page.locator(".report-probe-section");
    const legend = chart.locator(".probe-temperature-chart-legend");
    await expect(legend.getByText("Walleye", { exact: true })).toBeVisible();
    await expect(legend.getByText("Walleye · water depth only (FOW)", { exact: true })).toBeVisible();
    const markers = chart.locator(".probe-catch-depth-marker");
    await expect(markers).toHaveCount(3);
    const bottom = chart.locator('.probe-catch-depth-marker[data-summary-catch-index="0"]');
    await expect(bottom).toHaveAttribute("data-chart-depth", "83");
    await expect(bottom).not.toHaveAttribute("data-chart-temperature", /.*/);
    await expect(bottom).toHaveAccessibleName(/Walleye.*water depth.*83 ft.*fish depth unknown/i);
    const position = await bottom.evaluate(dot => {
      const plot = dot.ownerSVGElement.dataset;
      return {
        waterColumn: Number(dot.getAttribute("cx")) > Number(plot.chartPlotLeft) + Number(plot.chartPlotWidth),
        depth: (Number(dot.getAttribute("cy")) - Number(plot.chartPlotTop)) / Number(plot.chartPlotHeight) * Number(plot.chartDepthMax)
      };
    });
    expect(position.waterColumn).toBe(true);
    expect(position.depth).toBeCloseTo(83, 1);
    await expect(chart).toContainText(/1 catch not plotted: no depth recorded/i);
    const pair = chart.locator('.probe-catch-depth-marker[data-chart-depth="45"]');
    await expect(pair).toHaveCount(2);
    const [first, second] = await pair.evaluateAll(nodes => nodes.map(n => Number(n.getAttribute("cx"))));
    expect(Math.abs(second - first)).toBeGreaterThanOrEqual(12);
    await bottom.click();
    await expect(page.locator("#catchDetailPopout")).toContainText("Water only");
    await page.locator(".catch-detail-close").click();
    await page.getByRole("button", { name: "Edit Trip", exact: true }).click();
    await expect(page.locator('#probeTemperatureChart .probe-catch-depth-marker[data-chart-depth="83"]')).toHaveCount(1);
  });

  test("trip overview keeps on-water conditions visible and expands secondary weather on demand", async ({ page }, testInfo) => {
    await statsSeed(page, {
      intent: "Serious", tripRating: 3, weather: "Overcast", waterTemp: "70 °F",
      waterClarity: "Clear", structure: "80 ft", wind: "NE 29 kph, gust 33 kph", waveHeight: "0.1 ft",
      weatherData: { tripWindow: { temperatureC: 14, humidityPercent: 63, precipitationIn: 0 } }
    });
    await page.goto("/trips");
    await page.locator('.table-row[data-view-trip="trip-summary"]').click();
    const overview = page.locator(".report-overview-grid");
    const tripDetails = overview.locator("section").filter({ has: page.getByRole("heading", { name: "Trip details", exact: true }) });
    await expect(tripDetails.locator("dt", { hasText: "Target species" }).locator("+ dd")).toHaveText("Walleye");
    await expect(tripDetails.locator("dt", { hasText: "Method" }).locator("+ dd")).toHaveText("Trolling");
    await expect(tripDetails.locator(".rating-pill.good")).toHaveText("Good");
    const toggle = overview.getByText("Weather details", { exact: true });
    const humidity = overview.getByText("63%", { exact: true });
    await expect(page.locator(".report-date")).toContainText("6:00 AM – 10:00 AM");
    await expect(overview.getByText("Overcast")).toBeVisible();
    await expect(overview.getByText("70 °F")).toBeVisible();
    await expect(overview.getByText("NE 29 kph, gust 33 kph")).toBeVisible();
    await expect(humidity).toBeHidden();
    expect((await overview.boundingBox()).height).toBeLessThan(220);
    await testInfo.attach("compact-trip-overview", { body: await overview.screenshot(), contentType: "image/png" });

    await page.setViewportSize({ width: 390, height: 844 });
    await toggle.focus();
    await toggle.press("Enter");
    await expect(humidity).toBeVisible();
    await expect(overview.getByText(/^0 (mm|in)$/)).toBeVisible();
    const bounds = await overview.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
    await toggle.press("Space");
    await expect(humidity).toBeHidden();

    await page.locator("#tripSummaryDialog [data-close-dialog]").first().click();
    await page.locator('.table-row[data-view-trip="trip-second"]').click();
    await expect(tripDetails.locator(".rating-pill")).toHaveCount(0);
    await expect(toggle).toHaveCount(0);
    await expect(overview.getByText("Conditions", { exact: true })).toHaveCount(0);
  });
});
