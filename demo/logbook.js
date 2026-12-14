import { defaultLogbook } from "../static/js/generated/logbook-schema-rules.js";
import { automaticSpotId, generatedTripTitle } from "../static/js/app-normalization.js";
import { automaticDriftId } from "../static/js/drifts.js";
import { clock } from "../static/js/stats-dimensions.js";
import { outings } from "./trips.js";

const point = (latitude, longitude) => ({ latitude, longitude });

function photo(category, key, name, captureDate, captureTime, coordinates) {
  return {
    id: `${category}-${key}`, category, filename: `${key}.webp`, name,
    mediaType: "image", mimeType: "image/webp",
    ...(captureDate && { captureDate, captureTime, coordinates })
  };
}

function featured(category, key, name) {
  const image = photo(category, key, name);
  return { media: [image], heroMediaId: image.id };
}

function inventory(book) {
  function lure(id, name, type, color, quantity, details = {}, pictured = true) {
    book.lures.push({ id, name, type, color, quantityAvailable: String(quantity),
      ...(pictured ? featured("lures", id, name) : { media: [] }), ...details });
  }
  lure("dots", "Green with Black Dots", "Spoon", "Chartreuse / black", 3, { spoonSize: "Standard", notes: "Bent the first one. Keep a spare in the boat." });
  lure("glow", "Green Moonshine", "Spoon", "Green / white", 2, { brand: "Moonshine", spoonSize: "Magnum", glow: true });
  lure("berry", "Purple DW", "Spoon", "Purple / pearl", 1, { brand: "Dreamweaver", spoonSize: "Small" });
  lure("silver", "Silver Dreamweaver", "Spoon", "Silver", 2, { brand: "Dreamweaver", spoonSize: "Standard" });
  lure("orange", "Orange Spoon", "Spoon", "Orange / gold", 1, { spoonSize: "Small" });
  lure("melon", "Watermelon", "Spoon", "Pink / green", 2, { spoonSize: "Small" });
  lure("scale", "Green Silver", "Spoon", "Green / silver", 1, { spoonSize: "Standard" });
  lure("fly", "Green Fly", "Flasher/Fly", "Green / pearl", 3, { notes: "23 inches to the back of the paddle" });
  lure("gold", "Gold 15 ft Stickbait", "Crankbait", "Gold / orange", 2, { divingDepth: "15" });
  lure("purple", "Purple Colorado Worm Harness", "Worm Harness", "Purple", 4, { bladeType: "Colorado" });
  lure("black", "Black Harness", "Worm Harness", "Black", 2, { bladeType: "Colorado" });
  lure("split", "Split-Tail", "Soft Plastic", "Smoke", 6, { softPlasticType: "Split/Fork Tail" });
  lure("white", "White Senko", "Soft Plastic", "White", 3, { brand: "Yamamoto", softPlasticType: "Stick Worm" });
  lure("popper", "Little Popper", "Topwater", "Frog", 1);
  lure("green", "Green Senko", "Soft Plastic", "Green pumpkin", 9, { brand: "Yamamoto", softPlasticType: "Stick Worm" }, false);
  lure("paddle", "White 3/4 oz Paddle Tail", "Swimbait", "Pearl", 5, { weight: "0.75" }, false);
  lure("tube", "Gobies", "Soft Plastic", "Smoke / copper", 7, { softPlasticType: "Tube" }, false);
  lure("peach", "Peach 8", "Bead", "Peach", 12, { beadSize: "8mm", beadFinish: "Matte" }, false);
  lure("pink", "Bubble Gum", "Bead", "Pink", 7, { beadSize: "10mm" }, false);
  lure("roe", "Chartreuse Bags", "Roe", "Chartreuse", 8, {}, false);
  lure("bugger", "Olive Woolly Bugger", "Fly", "Olive", 4, { flyCategory: "Streamer" }, false);
  lure("minnow", "Emerald Shiner", "Other", "Silver", 1, {}, false);
  lure("ice", "Tungsten Drop", "Jig", "Pink", 3, {}, false);
  book.flashers = [
    { id: "paddle", name: "Black / Chartreuse", type: "Paddle", color: "Black / green", quantityAvailable: "1", ...featured("flashers", "paddle", "Black Paddle") },
    { id: "white", name: "White Glow Paddle", type: "Paddle", color: "White / green", glow: true, quantityAvailable: "2", ...featured("flashers", "white", "Glow Paddle") }
  ];

  function combo(id, shortName, type, length, power, style, reel, line, weight, date, notes = "") {
    const rodId = `rod-${id}`, reelId = `reel-${id}`;
    book.rods.push({ id: rodId, shortName, type, length, power, name: id === "spin" ? "HMG" : shortName,
      action: style === "Linecounter" ? "Moderate" : "Fast", quantityAvailable: "1",
      ...(id === "spin" ? { brand: "Fenwick", ...featured("rods", "hmg", "Fenwick HMG") } : { media: [] }) });
    const lineHistory = [{ id: `${id}-${date}`, type: line, weight, spooledDate: date, discardedDate: "" }];
    book.reels.push({ id: reelId, shortName: reel, name: reel, style, lineHistory, quantityAvailable: "1",
      ...(id === "spin" ? featured("reels", "president", reel) : { media: [] }),
      ...(id === "port" && featured("reels", "sealine", reel)) });
    book.rodReelCombos.push({ id, rodId, reelId, shortName, notes });
  }
  combo("port", "Port Rigger", "Downrigging", "8'6\"", "Medium", "Linecounter", "Sealine 47H", "Mono", "20", "2024-03-24");
  combo("star", "Starboard Rigger", "Downrigging", "8'6\"", "Medium", "Linecounter", "Magda 30", "Mono", "20", "2024-03-24");
  combo("wire", "Wire Diver", "Dipsey", "10'6\"", "Heavy", "Linecounter", "Cold Water 303", "Wire", "30", "2024-04-02", "Twili Tip");
  combo("high", "Braid Diver", "Dipsey", "9'6\"", "MH", "Linecounter", "Convector 30", "Braid", "50", "2024-04-04");
  combo("board", "Yellow Board", "Downrigging", "8'6\"", "Medium", "Linecounter", "AccuDepth 27", "Mono", "12", "2024-05-12");
  combo("core", "5 Colour", "Downrigging", "9'", "Medium", "Linecounter", "Sealine 47 LC", "Leadcore", "18", "2025-04-22");
  combo("spin", "HMG", "Spinning", "7'", "Medium", "Spinning", "President 30", "Braid", "10", "2023-09-09", "8 lb fluoro for the river");
  combo("jig", "Laker Stick", "Spinning", "6'10\"", "MH", "Spinning", "Nasci 4000", "Braid", "20", "2024-05-10");
  combo("bass", "Dock Rod", "Baitcaster", "7'1\"", "MH", "Baitcaster", "SLX 150", "Braid", "30", "2024-05-26");
  combo("float", "Pin", "Centerpin", "13'", "Light", "Centerpin", "Aventa", "Mono", "10", "2024-10-08");
  combo("fly", "5 wt", "Fly", "9'", "5 wt", "Fly", "Crosswater", "Fly Line", "5", "2025-05-01");
  combo("ice", "Shorty", "Spinning", "28\"", "UL", "Spinning", "Sienna 500", "Mono", "4", "2025-01-12");
  for (const [id, date, brand, notes] of [
    ["port", "2025-04-12", "Berkley", "Nick in the last 60 ft after the tangle."],
    ["port", "2026-04-05", "Maxima", "Put 300 yds over the old backing."],
    ["spin", "2025-06-02", "PowerPro", "Moss green this time"]
  ]) {
    const history = book.reels.find(r => r.id === `reel-${id}`).lineHistory;
    const last = history.at(-1);
    last.discardedDate = date;
    history.push({ id: `${id}-${date}`, type: last.type, weight: last.weight, brand, spooledDate: date, discardedDate: "", notes });
  }
}

