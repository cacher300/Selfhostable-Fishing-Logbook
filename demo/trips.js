const king = "Chinook Salmon", laker = "Lake Trout", rainbow = "Rainbow Trout", brown = "Brown Trout";
const eye = "Walleye", bass = "Largemouth Bass", smallie = "Smallmouth Bass", perch = "Perch";
const point = (latitude, longitude) => ({ latitude, longitude });
const line = (comboId, lureId, details) => ({ comboId, lureId, ...details });
const fish = (time, species, rod, fow, depth, details) => ({ time, species, rod, fow, depth, ...details });
const miss = (time, species, rod, fow, depth, notes) => fish(time, species, rod, fow, depth, { lost: true, notes });
const weather = (weather, waterTemp, clarity, wind, waveHeight) => ({ weather, waterTemp, clarity, wind, waveHeight });
const front = (weatherFront, temperatureC, pressureHpa, pressureTrend, windSpeedMph, windDirectionDegrees, cloudCoverPercent) => ({
  weatherFront, weatherFrontSource: "automatic",
  weatherData: { timezone: "America/Toronto", frontAssessment: { value: weatherFront }, trend: { pressureTrend },
    tripWindow: { temperatureC, pressureHpa, windSpeedMph, windDirectionDegrees, cloudCoverPercent } }
});

const drift = {
  launch: "queenston", method: "Drifting", targetSpecies: brown, crew: ["dad"], point: point(43.24808, -79.05684),
  range: "14-23", lines: [line("spin", "roe", { rigging: "Other", riggingDetails: "Three way, 4 ft to the bag" }),
    line("jig", "peach", { beadCount: 1, beadAttachment: "Pegged", beadToHookDistance: "2" })]
};
const float = {
  launch: "queenston", method: "Float Fishing", targetSpecies: rainbow, crew: [], point: point(43.1718, -79.0565),
  range: "6-10", lines: [line("float", "pink", { beadCount: 2, secondBeadLureId: "peach", beadSpacing: "12",
    beadToHookDistance: "2", beadAttachment: "Pegged",
    floatRig: { mount: "Fixed", ratingGrams: "8", floatToHook: "9", shotPattern: "Bulk with droppers", leaderLength: "3", hookSize: "10", current: "Moderate" } })]
};
const riggers = [line("port", "glow", { distanceBehind: "25" }), line("star", "dots", { distanceBehind: "30" })];
const divers = [line("wire", "fly", { flasherId: "paddle", distanceBehind: "8" }), line("high", "berry", { distanceBehind: "10" })];
const kings = {
  launch: "dalhousie", method: "Trolling", targetSpecies: king, crew: ["dad"], spot: "shelf",
  range: "90-145", lines: [...riggers, ...divers]
};
const jig = {
  launch: "dalhousie", method: "Jigging", targetSpecies: laker, crew: [], spot: "shelf",
  range: "102-124", lines: [line("jig", "paddle", { rigging: "Jighead", riggingDetails: "3/4 oz, white" })]
};
const harnesses = [line("wire", "purple"), line("high", "black")];
const eyes = {
  launch: "colborne", method: "Trolling", targetSpecies: eye, crew: ["mitch"], spot: "hump", range: "59-72",
  lines: [...harnesses, line("board", "gold", { attachedWeightOz: "2" })]
};
const pads = {
  launch: "cottage", method: "Casting", targetSpecies: bass, crew: [], spot: "pads", range: "2-7",
  lines: [line("bass", "green", { rigging: "Texas", riggingDetails: "3/0 EWG, no weight" }), line("spin", "white", { rigging: "Wacky" })]
};
const bayRocks = {
  launch: "midland", method: "Casting", targetSpecies: smallie, crew: ["dad"], spot: "shoal", range: "8-19",
  lines: [line("spin", "tube", { rigging: "Jighead", riggingDetails: "3/16 oz inside the tube" }),
    line("bass", "split", { rigging: "Drop-shot", riggingDetails: "14 inches above the weight" })]
};
const bayWeeds = { ...pads, launch: "penetang", spot: "cabbage", range: "4-9" };
const pointJig = {
  launch: "cottage", method: "Jigging", targetSpecies: eye, crew: ["dad"], spot: "point", range: "13-22",
  lines: [line("spin", "split", { rigging: "Jighead", riggingDetails: "1/8 oz" }), line("jig", "minnow")]
};
const ice = {
  launch: "gilford", method: "Ice Fishing", targetSpecies: perch, crew: ["ben"], point: point(44.237, -79.5),
  range: "15-24", lines: [line("ice", "ice"), line("spin", "minnow")]
};
const fly = {
  launch: "elora", method: "Fly Fishing", targetSpecies: brown, crew: [], point: point(43.676, -80.444),
  range: "2-5", lines: [line("fly", "bugger")]
};

export const outings = [];
function trip(date, launchTime, linesPulledTime, plan, conditions, rating, title, notes, fish, changes) {
  outings.push({ date, launchTime, linesPulledTime, ...plan, ...conditions, rating, title, notes, fish, ...changes });
}

