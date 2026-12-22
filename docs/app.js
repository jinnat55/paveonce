import * as pc from "./vendor/playcanvas.min.mjs";
import { percent, describeCuts, nearest, toCsv, projector } from "./logic.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const state = { tab: "queue", boro: "Brooklyn", q: "", pick: null, list: [] };
let summary, data, streets = {}, baseMesh = null, items = [], shown = [];

/* ---------- 3D scene ---------- */
const canvas = $("map");
const app = new pc.Application(canvas, { graphicsDeviceOptions: { antialias: true, preserveDrawingBuffer: true } });
app.setCanvasResolution(pc.RESOLUTION_AUTO);
app.graphicsDevice.maxPixelRatio = Math.min(devicePixelRatio, 2);
const camera = new pc.Entity("camera");
camera.addComponent("camera", { clearColor: new pc.Color(0.067, 0.078, 0.094), fov: 35, nearClip: 20, farClip: 250000 });
camera.camera.gammaCorrection = pc.GAMMA_NONE;
app.root.addChild(camera);
const material = new pc.StandardMaterial();
material.useLighting = false;
material.diffuse = new pc.Color(0, 0, 0);
material.emissive = new pc.Color(1, 1, 1);
material.emissiveVertexColor = true;
material.cull = pc.CULLFACE_NONE;
material.update();
app.start();

const view = { x: 0, z: 0, dist: 9000, yaw: -28, pitch: 48 };
const goal = { ...view };
function placeCamera() {
  const p = view.pitch * pc.math.DEG_TO_RAD, y = view.yaw * pc.math.DEG_TO_RAD;
  camera.setPosition(view.x + view.dist * Math.cos(p) * Math.sin(y), view.dist * Math.sin(p), view.z + view.dist * Math.cos(p) * Math.cos(y));
  camera.lookAt(view.x, 0, view.z);
  // slide sideways so the panel (and an open card) do not cover the middle of the map
  if (innerWidth > 860) camera.translateLocal(-($("card").hidden ? 196 : 30) * (2 * view.dist * Math.tan(17.5 * pc.math.DEG_TO_RAD)) / innerHeight, 0, 0);
}
app.on("update", (dt) => {
  const k = still ? 1 : 1 - Math.pow(0.002, dt);
  for (const key of Object.keys(view)) view[key] += (goal[key] - view[key]) * k;
  placeCamera();
});
addEventListener("resize", () => app.resizeCanvas());

const meshes = [];
function addMesh(quads) {
  if (!quads.pos.length) return null;
  const mesh = new pc.Mesh(app.graphicsDevice);
  mesh.setPositions(quads.pos);
  mesh.setColors32(quads.col);
  mesh.setIndices(quads.idx);
  mesh.update();
  const e = new pc.Entity();
  e.addComponent("render", { meshInstances: [new pc.MeshInstance(mesh, material)] });
  app.root.addChild(e);
  meshes.push(e);
  return e;
}
const batch = () => ({ pos: [], col: [], idx: [] });
function quad(b, corners, rgb, shade) {
  const n = b.pos.length / 3;
  for (const c of corners) {
    b.pos.push(...c);
    b.col.push(rgb[0] * shade, rgb[1] * shade, rgb[2] * shade, 255);
  }
  b.idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
}
/* A block drawn as a raised slab along its centre line; baked shading gives it depth. */
function slab(b, line, width, height, rgb, lift = 0) {
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1], [bx, bz] = line[i];
    const len = Math.hypot(bx - ax, bz - az) || 1;
    const nx = (-(bz - az) / len) * width / 2, nz = ((bx - ax) / len) * width / 2;
    const a1 = [ax + nx, lift, az + nz], a2 = [ax - nx, lift, az - nz], b1 = [bx + nx, lift, bz + nz], b2 = [bx - nx, lift, bz - nz];
    const up = (p) => [p[0], lift + height, p[2]];
    quad(b, [up(a1), up(b1), up(b2), up(a2)], rgb, 1);
    if (height > 4) {
      quad(b, [a1, b1, up(b1), up(a1)], rgb, 0.62);
      quad(b, [a2, b2, up(b2), up(a2)], rgb, 0.45);
      quad(b, [a1, a2, up(a2), up(a1)], rgb, 0.54);
      quad(b, [b1, b2, up(b2), up(b1)], rgb, 0.54);
    }
  }
}
const COOL = [91, 100, 114], PAINT = [255, 199, 44], HOT = [255, 90, 54];
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const ramp = (t) => (t < 0.5 ? mix(COOL, PAINT, t * 2) : mix(PAINT, HOT, t * 2 - 1));
/* 0..1 colour position: the average paved block (about 20%) stays dim, 60%+ is red. */
const heat = (p) => Math.max(0, Math.min(1, (p - 0.1) / 0.5));
const soon = (days) => (days == null ? 0 : Math.max(0.3, 1 - days / 420));