const positions = {
  port: { side: "Port", presentation: "Downrigger" },
  star: { side: "Starboard", presentation: "Downrigger" },
  wire: { side: "Port", presentation: "Low Diver", dipseyDiverColor: "Black" },
  high: { side: "Starboard", presentation: "High Diver", dipseyDiverColor: "Chartreuse" },
  board: { side: "Port", presentation: "Outside Board" },
  core: { side: "Starboard", presentation: "Outside Board" }
};

function library(book) {
  book.people = ["Alex", "Dad", "Mitch", "Liv", "Ben"].map(name => ({ id: name.toLowerCase(), name }));
  function water(id, name, latitude, longitude, launches) {
    book.locations.push({ id, name, coordinates: point(latitude, longitude),
      launches: launches.map(([id, name, lat, lon]) => ({ id, name, coordinates: point(lat, lon) })) });
  }
  water("ontario", "Lake Ontario", 43.37, -79.36, [
    ["dalhousie", "Port Dalhousie", 43.229, -79.264], ["jordan", "Jordan Harbour", 43.205, -79.37],
    ["bar", "Niagara-on-the-Lake", 43.27, -79.07]
  ]);
  water("erie", "Lake Erie", 42.76, -79.35, [
    ["colborne", "Port Colborne", 42.871, -79.25], ["maitland", "Port Maitland", 42.852, -79.57]
  ]);
  water("river", "Niagara River", 43.2, -79.05, [["queenston", "Queenston", 43.165, -79.052]]);
  water("rice", "Rice Lake", 44.155, -78.21, [["cottage", "Cottage Dock", 44.119, -78.273]]);
  water("georgian", "Georgian Bay", 45.02, -80.34, [
    ["midland", "Midland", 44.755, -79.884], ["penetang", "Penetanguishene", 44.771, -79.95]
  ]);
  water("simcoe", "Lake Simcoe", 44.43, -79.34, [["gilford", "Gilford", 44.23, -79.526]]);
  water("grand", "Grand River", 43.68, -80.44, [["elora", "Below Elora", 43.675, -80.443]]);
  book.spots = [
    ["shelf", "The Shelf", "Lake Ontario", 43.275, -79.32, 450],
    ["bar", "Outside the Bar", "Lake Ontario", 43.304, -79.052, 500],
    ["hump", "64 ft Hump", "Lake Erie", 42.783, -79.297, 400],
    ["pads", "Back of the Pads", "Rice Lake", 44.124, -78.263, 190],
    ["point", "Off the Point", "Rice Lake", 44.135, -78.245, 260],
    ["shoal", "Split Rock Shoal", "Georgian Bay", 44.815, -79.87, 250],
    ["cabbage", "Inside Weed Edge", "Georgian Bay", 44.785, -79.94, 200],
    ["ledge", "The Staircase", "Georgian Bay", 44.825, -79.9, 230]
  ].map(([id, name, lake, lat, lon, radiusMeters]) => ({ id, name, lake, coordinates: point(lat, lon), radiusMeters }));
  book.expeditions = [
    { id: "long", name: "August Long", destination: "Rice Lake", startDate: "2024-08-02", endDate: "2024-08-05", notes: "Borrowed the tin boat. Bring a longer cord for the charger next time." },
    { id: "bay", name: "Georgian Bay Long Weekend", destination: "Penetanguishene", startDate: "2025-08-01", endDate: "2025-08-04", notes: "Stayed with Mitch. Left the big net at home for once." },
    { id: "camp", name: "Dad's Week Off", destination: "Rice Lake", startDate: "2025-08-17", endDate: "2025-08-22", notes: "Same place as last year. The end of the dock is finally fixed." },
    { id: "erie", name: "Walleye Weekend", destination: "Port Colborne", startDate: "2026-07-10", endDate: "2026-07-12", notes: "Left the boat in overnight. Mitch brought enough crawlers for about a month." },
    { id: "cabin", name: "Back to Rice", destination: "Rice Lake", startDate: "2026-08-21", endDate: "2026-08-27", notes: "Ben up for the weekend, just us after Monday. Found the old channel again." }
  ];
  book.experiments = [
    { id: "blades", name: "Purple vs Black Blades", notes: "Same size Colorado, same length snell. Switch sides at lunch.", archived: true,
      variants: [{ id: "purple", name: "Purple" }, { id: "black", name: "Black" }] },
    { id: "spoons", name: "Does Glow Help After Sunrise?", notes: "Keep the riggers within 5 ft of each other. Swap rods on the way back.", archived: false,
      variants: [{ id: "glow", name: "Green Glow" }, { id: "dots", name: "Green Dots" }] }
  ];
  const checklist = (id, name, labels, done = []) => ({
    id, name, items: labels.map((label, i) => ({ id: `${id}-${i}`, label, done: done.includes(i) }))
  });
  const spread = (id, name, combos) => ({ id, name, spread: combos.map(comboId => ({ comboId, ...positions[comboId] })) });
  Object.assign(book.settings, {
    theme: "dark", defaultHomeLake: "Ontario", defaultPeople: ["alex"],
    homePort: { locationId: "ontario", launchId: "dalhousie" },
    trollingSpreads: [spread("kings", "Two Riggers & Two Divers", ["port", "star", "wire", "high"]),
      spread("eyes", "Erie", ["board", "core", "wire", "high"])],
    defaultTrollingSpreadId: "kings",
    savedSetups: [
      { id: "deep", name: "Jig the Shelf", method: "Jigging", rows: [{ comboId: "jig" }] },
      { id: "docks", name: "Docks and Weeds", method: "Casting", rows: [{ comboId: "bass" }, { comboId: "spin" }] },
      { id: "river", name: "Three Way", method: "Drifting", rows: [{ comboId: "spin" }] }
    ],
    defaultSavedSetupIds: { Jigging: "deep", Casting: "docks", Drifting: "river" },
    checklists: [
      checklist("launch", "Before Backing Down", ["Plug in", "Transom straps off", "Lifejackets, throw bag, whistle", "Bow line on", "Motor up", "Unplug trailer lights"]),
      checklist("big", "Big Lake", ["Check marine forecast", "Charge probe", "Spare releases", "Ice & cooler", "VHF", "Long net in the boat"], [1, 2]),
      checklist("winter", "Before It Freezes", ["Change lower unit oil", "Bring batteries inside", "Grease hubs", "New tip on the wire rod", "Dry out the spoon box"], [0, 1, 4])
    ]
  });
}