// 2024
trip("2024-03-09", "08:20", "11:45", drift, weather("Overcast", 37, "Green", "NE 9 kph"), 2,
  "First Drift", "Took half the morning to get the kicker going.", [
    fish("10:42", brown, "spin", 18, 17, { length: "21", notes: "Right on the seam" })
  ]);
trip("2024-04-27", "06:40", "10:10", kings, weather("Light Rain", 44, "Stained", "E 18 kph", 2), 1,
  "Salmon Troll but No Salmon", "One knockoff. Mud right out to 80.", [], { launch: "jordan", point: point(43.24, -79.38), range: "60-95" });
trip("2024-05-18", "05:50", "11:35", kings, weather("Fog", 49, "Green", "S 4 kph", 0.3), 3,
  "", "Couldn't see the pier till we were almost back.", [
    fish("06:21", laker, "port", 108, 93, { weight: "8.5", deepestRigger: true }),
    miss("07:14", king, "wire", 116, 62, "Straightened the swivel"),
    fish("09:56", king, "star", 121, 47, { weight: "11", kept: true, direction: "W", gpsSpeed: "2.5" })
  ]);
trip("2024-06-15", "11:30", "12:55", jig, weather("Sunny", 63, "Clear", "SW 5 kph", 0.5), 3,
  "Quick Jig", "", [fish("12:08", laker, "jig", 115, 105, { images: ["surfacing"], weight: "7" })]);
trip("2024-07-06", "06:15", "12:28", eyes, weather("Partly Cloudy", 71, "Clear", "W 12 kph", 1.2), 3,
  "Erie with Mitch", "All westbound. Lost both leads when we turned too tight.", [
    fish("07:34", eye, "wire", 63, 48, { kept: true, length: "19", direction: "W", lineOut: "90", gpsSpeed: "1.7" }),
    fish("07:41", eye, "high", 65, 44, { kept: true, weight: "3.1", direction: "W" }),
    fish("09:22", "White Bass", "board", 66, 32, { direction: "W" }),
    fish("10:10", eye, "wire", 62, 48, { kept: true, length: "22.5", direction: "W" })
  ]);
trip("2024-08-02", "18:42", "20:53", pads, weather("Sunny", 77, "Green", "NW 7 kph"), 2,
  "Bass Attempt", "Forgot the pliers at the dock.", [fish("20:14", bass, "spin", 4, 2, { images: ["first-bass"] })]);
trip("2024-08-03", "06:20", "09:05", pads, weather("Overcast", 75, "Green", "S 5 kph"), 3,
  "", "", [fish("06:35", bass, "bass", 3, 1, { weight: "2.1" }), fish("06:53", bass, "bass", 5, 2),
    fish("07:18", "Bluegill", "spin", 5, 3, { images: ["bluegill"] }), fish("08:50", bass, "spin", 6, 4, { length: "15" })],
  { crew: ["liv"] });
trip("2024-08-04", "19:10", "21:40", pointJig, weather("Sunny", 78, "Slightly Stained", "W 8 kph"), 2,
  "Last Night", "Found them too late.", [fish("21:22", eye, "spin", 17, 16, { images: ["little-eye"], length: "12" }),
    miss("21:30", eye, "spin", 17, 16, "Came off swinging it in")]);
trip("2024-08-17", "07:12", "11:46", bayRocks, weather("Partly Cloudy", 70, "Clear", "SW 11 kph", 0.8), 3,
  "Smallies Out of Midland", "Couldn't buy a bite on top. Dad found the first one dragging the drop shot back to the boat.", [
    fish("08:26", smallie, "bass", 16, 15, { length: "15.5" }),
    fish("09:11", smallie, "spin", 13, 13, { weight: "2.8" }),
    miss("09:24", smallie, "spin", 12, 11, "Jumped and threw the tube"),
    fish("10:40", smallie, "bass", 18, 17, { length: "17" })
  ]);
trip("2024-09-01", "05:40", "10:18", kings, weather("Mixed", 69, "Clear", "NW 16 kph", 1.7), 1,
  "", "Tangle at 7. Cut a pile of mono off the wire.", [miss("06:58", king, "port", 92, 65, "Ran through the diver")],
  { range: "76-110", point: point(43.259, -79.271), photos: [["chop", "08:36", "Wind picked up"]] });
trip("2024-11-16", "09:00", "13:20", drift, weather("Sunny", 49, "Clear", "N 11 kph"), 3,
  "", "Dad 2 me 0", [fish("09:52", brown, "jig", 16, 15, { weight: "5.2" }), fish("11:15", rainbow, "jig", 20, 18, { length: "25" })],
  { point: point(43.226292, -79.05658) });
trip("2024-12-07", "10:45", "12:12", float, weather("Snow", 42, "Green", "NW 19 kph"), 1,
  "Frozen Guides", "", []);

// 2025
trip("2025-01-25", "07:16", "14:05", ice, weather("Snow", 34, "Clear", "W 10 kph"), 3,
  "First Ice Trip", "Moved twice. All the bigger ones were right under the little ones.", [
    fish("08:20", perch, "ice", 16, 12, { quantity: 5 }),
    fish("10:42", perch, "spin", 21, 21, { kept: true, quantity: 3 }),
    fish("11:19", perch, "ice", 22, 21, { kept: true, length: "12.25" }),
    fish("12:37", perch, "ice", 23, 19, { quantity: 4 })
  ]);