function draw() {
  for (const e of meshes.splice(0)) e.destroy();
  const base = batch(), risk = batch();
  for (const it of items) {
    const t = state.tab === "audit" ? soon(it.cuts[0]?.[0]) : heat(it.risk);
    if (t <= 0.02) slab(base, it.pts, 16, 4, [105, 114, 128]);
    else slab(risk, it.pts, 26, 8 + t * t * 130, ramp(t));
  }
  addMesh(base);
  addMesh(risk);
  highlight();
}
let mark = null;
function highlight() {
  if (mark) { mark.destroy(); meshes.splice(meshes.indexOf(mark), 1); mark = null; }
  if (!state.pick) return;
  const b = batch();
  slab(b, state.pick.pts, 70, 3, [243, 241, 234], 1);
  mark = addMesh(b);
}

/* ---------- data for the current view ---------- */
function rebuild(fit) {
  const audit = state.tab === "audit";
  const rows = (audit ? data.audit : data.queue).filter((r) => r[3] === state.boro);
  // one projection per borough, so both views and the street grid line up
  const all = data.queue.concat(data.audit).filter((r) => r[3] === state.boro);
  const xy = projector(all.map((r) => r[5]));
  drawStreets(xy);
  items = rows.map((r) => audit
    ? { on: r[0], a: r[1], b: r[2], boro: r[3], paved: r[4], pts: r[5].map(xy), cuts: r[6] }
    : { on: r[0], a: r[1], b: r[2], boro: r[3], rating: r[4], pts: r[5].map(xy), risk: r[6], recent: r[7], ahead: r[8], who: r[9] });
  state.pick = null;
  $("card").hidden = true;
  filter();
  draw();
  if (fit) frame(all.map((r) => xy(r[5][0])));
}
function frame(points) {
  const pick = (k, q) => { const v = points.map((p) => p[k]).sort((a, b) => a - b); return v[Math.floor(q * (v.length - 1))] ?? 0; };
  const x0 = pick(0, 0.02), x1 = pick(0, 0.98), z0 = pick(1, 0.02), z1 = pick(1, 0.98);
  Object.assign(goal, { x: (x0 + x1) / 2, z: (z0 + z1) / 2, dist: Math.max(3000, Math.max(x1 - x0, z1 - z0) * 1.35), pitch: 52 });
}
function drawStreets(xy) {
  if (baseMesh) { baseMesh.destroy(); baseMesh = null; }
  const b = batch();
  for (const [x1, y1, x2, y2] of streets[state.boro] || []) slab(b, [xy([x1, y1]), xy([x2, y2])], 9, 1, [52, 60, 72]);
  baseMesh = addMesh(b);
  if (baseMesh) meshes.pop(); // managed here, not by draw()
}
function filter() {
  const q = state.q.trim().toUpperCase();
  shown = items.filter((i) => !q || `${i.on} ${i.a} ${i.b}`.includes(q));
  if (state.tab === "audit") shown = shown.filter((i) => i.cuts.length).sort((x, y) => x.cuts[0][0] - y.cuts[0][0]);
  render();
}

