const { expect, test } = require("@playwright/test");
const { freshLogbook, readLogbook, resetLogbook, stubExternalApis } = require("./helpers");

function trollingTrip(id, date, clarity, lines, catches, lostFish = []) {
  return {
    id,
    title: id,
    date,
    location: "Lake Erie",
    launchTime: "08:00",
    linesPulledTime: "12:00",
    hours: 4,
    method: "Trolling",
    waterClarity: clarity,
    people: [],
    gearUsed: lines,
    catches: catches.map((item) => ({ species: "Walleye", photos: [], ...item })),
    lostFish: lostFish.map((item) => ({ photos: [], ...item }))
  };
}

async function seedComparisons(page) {
  const document = await freshLogbook(page, {
    lures: [
      { id: "lure-chart", name: "Chart Spoon", type: "Spoon", color: "Chartreuse", spoonSize: "Magnum", glow: true, media: [] },
      { id: "lure-blue", name: "Blue Spoon", type: "Spoon", color: "Blue/Silver", spoonSize: "Standard", media: [] }
    ],
    flashers: [{ id: "flasher-green", name: "Green Paddle", type: "Paddle", color: "Green", media: [] }],
    trips: [
      trollingTrip("trip-a", "2026-07-01", "Clear", [
        { id: "a-chart", startTime: "08:00", endTime: "12:00", presentation: "High Diver", dipseyDiverColor: "Purple", lureId: "lure-chart", flasherId: "flasher-green", lureMinutes: 240, flasherMinutes: 240 },
        { id: "a-blue", startTime: "08:00", endTime: "12:00", presentation: "High Diver", dipseyDiverColor: "Pink", lureId: "lure-blue", lureMinutes: 240 }
      ], [
        { id: "a1", setupLineId: "a-chart", time: "08:30" },
        { id: "a2", setupLineId: "a-chart", time: "11:00" },
        { id: "a3", setupLineId: "a-blue", time: "09:00" }
      ], [{ id: "a-lost", setupLineId: "a-blue", time: "09:30" }]),
      trollingTrip("trip-b", "2026-07-08", "Stained", [
        { id: "b-chart", startTime: "08:00", endTime: "12:00", presentation: "High Diver", dipseyDiverColor: "Purple", lureId: "lure-chart", lureMinutes: 240 }
      ], [
        { id: "b1", setupLineId: "b-chart", time: "09:15" },
        { id: "b2", setupLineId: "b-chart", time: "10:15" }
      ]),
      { ...trollingTrip("trip-c", "2025-06-01", "Clear", [], []), method:"Casting" }
    ]
  });
  await resetLogbook(page, document);
  await stubExternalApis(page);
}