trip("2025-03-22", "07:45", "11:52", drift, weather("Partly Cloudy", 38, "Slightly Stained", "SW 8 kph"), 3,
  "Bags Finally Worked", "", [fish("08:11", brown, "spin", 21, 20, { length: "23" }),
    fish("08:44", brown, "spin", 18, 17, { weight: "6.7" }), miss("10:09", rainbow, "jig", 19, 18, "Jumped twice")]);
trip("2025-04-19", "06:21", "09:15", kings, weather("Overcast", 42, "Slightly Stained", "NE 15 kph", 1.5), 2,
  "Bar", "Just a coho on the little orange spoon.", [
    fish("07:16", "Coho Salmon", "high", 55, 21, { length: "20", kept: true, lineOut: "51", dipseySetting: "3" })
  ], { launch: "bar", spot: "bar", lines: [...riggers, line("high", "orange")], range: "42-78" });
trip("2025-05-10", "05:43", "10:48", kings, weather("Sunny", 48, "Green", "S 3 kph", 0.2), 4,
  "", "Both rods went while Dad was still setting the other side.", [
    fish("05:55", king, "port", 96, 42, { weight: "14.3", ballSpeed: "2.3", ballTemp: "45", gpsSpeed: "2.6", direction: "E" }),
    fish("05:57", king, "star", 96, 39, { weight: "8.2", kept: true, direction: "E" }),
    fish("06:31", "Coho Salmon", "high", 104, 27, { length: "19", kept: true }),
    fish("08:02", laker, "wire", 111, 82, { weight: "12.2", lineOut: "195", dipseySetting: "1" }),
    miss("09:20", king, "port", 118, 53, "Got the net stuck on the release")
  ], { photos: [["cannon", "09:56", "Finally got the new base on"]] });
trip("2025-05-23", "17:41", "20:40", fly, weather("Light Rain", 56, "Slightly Stained", "W 6 kph"), 2,
  "After Work", "One little one in the tailout.", [fish("19:12", brown, "fly", 4, 2, { length: "12", flyPresentation: "Swing" })],
  { conditions: { waterLevel: "High", flyHatch: "A few caddis right before dark" } });
trip("2025-06-14", "08:17", "11:56", jig, weather("Sunny", 61, "Clear", "E 4 kph", 0.2), 4,
  "Vertical", "Could watch them follow it up 30 feet. Had to reel faster than I thought.", [
    fish("08:41", laker, "jig", 113, 93, { weight: "9", images: ["deep-colour", "chrome"], retrieve: "Fast" }),
    fish("08:53", laker, "jig", 114, 104, { weight: "6.5" }), fish("09:19", laker, "jig", 117, 89),
    fish("10:40", laker, "jig", 122, 116, { length: "29" }), fish("11:10", laker, "jig", 115, 91, { weight: "7.3" })
  ]);
trip("2025-06-28", "16:03", "21:14", eyes, weather("Partly Cloudy", 68, "Green", "SW 9 kph", 0.8), 3,
  "", "Lead did nothing until the turn.", [
    fish("16:47", eye, "high", 63, 43, { kept: true, lineOut: "108", length: "20" }),
    fish("17:05", eye, "wire", 64, 50, { kept: true, length: "18" }),
    fish("20:36", eye, "core", 68, 26, { weight: "6.8", leadcoreColors: "5", lineBehindBoard: "155", direction: "SE" })
  ], { lines: [...eyes.lines, line("core", "melon", { hasLeadcore: true })] });
trip("2025-07-12", "05:19", "09:41", kings, weather("Fog", 72, "Clear", "SW 6 kph", 0.4), 1,
  "No Phish", "Marked bait at 82. Nothing on it.", []);
trip("2025-07-20", "12:12", "14:22", jig, weather("Partly Cloudy", 73, "Clear", "W 11 kph", 1), 3,
  "", "", [fish("12:36", laker, "jig", 120, 112, { images: ["net"], weight: "8.3" }),
    fish("13:27", laker, "jig", 114, 110, { images: ["tail"] }), miss("14:07", laker, "jig", 112, 101, "Shook it")]);
trip("2025-08-01", "18:36", "20:57", bayWeeds, weather("Overcast", 74, "Green", "W 6 kph", 0.3), 3,
  "Before Dark in Penetang", "Stopped to untangle Mitch's reel and my Senko swam off sideways.", [
    fish("19:07", bass, "bass", 6, 3, { length: "16", images: ["evening"] }),
    fish("20:23", bass, "spin", 8, 5, { weight: "2.4" })
  ], { crew: ["mitch"] });
trip("2025-08-02", "06:03", "11:24", bayRocks, weather("Sunny", 71, "Crystal Clear", "N 7 kph", 0.5), 4,
  "", "Three fish followed the first one up. Kept the boat in 22 and cast back onto the step.", [
    fish("06:39", smallie, "spin", 11, 10, { length: "16" }),
    fish("06:44", smallie, "bass", 14, 13, { weight: "3.2" }),
    fish("07:12", smallie, "spin", 13, 12, { length: "17.5", weight: "3.1", images: ["shoal"] }),
    miss("08:21", smallie, "bass", 18, 17, "Broke off on the rocks"),
    fish("09:10", smallie, "spin", 19, 18, { length: "14" }),
    fish("10:43", smallie, "bass", 21, 20, { weight: "3.8", length: "18.5" })
  ], { launch: "penetang", spot: "ledge", range: "10-22", crew: ["mitch"] });
