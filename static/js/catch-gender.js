export const catchGenderLabels = { male: "Male", female: "Female", unknown: "Unknown" };

export function catchGender(value) {
  const gender = typeof value === "string" ? value.trim().toLowerCase() : "";
  return gender === "male" || gender === "female" ? gender : "unknown";
}
