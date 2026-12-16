export const canadianFishingUnits = {
  depth: "ft", distance: "km", speed: "mph", windSpeed: "kph", pressure: "kPa",
  airTemperature: "C", waterTemperature: "F", precipitation: "mm",
  waveHeight: "ft", fishLength: "in", fishWeight: "lb"
};

export const unitedStatesFishingUnits = {
  ...canadianFishingUnits,
  distance: "mi", windSpeed: "mph", pressure: "inHg", airTemperature: "F", precipitation: "in"
};

const presets = { canadian: canadianFishingUnits, us: unitedStatesFishingUnits };

export function renderUnitPresets(units) {
  document.querySelectorAll("[data-unit-preset]").forEach(button => {
    const matches = Object.entries(presets[button.dataset.unitPreset]).every(([key, value]) => units[key] === value);
    button.setAttribute("aria-pressed", String(matches));
  });
}

export function setupUnitPresets(apply) {
  document.querySelector("#unitPresets").addEventListener("click", async event => {
    const preset = presets[event.target.dataset.unitPreset];
    if (!preset || event.target.getAttribute("aria-pressed") === "true") return;
    const section = event.target.closest("section");
    section.inert = true;
    try {
      await apply(preset);
    } finally {
      section.inert = false;
    }
  });
}
