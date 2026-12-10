// Offline, rule-based reader for typed stats questions. It only chooses existing
// workbench settings; every number still comes from stats-workbench-model.js.
import { catalog, colorFamilies, colorFamilyNames, contextFor, rounded, text } from "./stats-dimensions.js";
import { filterLabels, formatStat, statsDateOptions, statsFilterOptions, statsGroupNameLookup, whereDimension, whereReports } from "./stats-workbench-model.js";
import { dateKey, statsMonthNames } from "./stats-calendar.js";
import { convertUnitValue } from "./measurement-conversion.js";
import { language, translate, translateMetricLabel } from "./language.js";

const stem = w => w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? (w.endsWith("ies") ? `${w.slice(0,-3)}y` : w.slice(0,-1)) : w;
const rawWords = value => text(value).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/['’]/g,"")
  .replace(/colour/g,"color").replace(/\+/g," plus ").match(/\d+(?:\.\d+)?|[a-z]+/g) || [];
export const queryWords = value => rawWords(value).map(stem);
const keyOf = value => queryWords(value).join(" ");
const list = value => value.split("|");
const year = word => /^\d{4}$/.test(word) && +word > 1900 && +word < 2200 ? word : "";
const table = entries => Object.fromEntries(entries.flatMap(([phrases, meaning]) => list(phrases).map(p => [keyOf(p), meaning])));

const METRICS = {
  fishPerHour: "fish per hour|fish an hour|fish a hour|fish hour|per hour|fph|catch rate|hourly rate|hourly catch rate|rate|productive|most productive|productivity|fish per line hour|per line hour|catch per hour|hot bite|best bite|fish per rod hour|per rod hour|fish per rod|catch per rod hour",
  fish: "most fish|more fish|total fish|fish caught|fish landed|landed|catches|catch count|most catches|more catches|caught the most|most caught|caught most|haul|biggest haul|production|producer|top producer|best producer|most fish caught|land|lands the most|land the most|landed the most|most landed|catch the most|catches the most",
  strikes: "strike|bite|hit|most bites|most strikes|most hits|more bites|more strikes|strike count|bite count|hookup|hook up|takedown|knockdown|rip",
  strikesPerHour: "strikes per hour|bites per hour|hits per hour|bite rate|strike rate|hit rate|action|busiest|busy|most action|bite per hour",
  lost: "lost|lost fish|most lost|losses|lose|losing|dropped|drop|missed|miss|got off|came off|unbuttoned|break off|broke off|pulled hook|lost the most|lost most",
  landingPercentage: "landing|landing rate|landing percentage|landing percent|land rate|hookup rate|hook up rate|hookup ratio|conversion|conversion rate|landing ratio|percent landed|percent lost|percentage lost|loss rate|lost rate|percent of fish lost|percentage of fish lost|drop rate",
  fishPerTrip: "fish per trip|per trip|fish a trip|fish each trip|fish per day|per day|fish a day|per outing|fish per outing|average per trip|average catch|avg catch|catch per trip",
  skunk: "skunk|skunk rate|skunked|skunking|blanked|got skunked|zeroed",
  produce: "producing trips|consistency|consistent|most consistent|reliable|most reliable|dependable|reliability|success rate|trips with fish|productive trips",
  hours: "most hours|total hours|time spent|most used|most time|line hours|fishing hours|effort|most fished|used the most|used most|most popular|popular|favorite|favourite|go to|usage",
  trips: "most trips|trip count|most visited|visits|visited|most often|frequency|times fished",
  released: "released|most released|releases|catch and release|let go|threw back|tossed back|released fish",
  kept: "kept|keepers|keeper|most kept|kept fish|harvest|harvested|took home",
  releaseRate: "release rate|release percentage|percent released|release ratio|percentage released|percent kept|percentage kept|keep rate|kept rate|harvest rate|percent of fish kept|percentage of fish kept|percent of fish released",
  catchShare: "catch share|share of fish|share of catch|share|percent of fish|percent of catch",
  timeShare: "effort share|time share|share of time",
  efficiencyIndex: "efficiency|efficient|most efficient|efficiency index",
  medianLength: "median length|median size|typical size|typical length|median",
  meanLength: "average length|average size|avg size|avg length|mean length|mean size",
  maxLength: "longest|biggest|largest|big|big one|bigger|giant|monster|trophy|hog|pig|slob|toad|brute|whopper|lunker|beast|horse|personal best|pb|record fish|personal record|max length|maximum length|longest fish|biggest fish|largest fish|size record",
  maxWeight: "heaviest|fattest|fat|chunk|chunky|heavy|most weight|max weight|maximum weight|heaviest fish",
  minLength: "smallest|shortest|tiny|tiniest|dink|runt|peanut|little|baby|small|smallest fish|shortest fish|min length|minimum length",
  minWeight: "lightest|lightest fish|min weight|minimum weight",
  meanWeight: "average weight|avg weight|mean weight",
  medianWeight: "median weight|typical weight",
  targetRate: "target rate|target success rate|target hit rate"
};
const ASCENDING_METRICS = new Set(["minLength", "minWeight"]);
const FEWEST = {
  fish: "fewest fish|least fish|least productive|least caught|caught the least|fewest catches|worst producer",
  strikes: "fewest bites|fewest strikes|least bites|least strikes|fewest hits|least action",
  lost: "fewest lost|least lost|lost the least|fewest losses",
  strikesPerHour: "slow|slowest|dead|dead bite|tough|tough bite|slow bite|quiet|toughest|slowest bite"
};
// Count questions; they ask for totals unless a comparison is also named.
const WEAK = {
  fish: ["how many fish|number of fish|count|fish count|how many caught|how many did i catch|how many have i caught", true],
  trips: ["how many trips|how many days|how many outings|how many times|how often|often|frequently|number of trips|times out|days out|days on the water", true],
  hours: ["how many hours|how much time|how long did i fish|hours fished|time fished|time on the water|hours on the water|number of hours", true],
  strikes: ["how many bites|how many strikes|how many hits|number of bites|number of strikes", true],
  lost: ["how many lost|how many did i lose|how many got off|number lost|how many fish lost", true],
  kept: ["how many kept|how many did i keep|number kept", true],
  released: ["how many released|how many did i release|number released", true],
  meanLength: ["average|avg|mean", false]
};
const TOTAL = "how many|how much|total|totals|altogether|all together|sum|tally|in total|grand total|summary|overview|recap|numbers|sum up";
const BEST_TRIP = "best trip|best day|best outing|best fishing day|biggest day|top trip|best fishing trip|most fish in a day|most fish in one day|best single day|record day|best ever day|best ever trip";
// "Longest trip" reads per-trip fishing hours rather than fish length.
const TRIP_LENGTH = [["longest trip|longest outing|longest day|longest session|longest day on the water|most hours in a day|most hours in one day", 1],
  ["shortest trip|shortest outing|shortest day|shortest session|quickest trip", -1]];
// "Deepest", "coldest water", "windiest": the far end of a measured report among groups that produced fish.
const EXTREMES = [
  ["deepest|deepest depth|deepest bite|deepest catch|deepest strike|furthest down|farthest down", "depthDown", 1], ["shallowest|shallowest depth|shallowest bite|shallowest catch", "depthDown", -1],
  ["deepest water|deepest bottom|deepest spot", "fow", 1], ["shallowest water|shallowest bottom|skinniest water", "fow", -1],
  ["fastest|fastest speed|fastest troll|fastest trolling|top speed|highest speed", "gpsSpeed", 1], ["slowest speed|slowest troll|slowest trolling|lowest speed", "gpsSpeed", -1],
  ["warmest|hottest day|warmest day|hottest air|warmest air|hottest weather|warmest weather", "airTemp", 1], ["coldest|coldest day|coldest air|chilliest|coldest weather|chilliest day|coolest day", "airTemp", -1],
  ["warmest water|hottest water|warmest surface|warmest lake|warmest temp|hottest temp|highest temp|highest temperature|highest water temp", "waterTemp", 1],
  ["coldest water|coolest water|coldest surface|coldest lake|coldest temp|lowest temp|lowest temperature|lowest water temp", "waterTemp", -1],
  ["warmest ball temp|hottest ball temp|warmest down temp", "ballTemp", 1], ["coldest ball temp|coldest down temp|coolest ball temp", "ballTemp", -1],
  ["windiest|windiest day|strongest wind|most wind|highest wind|roughest wind", "windSpeed", 1], ["calmest|calmest day|lightest wind|least wind|lowest wind|weakest wind", "windSpeed", -1],
  ["gustiest|strongest gust|biggest gust|highest gust", "windGust", 1],
  ["roughest|choppiest|roughest water|roughest day|biggest waves|biggest wave|largest waves|highest waves|tallest waves", "waveHeight", 1],
  ["calmest water|flattest|flattest water|smallest waves|smallest wave|lowest waves|glass calm", "waveHeight", -1],
  ["highest pressure|highest barometer|highest barometric pressure", "pressure", 1], ["lowest pressure|lowest barometer|lowest barometric pressure", "pressure", -1],
  ["earliest|earliest bite|earliest fish|earliest catch|earliest strike|earliest hour", "hour", -1], ["latest bite|latest fish|latest catch|latest strike|latest hour", "hour", 1],
  ["longest setback|farthest back|furthest back|longest lead", "distanceBehind", 1], ["shortest setback|shortest lead|closest to the ball", "distanceBehind", -1],
  ["most line out|longest line out", "lineOut", 1], ["least line out|shortest line out", "lineOut", -1],
  ["most humid|highest humidity", "humidity", 1], ["lowest humidity|least humid", "humidity", -1],
  ["heaviest jighead|heaviest jig head|heaviest sinker|heaviest rig weight|heaviest bullet weight", "riggingWeight", 1],
  ["lightest jighead|lightest jig head|lightest sinker|lightest rig weight|lightest bullet weight", "riggingWeight", -1],
  ["biggest bead|largest bead|biggest beads|largest beads", "lureBeadSize", 1], ["smallest bead|smallest beads|tiniest bead", "lureBeadSize", -1],
  ["deepest diving|deepest diving crankbait|deepest running crankbait", "lureDivingDepth", 1], ["shallowest diving|shallowest diving crankbait", "lureDivingDepth", -1],
  ["longest rod|longer rod", "rodLength", 1], ["shortest rod|shorter rod", "rodLength", -1],
  ["heaviest line|strongest line|heaviest pound test", "reelLineTest", 1], ["lightest line|lightest pound test|thinnest line", "reelLineTest", -1]
];
const EXTREME_ORDER = new Set(["highest", "lowest", "maximum", "minimum"].map(stem));
const CUE_REPORTS = { weight: "weight|weights|how heavy|fish weight", length: "length|lengths|fish length|how long|how big|how large" };
const UNIT_CUES = { weight: "pound|lb|lbs|kg|kilo|kilogram|ounce|oz|weigh|weighed|weighing|gram|by weight|pounder|in pounds|in lbs|in kg", length: "inch|inches|cm|mm|centimeter|millimeter|by length|incher|in inches|in cm" };
const REPORTS = {
  lure: "lure|bait|which lure|what lure|what to use|what should i use|what to run|what should i run|what to throw|what to troll|what worked|what works|gear|tackle",
  lureColor: "color|exact color|lure color|shade",
  lureColorFamily: "color family|lure color family|family|color group",
  lureType: "type of lure|kind of lure|lure style|lure type|type|style|kind",
  lureSubtype: "subtype|lure subtype|sub type",
  lureSize: "size of lure|lure size|jig size|bait size",
  lureWeight: "lure weight|weight of lure|spoon weight|bait weight",
  lureTypeWeight: "weight by lure type|lure type weight|jig weight|weight of jig|jig weights",
  lureBeadSize: "bead size|bead sizes|size of bead|size of beads|bead diameter",
  lureSpoonSize: "spoon size|spoon sizes|size of spoon|size of spoons",
  lureDivingDepth: "diving depth|dive depth|rated depth|crankbait depth|diving range|dive range",
  riggingWeight: "jighead weight|jig head weight|sinker weight|bullet weight|nail weight|drop shot weight|dropshot weight|carolina weight|rig weight|rigging weight|weight of jighead|jighead size|jig head size",
  riggingHook: "hook size|hook sizes|size of hook|rig hook|rig hook size|hook",
  lureFlyPattern: "fly pattern|fly patterns|pattern of fly",
  lureHookSize: "fly hook|fly hook size|fly hook sizes|fly size",
  lureGlow: "glow or not",
  lureBrand: "brand|lure brand|maker|manufacturer|company",
  bladeType: "blade|blade type|blade style",
  rigging: "rig|rigging",
  rod: "rod|rod and reel|combo|rod combo|outfit",
  rodType: "rod type|type of rod|kind of rod",
  rodPower: "rod power|power",
  rodAction: "rod action",
  rodLength: "rod length|length of rod|rod size|rod lengths",
  rodFlyWeight: "fly rod weight|rod weight|fly rod wt|rod wt",
  reel: "reel|which reel",
  reelStyle: "reel style|reel type|type of reel|kind of reel",
  reelSize: "reel size|size of reel|reel sizes",
  reelGearRatio: "gear ratio|reel ratio|reel gear ratio|retrieve ratio|reel speed",
  reelLineType: "line type|type of line|kind of line|line material|fishing line|spooled line",
  reelLineTest: "line test|pound test|lb test|line strength|line class|line weight|line rating",
  species: "species|what fish|which fish|fish species|kind of fish|type of fish|what species|which species|what did i catch|what i caught|what was caught|what kind",
  lostSpecies: "lost species|what got away|lost fish species|got away|what did i lose|what i lost|species lost",
  outcome: "outcome|kept vs released|kept or released|kept released lost|keep or release|kept and released|kept versus released",
  sizes: "size|fish size|size by species|size breakdown",
  catchTarget: "target vs incidental|catch target|incidental catch|bycatch rate|target or incidental",
  target: "target success|target species|target|targeting success",
  location: "lake|waterbody|water body|body of water|location|where|river|which lake|what lake|which water|where to fish|where should i fish|place|which river|reservoir|pond",
  launch: "area|fishing area|launch|ramp|boat launch|marina|harbor|harbour|boat ramp|launch site|put in|which area|which launch|which ramp",
  method: "method|fishing method|technique|how to fish|approach|style of fishing",
  expedition: "expedition|trip group",
  intent: "intent|trip intent|purpose",
  rating: "rating|trip rating|rated",
  tripStructure: "trip structure|best trip structure|trip structures",
  tripFow: "water depth range|depth range|depth range fished",
  spot: "spot|named spot|hotspot|hot spot|waypoint",
  angler: "angler|who|person|people|fisherman|fishermen|crew|which angler|best angler|top angler|which person|whose|fisher|partner|fishing partner|buddy|fishing buddy|teammate|who caught|who catches|who lands|who landed",
  structure: "structure|bottom type|structure at the bite|cover|bottom structure",
  hour: "hour|hourly|hour of day|what hour|which hour|clock|o clock|oclock|by the hour|hour by hour",
  timeOfDay: "time of day|time|when|what time|which time|part of the day|time of the day",
  sunWindow: "sun window|sunrise and sunset|sunrise or sunset|low light|around sunrise and sunset",
  moonWindow: "moonrise and moonset|moon window|lunar window|solunar|major minor",
  month: "month|monthly|month by month|over time|trend|which month|what month",
  weekday: "day of week|day of the week|days of the week|by weekday|by day of week|which day of the week|what day of the week|best day of the week|best day of week|best weekday|worst day of the week",
  weekPart: "part of the week|weekend or weekday|weekends or weekdays|weekday or weekend|weekdays or weekends",
  season: "season vs last season|this year vs last year|this season vs last season|vs last year|vs last season|compared to last year|compared to last season|than last year|than last season|versus last year|versus last season|this year and last year|this season and last season",
  year: "year|yearly|annual|annually|year by year|which year|what year",
  waterClarity: "clarity|water color|visibility|water clarity|how clear|stain",
  waterTemp: "water temp|water temperature|surface temp|surface temperature|temp|temperature|how warm|how cold|degree|surface",
  waveChop: "wave|chop|sea state|wave chop",
  weather: "weather|sky|conditions|weather tag|forecast",
  weatherFront: "front|weather front|cold front|warm front|frontal",
  frontTag: "weather pattern|pattern|front tag",
  pressureTrend: "pressure trend|barometer trend|barometric trend|baro trend|pressure change|pressure tendency",
  windDirection: "wind direction|direction of wind|wind dir|which wind|what wind|wind from",
  windSpeed: "wind|wind speed|windy|calm|breeze|breezy|how windy|wind strength|blowing",
  pressure: "pressure|barometric pressure|barometer|baro|air pressure|hpa|mb|millibar|inhg|kpa",
  airTemp: "air temp|air temperature|air|outside temp|outside temperature",
  cloudCover: "cloud|cloud cover|cloudiness|cloud coverage|sky cover",
  sunshine: "sunshine|sun|hours of sun|sunshine hours",
  moonPhase: "moon|moon phase|lunar|lunar phase",
  moonIllumination: "moon illumination|illumination|moonlight|how bright",
  waveHeight: "swell|swell height|wave height|wave size|how big were the waves|seas",
  wavePeriod: "wave period|swell period|period",
  waveDirection: "wave direction|swell direction",
  windGust: "gust|gusty|wind gust",
  precipitation: "rain|rainfall|precipitation|precip|raining|rainy|heavy rain|showers",
  humidity: "humidity|humid",
  daylightDuration: "day length|daylight duration|daylight hours|length of day",
  thermoclineDepth: "thermocline depth|recorded thermocline|depth of thermocline",
  biteWeather: "bite weather|weather at the bite",
  presentation: "presentation|board|planer|diver|spread|setup|planer board|trolling setup|delivery",
  lineSide: "side|line side|which side|side of boat",
  lineTarget: "line target",
  flasher: "flasher|dodger|paddle|attractor",
  flasherColor: "flasher color|dodger color|paddle color",
  flasherType: "flasher type|dodger type|type of flasher",
  flasherBrand: "flasher brand|dodger brand|paddle brand",
  flasherGlow: "flasher glow|glow flasher|glow flashers|glow paddle|glow dodger",
  lureFlasher: "lure and flasher|lure flasher|lure flasher combo|lure and flasher combo",
  lureFlasherColor: "lure and flasher color|lure flasher color",
  dipseyColor: "diver color|dipsey color|dipsy color",
  distanceBehind: "setback|lead length|how far back|lead|distance behind|set back",
  attachedWeight: "snap weight|inline weight|sinker|attached weight",
  leadcoreUse: "leadcore use|leadcore or not",
  gpsSpeed: "speed|trolling speed|how fast|sog|gps speed|boat speed|speed over ground|mph|kph|knot|kmh",
  ballSpeed: "ball speed|down speed|speed at the ball|speed at depth",
  directionSpeed: "speed and direction|direction and speed",
  speedDelta: "current|undercurrent|speed difference|ball vs gps|ball vs gps speed|speed delta",
  waterColumn: "depth vs water depth|depth over water depth|water column|column",
  depthDown: "depth|how deep|deep|depth down|fishing depth|what depth|which depth|feet down",
  fow: "water depth|fow|feet of water|total depth|bottom depth|depth of water",
  exactFow: "exact depth|exact water depth",
  ballTemp: "ball temp|temp at the ball|down temp|ball temperature|temp down|temperature at depth|down temperature",
  direction: "direction|heading|trolling direction|which direction|troll direction",
  dipseySetting: "diver setting|dipsey|dipsey setting|dipsy|dipsy setting|dial setting|diver dial|dipsey dial|dipsy dial",
  lineBehindBoard: "line behind board|line behind the board|behind the board|board setback",
  lineOut: "line out|how much line|line counter|counter|line let out",
  leadcoreColors: "leadcore colors|colors of leadcore|colors of lead",
  flatlineWeight: "flatline weight",
  ballDepth: "ball depth|ball|cannonball depth|rigger depth|downrigger depth|ball down",
  cheaterDepth: "cheater depth|stacker depth|slider depth",
  estimatedLureDepth: "lure depth|running depth|estimated depth|estimated lure depth",
  shaker: "shaker share|undersize|undersized|short fish",
  thermocline: "thermocline|thermo|thermocline position",
  probe: "probe|temperature profile|temp profile|probe profile",
  drift: "drift|named drift",
  leaderStrength: "leader strength|leader poundage|leader material poundage|leader test",
  beadRig: "bead|bead rig",
  beadMaterial: "bead material",
  beadFinish: "bead finish",
  beadCount: "bead count|number of beads|how many beads",
  beadAttachment: "bead attachment",
  beadSpacing: "bead spacing|spacing",
  beadToHookDistance: "bead to hook|hook distance",
  flyCategory: "fly|flies|fly category|fly type|fly subtype",
  retrieve: "retrieve|retrieval|retrieve speed|how to retrieve",
  flyPresentation: "fly presentation",
  flyHatch: "hatch|food activity|bug activity|insect",
  waterLevel: "water level|flow|river level|level"
};
// Named values inside a report, so "morning", "downriggers" or "post front" can focus or narrow a comparison.
const WITHIN = "\u0000within";
const VALUES = {
  timeOfDay: { Night: "night|nighttime|night time|after dark|overnight|at night", Morning: "morning|early morning|morning bite", Midday: "midday|noon|lunch|middle of the day|mid day|lunchtime", Afternoon: "afternoon|late afternoon", Evening: "evening|evening bite" },
  sunWindow: { "Around sunrise": "sunrise|dawn|first light|daybreak|sun up|sunup|around sunrise", "Around sunset": "sunset|dusk|last light|sundown|sun down|around sunset|twilight", Daylight: "daylight|daytime|during the day|day time" },
  moonWindow: { Moonrise: "moonrise|moon rise|moon rising", Moonset: "moonset|moon set|moon setting", "Outside moon windows": "outside moon windows|outside moon window" },
  weatherFront: { "Pre-front": "pre front|prefront|before the front|before a front|approaching front|ahead of the front", "During front": "during the front|during a front|frontal passage|front passing|passing front", "Post-front": "post front|postfront|after the front|after a front|bluebird|bluebird day", "No front": "no front|stable|stable weather" },
  cloudCover: { Clear: "clear sky|clear skies|blue sky|blue skies|no clouds|cloudless", "Broken cloud": "partly cloudy|broken cloud|some clouds|scattered clouds", Cloudy: "cloudy|mostly cloudy", Overcast: "overcast|gray sky|grey sky|gray skies|grey skies" },
  precipitation: { Dry: "dry|no rain|dry weather|without rain" },
  lineTarget: { Cheater: "cheater|stacker|slider|cheater line", Main: "main|main line|not cheater" },
  lureGlow: { "Non-glow": "non glow|no glow|nonglow|without glow", Glow: "glow lure|glowing" },
  shaker: { Shaker: "shaker|marked shaker", "Not marked shaker": "not shaker|not a shaker|non shaker" },
  leadcoreUse: { Leadcore: "leadcore|lead core|with leadcore|on leadcore", "No leadcore": "no leadcore|without leadcore|no lead core|without lead core" },
  deepestRigger: { "Marked deepest": "deepest rigger|deepest ball|deepest downrigger|marked deepest", "Other main rigger": "other riggers|other rigger|other downriggers|upper rigger" },
  speedDelta: { Matched: "same speed|no current|matched speed", "Ball slower": "ball slower|slower at the ball", "Ball faster": "ball faster|faster at the ball" },
  catchTarget: { Target: "on target|target catch|target fish", Incidental: "incidental|bycatch|by catch|non target|accidental" },
  lineSide: { Port: "port|left side|port side", Starboard: "starboard|right side|stbd|starboard side", Center: "center|centre|middle line|center line|centre line|down the middle" },
  presentation: { Downrigger: "downrigger|rigger|cannonball|down rigger", "Outside Board": "outside board|outside planer", "Inside Board": "inside board|inside planer", "High Diver": "high diver|high dipsey|high dipsy", "Low Diver": "low diver|low dipsey|low dipsy", "Chute Rod": "chute rod|chute", Flatline: "flatline|flat line" },
  thermocline: { Above: "above the thermocline|above thermocline|over the thermocline", Below: "below the thermocline|below thermocline|under the thermocline|beneath the thermocline", [WITHIN]: "in the thermocline|within the thermocline|at the thermocline|on the thermocline|in thermocline" },
  pressureTrend: { "rising pressure": "rising pressure|rising barometer|pressure rising|barometer rising|rising baro|rising", "falling pressure": "falling pressure|dropping pressure|falling barometer|pressure falling|pressure dropping|barometer falling|falling|dropping", "steady pressure": "steady pressure|stable pressure|pressure steady|steady barometer|steady" },
  hour: { "00:00": "midnight" },
  weekday: Object.fromEntries(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map(d => [d, `${d}|${d}s|on ${d}|on ${d}s`.toLowerCase()])),
  weekPart: { Weekend: "weekend|weekends|on weekends|on the weekend|on weekend", Weekday: "weekday|weekdays|during the week|midweek|mid week|on weekdays" },
  moonPhase: { "New Moon": "new moon", "Full Moon": "full moon", "First Quarter": "first quarter|first quarter moon", "Last Quarter": "last quarter moon|third quarter", "Waxing Crescent": "waxing crescent", "Waxing Gibbous": "waxing gibbous", "Waning Gibbous": "waning gibbous", "Waning Crescent": "waning crescent" }
};
const COMPASS = [["N","north"], ["NE","northeast|north east"], ["E","east"], ["SE","southeast|south east"], ["S","south"], ["SW","southwest|south west"], ["W","west"], ["NW","northwest|north west"]];
// Words that only name a value inside a head-to-head ("night vs day"), where they can't be mistaken for "best day".
const PAIR_WORDS = { sunWindow: { day:"Daylight", night:"Night" } };
// Settings lists hold values that may not be logged yet: [book key, report, forms ("" is the bare value)].
const BOOK_LISTS = [["riggings","rigging","|rig"], ["structureOptions","structure",""], ["flyCategories","flyCategory",""], ["flyPresentations","flyPresentation",""],
  ["waterLevels","waterLevel","water|water level|flow"], ["lureBladeTypes","bladeType","|blade"], ["reelStyles","reelStyle","reel"], ["rodTypes","rodType","rod"]];
const METHOD_WORDS = { Trolling: "troll|trolled|trolling", Casting: "cast|casted|casting", Drifting: "drifted|drifting|drift fishing", Jigging: "jigged|jigging|vertical jigging",
  "Fly Fishing": "fly fished|fly fishing|on the fly", "Ice Fishing": "ice|on the ice|hardwater|hard water|ice fishing|through the ice", "Shore Fishing": "shore|from shore|from the shore|from the bank|bank fishing|off the bank|from the pier|pier",
  "Bait Fishing": "live bait|bait fishing|still fishing" };
// Angler slang only applies when exactly one logged species matches.
const SLANG = [
  [/chinook|king salmon/i, "king|king salmon|blackmouth|chinook"], [/coho/i, "silver salmon|coho"], [/lake trout/i, "laker|mackinaw|togue"],
  [/steelhead/i, "steelie|steel"], [/rainbow/i, "bow|rainbow"], [/brown trout/i, "brownie|brown trout"],
  [/walleye/i, "eye|wally|marble eye|pickerel|walleye"], [/smallmouth/i, "smallie|smally|bronzeback|brown bass|smallmouth"],
  [/largemouth/i, "largie|bucketmouth|bucket mouth|green bass|bigmouth|largemouth"], [/pike/i, "gator|snake|hammer handle|northern|pike"],
  [/musk/i, "musky|muskie|muskellunge|ski"], [/perch/i, "jumbo|yellow perch|perch"], [/bluegill|sunfish/i, "gill|bream|panfish"],
  [/crappie/i, "slab|papermouth|speck|crappie"], [/catfish/i, "cat|channel cat|whisker|catfish"], [/striped bass|striper/i, "striper|linesider"]
];
const SAFE = new Set([...SLANG.flatMap(([, words]) => list(words)), ...Object.values(METHOD_WORDS).flatMap(list)].flatMap(queryWords));
const DATES = [
  ["ever|of all time|all time|lifetime|career|forever|all years|since i started", "all"],
  ["this season|this year|so far this year|year to date|ytd|current season|current year|season to date|so far", "season"],
  ["last 30 days|past 30 days|recent|recently|lately", "30"], ["last 90 days|past 90 days|last quarter|past quarter", "90"]
];
// "Pie chart of species", "plot it by month", "histogram of length": how the answer is drawn.
const CHARTS = {
  pie: "pie|pie chart|pie graph|pie plot|piechart|donut|donut chart|doughnut|doughnut chart",
  bar: "bar|bar chart|bar graph|bar plot|barchart|bargraph|column chart|column graph",
  histogram: "histogram|histo|distribution|band",
  line: "line chart|line graph|line plot|linechart|linegraph|trend line|trendline|timeline|time series",
  table: "table|tabular|spreadsheet",
  auto: "chart|graph|plot|plotted|visual|visualize|visualise|visualization|visualisation|diagram|graphic|draw|drawn"
};
// A named chart beats a bare "chart" or "graph", and a histogram is a more specific bar chart.
const chartRank = chart => !chart ? -1 : { auto:0, bar:1 }[chart] ?? 2;
// What a chart shows when nothing else is named: shares by species (or lure, once a species is picked), size ranges, or months.
const chartReport = (chart, q) => chart === "pie" ? (q.filters.species || q.where.some(w => w.report === "catchSpecies") ? "lure" : "species")
  : chart === "histogram" ? "fishLengthBand" : "month";
// "That", "it" or "this" with a chart word redraws the answer that is showing.
const CHART_REFERS = new Set(["it", "that", "this", "these", "those", "them", "same"].map(stem));
const ORDER = Object.fromEntries([
  ...list("best|top|highest|most|greatest|leading|more|strongest|deadliest|killer|money|winning|winner|champion|mvp|ideal|optimal|prime|peak|standout|hottest|hot").map(w => [stem(w), false]),
  ...list("worst|lowest|least|bottom|fewest|poorest|weakest|less|bad|terrible|awful|worse|underperforming|unproductive|dud|loser").map(w => [stem(w), true])
]);
const NUMBER_WORDS = { one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10, eleven:11, twelve:12, fifteen:15, twenty:20, thirty:30, forty:40, fifty:50, dozen:12, couple:2, few:3, several:4 };
const STOP = new Set([...list("a|an|the|my|our|your|me|i|we|us|show|give|list|find|tell|what|whats|which|is|are|was|were|be|been|being|do|does|did|have|has|had|for|in|on|at|of|by|with|to|from|during|how|about|stats|stat|statistic|statistics|number|comparison|compare|comparing|compared|between|fishing|fished|fish|catch|caught|catching|work|works|worked|working|good|great|better|performing|perform|performance|result|results|use|used|using|all|any|please|rank|ranking|ranked|overall|data|that|this|those|these|it|its|than|then|there|their|each|per|across|split|broken|down|versus|vs|v|against|or|and|while|trips|trip|day|days|lures|one|other|would|could|should|really|usually|typically|normally|generally|going|want|like|know|think|see|get|got|can|will|much|some|spend|spent|if|so|as|just|only|over|under|above|below|around|near|deeper|shallower|faster|warmer|colder|out|off|up|water|line|back|behind|far|am|pm|also|both|difference|every|first|last|past|previous|prior|current|season|im|ive|dont|into|onto|make|made|doing|done|time|percent|percentage|same|now|instead|ok|okay|but|again|turn|switch|change|display|displayed|view|convert|redraw|render|shown|showing|format|form|look"), ...Object.keys(NUMBER_WORDS)].map(stem));
const SPLIT_CUES = new Set(["by", "across", "each", "per", "every"]);
const STRONG = new Set(["vs", "v", "versu", "against"]);
const COMPARE_CUES = new Set(["compare", "comparison", "comparing", "between", "difference"]);
const FILTER_REPORT = { person:"angler", lureColor:"lureColorFamily", targetSpecies:"target" };
const PAIR_ORDER = ["lure","lureColorFamily","lureColor","lureType","lureBrand","species","location","launch","angler","method","flasher","flasherColor","flasherType",
  "presentation","lineSide","lineTarget","outcome","lureGlow","timeOfDay","sunWindow","moonWindow","weekday","weekPart","weather","waterClarity","weatherFront","cloudCover","pressureTrend",
  "windDirection","moonPhase","rating","spot","drift","rigging","structure","retrieve","direction","speedDelta","deepestRigger","catchTarget","shaker","leadcoreUse",
  "thermocline","precipitation","waveChop","flyCategory","flyPresentation","waterLevel","reelStyle","rodType","bladeType","hour"];
// Reports whose names already have a filter or a dedicated phrase; their data names are not repeated as loose values.
const SKIP_GENERIC = new Set(["lure","location","launch","species","lostSpecies","angler","method","lureType","flasher","month","weather","waterClarity","rating",
  "lureColorFamily","lureColor","lureFlasher","lureFlasherColor","year","season","probe","sizes","target","biteWeather","hour","directionSpeed","waterColumn","exactFow","tripFow"]);
const SIZE_METRICS = new Set(["medianLength","meanLength","minLength","maxLength","medianWeight","meanWeight","minWeight","maxWeight"]);
const LIST_METRICS = new Set(["maxLength","minLength","maxWeight","minWeight"]);
const LENGTH_METRICS = new Set(["medianLength","meanLength","minLength","maxLength","over","under"]);
const WEIGHT_METRICS = new Set(["medianWeight","meanWeight","minWeight","maxWeight","overWeight","underWeight"]);
const TOTAL_METRICS = new Set(["fish","lost","strikes","trips","hours","fishPerHour","strikesPerHour","landingPercentage","fishPerTrip","skunk","produce","kept","released","releaseRate"]);
const TO_WEIGHT = { maxLength:"maxWeight", minLength:"minWeight", medianLength:"medianWeight", meanLength:"meanWeight" };
const TO_LENGTH = Object.fromEntries(Object.entries(TO_WEIGHT).map(([k, v]) => [v, k]));
const PERCENT_OF = { lost:"landingPercentage", kept:"releaseRate", released:"releaseRate", fish:"catchShare", hours:"timeShare" };
// Numbers with units: [kind, unit]. Plain degrees use the logbook's own temperature unit.
const UNIT_WORDS = Object.fromEntries(Object.entries({
  "trips|": "trip|outing|day|time", "hours|": "hour|hr|hrs|h",
  "length|in": "in|inch|inche|incher", "length|cm": "cm|centimeter", "length|mm": "mm|millimeter",
  "weight|lb": "lb|lbs|pound|pounder", "weight|kg": "kg|kilo|kilogram", "weight|oz": "oz|ounce", "weight|g": "g|gram",
  "depth|ft": "ft|feet|foot|footer|fow", "depth|m": "m|meter|metre", "depth|fm": "fm|fathom",
  "speed|mph": "mph", "speed|kph": "kph|kmh", "speed|kn": "kn|knot|kt|kts",
  "temp|": "degree|deg", "temp|F": "f|fahrenheit", "temp|C": "c|celsiu",
  "pressure|hPa": "hpa|mb|mbar|millibar", "pressure|inHg": "inhg", "pressure|kPa": "kpa"
}).flatMap(([kind, words]) => list(words).map(w => [w, kind.split("|")])));
const TEMP_SUFFIX = { f:"F", fahrenheit:"F", c:"C", celsiu:"C" };
const RANGE_WORDS = new Set(["to", "and", "through", "thru", "or"]);
const COMPARATORS = table([
  ["at least|no less than|no fewer than|not less than|minimum of|minimum|min of|min|a minimum of", "min"],
  ["more than|greater than|bigger than|larger than|longer than|heavier than|deeper than|faster than|warmer than|higher than|windier than|over|above|beyond|exceeding", "more"],
  ["at most|no more than|up to|max of|maximum of|not more than|a maximum of|maximum|max", "max"],
  ["under|less than|fewer than|smaller than|shorter than|lighter than|shallower than|slower than|colder than|cooler than|lower than|calmer than|below|beneath", "less"]
]);
const OPS = { more:">", min:">=", max:"<=", less:"<" };
const SYMBOL = { ">":">", ">=":"≥", "<=":"≤", "<":"<" };
const FLIP = { ">":"<=", ">=":"<", "<=":">", "<":">=" };
// "Warmer than 50" names the measurement even without a unit: [kind, report when the kind alone can't tell].
const COMPARE_KIND = table([["deeper than|shallower than", ["depth"]], ["faster than|slower than", ["speed"]],
  ["warmer than|colder than|cooler than", ["temp"]], ["windier than|calmer than", ["speed", "windSpeed"]]]);
// "Lures except red", "not trolling", "without chinook": the next name is left out.
const NEGATIONS = table([["not|except|except for|excluding|exclude|without|other than|apart from|aside from|but not|besides|not including|leaving out|ignoring|no", true]]);
const LIST_LEADS = new Set(["list", "individual", "single", "every", "each", "all", "log"]);
const LIST_SKIP = new Set(["my", "the", "of", "a", "every", "each", "all", "individual", "single", "those", "these"]);
const LIST_NOUNS = new Set(["fish", "catch", "catche"]);
const FOLLOW_LEADS = ["and", "also", "then", "now", "same", "ok", "okay", "what about", "how about", "and what about", "and for", "but"];
const WEEKDAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DAY_SUFFIX = new Set(["st", "nd", "rd", "th"]);
const monthOf = w => w === "sept" ? 8 : statsMonthNames.findIndex(m => m.toLowerCase() === w || m.slice(0, 3).toLowerCase() === w);
const shiftDay = (key, days) => { const [y, m, d] = key.split("-").map(Number); return dateKey(new Date(y, m - 1, d + days)); };
const POSTFIX = table([
  ["plu|or more|and up|or longer|or bigger|or larger|or over|and over|or above|and above|or heavier|or better|or greater|or deeper|and higher|or higher", "min"],
  ["or less|or fewer|and under|or under|or smaller|or shorter|and below|or below|or lower|and lower|or shallower", "max"]
]);
const BAND_REPORTS = {
  depth: ["depthDown","fow","ballDepth","cheaterDepth","lineOut","lineBehindBoard","distanceBehind","thermoclineDepth","waveHeight","estimatedLureDepth"],
  speed: ["gpsSpeed","ballSpeed","windSpeed","windGust"], temp: ["waterTemp","ballTemp","airTemp"], pressure: ["pressure"]
};
const BAND_IDS = new Set(Object.values(BAND_REPORTS).flat());
// Reports whose group names begin with a number, so "deepest" or "highest pressure" can pick the far end.
const EXTREME_IDS = new Set([...BAND_IDS, ...EXTREMES.map(([, id]) => id), "exactFow", "tripFow", "wavePeriod", "humidity", "moonIllumination", "daylightDuration",
  "precipitation", "lureWeight", "lureSize", "flatlineWeight", "dipseySetting", "leadcoreColors", "lureTypeWeight", "lureBeadSize", "lureDivingDepth", "riggingWeight",
  "rodLength", "rodFlyWeight", "reelGearRatio", "reelLineTest"]);
// Tackle sizes named by number ("8mm", "1/8 oz Jighead"); in comparisons these are names, not size cutoffs.
const TACKLE_SIZE_IDS = ["lureWeight", "lureSize", "lureTypeWeight", "lureBeadSize", "lureDivingDepth", "riggingWeight", "riggingHook", "lureHookSize",
  "rodLength", "rodFlyWeight", "reelLineTest", "flatlineWeight"];
// Nearby words that decide which measurement a bare number belongs to; earlier rows win ties.
const CONTEXT = {
  depth: [[["board","planer"],"lineBehindBoard"], [["back","behind","setback","lead"],"distanceBehind"], [["out","counter"],"lineOut"], [["cheater","stacker","slider"],"cheaterDepth"],
    [["ball","cannonball"],"ballDepth"], [["thermocline","thermo"],"thermoclineDepth"], [["wave","swell","chop","sea"],"waveHeight"], [["water","bottom","fow"],"fow"], [["down","deep","depth"],"depthDown"]],
  speed: [[["gust"],"windGust"], [["wind","windy"],"windSpeed"], [["ball","down"],"ballSpeed"], [["gp","gps","troll","trolling","boat","sog"],"gpsSpeed"]],
  temp: [[["air","outside"],"airTemp"], [["ball","down","probe","depth"],"ballTemp"], [["water","surface"],"waterTemp"]],
  pressure: []
};
const DEFAULT_BAND = { depth:"depthDown", speed:"gpsSpeed", temp:"waterTemp", pressure:"pressure" };
const CONSUME = new Set(["board","planer","back","behind","setback","lead","out","counter","cheater","stacker","slider","ball","cannonball","thermocline","thermo",
  "down","deep","depth","gust","air","outside","surface","gp","gps","sog","probe","bottom","wave","swell","chop","sea"]);
const SEASONS = { spring:2, summer:5, fall:8, autumn:8, winter:11 };
const REL_LEAD = new Set(["last", "past", "previou", "prior"]);
const REL_UNITS = { day:1, week:7, fortnight:14 };
export const reportLabel = id => catalog.find(d => d.id === id)?.label || id;
const choiceText = item => typeof item === "string" ? item : text(item?.label || item?.value || item?.name);

function buildContext(book, today) {
  const entries = new Map(), display = new Map();
  const put = (phrase, meaning) => {
    const words = rawWords(phrase), key = words.map(stem).join(" ");
    if (!key) return;
    const current = entries.get(key);
    if (!current || meaning.rank < current.rank) entries.set(key, meaning);
    for (const w of words) if (!display.has(stem(w))) display.set(stem(w), w);
  };
  const filters = statsFilterOptions(book), { units } = contextFor(book);
  let groupNames = null;
  const nameMaps = new Map();
  const names = id => {
    if (!nameMaps.has(id)) {
      groupNames ||= statsGroupNameLookup(book, {}, today);
      nameMaps.set(id, new Map(groupNames(id).map(name => [keyOf(name), name])));
    }
    return nameMaps.get(id);
  };
  const resolve = (report, label) => names(report).get(keyOf(label)) || label;
  const value = (report, label, rank = 27) => ({ type:"value", report, value:resolve(report, label), rank });

  const ranks = { lure:10, location:11, launch:12, person:13, species:14, method:15, lureType:16, flasher:17, month:18, lureColor:20, weather:24, waterClarity:26 };
  for (const [key, rank] of Object.entries(ranks)) for (const v of key === "lureColor" ? colorFamilyNames : filters[key]) put(v, { type:"filter", key, value:v, rank });
  for (const [method, phrases] of Object.entries(METHOD_WORDS)) if (filters.method.includes(method)) for (const p of list(phrases)) put(p, { type:"filter", key:"method", value:method, rank:15 });
  for (const v of filters.waterClarity) put(`${v} water`, { type:"filter", key:"waterClarity", value:v, rank:9 });
  for (const v of filters.rating) for (const form of [`${v} trip`, `${v} day`, `rated ${v}`]) put(form, { type:"filter", key:"rating", value:v, rank:9 });
  for (const v of filters.targetSpecies) for (const form of [`targeting ${v}`, `target ${v}`, `fishing for ${v}`]) put(form, { type:"filter", key:"targetSpecies", value:v, rank:9 });
  for (const [re, phrases] of SLANG) {
    const hits = filters.species.filter(s => re.test(s));
    if (hits.length === 1) for (const p of list(phrases)) put(p, { type:"filter", key:"species", value:hits[0], rank:14 });
  }
  for (const v of (book.lureTypes || []).map(choiceText).filter(Boolean)) put(v, { type:"filter", key:"lureType", value:v, rank:29 });
  statsMonthNames.forEach(v => [v.slice(0,3), ...(v.startsWith("Sep") ? ["sept"] : [])].forEach(short => put(short, { type:"filter", key:"month", value:v, rank:19 })));

  for (const [id, phrases] of Object.entries(METRICS)) for (const p of list(phrases)) put(p, { type:"metric", id, ascending:ASCENDING_METRICS.has(id), rank:25 });
  for (const [id, phrases] of Object.entries(FEWEST)) for (const p of list(phrases)) put(p, { type:"metric", id, ascending:true, rank:25 });
  for (const [id, [phrases, total]] of Object.entries(WEAK)) for (const p of list(phrases)) put(p, { type:"weak", id, total, rank:25 });
  for (const p of list(TOTAL)) put(p, { type:"total", rank:25 });
  for (const p of list(BEST_TRIP)) put(p, { type:"total", rank:25 });
  for (const [phrases, dir] of TRIP_LENGTH) for (const p of list(phrases)) put(p, { type:"tripLength", dir, rank:24 });
  for (const [phrases, report, dir] of EXTREMES) for (const p of list(phrases)) put(p, { type:"extreme", report, dir, rank:24 });
  // Labels such as "Glow vs. non-glow" name a head-to-head, so they are left to the pair reader.
  for (const d of catalog) if (!queryWords(d.label).some(w => STRONG.has(w))) put(d.label, { type:"report", id:d.id, rank:25 });
  // "Jig weight" compares weights among jigs only.
  for (const v of filters.lureType) for (const form of ["weight", "weights"]) put(`${v} ${form}`, { type:"report", id:"lureTypeWeight", filter:{ key:"lureType", value:v }, rank:25 });
  for (const [cue, phrases] of Object.entries(CUE_REPORTS)) for (const p of list(phrases)) put(p, { type:"report", id:"sizes", cue, rank:25 });
  for (const [id, phrases] of Object.entries(REPORTS)) for (const p of list(phrases)) put(p, { type:"report", id, rank:25 });
  // Logbook names still win ("Chart Spoon"), but a bare "chart" asks for a chart rather than naming that lure.
  for (const [chart, phrases] of Object.entries(CHARTS)) for (const p of list(phrases)) put(p, { type:"chart", chart, rank:35 });

  const years = new Set(statsDateOptions(book.trips || []).map(o => o.id));
  const yearScope = y => years.has(y) ? { date:y } : { date:"custom", from:`${y}-01-01`, to:`${y}-12-31` };
  const day = offset => dateKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset));
  for (const [phrases, date] of DATES) for (const p of list(phrases)) put(p, { type:"date", date, rank:25 });
  for (const p of list("last season|previous season|prior season")) put(p, { type:"date", ...yearScope(String(today.getFullYear() - 1)), rank:25 });
  const weekday = (today.getDay() + 6) % 7, saturday = weekday >= 5 ? 5 - weekday : -weekday - 2;
  const weekend = shift => ({ from:day(saturday + shift), to:day(Math.min(0, saturday + shift + 1)) });
  for (const [phrases, from, to] of [["today|tonight|this morning|this afternoon|this evening", day(0), day(0)], ["yesterday|last night", day(-1), day(-1)],
    ["this week", day(-weekday), day(0)], ["this month", day(1 - today.getDate()), day(0)],
    ["this weekend", weekend(0).from, weekend(0).to], ["last weekend|past weekend", ...Object.values(weekend(weekday >= 5 ? -7 : 0))]]) {
    for (const p of list(phrases)) put(p, { type:"date", date:"custom", from, to, rank:25 });
  }
  // "Last Saturday" is the most recent one before today.
  WEEKDAY_NAMES.forEach((name, d) => {
    const back = (today.getDay() - d + 7) % 7 || 7;
    for (const lead of ["last", "past", "previous"]) put(`${lead} ${name}`, { type:"date", date:"custom", from:day(-back), to:day(-back), rank:25 });
  });

  const within = [...names("thermocline").values()].find(n => /^Within/.test(n)) || `Within ${rounded(convertUnitValue(10, "ft", units.depth))} ${units.depth}`;
  for (const [report, labels] of Object.entries(VALUES)) for (const [label, phrases] of Object.entries(labels)) {
    for (const p of list(phrases)) put(p, value(report, label === WITHIN ? within : label));
  }
  for (const [abbr, forms] of COMPASS) {
    for (const f of list(forms)) {
      const wind = [`${f} wind`, `wind from the ${f}`, `wind out of the ${f}`, `wind from ${f}`, `${f} breeze`, ...(f.includes(" ") ? [] : [`${f}erly`, `${f}erly wind`])];
      for (const p of wind) put(p, value("windDirection", abbr));
      for (const p of [`heading ${f}`, `going ${f}`, `trolling ${f}`, `troll ${f}`, `towards ${f}`, `toward ${f}`, `${f}bound`]) put(p, value("direction", abbr));
      for (const p of [`${f} swell`, `${f} wave`, `swell from the ${f}`, `waves from the ${f}`]) put(p, value("waveDirection", abbr));
    }
    put(`${abbr} wind`, value("windDirection", abbr));
    put(`${abbr} swell`, value("waveDirection", abbr));
  }
  for (const [key, report, forms] of BOOK_LISTS) for (const v of (Array.isArray(book[key]) ? book[key] : []).map(choiceText)) {
    if (!v || /^other$/i.test(v) || (key === "structureOptions" && /^bait$/i.test(v))) continue;
    for (const form of forms.split("|")) put(form ? `${v} ${form}` : v, value(report, v));
  }
  for (const id of new Set([...PAIR_ORDER, ...catalog.map(d => d.id)])) {
    if (SKIP_GENERIC.has(id)) continue;
    for (const name of names(id).values()) {
      const key = keyOf(name);
      if (/\d/.test(name) || / \+ | · /.test(name) || key.length < 3 || STOP.has(key) || ORDER[key] !== undefined || /^(other|unidentified|unclassified|unknown)$/.test(key)) continue;
      put(name, { type:"value", report:id, value:name, rank:28 });
    }
  }
  for (const [cue, phrases] of Object.entries(UNIT_CUES)) for (const p of list(phrases)) put(p, { type:"cue", cue, rank:30 });
  for (const [word, ascending] of Object.entries(ORDER)) put(word, { type:"order", ascending, rank:45 });
  // Unique words become shortcuts ("chinook" for "Chinook Salmon"), unless they already mean something else.
  for (const [key, rank] of [["species",40], ["location",41], ["launch",42], ["person",43], ["lure",44], ["flasher",44]]) {
    const counts = new Map();
    for (const v of filters[key]) for (const word of new Set(queryWords(v))) counts.set(word, (counts.get(word) || 0) + 1);
    for (const v of filters[key]) for (const word of new Set(queryWords(v))) {
      if (counts.get(word) === 1 && word.length >= 4 && !/^\d+$/.test(word) && !STOP.has(word) && !entries.has(word)) entries.set(word, { type:"filter", key, value:v, rank });
    }
  }
  for (const word of STOP) if (!entries.has(word)) entries.set(word, { type:"stop", rank:50 });
  const vocabulary = new Set();
  for (const key of entries.keys()) for (const w of key.split(" ")) if (w.length >= 3 && !/\d/.test(w)) vocabulary.add(w);
  const trips = (book.trips || []).map(t => text(t.date)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  return { entries, display, vocabulary, names, resolve, units, today, day, yearScope, earliest:trips[0] || "2000-01-01",
    longest: Math.min(8, Math.max(...[...entries.keys()].map(k => k.split(" ").length))) };
}

