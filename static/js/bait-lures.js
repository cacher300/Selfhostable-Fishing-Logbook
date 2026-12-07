const baitLureTypes = ["Live Bait", "Dead Bait", "Roe Bag"];
const typeKey = type => String(type ?? "").trim().toLowerCase();

export function isRoeBag(type) {
  return typeKey(type) === "roe bag";
}

export function isBaitLureType(type) {
  return baitLureTypes.some(option => typeKey(option) === typeKey(type));
}

export function lureTypeChoices(types, savedType = "") {
  const choices = [...new Set([...types, ...(savedType ? [savedType] : [])])];
  const keys = new Set(choices.map(typeKey));
  return [...choices, ...baitLureTypes.filter(type => !keys.has(typeKey(type)))];
}

export function lureNameWithBaitType(lure) {
  const name = lure?.name || "";
  if (name && isRoeBag(lure.type)) return `${name} (${[lure.type, lure.color, lure.roeBagStyle, lure.roeBagSize].filter(Boolean).join(" / ")})`;
  return name && isBaitLureType(lure.type) ? `${name} (${lure.type})` : name;
}

export function baitLureRecord({ id, name, type, color, roeBagStyle, roeBagSize }, existing) {
  const species = String(name ?? "").trim();
  if (!species) throw new Error("Enter the bait species.");
  const record = { ...existing, id, type, name: species };
  if (isRoeBag(type)) {
    if (roeBagStyle && !["Floating", "Standard"].includes(roeBagStyle)) throw new Error("Choose Floating or Standard.");
    if (roeBagSize && !["Small", "Medium", "Large"].includes(roeBagSize)) throw new Error("Choose Small, Medium, or Large.");
    Object.assign(record, { color: String(color ?? "").trim(), roeBagStyle: roeBagStyle || "", roeBagSize: roeBagSize || "" });
  }
  return record;
}