trip("2025-08-04", "06:42", "08:10", bayWeeds, weather("Partly Cloudy", 73, "Green", "S 4 kph", 0.2), 2,
  "One Before Checkout", "Had to leave just as they started coming up.", [
    miss("07:41", bass, "bass", 5, 0, "Missed it twice"),
    fish("07:54", bass, "bass", 5, 0, { images: ["topwater"], length: "14" })
  ], { lines: [line("bass", "popper")] });
trip("2025-08-17", "17:20", "20:52", pads, weather("Sunny", 76, "Green", "S 5 kph"), 3,
  "Back at the Cottage", "Water about a foot lower. Ran out of white ones.", [
    fish("17:38", bass, "spin", 4, 2, { images: ["weeds"] }), fish("18:02", bass, "spin", 5, 3, { length: "14" }),
    fish("19:51", bass, "bass", 3, 2, { weight: "3.7", images: ["docks"] }), fish("20:18", "Rock Bass", "spin", 5, 3)
  ], { crew: ["dad"], photos: [["pads", "17:26", "Still a lane through the middle"]] });
trip("2025-08-18", "06:12", "08:50", pointJig, weather("Fog", 74, "Green", "Calm"), 2,
  "", "", [fish("06:22", perch, "jig", 15, 14, { images: ["perch"] }),
    fish("07:15", eye, "spin", 19, 18, { length: "14", images: ["gold"] })]);
trip("2025-08-19", "18:39", "21:27", pointJig, weather("Mixed", 73, "Slightly Stained", "W 12 kph"), 4,
  "We Found Them", "Anchored one cast short of the weeds instead of drifting past every 2 min.", [
    fish("19:05", eye, "spin", 16, 15, { length: "18" }), fish("19:13", eye, "jig", 15, 14, { length: "15.5", kept: true }),
    fish("19:31", eye, "spin", 17, 16, { weight: "4.4" }), fish("19:43", eye, "spin", 17, 16, { length: "16", kept: true }),
    fish("19:47", perch, "jig", 15, 14), fish("20:16", eye, "spin", 16, 15, { length: "21" }),
    fish("20:40", eye, "jig", 16, 15, { length: "15", kept: true }), miss("21:01", eye, "spin", 15, 14, "Bit the tail off")
  ], { photos: [["rainbow", "18:53", "Waited out the rain at the dock"]] });
trip("2025-08-21", "09:05", "11:18", pads, weather("Sunny", 72, "Green", "NW 15 kph"), 1,
  "Prop", "Found the rock again. Made it back on the electric.", []);
trip("2025-08-21", "18:30", "19:45", pads, weather("Partly Cloudy", 73, "Green", "NW 10 kph"), 3,
  "Dock It Is", "Liv used up the last minnows while I took the prop off.", [
    fish("18:44", perch, "spin", 5, 4, { quantity: 3 }), fish("19:17", "Rock Bass", "spin", 5, 4)
  ], { method: "Bait Fishing", targetSpecies: perch, crew: ["liv"], point: point(44.119, -78.273),
    lines: [line("spin", "minnow", { personId: "liv", riggingDetails: "Under a red and white float" })] });
trip("2025-09-06", "05:55", "11:10", kings, weather("Overcast", 68, "Clear", "SW 13 kph", 1.4), 3,
  "", "Staging fish didn't want anything. Ran out another 4 miles.", [
    fish("09:06", rainbow, "high", 205, 41, { images: ["diver"], weight: "6", lineOut: "115", dipseySetting: "3", gpsSpeed: "2.8" }),
    fish("09:55", "Coho Salmon", "star", 213, 63, { length: "23", kept: true })
  ], { crew: ["mitch"], point: point(43.36, -79.273), range: "65-215" });
trip("2025-10-25", "08:32", "10:12", float, weather("Overcast", 57, "Green", "N 13 kph"), 3,
  "", "Peach bead on the bottom.", [fish("09:01", rainbow, "float", 9, 8, { length: "26" }), miss("09:55", rainbow, "float", 8, 7, "Bent hook")]);
trip("2025-11-29", "08:15", "12:22", drift, weather("Snow", 44, "Stained", "W 16 kph"), 1,
  "Chocolate Milk", "Should've stayed in bed", [], { point: point(43.17836, -79.05493) });

// 2026
trip("2026-02-07", "08:14", "12:56", ice, weather("Sunny", 34, "Clear", "N 12 kph"), 3,
  "", "Ben had a pike follow one to the hole.", [fish("08:54", perch, "spin", 18, 17, { quantity: 4 }),
    fish("09:22", perch, "ice", 18, 18, { quantity: 6, kept: true }), miss("10:04", "Northern Pike", "spin", 18, 9, "Cut clean"),
    fish("11:15", perch, "ice", 19, 18, { length: "11.5", kept: true })]);