function parse(query, raw, ctx, followUp = false, follow = false) {
  const { entries, names, resolve, units, today, day, yearScope, earliest, longest } = ctx;
  const words = raw.map(stem), n = words.length, used = words.map(() => false), covered = words.map(() => false);
  const out = { query, filters:{}, method:"", date:"", from:"", to:"", report:"", split:"", metric:"", metricWords:"", a:"", b:"", ascending:false, limit:0,
    focus:"", splitValue:"", total:false, minTrips:0, minHours:0, maxTrips:0, maxHours:0, threshold:0, under:0, overWeight:0, underWeight:0, where:[], only:[], list:false, chart:"",
    followUp, extreme:0, extremeWords:"", tripLength:0, unknown:[], missing:[], notes:[], corrections:[], unknownAt:[], missingAt:[] };
  const found = [], valueStarts = new Set(), valueEnds = new Set();
  let sizeCue = "", listCue = false;
  const sizeCuts = [];
  const free = (start, end) => start >= 0 && end <= n && start < end && used.slice(start, end).every(x => !x);
  const take = (start, end) => { for (let i = Math.max(0, start); i < Math.min(n, end); i++) used[i] = true; };
  const phrase = (start, end) => words.slice(start, end).join(" ");
  const shown = (start, end) => raw.slice(Math.max(0, start), end).join(" ");
  const setDate = scope => Object.assign(out, { date:scope.date, from:scope.from || "", to:scope.to || "" });
  const typeAt = k => entries.get(words[k])?.type;
  const addValue = (report, v, start, end) => {
    found.push({ meaning:{ type:"value", report, value:v }, start, end });
    valueStarts.add(start); valueEnds.add(end); take(start, end);
  };
  // Numbers inside saved names ("J-13", "Summer Spoon") and report names ("beads 1 and 2") belong to the name.
  const pairing = words.some(w => STRONG.has(w) || COMPARE_CUES.has(w) || w === "or");
  const tackleSize = key => pairing && /^\d/.test(key) && TACKLE_SIZE_IDS.some(id => [...names(id).keys()].some(name => name === key || name.startsWith(`${key} `)));
  for (let i = 0; i < n; i++) for (let len = Math.min(Math.max(longest, 4), n - i); len >= 2; len--) {
    const m = entries.get(phrase(i, i + len));
    if (m && (m.type === "filter" || m.type === "value" || m.type === "report") || tackleSize(phrase(i, i + len))) { covered.fill(true, i, i + len); break; }
  }

  // Exact days: "June 12 2025", "12th of June", "2025-06-12", "since May 3", "June 1 to July 15". Without a year, the latest one up to today.
  const dayNum = k => k >= 0 && !used[k] && /^\d{1,2}$/.test(words[k] || "") && +words[k] >= 1 && +words[k] <= 31 ? +words[k] : 0;
  const unitWord = k => (UNIT_WORDS[words[k]] && words[k] !== "in") || ["am","pm","plu","percent"].includes(words[k]);
  const yearAt = k => !used[k] && year(words[k] || "") ? +words[k] : null;
  const dateAt = k => {
    if (k >= n || used[k] || covered[k]) return null;
    let m = monthOf(words[k]), d = 0, j;
    if (m >= 0) {
      if (!(d = dayNum(k + 1))) return null;
      j = DAY_SUFFIX.has(words[k + 2]) ? k + 3 : k + 2;
      if (unitWord(j)) return null;
    } else if ((d = dayNum(k))) {
      j = k + 1;
      const marked = DAY_SUFFIX.has(words[j]);
      if (marked) j++;
      const of = words[j] === "of";
      if (of) j++;
      m = monthOf(words[j] || "");
      if (m < 0 || used[j] || (!marked && !of && ORDER[words[k - 1]] !== undefined)) return null;
      j++;
    } else if (yearAt(k) && /^\d{1,2}$/.test(words[k + 1] || "") && /^\d{1,2}$/.test(words[k + 2] || "")
      && new RegExp(`\\b${raw[k]}[-/.]${raw[k + 1]}[-/.]${raw[k + 2]}\\b`).test(query.toLowerCase())) {
      return { m:+words[k + 1] - 1, d:+words[k + 2], y:+words[k], end:k + 3 };
    } else return null;
    const y = yearAt(j);
    return { m, d, y, end:y === null ? j : j + 1 };
  };
  const exactDay = (x, y) => {
    const guess = y ?? today.getFullYear();
    for (const yy of y === null ? [guess, guess - 1] : [guess]) {
      const date = new Date(yy, x.m, x.d), key = dateKey(date);
      if (x.m >= 0 && x.m < 12 && date.getMonth() === x.m && (y !== null || key <= day(0))) return key;
    }
    return "";
  };
  for (let i = 0; i < n; i++) {
    const a = dateAt(i);
    if (!a) continue;
    let b = null;
    if (["to","through","thru","until","till","and"].includes(words[a.end]) && !used[a.end]) {
      b = dateAt(a.end + 1);
      const d2 = !b && dayNum(a.end + 1), after = DAY_SUFFIX.has(words[a.end + 2]) ? a.end + 3 : a.end + 2;
      if (d2 && !unitWord(after)) b = { m:a.m, d:d2, y:yearAt(after), end:yearAt(after) === null ? after : after + 1 };
    } else if (a.y === null && dayNum(a.end) && new RegExp(`\\b${raw[a.end - 1]}\\s*[-–]\\s*${raw[a.end]}\\b`).test(query)) {
      b = { m:a.m, d:+words[a.end], y:yearAt(a.end + 1), end:yearAt(a.end + 1) === null ? a.end + 1 : a.end + 2 };
    }
    const to = b ? exactDay(b, b.y ?? a.y) : "";
    let from = exactDay(a, a.y ?? b?.y ?? null);
    if (b && from > to && a.y === null && to) from = [0, 1].map(back => exactDay(a, +to.slice(0, 4) - back)).find(key => key && key <= to) || from;
    if (!from || (b && !to)) continue;
    const lead = used[i - 1] ? "" : words[i - 1], end = b ? b.end : a.end;
    let start = i;
    if (b) { if (["between","from"].includes(lead)) start--; setDate({ date:"custom", from, to }); }
    else if (["since","after","from"].includes(lead)) { start--; setDate({ date:"custom", from:lead === "after" ? shiftDay(from, 1) : from, to:day(0) }); }
    else if (["before","until","till"].includes(lead)) { start--; setDate({ date:"custom", from:earliest, to:lead === "before" ? shiftDay(from, -1) : from }); }
    else setDate({ date:"custom", from, to:from });
    take(start, end);
    i = end - 1;
  }

  // "List every fish", "all my catches", "catch log": individual fish rather than grouped stats.
  for (let i = 0; i < n; i++) {
    if (used[i]) continue;
    if (LIST_LEADS.has(words[i])) {
      let k = i + 1;
      while (LIST_SKIP.has(words[k])) k++;
      if (LIST_NOUNS.has(words[k]) && free(i, k + 1)) { listCue = true; take(i, k + 1); i = k; }
    } else if (LIST_NOUNS.has(words[i]) && ["list","log"].includes(words[i + 1]) && free(i, i + 2)) { listCue = true; take(i, i + 2); i++; }
  }

  const comparingOnly = words.some(w => COMPARE_CUES.has(w) && w !== "between");
  for (let i = 0; i < n; i++) {
    if (used[i]) continue;
    const w = words[i], next = words[i + 1] || "", y1 = year(w);
    const range = (y2, end) => {
      const [from, to] = [y1, y2].sort();
      setDate({ date:"custom", from:`${from}-01-01`, to:`${to}-12-31` });
      take(i, end);
      if (["from","between"].includes(words[i - 1])) take(i - 1, i);
    };
    if (y1 && ["to","through","thru","until","till","and"].includes(next) && year(words[i + 2] || "") && !(next === "and" && comparingOnly)) range(words[i + 2], i + 3);
    else if (y1 && year(next)) range(next, i + 2);
    else if (["since","after","before"].includes(w) && year(next)) {
      const y = +next;
      setDate(w === "before" ? { date:"custom", from:earliest, to:`${y - 1}-12-31` } : { date:"custom", from:`${w === "after" ? y + 1 : y}-01-01`, to:day(0) });
      take(i, i + 2);
    }
  }

  // "last 2 weeks", "past year", "previous 3 months"; "vs last year" is left for the season comparison.
  for (let i = 0; i < n; i++) {
    if (used[i] || !REL_LEAD.has(words[i]) || ["than","vs","v","versu","against","to","with"].includes(words[i - 1])) continue;
    let j = i + 1, count = null;
    if (words[j] === "a") j++;
    if (/^\d+$/.test(words[j] || "") && !year(words[j])) count = +words[j++];
    else if (NUMBER_WORDS[words[j]]) count = NUMBER_WORDS[words[j++]];
    if (words[j] === "of") j++;
    const unit = words[j];
    if (!(unit in REL_UNITS) && !["month","year"].includes(unit) || !free(i, j + 1) || count === 0) continue;
    if (REL_UNITS[unit]) {
      const total = (count ?? 1) * REL_UNITS[unit];
      setDate(total === 30 ? { date:"30" } : total === 90 ? { date:"90" } : { date:"custom", from:day(1 - total), to:day(0) });
    } else if (unit === "month") {
      const c = count ?? 1;
      setDate(c === 1 ? { date:"30" } : c === 3 ? { date:"90" } : { date:"custom", from:dateKey(new Date(today.getFullYear(), today.getMonth() - c, today.getDate() + 1)), to:day(0) });
    } else if (count === null && words[i] !== "past") setDate(yearScope(String(today.getFullYear() - 1)));
    else setDate({ date:"custom", from:dateKey(new Date(today.getFullYear() - (count ?? 1), today.getMonth(), today.getDate() + 1)), to:day(0) });
    take(i, j + 1);
  }

  // Calendar seasons: "summer 2025", "last fall", "this winter".
  for (let i = 0; i < n; i++) {
    const startMonth = SEASONS[words[i]];
    if (startMonth === undefined || used[i] || covered[i]) continue;
    let y = null, s = i, e = i + 1;
    if (year(words[i + 1] || "") && !used[i + 1]) { y = +words[i + 1]; e = i + 2; }
    else if (words[i + 1] === "of" && year(words[i + 2] || "") && !used[i + 2]) { y = +words[i + 2]; e = i + 3; }
    else if (year(words[i - 1] || "") && !used[i - 1]) { y = +words[i - 1]; s = i - 1; }
    const span = startYear => [new Date(startYear, startMonth, 1), new Date(startYear, startMonth + 3, 0)].map(dateKey);
    let startYear;
    if (y !== null) startYear = startMonth === 11 ? y - 1 : y;
    else {
      const modifier = words[i - 1];
      startYear = today.getFullYear();
      if (REL_LEAD.has(modifier)) while (span(startYear)[1] >= day(0)) startYear--;
      else while (span(startYear)[0] > day(0)) startYear--;
      if ((REL_LEAD.has(modifier) || ["thi","current"].includes(modifier)) && !used[i - 1]) s = i - 1;
    }
    const [from, to] = span(startYear);
    setDate({ date:"custom", from, to: from <= day(0) && to > day(0) ? day(0) : to });
    take(s, e);
  }

  // Clock times: "6am", "6:30 pm".
  for (let i = 0; i < n; i++) {
    if (used[i] || covered[i] || !/^\d{1,2}$/.test(words[i]) || +words[i] < 1 || +words[i] > 12) continue;
    let j = i + 1, pm = null;
    if (/^\d{2}$/.test(words[j] || "") && +words[j] < 60) j++;
    if (words[j] === "am" || words[j] === "pm") { pm = words[j] === "pm"; j++; }
    else if (["a","p"].includes(words[j]) && words[j + 1] === "m") { pm = words[j] === "p"; j += 2; }
    if (pm === null || !free(i, j)) continue;
    const hour = `${String(+words[i] % 12 + (pm ? 12 : 0)).padStart(2, "0")}:00`;
    addValue("hour", resolve("hour", hour), ["at","around"].includes(words[i - 1]) && !used[i - 1] ? i - 1 : i, j);
  }

  // Numbers with units: trip/hour minimums, size cutoffs and depth, speed, temperature or pressure bands.
  const numAt = k => {
    const w = words[k];
    if (w === undefined || used[k] || covered[k]) return null;
    if (/^\d+(?:\.\d+)?$/.test(w)) return year(w) ? null : +w;
    return NUMBER_WORDS[w] ?? null;
  };
  const unitAt = k => {
    const w = words[k];
    if (w === undefined || used[k]) return null;
    if (w === "km" && words[k + 1] === "h") return { kind:"speed", unit:"kph", len:2, word:w };
    if (["degree","deg"].includes(w) && TEMP_SUFFIX[words[k + 1]]) return { kind:"temp", unit:TEMP_SUFFIX[words[k + 1]], len:2, word:w };
    const u = UNIT_WORDS[w];
    return u ? { kind:u[0], unit:u[1], len:1, word:w } : null;
  };
  const phraseAt = (map, k, before) => {
    for (let len = 4; len > 0; len--) {
      const [s, e] = before ? [k - len, k] : [k, k + len];
      if (free(s, e) && map[phrase(s, e)]) return { kind:map[phrase(s, e)], start:s, end:e };
    }
    return null;
  };
  const bandReport = (unit, start, end) => {
    if (unit.word === "fow") return "fow";
    const allowed = BAND_REPORTS[unit.kind];
    // A named measurement next to the number ("water temp of 50", "ball depth 40 ft") decides it.
    for (const step of [-1, 1]) {
      let k = step < 0 ? start - 1 : end;
      for (let skipped = 0; skipped < 2 && typeAt(k) === "stop" && !used[k] && !CONSUME.has(words[k]); skipped++) k += step;
      for (let len = 4; len > 0; len--) {
        const [s, e] = step < 0 ? [k - len + 1, k + 1] : [k, k + len];
        const m = free(s, e) && entries.get(phrase(s, e));
        if (m?.type === "report" && allowed.includes(m.id)) { take(s, e); return m.id; }
      }
    }
    const cues = CONTEXT[unit.kind];
    for (let d = 1; d <= 3; d++) {
      let best = null;
      for (const k of [start - d, end - 1 + d]) {
        if (k < 0 || k >= n || used[k]) continue;
        const index = cues.findIndex(([ws]) => ws.includes(words[k]));
        if (index >= 0 && (!best || index < best.index)) best = { index, k };
      }
      if (best) {
        if (CONSUME.has(words[best.k])) used[best.k] = true;
        return cues[best.index][1];
      }
    }
    return DEFAULT_BAND[unit.kind];
  };
  const bandFor = (id, v, unit) => {
    for (const name of names(id).values()) {
      const m = name.match(/^(-?\d+(?:\.\d+)?)–(-?\d+(?:\.\d+)?) °?(\S+)$/);
      const x = m && (unit ? convertUnitValue(v, unit, m[3]) : v);
      if (m && x >= +m[1] && x < +m[2]) return name;
    }
    return "";
  };
  // "ball temp 48", "depth of 40" or "water temp 50 vs 60": a bare number after a measurement name uses that measurement's own unit.
  let lastBand = null;
  const namedBefore = k => {
    if (lastBand && lastBand.end === k - 2 && (STRONG.has(words[k - 1]) || ["or","and","to"].includes(words[k - 1]))) return { id:lastBand.id, start:k };
    while (k > 0 && ["of","at","around","about","is","was","near"].includes(words[k - 1]) && !used[k - 1]) k--;
    for (let len = Math.min(4, k); len > 0; len--) {
      const m = free(k - len, k) && entries.get(phrase(k - len, k));
      if (m?.type === "report" && BAND_IDS.has(m.id)) return { id:m.id, start:k - len };
    }
    return null;
  };
  for (let i = 0; i < n; i++) {
    let lo = numAt(i);
    if (lo === null) continue;
    let j = i + 1, hi = null, start = i, cmp = "", named = null, fraction = false;
    // "1/2 lb" is one amount.
    if (numAt(j) !== null && +words[j] > 0 && new RegExp(`\\b${raw[i]}\\s*/\\s*${raw[j]}\\b`).test(query)) { lo /= +words[j]; j++; fraction = true; }
    else if (RANGE_WORDS.has(words[j]) && numAt(j + 1) !== null) { hi = numAt(j + 1); j += 2; }
    else if (numAt(j) !== null && (unitAt(j + 1) || words[j + 1] === "plu")) { hi = numAt(j); j += 1; }
    let post = phraseAt(POSTFIX, j, false);
    if (post && unitAt(post.end)) { cmp = post.kind; j = post.end; }
    let unit = unitAt(j);
    const before = phraseAt(COMPARATORS, i, true), implied = before && COMPARE_KIND[phrase(before.start, before.end)];
    if (!unit) {
      named = namedBefore(before?.start ?? i);
      if (!named && !implied) continue;
      unit = { kind:named ? "band" : implied[0], unit:"", len:0, word:"" };
    }
    // "Windier than 10 mph" is wind speed, not boat speed.
    if (!named && implied?.[1]) named = { id:implied[1], start:before.start };
    j += unit.len;
    if (!cmp && (post = phraseAt(POSTFIX, j, false))) { cmp = post.kind; j = post.end; }
    const pre = phraseAt(COMPARATORS, i, true);
    if (hi !== null && words[i - 1] === "between" && !used[i - 1]) start = i - 1;
    else if (pre && !cmp) { cmp = pre.kind; start = pre.start; }
    // "Not over 30 inches" is 30 inches or less.
    const negated = cmp && hi === null && start > 0 && !used[start - 1] && ["not","no"].includes(words[start - 1]);
    if (negated) start--;
    const withMin = !cmp && words[start - 1] === "with";
    const said = fraction ? shown(start, j).replace(`${raw[i]} ${raw[i + 1]}`, `${raw[i]}/${raw[i + 1]}`) : shown(start, j);
    // "over 30", "at most 3", "20 to 30": one or two bounds.
    const bounds = hi !== null && !cmp ? [[">=", Math.min(lo, hi)], ["<=", Math.max(lo, hi)]] : [[negated ? FLIP[OPS[cmp]] : OPS[cmp || "min"], lo]];
    if (unit.kind === "trips" || unit.kind === "hours") {
      if (!cmp && !withMin && hi === null) continue;
      for (const [op, v] of bounds) {
        if (unit.kind === "hours") out[op[0] === ">" ? "minHours" : "maxHours"] = v;
        else if (op[0] === ">") out.minTrips = op === ">" ? Math.floor(v) + 1 : Math.ceil(v);
        else out.maxTrips = op === "<=" ? Math.floor(v) : Math.ceil(v) - 1;
      }
      if (unit.kind === "trips" && bounds.some(([op]) => op[0] === "<") && out.maxTrips < 1) {
        out.notes.push(`“${said}” leaves no groups, so it wasn’t applied.`);
        out.maxTrips = 0;
      }
      take(start, j);
    } else if (unit.kind === "length" || unit.kind === "weight") {
      if (unit.word === "in" && !cmp) continue;
      const weight = unit.kind === "weight";
      take(start, j);
      // A bare "1/2 oz" is usually tackle, so ounces and grams need "over" or "under" to become a fish weight.
      if (weight && !cmp && hi === null && ["oz","g"].includes(unit.unit)) {
        out.notes.push(`“${said}” reads like a tackle weight; add “over” or “under” to set a fish weight cutoff.`);
        continue;
      }
      sizeCue = weight ? "weight" : sizeCue || "length";
      const target = weight ? units.fishWeight : units.fishLength;
      const convert = v => Number(rounded(unit.unit === "oz" ? convertUnitValue(v / 16, "lb", target)
        : unit.unit === "g" ? convertUnitValue(v / 1000, "kg", target) : convertUnitValue(v, unit.unit, target)));
      for (const [op, v] of bounds) {
        const field = op[0] === ">" ? (weight ? "overWeight" : "threshold") : (weight ? "underWeight" : "under");
        sizeCuts.push({ weight, op, value:convert(v), field });
      }
    } else {
      take(start, j);
      const id = named ? named.id : bandReport(unit, start, j), label = reportLabel(id), said = shown(Math.min(start, named?.start ?? start), j);
      if (named) take(named.start, start);
      lastBand = { id, end:j - 1 };
      if (cmp || hi !== null) {
        // "Deeper than 40 ft" or "water temp 50 to 60" keeps only readings in range, in the logbook's own unit.
        const dim = catalog.find(d => d.id === id), to = dim?.unit && units[dim.unit];
        if (!to) out.notes.push(`“${said}” can’t be used as a range; showing every ${label} band.`);
        else for (const [op, v] of bounds) {
          const value = Number(rounded(unit.unit ? convertUnitValue(v, unit.unit, to) : v));
          out.where.push({ report:id, op, value, text:`${label} ${SYMBOL[op]} ${formatStat(value)} ${/Temperature$/.test(dim.unit) ? `°${to}` : to}` });
        }
        addValue(id, "", start, j);
        continue;
      }
      const band = bandFor(id, lo, unit.unit);
      if (!band) out.notes.push(`No ${label} records cover “${said}”.`);
      addValue(id, band, start, j);
    }
  }

  const rankWord = k => k >= 0 && k < n && (ORDER[words[k]] !== undefined || words[k] === "first" || typeAt(k) === "metric");
  for (let i = 0; i < n; i++) {
    if (used[i] || covered[i]) continue;
    const w = words[i];
    if (/^\d{1,2}$/.test(w) && +w >= 1 && (rankWord(i - 1) || rankWord(i + 1))) { out.limit = +w; used[i] = true; }
    else if (NUMBER_WORDS[w] && w !== "one" && rankWord(i - 1)) { out.limit = NUMBER_WORDS[w]; used[i] = true; }
  }

  const matchAt = (i, accept = () => true) => {
    for (let len = Math.min(longest, n - i); len > 0; len--) {
      const meaning = free(i, i + len) && entries.get(phrase(i, i + len));
      if (meaning && accept(meaning, i, i + len)) return { meaning, start:i, end:i + len };
    }
    return null;
  };
  // "Lures except red", "not trolling", "without chinook or coho": the names after the word are left out.
  const excludable = m => (m.type === "filter" && whereReports[m.key]) || (m.type === "value" && m.value && ["trip","line","fish"].includes(catalog.find(d => d.id === m.report)?.kind));
  for (let i = 0; i < n; i++) {
    if (used[i] || covered[i]) continue;
    let len = 0;
    for (let l = 3; l > 0 && !len; l--) if (free(i, i + l) && NEGATIONS[phrase(i, i + l)]) len = l;
    // A longer name starting here ("no front", "not a shaker", "without rain") is a value, not an exclusion.
    if (!len || matchAt(i, (m, s, e) => e - s > len && m.type !== "stop")) continue;
    const items = [];
    let k = i + len, end = k, group = "";
    for (;;) {
      while (k < n && !used[k] && ["the","a","an","any","my","in","at","on","from","for","during","with","using","by"].includes(words[k])) k++;
      const hit = k < n && matchAt(k, excludable);
      if (!hit) break;
      const m = hit.meaning, report = m.type === "filter" ? whereReports[m.key] : m.report;
      if (group && report !== group) break;
      group = report;
      items.push({ value:m.value, label:m.type === "filter" ? filterLabels[m.key] : reportLabel(m.report) });
      end = hit.end;
      if (!["or","and","nor"].includes(words[end]) || used[end]) break;
      k = end + 1;
    }
    if (!items.length) {
      // "Not in the morning" can't be left out yet; skipping it beats showing only morning.
      const other = k < n && matchAt(k, m => m.type !== "stop");
      if (other && ["filter","value","window","date"].includes(other.meaning.type)) {
        out.notes.push(`“${shown(i, other.end)}” can’t be left out, so it was skipped.`);
        take(i, other.end);
        i = other.end - 1;
      }
      continue;
    }
    const values = [...new Set(items.map(x => x.value))];
    out.where.push({ report:group, op:"out", values, text:`${items[0].label}: not ${values.join(" or ")}` });
    take(i, end);
    i = end - 1;
  }
  // Phrases such as "kept vs released" or "than last year" are names, not head-to-head requests.
  const connector = w => STRONG.has(w) || ["or","and","compared","than"].includes(w);
  for (let i = 0; i < n; i++) {
    const hit = matchAt(i, (m, start, end) => m.type === "report" && words.slice(start, end).some(connector));
    if (hit) { found.push(hit); take(hit.start, hit.end); i = hit.end - 1; }
  }
  const subjects = [];
  for (let i = 0; i < n; i++) {
    const hit = matchAt(i, m => m.type === "report");
    if (hit) { subjects.push(hit.meaning.id); i = hit.end - 1; }
  }
  const pairCandidates = () => {
    const subject = subjects[0], group = catalog.find(d => d.id === subject)?.group;
    const related = PAIR_ORDER.filter(id => catalog.find(d => d.id === id)?.group === group);
    return [...new Set([subject, ...related, ...PAIR_ORDER, ...catalog.map(d => d.id)].filter(id => id && !["season","probe"].includes(id)))];
  };
  const lookup = (id, key, loose) => {
    const map = names(id), m = entries.get(key), alias = PAIR_WORDS[id]?.[key];
    if (map.has(key)) return map.get(key);
    if (alias) return map.get(keyOf(alias)) || alias;
    if (m?.type === "value" && m.report === id && m.value) return m.value;
    if (m?.type === "filter" && (FILTER_REPORT[m.key] || m.key) === id && map.has(keyOf(m.value))) return map.get(keyOf(m.value));
    if (!loose) return "";
    const hits = [...map].filter(([name]) => ` ${name} `.includes(` ${key} `));
    return hits.length === 1 ? hits[0][1] : "";
  };
  const THAN_SKIP = new Set(["report","stop","order","metric","weak"]);
  function operand(id, side, loose, ci, gap, than) {
    if (side === "left") {
      let end = ci;
      while (end > 0 && free(end - 1, end) && (than ? THAN_SKIP.has(typeAt(end - 1)) : typeAt(end - 1) === "report")) end--;
      for (const stop of [...new Set([end, ci])]) for (let len = Math.min(6, stop); len > 0; len--) {
        const name = free(stop - len, stop) && lookup(id, phrase(stop - len, stop), loose);
        if (name) return { name, start:stop - len, end:ci };
      }
      return null;
    }
    let start = ci + gap;
    while (start < n && free(start, start + 1) && typeAt(start) === "stop") start++;
    for (const from of [...new Set([start, ci + gap])]) for (let len = Math.min(6, n - from); len > 0; len--) {
      const name = free(from, from + len) && lookup(id, phrase(from, from + len), loose);
      if (name) return { name, start:ci, end:from + len };
    }
    return null;
  }
  function resolvePair(ci, gap, strong, than) {
    if (valueEnds.has(ci) && valueStarts.has(ci + gap)) { take(ci, ci + gap); return true; }
    const left = words[ci - 1] || "", right = words.slice(ci + gap, ci + gap + 2);
    if (right[0] === "last" && ["season","year"].includes(right[1])) {
      out.report = "season";
      take(ci, ci + gap + 2);
      const before = phrase(ci - 2, ci);
      if (["thi season","thi year"].includes(before)) { setDate({ date:"season" }); take(ci - 2, ci); }
      else if (year(left)) { setDate(yearScope(left)); take(ci - 1, ci); }
      return true;
    }
    if (year(left) && year(right[0] || "") && free(ci - 1, ci) && free(ci + gap, ci + gap + 1)) {
      take(ci - 1, ci + gap + 1);
      Object.assign(out, { report:"year", a:left, b:right[0] });
      return true;
    }
    for (const loose of [false, true]) for (const id of pairCandidates()) {
      const l = operand(id, "left", loose, ci, gap, than), r = l && operand(id, "right", loose, ci, gap, than);
      if (l && r && l.name !== r.name) {
        // "Red vs green vs blue" keeps chaining names from the same report.
        const chain = [l.name, r.name];
        let end = r.end;
        while (end < n && free(end, end + 1) && (STRONG.has(words[end]) || ["or","and"].includes(words[end]))) {
          const next = operand(id, "right", loose, end, 1, false);
          if (!next && STRONG.has(words[end])) {
            // A third name that isn't in this report is reported, not read as a filter on the other two.
            let k = end + 1;
            while (k < n && free(k, k + 1) && typeAt(k) === "stop") k++;
            if (k < n && free(k, k + 1)) { out.missing.push(raw[k]); out.missingAt.push(k); take(end, k + 1); end = k + 1; }
          }
          if (!next || chain.includes(next.name)) break;
          chain.push(next.name);
          end = next.end;
        }
        Object.assign(out, chain.length > 2 ? { report:id, only:chain } : { report:id, a:l.name, b:r.name });
        take(l.start, end);
        return true;
      }
    }
    if (!strong) return false;
    take(ci, ci + gap);
    let leftEnd = ci;
    while (leftEnd > 1 && typeAt(leftEnd - 1) === "report") leftEnd--;
    const [li, ri] = [leftEnd - 1, ci + gap];
    const miss = i => { if (i >= 0 && i < n) { out.missing.push(raw[i]); out.missingAt.push(i); used[i] = true; } };
    for (const id of pairCandidates()) {
      const l = operand(id, "left", false, ci, gap, false), r = operand(id, "right", false, ci, gap, false);
      if (!l && !r) continue;
      out.report = id;
      if (l) { miss(ri); take(l.start, ri + 1); }
      else { miss(li); take(ci, r.end); }
      return true;
    }
    [li, ri].forEach(miss);
    return true;
  }
  const comparing = words.some(w => COMPARE_CUES.has(w));
  for (let i = 1; i < n && !out.a && !out.only.length && out.report !== "season"; i++) {
    if (used[i]) continue;
    const gap = words[i] === "compared" && ["to","with"].includes(words[i + 1]) ? 2 : 1;
    const strong = STRONG.has(words[i]) || gap === 2, than = words[i] === "than";
    if ((strong || than || words[i] === "or" || (words[i] === "and" && comparing)) && resolvePair(i, gap, strong, than) && strong) break;
  }

  for (let i = 0; i < n; i++) {
    if (used[i]) continue;
    const hit = matchAt(i);
    if (hit) { found.push(hit); take(hit.start, hit.end); i = hit.end - 1; continue; }
    const families = colorFamilies(raw[i]);
    if (year(words[i])) found.push({ meaning:{ type:"date", ...yearScope(words[i]) }, start:i, end:i + 1 });
    else if (!/^\d/.test(words[i]) && families.length === 1 && families[0] !== "Other") found.push({ meaning:{ type:"filter", key:"lureColor", value:families[0] }, start:i, end:i + 1 });
    else { out.unknown.push(raw[i]); out.unknownAt.push(i); }
    used[i] = true;
  }

  const reports = [], values = [], picked = {};
  let totalCue = false, weak = null, cue = sizeCue, ordered = null, metricAscending = false, metricRanked = false, extreme = null, orderAt = null, sizeWords = "", refers = false;
  for (const { meaning:m, start, end } of found.sort((x, y) => x.start - y.start)) {
    if (m.type === "filter") {
      const list = picked[m.key] ||= [];
      if (!list.includes(m.value)) list.push(m.value);
    } else if (m.type === "date") setDate(m);
    else if (m.type === "chart") { if (chartRank(m.chart) > chartRank(out.chart)) out.chart = m.chart; }
    else if (m.type === "stop") refers ||= end - start === 1 && CHART_REFERS.has(words[start]);
    else if (m.type === "order") { ordered = m.ascending; orderAt ??= start; }
    else if (m.type === "extreme") extreme ||= { report:m.report, dir:m.dir, words:shown(start, end) };
    else if (m.type === "tripLength") { out.tripLength ||= m.dir; totalCue = true; }
    else if (m.type === "metric" && !out.metric) {
      Object.assign(out, { metric:m.id, metricWords:shown(start, end) });
      metricAscending = m.ascending;
      metricRanked = words.slice(start, end).some(w => ORDER[w] !== undefined);
    } else if (m.type === "weak") {
      weak ||= { id:m.id, words:shown(start, end) };
      if (m.total) totalCue = true;
    } else if (m.type === "total") totalCue = true;
    else if (m.type === "cue") cue ||= m.cue;
    else if (m.type === "report") {
      reports.push({ id:m.id, split:SPLIT_CUES.has(words[start - 1]) });
      if (m.cue) cue ||= m.cue;
      if (m.id === "sizes") sizeWords += ` ${phrase(start, end)}`;
      if (m.filter) out.filters[m.filter.key] ||= m.filter.value;
    } else if (m.type === "value") values.push(m);
  }
  // "Chinook and coho" or "trolling or casting" keeps either; a single name narrows as before.
  for (const [key, vals] of Object.entries(picked)) {
    if (vals.length > 1 && whereReports[key]) {
      delete out.filters[key];
      out.where.push({ report:whereReports[key], op:"in", values:vals, text:`${filterLabels[key] || reportLabel(whereReports[key])}: ${vals.join(" or ")}` });
    } else if (key === "method") out.method = vals.at(-1);
    else out.filters[key] = vals.at(-1);
  }
  if (!out.metric && weak) Object.assign(out, { metric:weak.id, metricWords:weak.words });
  const lureFilter = ["lure","lureColor","lureType"].some(key => out.filters[key]) || out.where.some(w => ["lure","lureColorFamily","lureType"].includes(w.report));
  const primary = reports.filter(r => !r.split), splits = reports.filter(r => r.split);
  if (!out.report) {
    let choices = (primary.length ? primary : follow ? [] : splits).map(r => r.id);
    if (choices.length > 1 && lureFilter) choices = choices.filter(id => id !== "lure");
    out.report = choices[0] || "";
  }
  // "Highest pressure" with no measure named means the far end of a numbered report, not a ranking.
  if (!extreme && orderAt !== null && EXTREME_ORDER.has(words[orderAt]) && !out.metric && EXTREME_IDS.has(out.report)) {
    extreme = { report:out.report, dir:ordered ? -1 : 1, words:`${raw[orderAt]} ${reportLabel(out.report).toLowerCase()}` };
    ordered = null;
  }
  if (extreme) {
    if (!out.report && !out.a && !out.only.length) out.report = extreme.report;
    if (EXTREME_IDS.has(out.report) && !out.a && !out.only.length) {
      Object.assign(out, { extreme:extreme.dir, extremeWords:extreme.words });
      out.metric ||= "fish";
    } else out.notes.push(`“${extreme.words}” only applies to measured reports such as depth, speed or temperature, so it wasn’t applied.`);
  }
  out.ascending = metricAscending || ordered === true;
  // A bare "lures" after "chartreuse vs blue" names the thing, not a second breakdown.
  const noun = id => (id === "lure" && lureFilter) || new RegExp(`^${id}[A-Z]`).test(out.report);
  out.split = splits.map(r => r.id).find(id => id !== out.report)
    || primary.map(r => r.id).find(id => id !== out.report && id !== "sizes" && !noun(id)) || "";

  const [v1, v2] = values;
  const whereable = id => ["trip","line","fish"].includes(whereDimension(id)?.kind);
  const sizeFocus = report => { if (out.report === "sizes" && report !== "sizes") out.metric ||= cue === "weight" ? "medianWeight" : "medianLength"; };
  let rest = values;
  if (!out.a && !out.only.length && values.length === 2 && v1.report === v2.report && v1.value && v2.value && v1.value !== v2.value && (!out.report || out.report === v1.report) && !follow) {
    Object.assign(out, { report:v1.report, a:v1.value, b:v2.value });
    rest = [];
  } else if (values.length > 2 || follow || values.some((v, i) => values.some((w, k) => k !== i && w.report === v.report && w.value && v.value && w.value !== v.value))) {
    // Several names from one report: three or more are compared side by side, otherwise they narrow the results.
    rest = [];
    const groups = new Map();
    for (const v of values) {
      if (!v.value) { rest.push(v); continue; }
      const g = groups.get(v.report) || [];
      if (!g.some(x => x.value === v.value)) g.push(v);
      groups.set(v.report, g);
    }
    for (const [report, g] of groups) {
      const vals = g.map(v => v.value), same = !follow && (!out.report || out.report === report || out.report === "sizes");
      if (g.length > 2 && same && !out.a && !out.only.length) { sizeFocus(report); Object.assign(out, { report, only:vals }); }
      else if (g.length > 1 && whereable(report) && report !== out.report) out.where.push({ report, op:"in", values:vals, text:`${reportLabel(report)}: ${vals.join(" or ")}` });
      else rest.push(...g);
    }
  }
  for (const v of rest) {
    if (!v.value) { out.report ||= v.report; continue; }
    if (follow && !out.report && !out.a && !out.only.length) {
      if (!out.splitValue) Object.assign(out, { split:v.report, splitValue:v.value });
      else out.notes.push(`Only one value can narrow each comparison, so “${v.value}” wasn’t applied.`);
    } else if (!out.a && !out.focus && !out.only.length && (!out.report || out.report === v.report || out.report === "sizes")) {
      sizeFocus(v.report);
      Object.assign(out, { report:v.report, focus:v.value });
      if (out.split === v.report) out.split = "";
    } else if (!out.splitValue && (!out.split || out.split === v.report) && v.report !== out.report) Object.assign(out, { split:v.report, splitValue:v.value });
    else out.notes.push(`Only one value can narrow each comparison, so “${v.value}” wasn’t applied.`);
  }
  // A second breakdown can't be shown at the same time, so say which one was left out.
  const dropped = [...new Set(reports.map(r => r.id))].filter(id => id && id !== out.report && id !== out.split && id !== "sizes" && !noun(id)
    && !out.where.some(w => w.report === id) && !values.some(v => v.report === id));
  for (const id of dropped) out.notes.push(`Only one breakdown fits, so “${reportLabel(id).toLowerCase()}” wasn’t applied.`);

  if (sizeCuts.length === 1 && !totalCue && !listCue && !out.only.length) {
    // A single cutoff is a share of fish ("% over 30 in"); otherwise it narrows the fish counted.
    const [cut] = sizeCuts;
    out[cut.field] = cut.value;
    const cutMetric = { threshold:"over", under:"under", overWeight:"overWeight", underWeight:"underWeight" }[cut.field];
    if (!out.metric || out.metric === "fish") Object.assign(out, { metric:cutMetric, metricWords:out.metricWords || "size cutoff" });
  } else for (const cut of sizeCuts) {
    const id = cut.weight ? "fishWeight" : "fishLength";
    out.where.push({ report:id, op:cut.op, value:cut.value, text:`${cut.weight ? "Weight" : "Length"} ${SYMBOL[cut.op]} ${formatStat(cut.value)} ${units[id]}` });
  }
  // "What percentage of fish were lost" asks for the rate, not the count.
  const percent = words.some(w => w === "percent" || w === "percentage");
  if (percent && PERCENT_OF[out.metric]) out.metric = PERCENT_OF[out.metric];
  else if (percent && !out.metric && (out.report || lureFilter)) out.metric = "catchShare";
  const ranked = ordered !== null || metricRanked || out.limit > 0;
  const hasCut = out.threshold || out.under || out.overWeight || out.underWeight;
  const understood = found.length || out.date || sizeCuts.length || out.minTrips || out.minHours || out.maxTrips || out.maxHours || out.where.length || totalCue || listCue;
  // "Pie chart" alone (or "plot it") draws the last answer; otherwise a chart with nothing to group picks a fitting breakdown.
  out.chartOnly = !!out.chart && !out.unknown.length && !out.missing.length && !totalCue && !listCue && !statsQueryUnderstood({ ...out, chart:"" });
  out.chartFollow = out.chartOnly || (!!out.chart && refers);
  if (out.chart && !follow) {
    const open = !out.report && !out.a && !out.only.length;
    const sizes = out.report === "sizes" && !out.a && !out.only.length && !out.focus && !SIZE_METRICS.has(out.metric) && !hasCut && !/specy|breakdown/.test(sizeWords);
    if ((out.chart === "histogram" && open) || (sizes && out.chart !== "table")) {
      out.report = cue === "weight" ? "fishWeightBand" : "fishLengthBand";
      out.metric ||= "fish";
    } else if (open) out.report = chartReport(out.chart, out);
  }
  out.list = !out.report && !out.a && !out.only.length && !out.focus && !totalCue && (listCue || (out.limit > 0 && LIST_METRICS.has(out.metric)));
  if (!out.list && !out.report && !out.a && !out.only.length && !out.focus && !hasCut && (!out.metric || TOTAL_METRICS.has(out.metric)) && understood
    && (totalCue || (!follow && !ranked && !lureFilter))) {
    out.total = true;
    out.metric ||= out.tripLength ? "hours" : "fish";
  }
  if (!out.report && !out.total && !out.list && !follow) {
    if (out.filters.lureColor || out.filters.lureType || out.where.some(w => ["lureColorFamily","lureType"].includes(w.report))) out.report = "lure";
    else if (SIZE_METRICS.has(out.metric) || hasCut || cue) out.report = "sizes";
  }
  if (out.list) {
    if (cue && !LIST_METRICS.has(out.metric)) out.metric = cue === "weight" ? "maxWeight" : "maxLength";
  } else if (cue && !out.metric && !follow) out.metric = cue === "weight" ? "medianWeight" : "medianLength";
  if (cue === "weight" && TO_WEIGHT[out.metric]) out.metric = TO_WEIGHT[out.metric];
  if (cue === "length" && TO_LENGTH[out.metric]) out.metric = TO_LENGTH[out.metric];
  return out;
}

