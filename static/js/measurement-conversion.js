export function convertUnitValue(value, fromUnit, toUnit) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  if (fromUnit === toUnit) return number;
  if (fromUnit === "C" && toUnit === "F") return (number * 9 / 5) + 32;
  if (fromUnit === "F" && toUnit === "C") return (number - 32) * 5 / 9;
  const conversion = CONVERSIONS.find((units) => fromUnit in units && toUnit in units);
  return conversion ? number * conversion[fromUnit] / conversion[toUnit] : number;
}

const CONVERSIONS = [
  { kph: 1, mph: 1.609344, kn: 1.852 },
  { m: 1, ft: 0.3048, fm: 1.8288, km: 1000, mi: 1609.344, in: 0.0254, mm: 0.001, cm: 0.01 },
  { kg: 1, lb: 0.45359237 },
  { hPa: 1, kPa: 10, inHg: 33.8638866667, mmHg: 1.33322387415 }
];

export const measurementUnitAliases = {
  feet: "ft", foot: "ft", ft: "ft",
  meter: "m", meters: "m", metre: "m", metres: "m", m: "m",
  kilometer: "km", kilometers: "km", kilometre: "km", kilometres: "km", km: "km",
  mile: "mi", miles: "mi", mi: "mi",
  inch: "in", inches: "in", in: "in",
  millimeter: "mm", millimeters: "mm", millimetre: "mm", millimetres: "mm", mm: "mm",
  centimeter: "cm", centimeters: "cm", centimetre: "cm", centimetres: "cm", cm: "cm",
  pound: "lb", pounds: "lb", lbs: "lb", lb: "lb",
  kilogram: "kg", kilograms: "kg", kg: "kg",
  c: "C", f: "F", kph: "kph", mph: "mph", kn: "kn",
  hpa: "hPa", kpa: "kPa", inhg: "inHg", mmhg: "mmHg"
};

export function explicitMeasurementUnit(suffix) {
  return measurementUnitAliases[String(suffix || "").trim().replace(/^°/, "").toLowerCase()] || "";
}

export function convertedMeasurementText(value, fromUnit, toUnit) {
  if (value === null || value === undefined || value === "" || fromUnit === toUnit) return value;
  const text = String(value).trim().replaceAll(",", ".");
  const range = text.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*-\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))(?:\s*([a-zA-Z°]+))?$/);
  if (range) {
    const explicitUnit = explicitMeasurementUnit(range[3]);
    const first = convertUnitValue(range[1], explicitUnit || fromUnit, toUnit);
    const second = convertUnitValue(range[2], explicitUnit || fromUnit, toUnit);
    if (first === null || second === null) return value;
    const suffix = explicitUnit ? ` ${unitSymbolForValue(toUnit)}` : (range[3] ? ` ${range[3]}` : "");
    return `${trimConvertedMeasurement(first)}-${trimConvertedMeasurement(second)}${suffix}`;
  }
  const match = text.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(?:\s*([a-zA-Z°]+))?$/);
  if (!match) return value;
  const explicitUnit = explicitMeasurementUnit(match[2]);
  const converted = convertUnitValue(match[1], explicitUnit || fromUnit, toUnit);
  if (converted === null) return value;
  const number = trimConvertedMeasurement(converted);
  if (explicitUnit) return `${number} ${unitSymbolForValue(toUnit)}`;
  return match[2] ? `${number} ${match[2]}` : number;
}

export function unitSymbolForValue(unit) {
  return unit === "C" || unit === "F" ? `°${unit}` : unit;
}

export function trimConvertedMeasurement(value) {
  return String(Math.round(Number(value) * 1000) / 1000);
}

export function convertStoredMeasurements(previousUnits, nextUnits, document) {
  const tripMeasurements = [
    ["waterTemp", "waterTemperature"],
    ["thermoclineDepth", "depth"],
    ["waveHeight", "waveHeight"],
    ["structure", "depth"]
  ];
  const catchMeasurements = [
    ["length", "fishLength"],
    ["weight", "fishWeight"],
    ["waterDepth", "depth"],
    ["depthDown", "depth"],
    ["fowCaught", "depth"],
    ["gpsSpeed", "speed"],
    ["ballSpeed", "speed"],
    ["ballTemp", "waterTemperature"],
    ["ballDepth", "depth"],
    ["cheaterDepth", "depth"],
    ["lineBehindBoard", "depth"],
    ["estimatedLureDepth", "depth"],
    ["lineOut", "depth"],
    ["estimatedDepth", "depth"]
  ];
  const convertRecord = (record, measurements) => {
    if (!record || typeof record !== "object") return;
    measurements.forEach(([field, unitKey]) => {
      const fromUnit = previousUnits[unitKey];
      const toUnit = nextUnits[unitKey];
      if (fromUnit !== toUnit && record[field] !== undefined) record[field] = convertedMeasurementText(record[field], fromUnit, toUnit);
    });
  };

  (document.trips || []).forEach((trip) => {
    convertRecord(trip, tripMeasurements);
    if (previousUnits.waterTemperature !== nextUnits.waterTemperature) {
      (Array.isArray(trip.probeTemperatureProfile) ? trip.probeTemperatureProfile : []).forEach((entry) => {
        if (!entry || typeof entry !== "object") return;
        entry.temperature = convertedMeasurementText(entry.temperature, previousUnits.waterTemperature, nextUnits.waterTemperature);
      });
    }
    if (previousUnits.windSpeed !== nextUnits.windSpeed && trip.wind) {
      trip.wind = String(trip.wind).replace(/[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)\s*(?:kph|mph|kn)\b/gi,
        match => convertedMeasurementText(match, previousUnits.windSpeed, nextUnits.windSpeed));
    }
    (trip.catches || []).forEach((catchItem) => convertRecord(catchItem, catchMeasurements));
    (trip.lostFish || []).forEach((fishItem) => convertRecord(fishItem, catchMeasurements));
    // Older imports can put the same measurements on a setup line.
    (trip.gearUsed || []).forEach((gearItem) => convertRecord(gearItem, catchMeasurements));
  });
  (document.reels || []).forEach((reel) => {
    convertRecord(reel, [["maxDrag", "fishWeight"]]);
    (reel.lineHistory || []).forEach((line) => convertRecord(line, [["weight", "fishWeight"]]));
  });
}