trip("2026-03-14", "07:35", "12:11", drift, weather("Overcast", 38, "Green", "S 7 kph"), 4,
  "Brown Trout Drift #5", "Three passes down the same seam. Dad's fish had a lamprey mark on the tail.", [
    fish("08:09", brown, "spin", 18, 17, { weight: "7.2", length: "25" }),
    fish("08:42", brown, "jig", 19, 18, { weight: "10.6", length: "29.5", notes: "New best for Dad" }),
    miss("09:27", brown, "spin", 17, 16, "Rolled beside the motor"), fish("10:15", rainbow, "spin", 21, 19, { length: "27" })
  ], { conditions: front("pre-front", 4, 1009, "Falling", 4.4, 180, 94) });
trip("2026-04-03", "08:44", "11:06", drift, weather("Partly Cloudy", 40, "Clear", "NW 12 kph"), 2,
  "", "One on the first pass then nothing", [fish("08:56", brown, "jig", 16, 15, { length: "20.5" })],
  { point: point(43.19672, -79.05169) });
trip("2026-04-25", "06:36", "10:46", kings, weather("Partly Cloudy", 45, "Stained", "E 10 kph", 1), 3,
  "Shake Down", "Trim gauge still doesn't work. Orange off the board was good.", [
    fish("07:23", "Coho Salmon", "board", 39, 12, { length: "19", lineBehindBoard: "105", kept: true }),
    fish("08:10", brown, "board", 36, 12, { length: "24", weight: "5.6", gpsSpeed: "2.1" }),
    fish("09:41", laker, "star", 58, 51, { weight: "7.2" })
  ], { launch: "jordan", point: point(43.229, -79.399), range: "30-65", lines: [...riggers, line("board", "orange", { attachedWeightOz: "1" })] });
trip("2026-05-09", "05:48", "09:20", kings, weather("Sunny", 48, "Green", "S 4 kph", 0.3), 2,
  "", "Lots of boats. Pulled at 9 and went looking for lakers.", [
    miss("06:05", king, "star", 78, 32, "Popped off"), fish("07:52", laker, "wire", 89, 75, { length: "28", lineOut: "165" })
  ], { launch: "bar", spot: "bar", range: "70-95", photos: [["flat", "08:20", "Lake went flat"]] });
trip("2026-05-09", "09:55", "11:30", jig, weather("Sunny", 49, "Green", "SW 5 kph", 0.3), 3,
  "Quick Jig", "", [fish("10:11", laker, "jig", 110, 105, { images: ["mesh"], weight: "8.1" }),
    fish("10:49", laker, "jig", 112, 92, { weight: "5.4" })], { launch: "bar", point: point(43.316, -79.097) });
trip("2026-05-24", "05:25", "11:40", kings, weather("Sunny", 53, "Clear", "W 8 kph", 0.7), 4,
  "Finally a Decent King", "Dad had to back up all the way to the windshield so I could reach it. 2 trips to the scale to make sure.",
  [fish("05:59", king, "port", 115, 46, { personId: "dad", weight: "21.75", length: "38", images: ["king"], ballTemp: "46", ballSpeed: "2.4", gpsSpeed: "2.6", direction: "W", notes: "First one over 20 in our boat" }),
    fish("06:50", "Coho Salmon", "high", 122, 30, { kept: true, length: "22", lineOut: "75" }),
    miss("07:07", king, "port", 128, 50, "Bad knot"), fish("08:36", king, "star", 135, 58, { length: "31", weight: "12.4", deepestRigger: true }),
    fish("10:45", laker, "wire", 105, 86, { weight: "9.2", dipseySetting: "1", lineOut: "205" })],
  { profile: [[0, 53], [20, 51], [40, 47], [60, 44], [80, 42], [100, 41]],
    conditions: front("no-front", 15, 1018, "Steady", 5, 270, 12) });
trip("2026-06-04", "18:37", "20:45", fly, weather("Sunny", 61, "Clear", "SW 6 kph"), 3,
  "", "Two on the swing. Nothing rising till we left.", [fish("19:32", brown, "fly", 3, 2, { length: "13", flyPresentation: "Swing" }),
    fish("19:49", brown, "fly", 4, 2, { length: "16", flyPresentation: "Swing" })], { conditions: { waterLevel: "Normal", flyHatch: "Sulphurs" } });
trip("2026-06-20", "06:40", "10:15", eyes, weather("Sunny", 66, "Clear", "N 8 kph", 0.6), 2,
  "Scouting", "All the marks were right on bottom off Maitland.", [fish("09:22", eye, "wire", 69, 63, { length: "20.5", kept: true, lineOut: "139" })],
  { launch: "maitland", point: point(42.78, -79.571) });
