// Both renderers draw these paths at the report's resolution, without a network request.
export const printLayouts = [
  { id: "daybreak", name: "Daybreak", description: "A lakeside travel poster with an illustrated sunrise." },
  { id: "ticket", name: "Dock ticket", description: "A keepsake with a perforated stub and an itemized catch list." },
  { id: "sonar", name: "Sonar", description: "A circular readout of the catch, grouped by species." }
];

const inks = {
  daybreak: [
    { background: "#10393c", text: "#fff0cc", accent: "#ffb94b", card: "#17494b" },
    { background: "#fff0cc", text: "#10393c", accent: "#ae4524", card: "#f6dfb3" }
  ],
  ticket: [
    { background: "#172339", text: "#fff3d9", accent: "#ff6947", card: "#23344f" },
    { background: "#fff3d9", text: "#172339", accent: "#af351f", card: "#f6e7c9" }
  ],
  sonar: [
    { background: "#061824", text: "#e0f9ff", accent: "#57f1d1", card: "#0c2a3e" },
    { background: "#e9f9fa", text: "#092838", accent: "#007264", card: "#ceeff1" }
  ]
};

export function printPalette(layout, light) {
  return inks[layout]?.[light ? 1 : 0];
}

function path(fill, d, opacity = 1) {
  return { fill, d, opacity };
}

function disc(x, y, r) {
  return `M${x - r} ${y}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0Z`;
}

function pine(x, y, h) {
  const branches = [[0, 0], [7, 29], [4, 27], [12, 49], [7, 46], [16, 70], [9, 66], [20, 91], [2, 87], [2, 100]];
  const side = sign => branches.map(([a, b]) => `${Math.round(x + sign * a * h / 100)} ${Math.round(y - h + b * h / 100)}`);
  return `M${side(1).join(" ")} ${side(-1).reverse().join(" ")}Z`;
}

function grove(start, end, ground, slope, height) {
  let trees = "";
  for (let x = start; x < end; x += 11) {
    trees += pine(x, ground + (x - start) * slope, height * (.56 + .43 * Math.sin(x * 8)));
  }
  return trees;
}

export function lakeArt() {
  const ink = "#10393c", gold = "#ffbc54", ivory = "#fff0cc";
  const glints = Array.from({ length: 22 }, (_, i) => {
    const width = Math.round((240 - i * 8) * (.74 + .26 * Math.cos(i * 15)));
    return `M${708 - width / 2 + Math.round(20 * Math.sin(i * 3))} ${325 + i * 9}h${width}l-15 4h${-width}Z`;
  }).join("");
  return { width: 1200, height: 604, paths: [
    path(ivory, "M0 0H1200V604H0Z"),
    path("#ffcf80", "M0 118H238l55 7h209l24 9H0ZM1200 62H962l-59 10h-80l-24 5h401ZM0 173h1200v190H0Z"),
    path("#ff914a", disc(707, 206, 176)),
    path(gold, "M0 197H563l57 7h-81l-33 6H0ZM1200 143H841l-40 8h108l25 6h266ZM0 223H1200V335H0Z"),
    path("#dc7345", "M0 170L197 219 307 171 413 232 499 209 534 221 594 205 702 244 746 233 780 237 916 182 966 204 1120 120 1200 141V345H0Z"),
    path("#a35444", "M0 153L201 201 256 232 354 206 408 217 510 257 573 263 609 279 690 288 790 269 907 215 1033 219 1200 149V350H0Z"),
    path("#376867", "M0 201L134 190 311 254 359 248 494 286 587 302 651 315 751 308 851 280 941 267 1043 219 1200 214V349H0Z"),
    path("#327e78", "M0 317H1200V604H0Z"),
    path("#72b39a", "M0 318H1200L1024 348H811l231 9-277 8 70 4-505 2 156-10H0ZM107 408l295-4 52 5-76 2ZM814 443l264-6-93 9Z"),
    path(gold, glints),
    path(ivory, "M531 337h324l-66 5H576ZM578 375h243l-48 4H637ZM643 420h127l-65 5ZM257 354h181l-39 4ZM882 387h94l-51 4Z"),
    path("#225454", `M0 189L358 300 522 331 80 352 390 366 0 359ZM1200 164L824 320 1200 343Z${grove(0, 374, 202, .32, 78)}${grove(911, 1200, 290, -.4, 94)}`),
    path(ink, `M0 275L155 307 258 342 335 351 0 354ZM1200 240L1011 308 942 335 1200 338Z${grove(0, 217, 295, .29, 130)}${grove(1024, 1200, 312, -.34, 162)}`),
    path(ink, "M394 147q24 -7 42 10 8 -21 38 -25 -28 12 -35 36 -24 -18 -45 -21ZM477 98q17 -4 26 6 8 -14 27 -14 -17 5 -26 21 -12 -10 -27 -13ZM351 115q13 -4 24 4 5 -9 17 -10l-17 16Z"),
    path(ink, "M396 439q106 15 235 -2l-37 24H434Z M478 446l12 -43 20 -4 18 16 28 -6 2 6 -37 11 -14 -8 7 31ZM478 390l8 -10h19l5 9 15 3 -46 3Z"),
    path(ink, disc(499, 394, 11)),
    path(ink, "M542 419Q667 316 774 378Q666 320 545 422ZM774 378l2 64 -1 0ZM400 469h235l-53 5H429ZM462 481h89l-12 4h-68Z"),
    path("#1e5956", "M0 396l267 9 -134 9 101 10L0 462ZM1200 382l-209 31 105 5 -187 33 291 -26ZM0 476l235 -10 133 22 279 17 311 -15 242 -32v146H0Z"),
    path(ink, `M0 430l120 16 102 52 128 25 153 41 239 12 181 -37 148 -78 129 -20v163H0Z${pine(24, 482, 455)}${pine(115, 464, 293)}${pine(184, 517, 208)}${pine(1160, 473, 462)}${pine(1065, 469, 264)}${pine(999, 524, 182)}`),
    path("#509382", "M36 160l23 30 -21 -12ZM52 228l47 79 -35 -30ZM1113 258l-37 89 48 -54ZM1044 343l-29 54 25 -17Z")
  ] };
}