// Optimal string alignment distance, cut off once it exceeds the limit.
function distance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const d = Array.from({ length:a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let low = Infinity;
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      low = Math.min(low, d[i][j]);
    }
    if (low > limit) return limit + 1;
  }
  return d[a.length][b.length];
}
function nearest(word, vocabulary) {
  const limit = word.length >= 9 ? 2 : 1, sorted = w => [...w].sort().join("");
  let best = "", bestDistance = limit + 1, ties = 0;
  for (const candidate of vocabulary) {
    // Short words only fix a dropped, extra or swapped letter, never a swapped-in different one ("lure" isn't "lute").
    if (word.length < 5 && (STOP.has(candidate) || (candidate.length === word.length && sorted(candidate) !== sorted(word)))) continue;
    const dist = distance(word, candidate, limit);
    if (dist < bestDistance) { best = candidate; bestDistance = dist; ties = 1; }
    else if (dist === bestDistance && dist <= limit) ties++;
  }
  return bestDistance <= limit && ties === 1 ? best : "";
}
const finish = ({ unknownAt, missingAt, chartOnly, chartFollow, ...q }) => q;
/** Whether a parsed question asks for anything the Stats view can show. */
export const statsQueryUnderstood = q => !!(q.report || q.a || q.only.length || q.metric || q.date || q.method || q.limit || q.total || q.list || q.focus || q.split || q.chart
  || q.extreme || q.threshold || q.under || q.overWeight || q.underWeight || q.minTrips || q.minHours || q.maxTrips || q.maxHours || q.where.length || Object.keys(q.filters).length);