/* ---------- panel ---------- */
const where = (i) => `${esc(i.a)} to ${esc(i.b)}`;
function rows(list) {
  return list.slice(0, 60).map((i) => {
    const n = shown.indexOf(i);
    const lead = state.tab === "audit" ? `${i.cuts[0][0]}<small>days</small>` : percent(i.risk);
    const sub = state.tab === "audit" ? `paved ${i.paved}` : `rated ${i.rating}/10 · ${i.recent} utility permits in the past year`;
    return `<button class="row" data-n="${n}" aria-current="${state.pick === i}"><span class="pct">${lead}</span><span><strong>${esc(i.on)}</strong><small>${where(i)}</small><small>${sub}</small></span></button>`;
  }).join("") || `<p class="note">No block matches. Clear the street filter or pick another borough.</p>`;
}
function render() {
  const el = $("content");
  $("filters").hidden = state.tab === "proof";
  if (state.tab === "queue") {
    el.innerHTML = `<p class="note">Blocks in poor condition (rated 6 or lower), ranked by the chance of a utility permit within a year if paved today.${!state.q && shown[1]?.risk === shown[0]?.risk ? ` The records support no higher figure than ${percent(shown[0].risk)}, so the busiest blocks share it.` : ""}</p>
      <div class="action"><button id="export">Download this list (CSV)</button>${state.list.length ? `<button class="ghost" id="clear">Clear my paving list (${state.list.length})</button>` : ""}</div>${rows(shown)}`;
    $("export").onclick = exportCsv;
    if (state.list.length) $("clear").onclick = () => { state.list = []; save(); render(); };
  } else if (state.tab === "audit") {
    el.innerHTML = `<div class="stat"><b>${summary.recut.toLocaleString("en-US")}</b>of ${summary.paved.toLocaleString("en-US")} blocks paved in ${summary.cohortYears.join(" and ")} got a non-emergency utility excavation permit within a year. ${summary.within90} of them within 90 days.</div>
      <h2>Permit holders on the most of those blocks</h2>${summary.topCompanies.slice(0, 5).map(([w, n]) => `<div class="bar" style="grid-template-columns:1fr 60px"><span>${esc(w)}</span><span>${n}</span></div>`).join("")}
      <p class="note">A permit allows digging. It does not prove the street was cut, or that the work could have been done earlier.</p>
      <h2>Soonest permits in ${esc(state.boro)}</h2>${rows(shown)}`;
  } else proof(el);
}
function proof(el) {
  const t = summary.backtest;
  const bar = (label, v, max) => `<div class="bar"><span>${label}</span><span><i style="width:${(v / max) * 100}%"></i></span><span>${percent(v)}</span></div>`;
  el.innerHTML = `<p class="note">The ${t.uses === "model" ? "model" : "rule"} learned only from blocks paved in ${t.trainedOn}. Below, it is scored on later years it never saw, using only records dated before each block was paved.</p>` +
    t.years.map((y) => {
      const max = Math.max(y.modelTop, y.base, ...y.bins.map((b) => b.rate));
      return `<h2>Paved in ${y.year}: ${y.blocks.toLocaleString("en-US")} blocks</h2>
      ${bar("Any block", y.base, max)}${bar("Top 10% flagged", t.uses === "model" ? y.modelTop : y.countTop, max)}
      <p class="note">The flagged tenth holds ${percent(t.uses === "model" ? y.modelCaught : y.countCaught)} of all later cuts. Ranking score (AUC, 0.5 is a coin toss): ${y.modelAuc.toFixed(2)} for the model, ${y.countAuc.toFixed(2)} for simply counting past permits.</p>
      ${(y.reliability || []).length && t.uses === "model" ? `<h2>When it says a number, what happens?</h2><table><tr><th>It said</th><th>It happened</th><th>Blocks</th></tr>${y.reliability.map((r) => `<tr><td>${percent(r.said)}</td><td>${percent(r.happened)}</td><td>${r.n.toLocaleString("en-US")}</td></tr>`).join("")}</table>` : ""}
      <h2>Later cuts, by utility permits the year before paving</h2>${y.bins.map((b) => bar(`${b.label} permit${b.label === "1" ? "" : "s"}`, b.rate, max)).join("")}`;
    }).join("") + `<p class="note">Limits: it cannot foresee emergencies, permits are not proof of a cut, and blocks are matched by street names, so some are missed.</p>`;
}

