export function leaderStrengthInput(value) {
  return String(value ?? "").trim().replace(",", ".");
}

export function validLeaderStrength(value) {
  return /^(?:|(?=[0-9.]*[1-9])(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+))(?![\s\S])/.test(value);
}

export function leaderStrengthLabel(value) {
  const strength = String(value ?? "");
  if (!strength || !validLeaderStrength(strength)) return "";
  const [whole, fraction = ""] = strength.split(".");
  const pounds = whole.replace(/^0+/, "") || "0";
  const decimals = fraction.replace(/0+$/, "");
  return `${pounds}${decimals ? `.${decimals}` : ""} lb`;
}