const MEASURE_KEYS = ["threshold","under","overWeight","underWeight","minTrips","minHours","maxTrips","maxHours","limit"];
const SUBJECT_KEYS = ["report","split","splitValue","a","b","only","focus","total","list","extreme","extremeWords","tripLength"];

/** Builds on the previous question: "what about coho", "now by month", "same for last year", "instead trolling". */
export function mergeStatsFollowUp(prev, next) {
  const named = next.report || next.a || next.only.length || next.focus || next.total || next.list;
  const subject = Object.fromEntries(SUBJECT_KEYS.map(k => [k, (named ? next : prev)[k]]));
  if (!named && next.split) {
    if (next.split === subject.report && !subject.a && !subject.only.length) Object.assign(subject, { focus:next.splitValue });
    else Object.assign(subject, { split:next.split, splitValue:next.splitValue });
  }
  const measure = Object.fromEntries(MEASURE_KEYS.map(k => [k, next[k] > 0 ? next[k] : prev[k]]));
  Object.assign(measure, next.metric ? { metric:next.metric, metricWords:next.metricWords, ascending:next.ascending }
    : { metric:prev.metric, metricWords:prev.metricWords, ascending:next.ascending || prev.ascending });
  // A new value for the same thing replaces the old one: "and coho" after "chinook" swaps the species.
  const replaced = new Set([...next.where.map(w => w.report), ...Object.keys(next.filters).map(k => whereReports[k]), ...(next.method ? ["method"] : [])]);
  const filters = Object.fromEntries(Object.entries(prev.filters).filter(([k]) => !replaced.has(whereReports[k])));
  Object.assign(filters, next.filters);
  const where = [...prev.where.filter(w => !replaced.has(w.report)), ...next.where];
  const method = next.method || (replaced.has("method") ? "" : prev.method);
  const dates = next.date ? { date:next.date, from:next.from, to:next.to } : { date:prev.date, from:prev.from, to:prev.to };
  // A single number or a list can't be drawn, so "chart that" breaks the same fish down by month (or species for a pie).
  const chart = next.chart || prev.chart || "";
  if (next.chart && !named && (subject.total || subject.list)) {
    const fallback = chartReport(next.chart, { filters:{ ...prev.filters, ...next.filters }, where:[...prev.where, ...next.where] });
    Object.assign(subject, { total:false, list:false, report:subject.split || fallback, split:"", splitValue:"" });
  }
  return { ...next, ...subject, ...measure, ...dates, filters, method, where, chart, followUp:true, previous:prev.query };
}