/* ---------- selection ---------- */
function select(i, fly) {
  state.pick = i;
  highlight();
  const c = $("card");
  c.hidden = false;
  const names = (ids) => ids.map((w) => `<li>${esc(data.who[w])}</li>`).join("");
  if (state.tab === "audit") {
    c.innerHTML = `<button class="x" aria-label="Close">×</button><h3>${esc(i.on)}</h3><div>${where(i)}</div>
      <p>Paved ${i.paved}.</p><p>${describeCuts(i.cuts)}</p><ul>${i.cuts.map(([d, w]) => `<li>day ${d}: ${esc(data.who[w])}</li>`).join("")}</ul>`;
  } else {
    const inList = state.list.includes(key(i));
    c.innerHTML = `<button class="x" aria-label="Close">×</button><h3>${esc(i.on)}</h3><div>${where(i)}</div>
      <div class="big" style="color:rgb(${ramp(heat(i.risk))})">${percent(i.risk)}</div><div>chance of a utility permit within a year of paving</div>
      <p>Pavement rating ${i.rating}/10.<br>${i.recent} non-emergency utility permits in the past 12 months.<br>${i.ahead} utility permits already dated in the next 6 months.</p>
      ${i.who.length ? `<strong>Talk to these before paving</strong><ul>${names(i.who)}</ul>` : `<p>No recent utility permit holder on record.</p>`}
      <div class="action" style="margin-left:0"><button id="add">${inList ? "Remove from my paving list" : "Add to my paving list"}</button></div>`;
    $("add").onclick = () => { state.list = inList ? state.list.filter((k) => k !== key(i)) : [...state.list, key(i)]; save(); render(); select(i, false); };
  }
  c.querySelector(".x").onclick = () => { state.pick = null; c.hidden = true; highlight(); render(); };
  if (fly) {
    const [x, z] = i.pts[Math.floor(i.pts.length / 2)];
    Object.assign(goal, { x, z, dist: 2300, pitch: 62 });
  }
}
const key = (i) => `${i.boro}|${i.on}|${i.a}|${i.b}`;
function save() { try { localStorage.setItem("paveonce-list", JSON.stringify(state.list)); } catch { /* private window */ } }
function exportCsv() {
  const all = data.queue.map((r) => ({ borough: r[3], street: r[0], from: r[1], to: r[2], rating: r[4], risk: r[6], recent: r[7], ahead: r[8], contacts: r[9].map((w) => data.who[w]).join("; ") }));
  const picked = state.list.length ? all.filter((r) => state.list.includes(`${r.borough}|${r.street}|${r.from}|${r.to}`)) : all.filter((r) => r.borough === state.boro).slice(0, 200);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([toCsv(picked)], { type: "text/csv" }));
  a.download = "paveonce-check.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ---------- input ---------- */
