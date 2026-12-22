/* Pure helpers, tested with `node --test`. */
export const percent = (v) => `${Math.round(v * 100)}%`;

export function describeCuts(cuts) {
  if (!cuts.length) return "No non-emergency utility permit started in the year after paving.";
  const n = cuts.length;
  return `${n} non-emergency utility permit${n > 1 ? "s" : ""} started in the following year, the first after ${cuts[0][0]} days.`;
}

/* lon/lat lines -> metres around their centre, as [x, z] with north toward -z. */
export function projector(lines) {
  let lon = 0, lat = 0, n = 0;
  for (const l of lines) { lon += l[0][0]; lat += l[0][1]; n++; }
  lon /= n || 1;
  lat /= n || 1;
  const kx = 111320 * Math.cos((lat * Math.PI) / 180);
  return ([x, y]) => [(x - lon) * kx, -(y - lat) * 110540];
}

function segmentDistance([px, pz], [ax, az], [bx, bz]) {
  const dx = bx - ax, dz = bz - az;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(px - ax - t * dx, pz - az - t * dz);
}

export function nearest(items, point, limit) {
  let best = null, bestD = limit;
  for (const it of items) {
    for (let i = 1; i < it.pts.length; i++) {
      const d = segmentDistance(point, it.pts[i - 1], it.pts[i]);
      if (d < bestD) { best = it; bestD = d; }
    }
  }
  return best;
}

export function toCsv(rows) {
  const cols = ["borough", "street", "from", "to", "rating", "risk", "recent", "ahead", "contacts"];
  const cell = (v) => {
    let s = String(v ?? "");
    if (/^[=+\-@]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n");
}