/** Turns a typed question into the same settings the Stats controls use; a follow-up such as "what about coho" builds on previous. */
export function parseStatsQuery(input, book, today = new Date(), previous = null) {
  const ctx = buildContext(book, today), query = text(input), raw = rawWords(input), words = raw.map(stem);
  let followUp = FOLLOW_LEADS.some(lead => lead.split(" ").map(stem).every((w, i) => words[i] === w)) || words.includes("instead");
  let follow = followUp && !!previous;
  let first = parse(query, raw, ctx, followUp, follow);
  // "As a pie chart" or "graph that by month" redraws the previous answer.
  if (previous && !follow && first.chartFollow) {
    followUp = follow = true;
    first = parse(query, raw, ctx, true, true);
  }
  const done = q => { q = finish(q); return follow && statsQueryUnderstood(q) ? mergeStatsFollowUp(previous, q) : q; };
  // Misspellings are corrected only to a single closest known word, and only if the fix is then understood.
  const fixes = [];
  for (const i of [...first.unknownAt, ...first.missingAt]) {
    const w = raw[i], s = stem(w);
    if (w.length < 4 || /\d/.test(w) || SAFE.has(s) || ctx.vocabulary.has(s)) continue;
    const best = nearest(s, ctx.vocabulary);
    if (best) fixes.push([i, ctx.display.get(best) || best]);
  }
  if (!fixes.length) return done(first);
  const attempt = chosen => {
    const fixed = [...raw];
    for (const [i, word] of chosen) fixed[i] = word;
    return parse(query, fixed, ctx, followUp, follow);
  };
  let result = attempt(fixes);
  const kept = fixes.filter(([i]) => !result.unknownAt.includes(i) && !result.missingAt.includes(i));
  if (!kept.length) return done(first);
  if (kept.length < fixes.length) result = attempt(kept);
  result.corrections = kept.map(([i, word]) => ({ from:raw[i], to:word }));
  return done(result);
}