trip("2026-07-04", "05:21", "11:55", kings, weather("Partly Cloudy", 69, "Clear", "SE 11 kph", 1), 3,
  "Steelhead Troll", "Ran the small spoons way up high. Lost one on the cheater while I was clearing the diver.", [
    fish("06:16", rainbow, "port", 180, 31, { cheater: true, ballDepth: "65", weight: "5.4", direction: "E", gpsSpeed: "2.9" }),
    miss("06:25", rainbow, "high", 185, 33, "Jumped into the other line"),
    fish("08:36", rainbow, "core", 219, 25, { length: "26", leadcoreColors: "5", lineBehindBoard: "160" }),
    { ...miss("09:51", rainbow, "port", 192, 34, "Slack line"), cheater: true },
    fish("10:42", king, "star", 170, 69, { weight: "9.3", direction: "SW", ballTemp: "45.5", ballSpeed: "2.6" })
  ], { targetSpecies: rainbow, point: point(43.353, -79.313), range: "165-225", crew: ["mitch", "liv"],
    lines: [line("port", "scale", { hasCheater: true, cheaterLureId: "berry" }), riggers[1], line("core", "melon", { hasLeadcore: true }), line("high", "silver")],
    profile: [[0, 69], [20, 67], [40, 61], [50, 54], [60, 48], [70, 45], [90, 43]] });
trip("2026-07-10", "14:20", "19:36", eyes, weather("Sunny", 73, "Green", "SW 12 kph", 1.1), 3,
  "Erie Limit Mission", "Not quite. Purple on the inside rod all afternoon.", [
    fish("14:58", eye, "wire", 61, 44, { kept: true, length: "19", lineOut: "94", gpsSpeed: "1.9" }),
    fish("15:23", eye, "wire", 62, 44, { kept: true, length: "22" }), fish("15:29", "White Bass", "board", 64, 30),
    fish("17:12", eye, "high", 68, 49, { length: "15" }), miss("18:25", eye, "wire", 65, 45, "Didn't get the net out in time"),
    fish("19:08", eye, "wire", 63, 44, { kept: true, weight: "3.5", lineOut: "94", dipseySetting: "1.5" })
  ], { experiment: "blades", conditions: front("no-front", 26, 1016, "Steady", 7.5, 225, 16) });
trip("2026-07-11", "05:52", "13:16", eyes, weather("Sunny", 74, "Green", "NE 6 kph", 0.4), 4,
  "Same Track as Yesterday", "Went right back over the trail on the graph. Swapped the harnesses over, still purple. Ben got the big one on the board.",
  [fish("06:18", eye, "wire", 62, 47, { length: "20", kept: true, direction: "W", lineOut: "96" }),
    fish("06:24", eye, "wire", 64, 47, { length: "19.5", kept: true, direction: "W", gpsSpeed: "1.8" }),
    fish("06:49", eye, "high", 65, 41, { length: "21", kept: true }), fish("07:08", perch, "wire", 62, 48, { length: "11" }),
    fish("07:52", eye, "board", 70, 33, { length: "28", weight: "8.1", lineBehindBoard: "120", notes: "Took a minute to get her going again" }),
    fish("08:14", eye, "wire", 68, 50, { length: "19", kept: true }), fish("08:17", eye, "high", 68, 45, { length: "18", kept: true }),
    miss("08:53", eye, "high", 67, 44, "At the boat"), fish("09:39", eye, "high", 63, 44, { weight: "3.4", kept: true }),
    fish("10:00", eye, "board", 65, 31, { length: "22", kept: true }), fish("10:41", eye, "high", 64, 43, { weight: "2.9", kept: true }),
    fish("11:25", eye, "wire", 63, 47, { length: "14" }), fish("12:01", eye, "high", 62, 44, { length: "21", kept: true }),
    fish("12:46", eye, "high", 64, 42, { length: "19", kept: true })],
  { crew: ["mitch", "ben"], experiment: "blades", photos: [["limit", "13:12", "Ten for the freezer"]],
    lines: [line("wire", "purple", { endTime: "09:10" }), line("high", "black", { endTime: "09:10" }), eyes.lines[2],
      line("wire", "black", { startTime: "09:14", changeNote: "Swapped blades", personId: "alex" }),
      line("high", "purple", { startTime: "09:16", changeNote: "Purple to starboard", personId: "mitch" })] });
trip("2026-07-12", "06:20", "07:18", eyes, weather("Overcast", 73, "Green", "SW 23 kph", 2.5), 1,
  "Too Rough", "Turned around. Breakfast in town instead.", [], { conditions: front("post-front", 20, 1015, "Rising", 14.3, 225, 95) });
trip("2026-07-18", "10:45", "14:10", jig, weather("Sunny", 75, "Clear", "SW 4 kph", 0.2), 4,
  "", "Out of white tails. Last two ate the split tail.", [
    fish("11:04", laker, "jig", 119, 116, { weight: "8.6", images: ["spots"] }),
    fish("11:56", laker, "jig", 117, 102, { images: ["sun"], length: "28" }),
    miss("12:17", laker, "jig", 114, 107, "Tore the plastic"),
    fish("13:08", laker, "jig", 113, 109, { weight: "6" }), fish("13:55", laker, "jig", 118, 98, { weight: "7.2" })
  ], { lines: [{ ...jig.lines[0], endTime: "12:18" }, line("jig", "split", { startTime: "12:21", changeNote: "Last white one gone", rigging: "Jighead" })] });
