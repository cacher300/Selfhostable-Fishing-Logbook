export function lureSubtypeField(type) {
  switch (String(type || "").trim().toLowerCase()) {
    case "soft plastic": return "softPlasticType";
    case "fly": return "flyCategory";
    case "meat rig": return "meatRigType";
    case "worm harness":
    case "spinnerbait": return "bladeType";
    default: return "";
  }
}