/** Example questions built from the most common names in this logbook. */
export function statsQueryExamples(book) {
  const ranked = values => [...values.reduce((counts, v) => counts.set(v, (counts.get(v) || 0) + 1), new Map())]
    .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([v]) => v);
  const [first, second] = ranked((book.lures || []).flatMap(l => colorFamilies(l.color, l)).filter(f => f !== "Other")).map(f => f.toLowerCase());
  const [species] = ranked((book.trips || []).flatMap(t => (t.catches || []).map(c => text(c.species)).filter(Boolean)));
  return [
    first ? `top ${first} lures` : "top lures",
    first && second ? `${first} vs ${second} lures` : "best lure colors",
    species ? `biggest ${species}` : "biggest fish",
    species ? `best time of day for ${species}` : "best time of day",
    "how many fish this year"
  ];
}

const sample = (m, r) => {
  const trips = `${r.values.trips} ${translate(r.values.trips === 1 ? "trip" : "trips")}`;
  if (LENGTH_METRICS.has(m.metric)) return language() === "fr" ? `${r.values.measured} ${translate("mesurés")}, ${trips}` : `${r.values.measured} measured, ${trips}`;
  if (WEIGHT_METRICS.has(m.metric)) return language() === "fr" ? `${r.values.weighed} ${translate("pesés")}, ${trips}` : `${r.values.weighed} weighed, ${trips}`;
  const hours = m.columns.find(c => c.id === "hours")?.label.toLowerCase();
  if (language() === "fr") return [Number.isFinite(r.values.hours) ? `${formatStat(r.values.hours)} h de pêche` : "", trips].filter(Boolean).join(" · ");
  return [Number.isFinite(r.values.hours) && hours ? `${formatStat(r.values.hours)} ${hours}` : "", trips].filter(Boolean).join(", ");
};