trip("2026-07-25", "06:18", "10:52", bayRocks, weather("Sunny", 70, "Clear", "SW 12 kph", 1), 3,
  "Back to Split Rock", "Same rock Dad marked two summers ago. All the bites came on the shady side.", [
    fish("06:57", smallie, "bass", 15, 14, { weight: "2.7" }),
    fish("07:34", smallie, "spin", 12, 12, { length: "19.25", weight: "4.35", notes: "Spit up two little crayfish in the net" }),
    fish("08:12", smallie, "spin", 14, 13, { length: "16" }),
    fish("09:46", smallie, "bass", 18, 17, { weight: "2.1" })
  ]);
trip("2026-08-01", "04:58", "10:50", kings, weather("Overcast", 74, "Clear", "N 8 kph", 0.9), 3,
  "", "Glow went twice in the dark. Switched sides at 7.", [
    fish("05:17", king, "port", 132, 75, { weight: "16.2", ballSpeed: "2.2", gpsSpeed: "2.6", ballTemp: "47", direction: "W" }),
    miss("05:42", king, "port", 137, 77, "Gone after the first run"),
    fish("07:36", laker, "wire", 121, 102, { lineOut: "245", dipseySetting: "1", weight: "11.2" }),
    fish("09:09", king, "port", 138, 79, { length: "29", deepestRigger: true, ballTemp: "46", gpsSpeed: "2.5", direction: "E" })
  ], { experiment: "spoons", photos: [["rigger", "07:18", "Back down at 75"]],
    lines: [{ ...riggers[0], endTime: "07:00" }, { ...riggers[1], endTime: "07:02" }, ...divers,
      line("port", "dots", { startTime: "07:05", changeNote: "Swapped with starboard" }),
      line("star", "glow", { startTime: "07:08", changeNote: "Glow to the right" })],
    profile: [[0, 74], [30, 72], [50, 67], [60, 60], [70, 51], [80, 46], [100, 43]],
    conditions: front("pre-front", 22, 1010, "Falling", 5, 0, 90) });
trip("2026-08-15", "14:23", "17:48", bayWeeds, weather("Mixed", 72, "Slightly Stained", "NW 17 kph", 1.2), 3,
  "", "Too windy to run out to the rocks. Liv got the best one skipping under the last dock.", [
    fish("14:58", bass, "bass", 7, 5, { length: "13" }),
    fish("15:25", bass, "spin", 6, 3, { weight: "2.3" }),
    miss("16:17", bass, "bass", 9, 6, "Buried in the cabbage"),
    fish("17:32", bass, "spin", 5, 2, { length: "17", weight: "2.9", images: ["windward"] })
  ], { crew: ["liv"] });
trip("2026-08-21", "17:40", "20:04", pads, weather("Sunny", 75, "Green", "W 8 kph"), 3,
  "Before Supper", "Couple off the end of the dock. Ben forgot his licence so he had net duty.", [
    fish("17:56", bass, "bass", 4, 2, { weight: "2.2", images: ["lip"] }), fish("18:29", bass, "spin", 6, 2),
    fish("19:54", bass, "bass", 5, 3, { length: "16.5" })
  ]);
trip("2026-08-22", "06:16", "11:47", pads, weather("Partly Cloudy", 73, "Green", "SW 10 kph"), 4,
  "", "Ben got his licence. Beat me 5 to 3.", [
    fish("06:33", bass, "spin", 4, 2, { images: ["lily"] }), fish("06:51", bass, "spin", 5, 3),
    fish("07:05", bass, "bass", 3, 1), fish("07:10", bass, "spin", 4, 2, { weight: "2.6" }),
    fish("08:41", bass, "bass", 4, 2, { weight: "4.25", length: "19", images: ["bucket"] }),
    fish("09:33", bass, "spin", 6, 4), miss("09:45", bass, "bass", 3, 2, "Wrapped the pad stems"),
    fish("10:16", "Rock Bass", "spin", 5, 3, { images: ["rock"] }), fish("11:05", bass, "bass", 4, 2)
  ], { crew: ["ben"] });
trip("2026-08-23", "13:15", "16:20", pads, weather("Sunny", 76, "Clear", "S 10 kph"), 3,
  "Off the Rocks", "", [fish("14:03", smallie, "spin", 11, 9, { images: ["bronze"], weight: "3.1" }),
    fish("15:47", perch, "spin", 14, 13, { images: ["stripes"] })],
  { spot: "point", targetSpecies: smallie, range: "9-15", lines: [line("spin", "tube", { rigging: "Jighead" })] });
trip("2026-08-24", "19:26", "22:11", pointJig, weather("Partly Cloudy", 74, "Green", "Calm"), 2,
  "", "Same cast as last summer but only crappie.", [fish("21:07", "Black Crappie", "spin", 14, 9, { length: "10", images: ["crappie"] })]);
trip("2026-08-25", "18:10", "21:35", pointJig, weather("Sunny", 73, "Green", "NE 7 kph"), 4,
  "Figured Out the Walters Again", "Needed to be another boat length out. Got 4 in about 15 minutes before dark.", [
    fish("18:54", eye, "spin", 19, 18, { length: "15", kept: true, images: ["supper"] }),
    fish("19:42", eye, "jig", 19, 19, { length: "21" }), fish("19:45", eye, "spin", 20, 18, { weight: "3.3" }),
    fish("19:53", eye, "spin", 19, 18, { length: "15.5", kept: true }), fish("19:56", eye, "jig", 18, 18, { length: "16", kept: true }),
    fish("20:33", eye, "spin", 20, 19, { length: "22" }), fish("21:04", "Muskie", "spin", 18, 10, { length: "39", images: ["muskie"], notes: "On the tiny jig. Dad got soaked releasing it." })
  ]);
