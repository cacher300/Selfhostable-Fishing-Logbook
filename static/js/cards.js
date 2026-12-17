// Map pop-up cards: the position label shown on depth lookups.

// "43.6989° N, 77.8997° W"
export function positionLabel(latitude, longitude) {
  return `${Math.abs(latitude).toFixed(4)}° ${latitude >= 0 ? "N" : "S"}, ${Math.abs(longitude).toFixed(4)}° ${longitude >= 0 ? "E" : "W"}`;
}