export default function createDemoLogbook() {
  const book = structuredClone(defaultLogbook);
  inventory(book);
  library(book);
  for (const day of outings) {
    const { date, launchTime, linesPulledTime, method, targetSpecies, waterTemp, weather, wind, waveHeight, notes } = day;
    const location = book.locations.find(l => l.launches.some(a => a.id === day.launch));
    const launch = location.launches.find(a => a.id === day.launch);
    const people = ["alex", ...day.crew].map(id => book.people.find(p => p.id === id));
    const experiment = book.experiments.find(e => e.id === day.experiment);
    const expedition = book.expeditions.find(e => date >= e.startDate && date <= e.endDate);
    const coordinates = day.point || book.spots.find(s => s.id === day.spot).coordinates;
    const trip = {
      id: `${date}-${launchTime.replace(":", "")}`, date, launchTime, linesPulledTime, people, method, targetSpecies,
      hours: (clock(linesPulledTime) - clock(launchTime)) / 60, tripRating: day.rating, isDraft: false,
      intent: experiment ? "experimental" : "serious",
      experimentIds: experiment ? [experiment.id] : [], expeditionId: expedition?.id || "",
      location: location.name, locationId: location.id, launch: launch.name, launchId: launch.id, coordinates,
      weather, wind, waterTemp: String(waterTemp), waterClarity: day.clarity, structure: day.range,
      waveHeight: String(waveHeight ?? ""), waveChop: waveHeight == null ? "" :
        book.settings.chopRanges.find(r => r.maxFeet === null || waveHeight <= r.maxFeet).id,
      probeTemperatureProfile: (day.profile || []).map(([depthFeet, temp]) => ({ depthFeet, temperature: String(temp) })),
      notes, notePhotos: [], gearUsed: [], catches: [], lostFish: [], ...day.conditions
    };
    trip.title = day.title || generatedTripTitle(trip, book.trips);
    for (const [key, time, caption] of day.photos || []) {
      trip.notePhotos.push({ ...photo("trip-photos", key, trip.title, date, time, coordinates), caption });
    }
    for (const [index, setup] of day.lines.entries()) {
      const { comboId, lureId, startTime = launchTime, endTime = linesPulledTime, ...details } = setup;
      const { rodId, reelId, shortName } = book.rodReelCombos.find(c => c.id === comboId);
      const line = {
        id: `${trip.id}-line-${index}`, comboId, rodId, reelId, lineLabel: shortName,
        personId: people[index % people.length].id, lureId, startTime, endTime,
        lureMinutes: clock(endTime) - clock(startTime), ...positions[comboId], ...details
      };
      if (line.flasherId) line.flasherMinutes = line.lureMinutes;
      if (experiment?.variants.some(v => v.id === lureId)) {
        line.experimentAssignments = [{ experimentId: experiment.id, variantId: lureId }];
      }
      trip.gearUsed.push(line);
    }
    for (const [index, event] of day.fish.entries()) {
      const { time, species, fow, depth, rod, images = [], lost, kept, cheater, ...details } = event;
      const line = trip.gearUsed.find(l => l.comboId === rod && l.startTime <= time && time <= l.endTime);
      const id = `${trip.id}-fish-${index}`;
      // Keep repeat passes close to their mark without stacking every pin on the same pixel.
      const [hour, minute] = time.split(":").map(Number);
      const fix = point(coordinates.latitude + (minute - 30) * 0.00004,
        coordinates.longitude + (hour - 12) * (method === "Drifting" ? 0.00002 : 0.00008));
      const photos = images.map(key => photo("catch-photos", key, `${species} - ${date}`, date, time, fix));
      const fish = {
        id, time, personId: line.personId, rodId: line.rodId, setupLineId: line.id,
        setupLineTarget: cheater ? "cheater" : "main", lureId: cheater ? line.cheaterLureId : line.lureId,
        flasherId: cheater ? "" : line.flasherId || "", presentation: cheater ? "Cheater" : line.presentation || "",
        rigging: line.rigging || "", riggingDetails: line.riggingDetails || "",
        coordinates: fix, photos, heroPhotoId: photos.at(-1)?.id || "", quantity: 1,
        ...(lost ? { possibleSpecies: species, released: false } : { species, released: !kept }),
        depthDown: String(depth), ...details
      };
      if (method === "Trolling") {
        fish.fowCaught = String(fow);
        if (cheater) fish.cheaterDepth = fish.depthDown;
        else if (line.presentation === "Downrigger") fish.ballDepth = fish.depthDown;
        else fish.estimatedLureDepth = fish.depthDown;
      } else fish.waterDepth = String(fow);
      fish.spotId = automaticSpotId(fish, book.spots);
      fish.spotAssignmentMode = "automatic";
      if (method === "Drifting") {
        fish.driftId = automaticDriftId(fish, book.drifts);
        fish.driftAssignmentMode = "automatic";
      }
      (lost ? trip.lostFish : trip.catches).push(fish);
    }
    book.trips.push(trip);
  }
  return book;
}
