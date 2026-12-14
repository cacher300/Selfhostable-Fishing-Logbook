// Coordinates in the upright Mobile artwork (160 x 300), from the chute out.
const holders = [[80, 289], [15, 260], [37, 171], [37, 142], [37, 114], [40, 78]];
const classicHolders = [[80, 260], [15, 260], [48, 171], [48, 142], [48, 114], [51, 77]];
const gap = 8;

function horizontalLayout(rows, width, measure) {
  const length = Math.min(380, width * 0.42);
  const left = width - gap - length;
  const labelWidth = Math.floor(Math.min(310, width * 0.455, left - 36));
  const endX = labelWidth + 12;
  const bendX = (endX + left) / 2;
  for (const row of rows) {
    row.label = measure(row.slot, labelWidth);
    if (row.hasCheater) row.cheater = measure(row.slot, labelWidth, true);
  }
  const halfCenter = (rows.find(row => !row.tier)?.label.height ?? 0) / 2;
  const extent = { port: halfCenter, starboard: halfCenter };
  for (const { side, tier, direction, label, cheater } of rows) {
    if (!tier) continue;
    const y = Math.max(extent[side] + gap + label.height / 2, length * (tier === 1 ? 0.22 : 0.31));
    label.top = direction * y - label.height / 2;
    extent[side] = y + label.height / 2;
    if (cheater) {
      cheater.top = direction * (extent[side] + gap + cheater.height / 2) - cheater.height / 2;
      extent[side] += gap + cheater.height;
    }
  }
  const halfBeam = length * 80 / 300;
  const center = Math.max(halfBeam, extent.port) + 16;
  const height = center + Math.max(halfBeam, extent.starboard) + 16;
  for (const row of rows) {
    const { label, cheater, tier } = row;
    const start = { x: left + length - row.along * length, y: center + row.across * length };
    label.left = gap;
    label.top = center + (tier ? label.top : -label.height / 2);
    const end = { x: endX, y: label.top + label.height / 2 };
    // Leave at 45 degrees or steeper to clear the downrigger arms.
    const bend = { x: tier > 1 ? Math.max(bendX, start.x - Math.abs(end.y - start.y)) : bendX, y: end.y };
    row.points = [start, bend, end];
    if (tier > 1) row.marker = bend;
    if (cheater) {
      cheater.left = gap;
      cheater.top += center;
      cheater.points = [bend, { x: endX, y: cheater.top + cheater.height / 2 }];
    }
  }
  return { height, boat: { x: left + length / 2, y: center, length } };
}

function verticalLayout(rows, width, measure) {
  const length = Math.min(306, width * 0.76);
  const middle = width / 2;
  const arm = length * 65 / 300;
  let top = length + 30;
  const chute = rows.find(row => !row.tier);
  if (chute) {
    chute.label = measure(chute.slot, Math.min(200, rows.length === 1 ? width - 16 : arm * 2 - 12));
    chute.label.left = middle - chute.label.width / 2;
    chute.label.top = top;
    chute.points = [{ x: middle, y: 10 + chute.along * length }, { x: middle, y: top - 4 }];
    top += chute.label.height + 14;
  }

  // Work inward, reserving a lane outside each label for longer lines.
  const lanes = { port: 0, starboard: 0 };
  for (const row of [...rows].reverse()) {
    const { side, tier, direction, slot } = row;
    if (!tier) continue;
    const outer = Math.max(gap, lanes[side] + 6);
    const mirror = x => direction < 0 ? x : width - x;
    row.points = [{ x: middle + row.across * length, y: 10 + row.along * length }];
    const label = row.label = measure(slot, Math.min(216, middle - 5 - outer));
    let inset = middle - arm;
    if (tier > 1) {
      const natural = (middle - arm - 16) * (5 - tier) / 4 + 16;
      const hasInner = rows.some(inner => inner.side === side && inner.tier < tier);
      const step = Math.max(tier >= 4 ? 10 : 8, Math.min(20, width / 40));
      const lane = lanes[side] ? lanes[side] + step : Math.max(16, middle - 224);
      inset = hasInner ? Math.min(natural, lane) : natural;
      lanes[side] = inset;
      row.marker = { x: mirror(inset), y: 10 + length * (0.71 - (tier - 2) * 0.095) };
      row.points.push(row.marker);
    } else if (row.hasCheater) {
      inset = middle - 11;
      const branch = { x: mirror(inset), y: top + (chute ? 10 : -2) };
      if (chute) row.points.push({ x: row.points[0].x, y: top - 8 });
      row.points.push(branch);
      const extra = row.cheater = measure(slot, Math.min(190, inset - outer - gap), true);
      extra.left = direction < 0 ? branch.x - gap - extra.width : branch.x + gap;
      extra.top = branch.y + 22;
      extra.points = [branch, { x: extra.left + extra.width / 2, y: extra.top - 4 }];
    }
    const edge = Math.max(outer, Math.min(middle - 5 - label.width, inset - label.width / 2));
    label.left = direction < 0 ? edge : width - edge - label.width;
  }
  let bottom = top - 14;
  for (const { cheater } of rows) {
    if (cheater) bottom = Math.max(bottom, cheater.top + cheater.height);
  }
  let tier = 0;
  for (const row of rows) {
    if (!row.tier) continue;
    if (tier !== row.tier) top = bottom + 14;
    tier = row.tier;
    row.label.top = top;
    bottom = Math.max(bottom, top + row.label.height);
    row.points.push({ x: row.points.at(-1).x, y: top - 4 });
  }
  return { height: bottom + 24, boat: { x: middle, y: 10 + length / 2, length } };
}

export function spreadLayout(groups, width, design, horizontal, measure) {
  const anchors = design === "classic" ? classicHolders : holders;
  const rows = groups.map(group => {
    const tier = Math.abs(group.order - 5);
    const direction = group.side === "port" ? -1 : 1;
    const [x, y] = anchors[tier];
    return { ...group, tier, direction, across: direction * (80 - x) / 300, along: y / 300 };
  }).sort((a, b) => a.tier - b.tier);
  const layout = horizontal ? horizontalLayout(rows, width, measure) : verticalLayout(rows, width, measure);
  return { ...layout, rows };
}
