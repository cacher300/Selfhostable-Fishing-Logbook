export function sortRiggingOptions(values = []) {
  return [...new Set(values)].sort((first, second) => {
    const firstIsOther = String(first).trim().toLocaleLowerCase() === "other";
    const secondIsOther = String(second).trim().toLocaleLowerCase() === "other";
    if (firstIsOther !== secondIsOther) return firstIsOther ? 1 : -1;
    return String(first).localeCompare(String(second), undefined, { numeric: true, sensitivity: "base" });
  });
}