test.describe("stats comparisons", () => {
  test("custom field stats switch between trip and library answers", async ({page}) => {
    await stubExternalApis(page);
    const original = await readLogbook(page);
    const trip = trollingTrip("field-trip","2026-07-01","Clear",[],[{id:"fish",quantity:3}]);
    trip.customFieldValues = {"field-rating":{label:"Wind score",value:"4"}};
    const data = await freshLogbook(page,{trips:[trip]});
    data.settings.customFields = {"field-rating":{scope:"trip",label:"Wind score",kind:"number",choices:[]}};
    data.settings.recordFields = {"field-list":{scope:"checklists",label:"Kit",kind:"text",choices:[]}};
    data.settings.checklists = [{id:"packing",name:"Packing",items:[],customFieldValues:{"field-list":{label:"Kit",value:"Rain gear"}}}];
    await resetLogbook(page,data);
    try {
      await page.goto("/stats");
      await page.locator("#customStatsPanel > summary").click();
      const result = page.locator("#customStatsResults");
      await expect(result).toContainText("Average: 4");
      await expect(result.locator("tbody tr").first().locator("th,td")).toHaveText(["4","1","3","0"]);
      await page.locator("#customStatsField").selectOption("field-list");
      await expect(result).toContainText("Rain gear");
      await expect(result).not.toContainText("Landed");
    } finally {
      await resetLogbook(page,original);
    }
  });
  test.describe.configure({ timeout: 90_000 });
  test.afterEach(async ({ page }) => {
    await resetLogbook(page, await freshLogbook(page));
  });

  test("typed comparisons show headings and switch measures without losing the comparison", async ({ page }) => {
    await seedComparisons(page);
    await page.goto("/stats");
    const ask = page.getByRole("searchbox", { name: "Ask your logbook" });
    const answer = page.locator("#statsAskResult");
    await ask.fill("chartreuse vs blue lures");
    await ask.press("Enter");
    const measure = answer.getByRole("combobox", { name: "Measure", exact: true });
    await expect(measure).toHaveValue("fishPerHour");
    await expect(answer.getByRole("heading")).toHaveText("Color family");
    await expect(answer.locator(".work-bar strong")).toHaveText(["0.5 Fish / hr", "0.25 Fish / hr"]);
    await measure.selectOption("fish");
    await expect(measure).toBeFocused();
    await expect(answer.locator(".work-bar strong")).toHaveText(["4 Landed", "1 Landed"]);
    await expect(answer.locator(".work-ask-title")).toContainText("Chartreuse is higher");
    await expect(page.locator("#statsCompareMetricSelect")).toHaveValue("fish");
    await expect(page.locator("#workA")).toHaveValue("Chartreuse");
    await expect(page.locator("#workB")).toHaveValue("Blue");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await measure.selectOption("fishPerHour");
    await expect(answer.locator(".work-bar strong")).toHaveText(["0.5 Fish / hr", "0.25 Fish / hr"]);
  });

  test("tablet questions refine the fishing hour and sample without losing the question or hiding trips", async ({ page }) => {
    await page.setViewportSize({width:768,height:1024});
    await seedComparisons(page);
    await page.goto("/stats");
    const input = page.getByRole("searchbox", {name:"Ask your logbook"});
    const answer = page.locator("#statsAskResult");
    const examples = page.locator("#statsAskExamples");
    await expect(examples.getByRole("button",{name:/lure colors by clarity/i})).toBeVisible();
    await input.fill("best lures at 9am");
    await input.press("Enter");
    await expect(examples).toBeHidden();
    await expect(answer.getByRole("heading")).toHaveText("Lures");
    await expect(answer.locator(".work-ask-title span")).toHaveText("2 results");
    const hour = answer.getByRole("combobox",{name:"Hour", exact:true});
    await expect(hour).toHaveValue("09:00");
    await expect(answer.locator(".work-bar strong")).toHaveText(["1 Fish / hr","0.5 Fish / hr"]);
    const blue = answer.getByRole("button",{name:/Blue Spoon/});
    await blue.click();
    await expect(blue).toHaveAttribute("aria-expanded","true");
    await expect(answer.locator("[data-view-trip]")).toHaveAttribute("data-view-trip","trip-a");
    await expect(page.locator("#advancedStatsPanel")).not.toHaveAttribute("open", "");
    await blue.click();
    await expect(answer.locator("[data-view-trip]")).toHaveCount(0);
    await answer.getByRole("button",{name:"Refine"}).click();
    for (const width of [1024,768,390,320]) {
      await page.setViewportSize({width,height:900});
      expect(await page.locator("#statsAskForm").evaluate(form => {
        const controls = [...form.querySelectorAll("button, select, input")].filter(el => el.offsetWidth);
        return form.scrollWidth <= form.clientWidth+1 && form.getBoundingClientRect().right <= innerWidth
          && controls.every(el => el.getBoundingClientRect().height >= 44)
          && form.querySelector("#statsAskMeasure").clientWidth >= 110;
      }),`touch controls fit at ${width}px`).toBe(true);
    }
    await page.setViewportSize({width:768,height:1024});
    await hour.selectOption("23:00");
    await expect(hour).toBeFocused();
    await expect(answer).toContainText("No matching records");
    await expect(answer.locator(".work-bar")).toHaveCount(0);
    await hour.selectOption("10:00");
    await answer.getByRole("combobox",{name:"Min trips"}).selectOption("2");
    await expect(answer.locator(".work-bar")).toHaveCount(1);
    await expect(answer.locator(".work-bar")).toContainText("Chart Spoon");
    await expect(page.locator("#statsMinTripsInput")).toHaveValue("2");
    await answer.getByRole("combobox",{name:"Water clarity"}).selectOption("Clear");
    await expect(answer.locator(".work-bar")).toHaveCount(0);
    await answer.getByRole("combobox",{name:"Min trips"}).selectOption("");
    await answer.getByRole("combobox",{name:"Catch species"}).selectOption("Walleye");
    await expect(page.locator("#statsSpeciesFilter")).toHaveValue("Walleye");
    await input.fill("as a table");
    await input.press("Enter");
    await expect(answer.locator(".work-table")).toBeVisible();
    await expect(hour).toHaveValue("10:00");
    await expect(answer).toContainText("Water clarity: Clear");
    await page.getByRole("button",{name:"New question"}).click();
    await expect(answer).toBeEmpty();
    await expect(input).toHaveValue("");
    await expect(examples).toBeVisible();
    await expect(page.locator("#statsSpeciesFilter")).toHaveValue("All species");
  });

  test("total questions lead with the requested count and link to the best matching trip", async ({page}) => {
    await seedComparisons(page);
    await page.goto("/stats");
    const input = page.getByRole("searchbox", {name:"Ask your logbook"});
    const answer = page.locator("#statsAskResult");
    await input.fill("how many lost fish");
    await input.press("Enter");
    await expect(answer.locator(".metric-card strong")).toHaveText(["1","5","3","12"]);
    await expect(answer.locator(".metric-card span").first()).toHaveText("Lost fish");
    await answer.getByRole("button",{name:"Refine"}).click();
    await answer.getByRole("combobox",{name:"Date range"}).selectOption("2026");
    await answer.getByRole("combobox",{name:"Water clarity"}).selectOption("Stained");
    await expect(answer.locator(".metric-card strong")).toHaveText(["0","2","1","4"]);
    await answer.getByRole("button",{name:/Best trip/}).click();
    await expect(page.locator("#tripSummaryTitle")).toHaveText("Trip-b");
  });

  test("Show more expands an answer in place but respects an explicit top limit", async ({page}) => {
    await stubExternalApis(page);
    const lures = Array.from({length:7}, (_,i) => ({id:`l${i}`,name:`Spoon ${i}`,type:"Spoon",media:[]}));
    const lines = lures.map(l => ({id:`line-${l.id}`,lureId:l.id,startTime:"08:00",endTime:"12:00"}));
    const catches = lines.map((l,i) => ({id:`fish-${i}`,setupLineId:l.id,time:"09:30",quantity:i+1}));
    await resetLogbook(page,await freshLogbook(page,{lures,trips:[trollingTrip("trip","2026-06-01","Clear",lines,catches)]}));
    await page.goto("/stats");
    const answer = page.locator("#statsAskResult");
    await page.locator("#statsAskExamples").getByRole("button",{name:/top lures/i}).click();
    await expect(answer.locator(".work-bar")).toHaveCount(5);
    const more = answer.getByRole("button",{name:/Show more/});
    await more.click();
    await expect(answer.locator(".work-bar")).toHaveCount(7);
    await expect(answer.locator(".work-bar").last()).toContainText("Spoon 0");
    await expect(more).toHaveCount(0);
    const input = page.getByRole("searchbox",{name:"Ask your logbook"});
    await input.fill("top 3 lures");
    await input.press("Enter");
    await expect(answer.locator(".work-bar")).toHaveCount(3);
    await expect(more).toHaveCount(0);
  });

  test("time trends appear above Basic Stats and fit wide and narrow screens", async ({ page }) => {
    const document = await freshLogbook(page,{
      trips:[
        trollingTrip("last-year","2025-07-01","Clear",[],[{quantity:1,weight:"1 lb"}]),
        trollingTrip("one","2026-07-01","Clear",[],[{quantity:2,weight:"2 lb"}]),
        {...trollingTrip("untimed","2026-07-04","Clear",[],[{quantity:7}]),launchTime:"",linesPulledTime:"",hours:null},
        trollingTrip("two","2026-07-08","Clear",[],[{quantity:4,weight:"4 lb"}])
      ]
    });
    await resetLogbook(page,document);
    await stubExternalApis(page);
    await page.goto("/stats");
    const trends = page.locator("#statsTimeTrends");
    await expect(trends.locator("h3")).toHaveText([
      /^Fish \/ hr (over time|to date)$/,
      /^Average weight (over time|to date)$/,
      /^(Cumulative fishing hours|Fishing hours) over time$/,
      /^(Cumulative landed fish|Landed fish) over time$/
    ]);
    await expect(trends.locator("svg")).toHaveCount(4);
    await expect(trends.locator("figcaption")).toHaveCount(0);
    await expect(trends.locator(".work-line-y-title")).toHaveText(["Fish / hr","Weight (lb)","Hours","Fish"]);
    await expect(trends.locator(".work-line-x-title")).toHaveText(["Date","Date","Date","Date"]);
    await expect(trends.locator("svg").first().locator("circle")).toHaveCount(4);
    for (const id of ["fishPerHour","hours"]) {
      await expect(trends.locator(`[aria-labelledby="trend-${id}"] polyline`)).toHaveCount(1);
    }
    const medianWeightCard = page.locator("#basicStatsHighlights .metric-card").filter({has:page.getByText("Median weight",{exact:true})});
    await expect(medianWeightCard).toHaveCount(1);
    await expect(medianWeightCard.locator("small")).toHaveCount(0);
    expect(await page.locator("#basicStatsPanel").evaluate(el => el.open)).toBe(false);
    for (const width of [1440,390]) {
      await page.setViewportSize({width,height:900});
      expect(await trends.evaluate(el => el.getBoundingClientRect().bottom <= document.querySelector("#basicStatsPanel").getBoundingClientRect().top)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const cards = await trends.locator(".stats-time-chart").evaluateAll(elements => elements.slice(0,2).map(el => ({top:el.getBoundingClientRect().top,bottom:el.getBoundingClientRect().bottom})));
      if (width === 1440) expect(cards[0].top).toBe(cards[1].top);
      else expect(cards[1].top).toBeGreaterThanOrEqual(cards[0].bottom);
    }
    await page.locator("#statsDateFilter").selectOption("2026");
    await expect(trends.locator("svg")).toHaveCount(4);
    await expect(trends.locator("svg").first().locator("circle")).toHaveCount(3);
  });

  test("lure type comparison optionally shows subtypes for one selected type", async ({ page }) => {
    const document = await freshLogbook(page, {
      lures:[
        {id:"a",name:"Tail",type:"Soft Plastic",softPlasticType:"Paddle Tail"},
        {id:"b",name:"Tube",type:"Soft Plastic",softPlasticType:"Tube"},
        {id:"c",name:"Rig",type:"Meat Rig",meatRigType:"Herring"},
        {id:"d",name:"Woolly Bugger",type:"Fly",flyCategory:"Streamer"}
      ],
      trips:[trollingTrip("trip-a","2026-07-01","Clear",[
        {id:"a",lureId:"a",startTime:"08:00",endTime:"12:00"},
        {id:"b",lureId:"b",startTime:"08:00",endTime:"12:00"},
        {id:"c",lureId:"c",startTime:"08:00",endTime:"12:00"},
        {id:"d",lureId:"d",startTime:"08:00",endTime:"12:00"}
      ],[{setupLineId:"a"},{setupLineId:"b"},{setupLineId:"c"},{setupLineId:"d"}])]
    });
    await resetLogbook(page,document);
    await stubExternalApis(page);
    await page.goto("/stats?tab=advanced&compare=lureType");
    const compare = page.locator("#statsCompareBySelect");
    const select = page.getByLabel("Show subtypes for");
    const results = page.locator("#comparisonBuilderTable");
    await expect(compare.locator('option[value="lureType"]')).toHaveCount(1);
    await expect(compare.locator('option[value="lureSubtype"]')).toHaveCount(0);
    await expect(select).toHaveValue("");
    await expect(select.locator("option")).toHaveText(["All lure types","Fly","Meat Rig","Soft Plastic"]);
    await select.selectOption("Soft Plastic");
    await expect(compare).toHaveValue("lureType");
    await expect(results).toContainText("Paddle Tail");
    await expect(results).toContainText("Tube");
    await expect(results).not.toContainText("Herring");
    await page.reload();
    await expect(select).toHaveValue("Soft Plastic");
    await expect(results).toContainText("Paddle Tail");
    await select.selectOption("Meat Rig");
    await expect(results).toContainText("Herring");
    await select.selectOption("Fly");
    await expect(results).toContainText("Streamer");
    await expect(results).not.toContainText("Tube");
    await select.selectOption("");
    await expect(results).toContainText("Soft Plastic");
    await expect(results).toContainText("Meat Rig");
  });

  test("older logbooks can save species-only live and dead bait and compare them in Stats", async ({ page }) => {
    await resetLogbook(page, await freshLogbook(page, { lureTypes: ["Spoon"], beadLureTypeSeeded: undefined }));
    await stubExternalApis(page);
    await page.goto("/gear");
    const dialog = page.locator("#lureDialog");
    const type = dialog.getByRole("combobox", { name: "Type", exact: true });
    const species = dialog.getByLabel("Species", { exact: true });
    const add = page.getByRole("button", { name: "New Lure", exact: true });
    const save = dialog.getByRole("button", { name: "Save Lure" });
    await add.click();
    await dialog.getByLabel("Brand", { exact: true }).fill("Unsaved label");
    await type.selectOption("Live Bait");
    await expect(species).toBeVisible();
    await expect(dialog.getByLabel("Brand", { exact: true })).toBeHidden();
    await expect(dialog.getByLabel("Lure image")).toBeHidden();
    await expect(dialog.getByRole("textbox")).toHaveCount(1);
    await expect(species).toHaveJSProperty("required", true);
    await species.fill("Emerald Shiner");
    await save.click();
    await expect(dialog).toBeHidden();
    await add.click();
    await type.selectOption("Dead Bait");
    await species.fill("Alewife");
    await save.click();
    await expect(dialog).toBeHidden();
    const book = await readLogbook(page);
    const [live, dead] = book.lures;
    expect(live).toEqual({ id: live.id, type: "Live Bait", name: "Emerald Shiner" });
    expect(dead).toEqual({ id: dead.id, type: "Dead Bait", name: "Alewife" });

    await resetLogbook(page, { ...book, trips: [trollingTrip("bait-trip", "2025-07-01", "Clear", [
      { id: "live-line", lureId: live.id, startTime: "08:00", endTime: "12:00" },
      { id: "dead-line", lureId: dead.id, startTime: "08:00", endTime: "12:00" },
    ], [{ id: "first", setupLineId: "live-line", quantity: 3 }, { id: "second", setupLineId: "dead-line" }])] });
    await page.goto("/stats?tab=advanced&compare=lureType");
    const results = page.locator("#comparisonBuilderTable");
    await expect(results).toContainText("Live Bait");
    await expect(results).toContainText("Dead Bait");
    const breakdown = page.getByLabel("Show subtypes for");
    await breakdown.selectOption("Live Bait");
    await expect(page.locator("#workReportTitle")).toHaveText("Live Bait species");
    await expect(results).toContainText("Emerald Shiner");
    await expect(results).not.toContainText("Alewife");
    await breakdown.selectOption("Dead Bait");
    await expect(page.locator("#workReportTitle")).toHaveText("Dead Bait species");
    await expect(results).toContainText("Alewife");
    await expect(results).not.toContainText("Emerald Shiner");
  });

  test("roe bags save only their four details and compare species, style and size", async ({ page }) => {
    await resetLogbook(page, await freshLogbook(page, { lureTypes: ["Spoon"], beadLureTypeSeeded: undefined }));
    await stubExternalApis(page);
    await page.goto("/gear");
    const dialog = page.locator("#lureDialog");
    await page.getByRole("button", { name: "New Lure", exact: true }).click();
    await dialog.getByRole("combobox", { name: "Type", exact: true }).selectOption("Roe Bag");
    await expect(dialog.getByRole("textbox")).toHaveCount(2);
    await expect(dialog.getByRole("combobox", { name: "Style", exact: true }).locator("option")).toHaveText(["Select style", "Floating", "Standard"]);
    await expect(dialog.getByRole("combobox", { name: "Size", exact: true }).locator("option")).toHaveText(["Select size", "Small", "Medium", "Large"]);
    await dialog.getByRole("textbox", { name: "Species", exact: true }).fill("Rainbow Trout");
    await dialog.getByRole("textbox", { name: "Color", exact: true }).fill("Pink");
    await dialog.getByRole("combobox", { name: "Style", exact: true }).selectOption("Floating");
    await dialog.getByRole("combobox", { name: "Size", exact: true }).selectOption("Small");
    await dialog.getByRole("button", { name: "Save Lure", exact: true }).click();
    await expect(dialog).toBeHidden();
    const book = await readLogbook(page);
    const [roe] = book.lures;
    expect(roe).toEqual({ id: roe.id, type: "Roe Bag", name: "Rainbow Trout", color: "Pink", roeBagStyle: "Floating", roeBagSize: "Small" });
    await resetLogbook(page, { ...book, trips: [trollingTrip("roe-trip", "2025-07-01", "Clear", [
      { id: "roe-line", lureId: roe.id, startTime: "08:00", endTime: "12:00" }
    ], [{ id: "fish", setupLineId: "roe-line", quantity: 3 }])] });
    await page.goto("/stats?tab=advanced&compare=lureType");
    await page.getByLabel("Show subtypes for").selectOption("Roe Bag");
    await expect(page.locator("#workReportTitle")).toHaveText("Roe Bag species");
    await expect(page.locator("#comparisonBuilderTable")).toContainText("Rainbow Trout");
    await page.locator("#statsCompareBySelect").selectOption("roeBagStyle");
    await expect(page.locator("#comparisonBuilderTable")).toContainText("Floating");
    await page.locator("#statsCompareBySelect").selectOption("lureSize");
    await expect(page.locator("#comparisonBuilderTable")).toContainText("Small Roe Bag");
  });

  test("comparison controls align when help text wraps", async ({ page }) => {
    await seedComparisons(page);
    await page.goto("/stats?tab=advanced", { waitUntil: "domcontentloaded" });
    let checkedWrappedRow = false;
    for (const width of [1000, 620, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const positions = await page.locator(".work-tools > .work-fields > .work-parameter-field").evaluateAll(fields =>
        fields.filter(field => field.getClientRects().length).map(field => ({
          left: field.getBoundingClientRect().left,
          field: field.getBoundingClientRect().top,
          select: field.querySelector("select").getBoundingClientRect().top,
          helpHeight: field.querySelector("small").getBoundingClientRect().height,
          helpLineHeight: parseFloat(getComputedStyle(field.querySelector("small")).lineHeight)
        })));
      expect(positions.length).toBeGreaterThan(1);
      for (let index = 1; index < positions.length; index++) {
        if (positions[index].left > positions[index - 1].left) {
          if (positions[index - 1].helpHeight > positions[index - 1].helpLineHeight * 1.5) checkedWrappedRow = true;
          expect(Math.abs(positions[index].field - positions[index - 1].field)).toBeLessThan(1);
          expect(Math.abs(positions[index].select - positions[index - 1].select)).toBeLessThan(1);
        }
      }
    }
    expect(checkedWrappedRow).toBe(true);
  });

  test("compares lure color, size, and dipsey color catch rates and builds split comparisons", async ({ page }) => {
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await seedComparisons(page);
    await page.goto("/stats?tab=advanced", { waitUntil: "domcontentloaded" });

    const result = page.locator("#comparisonBuilderTable");
    await page.getByRole("button",{name:"Table",exact:true}).click();
    const chartreuseRow = result.getByRole("row").filter({ hasText:"Chartreuse" });
    await expect(chartreuseRow.locator("td").nth(0)).toHaveText("0.5");
    await expect(chartreuseRow.locator("td").nth(1)).toHaveText("4");
    await expect(chartreuseRow.locator("td").nth(4)).toHaveText("8");
    await chartreuseRow.getByRole("button",{name:"Chartreuse"}).click();
    await expect(page.locator("#workSources [data-view-trip]")).toHaveCount(2);

    await page.locator("#statsCompareBySelect").selectOption("lureSize");
    await expect(result).toContainText("Magnum Spoon");
    await expect(result).toContainText("Standard Spoon");
    await page.getByRole("button",{name:"Trolling spread", exact:true}).click();
    await page.locator("#statsCompareBySelect").selectOption("dipseyColor");
    await page.locator("#statsCompareMetricSelect").selectOption("lost");
    await expect(result.locator(".work-bar").filter({hasText:"Pink"}).locator("strong")).toHaveText("1");
    await page.locator("#statsCompareMetricSelect").selectOption("fishPerHour");
    await page.locator("#statsCompareSplitSelect").selectOption("waterClarity");
    await expect(page).toHaveURL(/compare=dipseyColor/);
    await expect(page).toHaveURL(/split=waterClarity/);
    await expect(result.locator("thead")).toContainText("Clear");
    await expect(result.locator("thead")).toContainText("Stained");
    const purple = result.locator("tbody tr").filter({hasText:"Purple"});
    await expect(purple.locator("td").nth(1).getByRole("button")).toHaveText("0.5");

    await page.locator("#statsCompareMetricSelect").selectOption("fish");
    await expect(page).toHaveURL(/show=fish/);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("#statsCompareBySelect")).toHaveValue("dipseyColor");
    await expect(page.locator("#statsCompareSplitSelect")).toHaveValue("waterClarity");
    await expect(page.locator("#statsCompareMetricSelect")).toHaveValue("fish");
    await page.locator("#statsMethodFilter").selectOption("Casting");
    await expect(page.getByRole("button",{name:"Trolling spread",exact:true})).toHaveCount(0);
    await expect(page.locator("#workReportTitle")).toHaveText("Retrieve at the bite");
    expect(pageErrors).toEqual([]);
  });

  test("recorded methods and calendar ranges scope both the results and heatmap", async ({page}) => {
    await seedComparisons(page);
    await page.goto("/stats");
    await expect(page.locator("#statsMethodFilter option")).toHaveText(["All methods","Casting","Trolling"]);
    const date = page.getByRole("combobox",{name:"Date range",exact:true}), heat = page.locator("#statsActivitySummary");
    const custom = page.locator("#workCustomDates");
    const from = custom.getByLabel("Start date",{exact:true}), to = custom.getByLabel("End date",{exact:true});
    await date.selectOption("2025");
    await expect(heat).toHaveText("1 day fished");
    await page.locator("#workHeatModes").getByRole("button",{name:"Trips",exact:true}).click();
    await expect(heat).toHaveText("1 trip");
    await date.selectOption("custom");
    await expect(page.locator("#workDateHint")).toHaveText("Choose a start and end date.");
    await from.fill("2026-07-01");
    await to.fill("2026-07-08");
    await expect(heat).toHaveText("2 trips");
    await expect(page.locator(".activity-heatmap-calendar [role=img]")).toHaveCount(8);
    await expect(page.locator(".activity-heatmap-calendar [tabindex]")).toHaveText(["1","1"]);
    await page.getByRole("button",{name:"Personal Bests",exact:true}).click();
    await page.getByRole("button",{name:"Stats",exact:true}).click();
    await expect(page).toHaveURL(/range=custom&from=2026-07-01&to=2026-07-08/);
    await page.reload();
    await expect(from).toHaveValue("2026-07-01");
    await expect(heat).toHaveText("2 days fished");
    await to.fill("2026-06-30");
    await expect(page.locator("#workDateHint")).toHaveText("End date must be on or after start date.");
    await expect(heat).toBeHidden();
    await page.getByRole("button",{name:"Reset filters"}).click();
    await expect(date).toHaveValue("all");
    await expect(from).toBeHidden();
    await expect(page).toHaveURL(/\/stats$/);
  });

  test("wide comparisons scroll within the result and keep the format controls reachable", async ({page}) => {
    await seedComparisons(page);
    await page.goto("/stats?tab=advanced");
    await page.getByRole("button",{name:"Table",exact:true}).click();
    const rail = page.getByRole("region",{name:"Comparison data, horizontally scrollable"});
    for (const width of [1440,768,390]) {
      await page.setViewportSize({width,height:840});
      const geometry = await rail.evaluate(el => {
        el.scrollLeft = el.scrollWidth;
        const right = el.getBoundingClientRect().right;
        const last = el.querySelector("thead th:last-child").getBoundingClientRect();
        const controls = document.querySelector("#workViews").getBoundingClientRect();
        const name = document.createRange();
        name.selectNodeContents(el.querySelector("tbody th button"));
        return {pageFits:document.documentElement.scrollWidth <= document.documentElement.clientWidth, nameFits:name.getClientRects().length === 1,
          paged:el.scrollLeft > 0, lastVisible:last.right <= right+1 && last.left >= el.getBoundingClientRect().left,
          controlsVisible:controls.right <= innerWidth && controls.left >= 0};
      });
      expect(geometry,`result at ${width}px`).toEqual({pageFits:true,nameFits:true,paged:true,lastVisible:true,controlsVisible:true});
    }
    const offset = await rail.evaluate(el => el.scrollLeft);
    await rail.locator("tbody th button").first().click();
    await expect(page.locator("#workSources [data-view-trip]").first()).toBeVisible();
    expect(await rail.evaluate(el => el.scrollLeft)).toBe(offset);
    await page.getByRole("button",{name:"Bar chart",exact:true}).click();
    await expect(page.locator(".work-bar").first()).toBeVisible();
  });

  test("pressing a table heading reverses row order without moving the scroller, changing the measure or losing trip links", async ({page}) => {
    await seedComparisons(page);
    await page.setViewportSize({width:390,height:844});
    await page.goto("/stats?month=July");
    await page.getByRole("button",{name:"Table",exact:true}).click();
    const result = page.locator("#comparisonBuilderTable"), rail = result.locator(".work-table");
    const head = name => rail.getByRole("columnheader",{name,exact:true});
    const labels = rail.getByRole("rowheader");
    await expect(head("Fish / hr")).toHaveAttribute("aria-sort","descending");
    await expect(head("Fish / hr").locator(".sort-icon-down")).toHaveCSS("display","inline");
    expect(await rail.locator("thead button").count()).toBe(await rail.locator("thead th").count());
    expect(await rail.locator("thead button").evaluateAll(buttons => buttons.every(button => {
      const label = button.querySelector("span")?.getBoundingClientRect();
      const arrow = button.querySelector("svg")?.getBoundingClientRect();
      return label && arrow && arrow.width > 0 && arrow.left >= label.right &&
        arrow.top < label.bottom && arrow.bottom > label.top;
    }))).toBe(true);
    const sample = head("Sample").getByRole("button");
    await sample.click();
    const offset = await rail.evaluate(el => el.scrollLeft);
    expect(offset).toBeGreaterThan(0);
    await expect(labels).toHaveText(["Chartreuse","Blue/Silver"]);
    await sample.press("Enter");
    await expect(head("Sample")).toHaveAttribute("aria-sort","ascending");
    await expect(labels).toHaveText(["Blue/Silver","Chartreuse"]);
    await expect(sample).toBeFocused();
    expect(await rail.evaluate(el => el.scrollLeft)).toBe(offset);
    await expect(page.locator("#statsCompareMetricSelect")).toHaveValue("fishPerHour");
    await expect(page).toHaveURL(/month=July/);
    await labels.first().getByRole("button").click();
    await expect(page.locator("#workSources [data-view-trip]")).toHaveCount(1);
    await head("Group").getByRole("button").click();
    await head("Group").getByRole("button").click();
    await expect(labels).toHaveText(["Chartreuse","Blue/Silver"]);
    await page.locator("#statsCompareSplitSelect").selectOption("waterClarity");
    const clear = head("Clear").getByRole("button");
    await clear.click();
    await expect(labels).toHaveText(["Chartreuse","Blue/Silver"]);
    await clear.click();
    await expect(labels).toHaveText(["Blue/Silver","Chartreuse"]);
    await rail.locator("tbody tr").first().getByRole("button",{name:"0.25",exact:true}).click();
    await expect(page.locator("#workSources")).toContainText("Trips behind Blue/Silver · Clear");
  });

  test("zero and empty results can be hidden and restored without changing totals, trips or the calendar", async ({page}) => {
    await seedComparisons(page);
    await page.setViewportSize({width:320,height:780});
    await page.goto("/stats?month=July&show=lost");
    const hide = page.getByRole("checkbox",{name:"Hide zero & empty results"}), result = page.locator("#comparisonBuilderTable");
    const table = page.locator("#workViews").getByRole("button",{name:"Table",exact:true});
    const cards = page.locator("#statsMetricGrid .metric-card"), landed = cards.filter({has:page.getByText("Landed fish",{exact:true})}).locator("strong");
    const heat = page.locator("#statsActivitySummary"), count = page.locator("#workReportCount");
    await expect(hide).not.toBeChecked();
    await expect(heat).toHaveText("2 days fished");
    await expect(landed).toHaveText("5");
    await expect(result.locator(".work-bar")).toHaveCount(2);
    await hide.check();
    await expect(result.locator(".work-bar")).toHaveCount(1);
    await expect(count).toContainText("1 of 2 groups");
    await table.click();
    await expect(result.getByRole("rowheader")).toHaveText(["Blue/Silver"]);
    await expect(result.getByRole("columnheader",{name:"Quiet while others hit"})).toHaveCount(0);
    await result.getByRole("button",{name:"Trips",exact:true}).click();
    await expect(result.getByRole("rowheader")).toHaveCount(1);
    await result.getByRole("button",{name:"Blue/Silver",exact:true}).click();
    await expect(page.locator("#workSources [data-view-trip]")).toHaveCount(1);
    await expect(cards.filter({hasText:"Skunk rate"})).toHaveCount(0);
    await expect(landed).toHaveText("5");
    await expect(heat).toHaveText("2 days fished");
    await page.reload();
    await expect(hide).toBeChecked();
    await table.click();
    await page.locator("#statsCompareMetricSelect").selectOption("quiet");
    await expect(result).toContainText("All results are hidden");
    await result.getByRole("button",{name:"Show all results"}).click();
    await expect(hide).not.toBeChecked();
    await expect(result.getByRole("rowheader")).toHaveCount(2);
    await expect(page.locator("#statsCompareMetricSelect")).toHaveValue("quiet");
    await expect(page.locator("#statsMonthFilter")).toHaveValue("July");
    await expect(cards.filter({hasText:"Skunk rate"}).locator("strong")).toHaveText("0%");
    await hide.check();
    await page.getByRole("button",{name:"Reset filters"}).click();
    await expect(hide).not.toBeChecked();
    await expect(page).toHaveURL(/\/stats\?advanced=1$/);
  });

  test("All time combines month and day; the top date filter alone switches to a weekday calendar", async ({page}) => {
    await seedComparisons(page);
    await page.setViewportSize({width:1920,height:1080});
    await page.clock.setFixedTime(new Date("2026-11-25T12:00:00"));
    await page.goto("/stats?tab=advanced");
    const card = page.locator(".stats-activity-card"), grid = card.getByRole("table",{name:"All time by month and day"});
    await expect(grid).toBeVisible();
    const unusedWidth = await grid.evaluate(table => {
      const scroller = table.parentElement;
      const {paddingLeft, paddingRight} = getComputedStyle(scroller);
      return scroller.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight) - table.getBoundingClientRect().width;
    });
    expect(Math.abs(unusedWidth)).toBeLessThanOrEqual(1);

    await page.setViewportSize({width:390,height:844});
    await page.locator("#workHeatModes").getByRole("button",{name:"Trips",exact:true}).click();
    await expect(card.getByRole("button",{name:/^(previous|next) year$/i,includeHidden:true})).toHaveCount(0);
    await expect(grid.getByRole("columnheader")).toHaveText(["Month",...Array.from({length:31},(_,i)=>String(i+1))]);
    await expect(grid.getByRole("rowheader")).toHaveCount(12);
    await expect(grid.getByRole("button",{name:/June 1: 1 day fished, 1 trip, 0 fish landed/})).toBeVisible();
    const cell = grid.getByRole("button",{name:/July 1: 1 day fished, 1 trip, 3 fish landed/});
    await cell.focus(); await page.keyboard.press("Enter");
    await expect(card.locator("#workDayDetail")).toContainText("3 fish landed");
    const calendar = card.locator(".activity-heatmap-scroll");
    const offset = await calendar.evaluate(el => { el.scrollLeft = 200; return el.scrollLeft; });
    expect(offset).toBeGreaterThan(0);
    await page.getByRole("button",{name:"Timing",exact:true}).click();
    await expect(grid).toBeVisible();
    expect(await calendar.evaluate(el => el.scrollLeft)).toBe(offset);
    const date = page.getByRole("combobox",{name:"Date range",exact:true});
    await date.selectOption("2025");
    await expect(grid).toHaveCount(0);
    await expect(card.locator(".activity-heatmap-weekday")).toHaveText(["", "M", "", "W", "", "F", ""]);
    await expect(card.locator(".activity-heatmap-calendar [tabindex]")).toHaveCount(1);
    await expect(card.locator("#statsActivitySummary")).toHaveText("1 trip");
    await date.selectOption("all");
    await expect(grid).toBeVisible();
    await expect(card.locator("#statsActivitySummary")).toHaveText("3 trips");
  });

  test("Month removes other months' heatmap boxes in All time and in the weekday calendar", async ({page}) => {
    await seedComparisons(page);
    await page.goto("/stats?month=July");
    const card = page.locator(".stats-activity-card"), grid = card.getByRole("table");
    const month = page.locator("#statsMonthFilter"), date = page.locator("#statsDateFilter");
    await expect(grid.getByRole("rowheader")).toHaveText(["Jul"]);
    await expect(grid.getByRole("cell")).toHaveCount(31);
    await expect(card.locator("#statsActivitySummary")).toHaveText("2 days fished");
    await date.selectOption("2026");
    const boxes = card.locator(".activity-heatmap-calendar [role=img]");
    await expect(boxes).toHaveCount(31);
    await expect(boxes.first()).toHaveAttribute("aria-label",/July 1, 2026/);
    await expect(boxes.last()).toHaveAttribute("aria-label",/July 31, 2026/);
    await page.getByText("More filters",{exact:true}).click();
    await month.selectOption("February");
    await page.reload();
    await expect(month).toHaveValue("February"); // No February trips in this logbook.
    await expect(boxes).toHaveCount(28);
    await date.selectOption("all");
    await expect(grid.getByRole("rowheader")).toHaveText(["Feb"]);
    await expect(grid.getByRole("columnheader").last()).toHaveText("29");
    await page.getByRole("button",{name:"Reset filters"}).click();
    await expect(grid.getByRole("rowheader")).toHaveCount(12);
  });

  test("pie chart shows filtered catch shares, keeps rates separate, and opens supporting trips", async ({page}) => {
    await seedComparisons(page);
    await page.setViewportSize({width:320,height:800});
    await page.goto("/stats?month=July");
    const pie = page.getByRole("button",{name:"Pie chart",exact:true}), result = page.locator("#comparisonBuilderTable");
    await expect(pie).toHaveCount(0);
    await page.locator("#statsCompareMetricSelect").selectOption("fish");
    await expect(pie).toBeVisible();
    await pie.click();
    await expect(result.getByRole("img",{name:"Pie chart. Landed: 5 total in these groups"})).toBeVisible();
    await expect(result.locator("path")).toHaveCount(2);
    const top = result.getByRole("button",{name:/Chartreuse.*4 · 80%/});
    await top.focus(); await page.keyboard.press("Enter");
    await expect(page.locator("#workSources [data-view-trip]")).toHaveCount(2);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await result.locator(".work-pie svg").evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(180);
    await page.setViewportSize({width:1440,height:900});
    const pieWidth = await result.locator(".work-pie svg").evaluate(el => el.getBoundingClientRect().width);
    expect(pieWidth).toBeGreaterThanOrEqual(270);
    const legend = await result.locator(".work-pie-legend button").evaluateAll(buttons => buttons.map(button => {
      const box = button.getBoundingClientRect();
      return {left:box.left,top:box.top,width:box.width};
    }));
    expect(legend[1].left).toBeGreaterThan(legend[0].left);
    expect(Math.abs(legend[1].top - legend[0].top)).toBeLessThan(1);
    expect(legend[0].width).toBeLessThan(400);
    await page.getByRole("button",{name:"Fish & size",exact:true}).click();
    await expect(pie).toHaveCount(0);
    const species = result.getByRole("row").filter({hasText:"Walleye"});
    await expect(species.locator("td").first()).toHaveText("5");
    await page.locator("#statsCompareMetricSelect").selectOption("lost");
    await expect(species.locator("td").first()).toHaveText("0");
    await species.getByRole("button",{name:"Walleye",exact:true}).click();
    await expect(page.locator("#workSources [data-view-trip]")).toHaveCount(2);
  });

  test("Personal Bests filters and Leaderboard metrics fit beside and below the sidebar", async ({page}) => {
    await seedComparisons(page);
    await page.setViewportSize({width:768,height:840});
    await page.goto("/bests");
    await expect(page.locator("#bestsRankFilter")).toBeVisible();
    expect(await page.locator(".personal-bests-tools").evaluate(el => el.getBoundingClientRect().right <= innerWidth)).toBe(true);
    await page.goto("/leaderboard");
    const metrics = page.locator("#statsLureLeaderboard .leaderboard-metrics").first();
    await expect(metrics).toBeVisible();
    for (const width of [1024,768,390,320]) {
      await page.setViewportSize({width,height:840});
      expect(await metrics.evaluate(el => {
        const box = el.closest("details").getBoundingClientRect();
        return [...el.querySelectorAll("span")].every(label => {
          const r = label.getBoundingClientRect();
          return r.left >= box.left && r.right <= box.right && label.scrollWidth <= label.clientWidth+1;
        });
      }),`all ranking measures at ${width}px`).toBe(true);
    }
  });

  test("typed questions open the matching comparison and say how they were read", async ({ page }) => {
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await seedComparisons(page);
    await page.goto("/stats", { waitUntil: "domcontentloaded" });
    const ask = page.getByRole("searchbox", { name: "Ask your logbook" });
    const answer = page.locator("#statsAskResult");

    await ask.fill("chartreuse vs blue lures");
    await ask.press("Enter");
    await expect(answer).toContainText("Chartreuse is higher");
    await expect(answer.locator(".work-bar small")).toHaveText(["2 trips · 8 h","1 trip · 4 h"]);
    await expect(page.locator("#statsCompareBySelect")).toHaveValue("lureColorFamily");
    await expect(page.locator("#workA")).toHaveValue("Chartreuse");
    await expect(page.locator("#workB")).toHaveValue("Blue");
    await expect(page.locator("#advancedStatsPanel")).not.toHaveAttribute("open", "");
    await answer.getByRole("button", { name: "See the full comparison" }).click();
    await expect(page.locator("#advancedStatsPanel")).toHaveAttribute("open", "");
    await expect(page.locator("#workReportTitle")).toHaveText("Color family");

    await ask.fill("top spoon lures");
    await page.getByRole("button", { name: "Show stats" }).click();
    await expect(page.locator("#statsLureTypeFilter")).toHaveValue("Spoon");
    await expect(answer.getByRole("listitem").filter({ hasText: "Lure type: Spoon" })).toBeVisible();
    await expect(answer.locator(".work-bar strong")).toHaveText(["0.5 Fish / hr","0.25 Fish / hr"]);

    await page.getByText("More filters", { exact: true }).click();
    await page.locator("#statsLureTypeFilter").selectOption("All lure types");
    await expect(answer).toBeEmpty();

    const guide = page.locator("#statsAskGuide");
    await guide.getByText("How to ask",{ exact:true }).click();
    await expect(guide.getByRole("heading", { name: "What isn’t supported" })).toBeVisible();
    await expect(guide.getByRole("heading", { name: "Glossary" })).toBeVisible();
    await guide.getByRole("button", { name: "top lures", exact: true }).click();
    await expect(ask).toHaveValue("top lures");
    await expect(answer.locator(".work-bar strong")).toHaveText(["0.5 Fish / hr","0.25 Fish / hr"]);
    await expect(page.locator("#statsAskForm")).toBeInViewport();

    await ask.fill("lures except blue");
    await ask.press("Enter");
    await expect(answer).toContainText("not Blue");
    await expect(answer.locator(".work-bars")).toContainText("Chart Spoon");
    await expect(answer.locator(".work-bars")).not.toContainText("Blue Spoon");
    await ask.fill("now by month");
    await ask.press("Enter");
    await expect(answer.getByRole("listitem").filter({ hasText: "Building on: “lures except blue”" })).toBeVisible();
    await expect(answer).toContainText("not Blue");
    await expect(page.locator("#statsCompareSplitSelect")).toHaveValue("month");

    await ask.fill("pie chart of lures");
    await ask.press("Enter");
    await expect(answer.getByRole("listitem").filter({ hasText: "Chart: Pie chart" })).toBeVisible();
    await expect(answer.getByRole("img", { name: "Pie chart. Landed: 5 total in these groups" })).toBeVisible();
    await expect(answer.getByRole("button", { name: /Chart Spoon.*4 · 80%/ })).toBeVisible();
    await expect(page.locator("#statsCompareMetricSelect")).toHaveValue("fish");
    await ask.fill("as a table");
    await ask.press("Enter");
    await expect(answer.getByRole("listitem").filter({ hasText: "Chart: Table" })).toBeVisible();
    await expect(answer.getByRole("listitem").filter({ hasText: "Building on: “pie chart of lures”" })).toBeVisible();
    await expect(answer.locator(".work-table").getByRole("row").filter({ hasText: "Chart Spoon" })).toBeVisible();
    await ask.fill("line graph of lures");
    await ask.press("Enter");
    await expect(answer.locator(".work-ask-warning")).toContainText("A line chart needs groups in order");
    await expect(answer.locator(".work-bars")).toBeVisible();
    await ask.fill("line graph of fish by hour");
    await ask.press("Enter");
    await expect(answer.getByRole("listitem").filter({ hasText: "Chart: Trend line" })).toBeVisible();
    await expect(answer.locator(".work-line svg circle")).not.toHaveCount(0);
    await expect(answer.locator(".work-ask-warning")).toHaveCount(0);

    await ask.fill("list every fish");
    await ask.press("Enter");
    await expect(answer.locator(".work-ask-title span")).toHaveText("5 catches · newest first");
    await expect(answer.locator(".work-ask-list li").first()).toContainText("2026-07-08");
    await expect(answer.locator(".work-ask-list li")).toHaveCount(5);
    await answer.locator(".work-ask-list [data-view-trip]").first().click();
    await expect(page.locator("#tripSummaryTitle")).toHaveText("Trip-b");
    expect(pageErrors).toEqual([]);
  });
});