// Leading amount of a group name: "1/8 oz Jighead", "8'6\"", "8mm", "12–15 m". Grams become ounces so mixed tackle weights still order.
const leadingAmount = name => {
  const s = String(name), feet = s.match(/^(\d+(?:\.\d+)?)'(?:(\d+(?:\.\d+)?)")?/), part = s.match(/^(?:(\d+)\s+)?(\d+)\/(\d+)/);
  if (feet) return +feet[1] + (+feet[2] || 0) / 12;
  const value = part && +part[3] ? (+part[1] || 0) + part[2] / part[3] : parseFloat(s);
  return /^[\d\s./]+g\b/.test(s) ? value / 28.3495 : value;
};
/** The far end ("deepest", "coldest") of a report whose group names start with a number, among groups with a value. */
export function statsExtremeRow(m, dir, rows = m.rows) {
  const measured = rows.filter(r => Number.isFinite(leadingAmount(r.name)) && r.values[m.metric] > 0);
  return measured.sort((x, y) => dir * (leadingAmount(y.name) - leadingAmount(x.name)))[0]?.name || "";
}

/** One plain-language sentence summarizing the visible comparison. */
export function describeStatsAnswer(m, { a = "", b = "", ascending = false, count = 3, rows = m.rows, focus = "", lead = "" } = {}) {
  const column = m.columns.find(c => c.id === m.metric);
  const french = language() === "fr";
  const metricLabel = translateMetricLabel(column?.label || "");
  if (french && !m.rows.length && m.active?.chart === "histogram") {
    const size = m.active.id === "fishWeightBand" ? "poids" : "longueur";
    return `Aucun poisson capturé n’a de ${size} enregistrée dans cette période; aucune répartition à afficher.`;
  }
  if (french && (!m.compareOptions?.length || !m.rows.length || !column)) return "Aucun résultat correspondant. Essayez une période plus longue ou réduisez le nombre de filtres.";
  if (!m.rows.length && m.active?.chart === "histogram") return `No landed fish here have a ${m.active.id === "fishWeightBand" ? "weight" : "length"} logged, so there is no distribution to draw.`;
  if (!m.compareOptions?.length || !m.rows.length || !column) return "No matching records. Try a wider date range or fewer filters.";
  const name = r => r.secondary ? `${r.name} (${r.secondary})` : r.name;
  const value = r => formatStat(r.values[m.metric], column.label);
  if (a && b && !m.split) {
    const [x, y] = [a, b].map(n => m.rows.find(r => r.name === n));
    const part = (n, r) => french ? (r ? `${n} : ${value(r)} (${sample(m, r)})` : `aucune donnée pour ${n}`)
      : r ? `${n} ${value(r)} (${sample(m, r)})` : `${n} has no records here`;
    const [vx, vy] = [x, y].map(r => r?.values[m.metric]);
    const winner = vx > vy ? a : b;
    const verdict = !Number.isFinite(vx) || !Number.isFinite(vy) ? "" : french ? (vx === vy ? " Les résultats sont égaux." : ` ${winner} affiche le meilleur résultat.`)
      : vx === vy ? " They are even." : ` ${winner.charAt(0).toUpperCase()}${winner.slice(1)} is higher.`;
    return french ? `${metricLabel} : ${part(a, x)} contre ${part(b, y)}.${verdict}` : `${column.label}: ${part(a, x)} vs ${part(b, y)}.${verdict}`;
  }
  const ranked = rows.filter(r => Number.isFinite(r.values[m.metric]))
    .sort((x, y) => (ascending ? x.values[m.metric] - y.values[m.metric] : y.values[m.metric] - x.values[m.metric]) || x.name.localeCompare(y.name));
  if (focus) {
    const row = rows.find(r => r.name === focus && !r.secondary) || rows.find(r => r.name === focus);
    if (!row) return french ? `Aucun résultat pour ${focus} dans ${translate(m.active.label)} pour cette période.` : `No records for ${focus} in ${m.active.label} for this scope.`;
    if (!Number.isFinite(row.values[m.metric])) return french ? `Aucune valeur de ${metricLabel} pour ${focus} dans cette période.` : `No ${column.label} value for ${focus} in this scope.`;
    const rank = ranked.indexOf(row) + 1, leader = ranked[0];
    const standing = french ? ranked.length === 1 ? "C’est le seul groupe avec une valeur." : rank === 1 ? `Au rang 1 sur ${ranked.length}.`
      : `Au rang ${rank} sur ${ranked.length}; ${name(leader)} est en tête avec ${value(leader)}.`
      : ranked.length === 1 ? "It’s the only group with a value." : rank === 1 ? `Ranks 1 of ${ranked.length}.`
        : `Ranks ${rank} of ${ranked.length}; ${name(leader)} ${ascending ? "is lowest" : "leads"} with ${value(leader)}.`;
    const intro = lead && !french ? `${translate(lead)}: ${focus}. ` : "";
    return french ? `${intro}${metricLabel} pour ${focus} : ${value(row)} (${sample(m, row)}). ${standing}`
      : `${intro}${column.label} for ${focus}: ${value(row)} (${sample(m, row)}). ${standing}`;
  }
  if (!ranked.length) return french ? `Aucun groupe n’a de valeur enregistrée pour ${metricLabel} dans cette période.` : `No group has a recorded ${column.label} value in this scope.`;
  if (ranked.length === 1) return french ? `${metricLabel} : ${name(ranked[0])}, ${value(ranked[0])} (${sample(m, ranked[0])}).` : `${column.label}: ${name(ranked[0])} ${value(ranked[0])} (${sample(m, ranked[0])}).`;
  const top = ranked.slice(0, count).map((r, i) => `${i + 1}. ${name(r)} ${value(r)} (${sample(m, r)})`);
  // "Longest" and "Shortest" already say which end of the list is first.
  const plain = (/^max/.test(m.metric) && !ascending) || (/^min/.test(m.metric) && ascending);
  return french ? `${plain ? "" : ascending ? "Plus faible " : "Plus élevé "}${metricLabel} parmi ${ranked.length} groupes : ${top.join("; ")}.`
    : `${plain ? "" : ascending ? "Lowest " : "Highest "}${column.label} of ${ranked.length} groups: ${top.join("; ")}.`;
}

// Leads for totals the closing sentence doesn't already state; a "%" suffix marks percentages.
const TOTAL_LEADS = { strikes:"Strikes", fishPerHour:"Fish per hour", strikesPerHour:"Strikes per hour", landingPercentage:"Landing rate|%", fishPerTrip:"Fish per trip",
  skunk:"Skunked trips|%", produce:"Trips with fish|%", kept:"Kept", released:"Released", releaseRate:"Release rate|%" };
/** Whole-scope totals for count questions such as "how many fish this year"; tripLength 1/-1 adds the longest/shortest trip. */
export function describeStatsTotals(m, metric = "fish", { tripLength = 0 } = {}) {
  const t = m.totals, trips = m.trips?.length || 0;
  const french = language() === "fr";
  if (french && (!t || !trips)) return "Aucune sortie correspondante. Essayez une période plus longue ou réduisez le nombre de filtres.";
  if (!t || !trips) return "No matching trips. Try a wider date range or fewer filters.";
  const [label, suffix = ""] = (TOTAL_LEADS[metric] || "").split("|"), v = t[metric];
  const lead = !label ? "" : Number.isFinite(v) ? `${french ? translate(label) : label}: ${formatStat(v, suffix)}.`
    : ["fishPerHour","strikesPerHour"].includes(metric) ? (french ? "Aucune heure de pêche enregistrée; les taux horaires ne sont pas disponibles." : "No timed fishing hours in this scope, so hourly rates aren’t available.") : "";
  const place = x => french ? `${x.date}${text(x.location) ? ` à ${text(x.location)}` : ""}` : `${x.date}${text(x.location) ? ` at ${text(x.location)}` : ""}`;
  const hoursOf = x => m.hoursByTrip?.get(x.id);
  const timed = tripLength ? m.trips.filter(x => hoursOf(x) > 0) : [];
  const long = timed.reduce((pick, x) => !pick || tripLength * (hoursOf(x) - hoursOf(pick)) > 0 ? x : pick, null);
  const tripLine = !tripLength ? "" : !long ? (french ? "Aucune durée de pêche enregistrée pour calculer la longueur des sorties." : "No timed fishing hours in this scope, so trip lengths aren’t available.")
    : french ? `${tripLength > 0 ? "Sortie la plus longue" : "Sortie la plus courte"} : ${place(long)}, ${formatStat(hoursOf(long))} h de pêche et ${m.fishByTrip?.get(long.id) ?? 0} poissons.`
      : `${tripLength > 0 ? "Longest" : "Shortest"} trip: ${place(long)}, ${formatStat(hoursOf(long))} fishing hours with ${m.fishByTrip?.get(long.id) ?? 0} fish.`;
  const hours = Number.isFinite(t.hours) ? (french ? ` (${formatStat(t.hours)} h de pêche)` : ` (${formatStat(t.hours)} fishing hours)`) : "";
  const tripLabel = `${trips} ${translate(trips === 1 ? "trip" : "trips")}`;
  const parts = [tripLine, lead, french ? `${t.fish} poissons capturés et ${t.lost} perdus sur ${tripLabel}${hours}.`
    : `${t.fish} fish landed and ${t.lost} lost across ${tripLabel}${hours}.`];
  if (t.measured) parts.push(french ? `Poisson le plus long : ${formatStat(t.maxLength)} ${m.units.fishLength}.` : `Longest fish: ${formatStat(t.maxLength)} ${m.units.fishLength}.`);
  if (t.weighed) parts.push(french ? `Poisson le plus lourd : ${formatStat(t.maxWeight)} ${m.units.fishWeight}.` : `Heaviest fish: ${formatStat(t.maxWeight)} ${m.units.fishWeight}.`);
  const best = m.bestFish > 0 && m.trips.find(x => x.id === m.bestTripId);
  if (best) parts.push(french ? `Meilleure sortie : ${place(best)} avec ${m.bestFish} poissons.` : `Best trip: ${place(best)} with ${m.bestFish} fish.`);
  return parts.filter(Boolean).join(" ");
}

const LIST_ORDER = { maxLength:"longest first", minLength:"shortest first", maxWeight:"heaviest first", minWeight:"lightest first" };
/** The individual fish behind a list question such as "my 5 biggest fish" or "list every fish over 30 inches". */
export function describeStatsCatchList(m, { limit = 10, metric = "" } = {}) {
  const fish = m.fish || [], weight = /Weight$/.test(metric);
  const french = language() === "fr";
  const missing = m.unmeasured ? french ? ` ${m.unmeasured} poissons sans ${weight ? "poids" : "longueur"} ne sont pas affichés.`
    : ` ${m.unmeasured} fish without a ${weight ? "weight" : "length"} aren’t listed.` : "";
  if (!fish.length) return french ? `Aucun poisson correspondant. Essayez une période plus longue ou réduisez le nombre de filtres.${missing}`
    : `No matching fish. Try a wider date range or fewer filters.${missing}`;
  const shown = Math.min(limit > 0 ? limit : 10, fish.length);
  const size = f => [f.length !== null ? `${formatStat(f.length)} ${m.units.fishLength}` : "", f.weight !== null ? `${formatStat(f.weight)} ${m.units.fishWeight}` : ""].filter(Boolean).join(", ");
  const line = (f, i) => `${i + 1}. ${f.count > 1 ? `${f.count} × ` : ""}${f.species}${size(f) ? ` ${size(f)}` : ""} ${french ? "le" : "on"} ${f.date}`;
  const count = french ? `${fish.length} ${fish.length === 1 ? "capture" : "captures"}${shown < fish.length ? `, ${shown} affichées` : ""}`
    : `${fish.length} ${fish.length === 1 ? "catch" : "catches"}${shown < fish.length ? `, showing ${shown}` : ""}`;
  const order = french ? translate(LIST_ORDER[metric] || "newest first") : LIST_ORDER[metric] || "newest first";
  return french ? `${count}, ${order} : ${fish.slice(0, shown).map(line).join("; ")}.${missing}`
    : `${count}, ${order}: ${fish.slice(0, shown).map(line).join("; ")}.${missing}`;
}