trip("2026-08-26", "19:15", "21:02", pads, weather("Sunny", 73, "Green", "Calm"), 3,
  "Last Trip", "Missed the popper twice then ate the Senko.", [
    miss("19:47", bass, "bass", 3, 0, "Right beside the boat"), fish("19:49", bass, "spin", 3, 1, { weight: "2.9" }),
    fish("20:40", bass, "bass", 4, 0, { images: ["dusk"], length: "15" })
  ], { lines: [line("bass", "popper"), line("spin", "green", { rigging: "Wacky" })] });
trip("2026-09-05", "05:48", "10:20", kings, weather("Overcast", 68, "Green", "E 15 kph", 1.6), 1,
  "Boat Ride", "Only thing we caught was somebody else's leadcore.", [],
  { point: point(43.25, -79.288), range: "55-88" });
trip("2026-09-07", "15:56", "19:37", kings, weather("Sunny", 67, "Clear", "S 8 kph", 0.8), 3,
  "", "Both bites coming back in. Green dots again.", [
    fish("18:01", king, "star", 116, 68, { weight: "10.5", length: "30", images: ["dots"], direction: "S", ballSpeed: "2.4", ballTemp: "48", gpsSpeed: "2.7" }),
    fish("18:47", king, "wire", 98, 75, { weight: "15.6", dipseySetting: "1", lineOut: "175", direction: "S", gpsSpeed: "2.6" })
  ], { lines: [...riggers, line("wire", "fly", { flasherId: "white" }), divers[1]],
    profile: [[0, 67], [20, 66], [40, 63], [50, 59], [60, 52], [70, 47], [80, 44], [90, 43]],
    conditions: front("no-front", 21, 1019, "Steady", 5, 180, 14) });
trip("2026-09-12", "08:06", "13:36", jig, weather("Partly Cloudy", 66, "Clear", "NW 12 kph", 1.2), 3,
  "Deep", "Too much blowback with the 3/4. Went to an ounce and could feel bottom again.", [
    fish("09:22", laker, "jig", 143, 139, { weight: "10.2", images: ["follow", "deep"], notes: "Hit it on the drop" }),
    fish("11:10", laker, "jig", 151, 133, { length: "27", images: ["release"] }),
    miss("12:20", laker, "jig", 148, 123, "Almost had it"), fish("13:06", laker, "jig", 149, 143, { weight: "8" })
  ], { range: "135-155", point: point(43.302, -79.31), lines: [{ ...jig.lines[0], endTime: "08:55" },
    line("jig", "paddle", { startTime: "08:58", changeNote: "1 oz head", rigging: "Jighead", riggingDetails: "1 oz" })] });
trip("2026-09-19", "08:35", "12:08", bayRocks, weather("Overcast", 65, "Clear", "W 14 kph", 1.3), 2,
  "Fall Smallies", "Nothing up on the flat. Finally marked a little bunch at the bottom of the second drop.", [
    miss("10:49", smallie, "spin", 26, 25, "Came unbuttoned halfway up"),
    fish("11:21", smallie, "spin", 28, 27, { length: "18", weight: "3.6" })
  ], { launch: "penetang", spot: "ledge", range: "15-30", crew: [], method: "Jigging",
    lines: [line("spin", "split", { rigging: "Drop-shot", riggingDetails: "3/8 oz, nose hooked" })] });
trip("2026-09-27", "17:25", "19:18", jig, weather("Overcast", 63, "Green", "SE 5 kph", 0.5), 2,
  "Salmon Jigging", "Saw them rolling by the pier. One grabbed it halfway up.", [
    fish("18:43", king, "jig", 42, 21, { length: "33", weight: "14", retrieve: "Fast" })
  ], { targetSpecies: king, point: point(43.24, -79.265), range: "30-52", photos: [["grey", "17:42", "Just outside the pier"]] });
trip("2026-10-02", "19:04", "21:16", kings, weather("Partly Cloudy", 62, "Green", "NE 8 kph", 0.7), 1,
  "Off the Pier", "One swipe at the spoon right at my feet.", [miss("20:33", king, "spin", 15, 2, "Saw the back of it")],
  { method: "Shore Fishing", crew: [], point: point(43.214, -79.262), range: "10-18", lines: [line("spin", "glow")] });
trip("2026-11-21", "08:13", "11:45", drift, weather("Light Rain", 48, "Green", "SW 13 kph"), 3,
  "One More Before We Put It Away", "Dad got both on the peach bead. Left the net in his truck again.", [
    fish("08:54", brown, "jig", 17, 16, { length: "24", weight: "5.8" }), miss("09:17", rainbow, "spin", 18, 17, "Head shakes then gone"),
    fish("10:32", rainbow, "jig", 21, 20, { length: "28", weight: "8.1" })
  ], { point: point(43.22629, -79.05658), conditions: front("during-front", 7, 1005, "Falling", 8, 225, 100) });
