import { catchGender, catchGenderLabels } from "./catch-gender.js";
import { buildCatchList, formatStat } from "./stats-workbench-model.js";

const knownGenders = ["male", "female"];

export function genderComparison(book, scope, basic, hideEmpty, today) {
  if (!basic.totals.fish) return [];

  const tripsByGender = { male: [], female: [] };
  for (const trip of basic.trips) {
    const grouped = { male: [], female: [] };
    for (const fish of trip.catches || []) {
      const gender = catchGender(fish.gender);
      if (gender !== "unknown") grouped[gender].push(fish);
    }
    for (const gender of knownGenders) {
      if (grouped[gender].length) {
        tripsByGender[gender].push({ ...trip, catches: grouped[gender] });
      }
    }
  }

  // Use the normal catch filters, including tackle and angler inherited from the setup.
  const count = gender => tripsByGender[gender].length
    ? buildCatchList({ ...book, trips: tripsByGender[gender] }, scope, {}, today).totals.fish
    : 0;
  const counts = { male: count("male"), female: count("female") };
  const total = counts.male + counts.female;
  if (!total) return [];

  return knownGenders.filter(gender => !hideEmpty || counts[gender] > 0).map(gender => ({
    label: catchGenderLabels[gender],
    value: formatStat(counts[gender]),
    detail: formatStat(100 * counts[gender] / total, "%"),
  }));
}