const pointers = new Map();
let moved = 0, pinch = 0;
function ground(e) {
  const r = canvas.getBoundingClientRect();
  const x = e.clientX - r.left, y = e.clientY - r.top;
  const a = camera.camera.screenToWorld(x, y, camera.camera.nearClip), b = camera.camera.screenToWorld(x, y, camera.camera.farClip);
  const t = a.y / (a.y - b.y);
  return [a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t];
}
canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, e); moved = 0; pinch = 0; });
canvas.addEventListener("pointermove", (e) => {
  const prev = pointers.get(e.pointerId);
  if (!prev) {
    const hit = nearest(items, ground(e), view.dist / 90);
    $("tip").hidden = !hit;
    if (hit) Object.assign($("tip"), { textContent: `${hit.on}: ${state.tab === "audit" ? (hit.cuts.length ? `permit after ${hit.cuts[0][0]} days` : "no permit in a year") : percent(hit.risk)}` });
    if (hit) Object.assign($("tip").style, { left: `${e.clientX + 14}px`, top: `${e.clientY + 14}px` });
    return;
  }
  pointers.set(e.pointerId, e);
  const dx = e.clientX - prev.clientX, dy = e.clientY - prev.clientY;
  moved += Math.abs(dx) + Math.abs(dy);
  if (pointers.size === 2) {
    const [p, q] = [...pointers.values()];
    const d = Math.hypot(p.clientX - q.clientX, p.clientY - q.clientY);
    if (pinch) goal.dist = Math.max(400, Math.min(60000, goal.dist * (pinch / d)));
    pinch = d;
  } else if (e.shiftKey || e.buttons === 2) {
    goal.yaw -= dx * 0.3;
    goal.pitch = Math.max(15, Math.min(85, goal.pitch + dy * 0.3));
  } else {
    const s = goal.dist * 0.0011, y = goal.yaw * pc.math.DEG_TO_RAD;
    goal.x -= (dx * Math.cos(y) + dy * Math.sin(y)) * s;
    goal.z -= (-dx * Math.sin(y) + dy * Math.cos(y)) * s;
  }
});
canvas.addEventListener("pointerup", (e) => {
  pointers.delete(e.pointerId);
  if (moved < 6 && data) { const hit = nearest(items, ground(e), view.dist / 50); if (hit) select(hit, true); }
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("wheel", (e) => { e.preventDefault(); goal.dist = Math.max(400, Math.min(60000, goal.dist * Math.exp(e.deltaY * 0.001))); }, { passive: false });

$("content").addEventListener("click", (e) => { const row = e.target.closest(".row"); if (row) select(shown[+row.dataset.n], true); });
$("boro").onchange = (e) => { state.boro = e.target.value; rebuild(true); };
$("q").oninput = (e) => { state.q = e.target.value; filter(); };
for (const tab of ["queue", "audit", "proof"]) $(`tab-${tab}`).onclick = () => {
  state.tab = tab;
  for (const t of ["queue", "audit", "proof"]) $(`tab-${t}`).setAttribute("aria-selected", t === tab);
  if (tab === "proof") { $("card").hidden = true; $("legend").hidden = true; render(); }
  else { $("legend").hidden = false; legend(); rebuild(true); }
};
function legend() {
  $("legend").innerHTML = state.tab === "audit"
    ? `Permit after paving<div class="ramp"></div><div><span>none / late</span><span>within weeks</span></div>`
    : `Chance of a cut<div class="ramp"></div><div><span>10%</span><span>60%+</span></div>`;
}

/* ---------- start ---------- */
try {
  const get = async (f) => { const r = await fetch(`data/${f}`); if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.json(); };
  [summary, data, streets] = await Promise.all([get("summary.json"), get("blocks.json"), get("streets.json").catch(() => ({}))]);
  try { state.list = JSON.parse(localStorage.getItem("paveonce-list") || "[]"); } catch { /* private window */ }
  $("lede").innerHTML = `New York paves a street, then it gets opened again. <b>${percent(summary.recut / summary.paved)} of paved blocks</b> get a utility digging permit within a year. Check before you pave.`;
  $("foot").innerHTML = `${summary.sample ? "<b>SAMPLE DATA, not real records.</b> " : ""}NYC Open Data, built ${summary.built}. <a href="https://github.com/jinnat55/paveonce">Method and code</a> · 3D by PlayCanvas`;
  legend();
  rebuild(true);
} catch (err) {
  $("lede").textContent = "Could not load the street data. Reload the page to try again.";
  console.error(err);
}