export function troutArt(ink, paper, spot) {
  return { width: 440, height: 210, paths: [
    path(ink, "M7 38Q67 52 109 83Q169 49 232 43L268 8 308 19 296 42Q367 43 435 90L409 98 432 110Q374 149 302 152L262 194 229 190 237 148 174 133 137 159 132 127 105 111Q56 157 6 167Q40 103 7 38Z"),
    path(paper, "M110 96Q238 26 366 67L422 89 374 100 419 111Q336 173 110 96Z"),
    path(spot, "M113 96Q241 74 343 93Q333 103 349 115Q260 133 113 96Z"),
    path(ink, "M356 61Q311 112 366 136Q330 111 356 61ZM307 116Q298 144 255 163L263 129ZM122 90Q214 33 326 61L233 61Z"),
    path(ink, disc(384, 81, 9) + disc(318, 78, 6) + disc(285, 70, 5) + disc(271, 85, 4) + disc(252, 74, 6) + disc(232, 87, 4) + disc(205, 82, 4) + disc(164, 93, 4) + disc(299, 95, 4) + disc(222, 104, 3)),
    path(paper, disc(386, 79, 3) + "M32 59l60 33 -42 -14ZM31 148l64 -43 -46 19ZM46 96h46l-45 8ZM255 41l20 -26 -10 23ZM269 184l24 -33 -15 7Z")
  ] };
}

export function ticketBars(date, ink) {
  const digits = date.replace(/\D/g, "");
  let x = 0, bars = "";
  for (const digit of `1${digits}1`) {
    for (const bit of Number(digit).toString(2).padStart(4, "0")) {
      const w = bit === "1" ? 5 : 2;
      bars += `M${x} 0h${w}v42h-${w}Z`;
      x += w + 3;
    }
  }
  return { width: x, height: 42, paths: [path(ink, bars)] };
}

const pingColors = ["#ffaf50", "#60b7ff", "#f07f98", "#a294ff", "#a8db65"];
export function speciesInk(index, accent) {
  return index === 0 ? accent : pingColors[(index - 1) % pingColors.length];
}

export function sonarArt(species, accent) {
  const paths = [];
  const polar = (r, turn) => {
    const a = 2 * Math.PI * turn;
    return `${(300 + r * Math.sin(a)).toFixed(2)} ${(300 - r * Math.cos(a)).toFixed(2)}`;
  };
  const arc = (r, width, start, end) => {
    const large = end - start > .5 ? 1 : 0;
    return `M${polar(r, start)}A${r} ${r} 0 ${large} 1 ${polar(r, end)}L${polar(r - width, end)}A${r - width} ${r - width} 0 ${large} 0 ${polar(r - width, start)}Z`;
  };
  for (const r of [264, 215, 174, 125, 75]) paths.push(path(accent, arc(r, 1.5, 0, .99999), .32));
  let ticks = "";
  for (let i = 0; i < 120; i++) ticks += arc(294, i % 5 ? 9 : 21, i / 120, i / 120 + .00155);
  paths.push(path(accent, ticks, .8));
  paths.push(path(accent, "M0 299h600v2H0ZM299 0h2v600h-2Z", .22));
  for (let i = 0; i < 16; i++) paths.push(path(accent, arc(214, 213, -.05 + i / 90, -.05 + (i + 1) / 90), .015 * i));
  paths.push(path(accent, "M299 300L450 146 302 303Z"));
  const total = species.reduce((sum, [, count]) => sum + count, 0);
  let start = 0;
  for (const [index, [, count]] of species.entries()) {
    const end = start + count / total;
    const gap = Math.min(.005, (end - start) / 6);
    paths.push(path(speciesInk(index, accent), arc(252, 23, start + gap, end - gap)));
    start = end;
  }
  return { width: 600, height: 600, paths };
}
