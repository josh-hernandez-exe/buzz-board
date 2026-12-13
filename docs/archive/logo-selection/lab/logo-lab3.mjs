// Logo lab 3: nine new marks (simple game-show stages + "works anywhere" marks)
// and a contrast test on light/dark documents and title bars.
// Same seed + palette in => byte-identical SVG out. Run: node logo-lab3.mjs
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import {
  C, f, pick, hexV, hexR, hexBadge, tileFrame, pts, defs, dome, gloss, vibes,
  seg7, B5, litCells, HOT_B5, hotB, lum, hexRgb, contrast,
} from "./logo-kit.mjs";

const sharp = createRequire(new URL("../../../../package.json", import.meta.url))("sharp");
const dir = new URL("./logos2/", import.meta.url);
mkdirSync(dir, { recursive: true });

// The seed picks a score that reads well in seven segments.
const SCORE = ["25", "50", "75", "80"][pick("score", 4)];
const [D1, D2] = [...SCORE];

// A hex badge whose rim is mid-blue instead of gold, so the edge survives on
// both white and dark backgrounds. The navy core keeps the brand look inside.
const ringHex = () => `${hexR(31, C.sky, 3)}${hexR(27.2, C.navy, 2)}`;
const solidHex = () => hexR(31, C.sky, 3);

const logos = [];
const add = (group, id, name, desc, svg, mono = false) =>
  logos.push({ group, id, name, desc, svg, mono });

// ===========================================================================
// GAME-SHOW STAGE, SIMPLE (brand navy + gold)
// ===========================================================================
add("stage", "st-1", "Stage",
  "Gold-rimmed stage: category strip, glowing dome, score readout.",
  (u) => {
    let out = `${defs(u)}<defs><radialGradient id="${u}w" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${C.tileLight}" stop-opacity=".8"/><stop offset="1" stop-color="${C.tileLight}" stop-opacity="0"/></radialGradient></defs>${tileFrame(true)}`;
    for (let i = 0; i < 3; i++)
      out += `<rect x="${f(10 + i * 15.4)}" y="7.4" width="13.4" height="6.4" rx="1.6" fill="${C.tileLight}"/><rect x="${f(13 + i * 15.4)}" y="9.4" width="7.4" height="1.6" rx=".8" fill="${C.gold}"/>`;
    out += `<circle cx="32" cy="28" r="24" fill="url(#${u}w)"/>${vibes(32, 28, [18.5, 22.5], [34, 24], C.gold, 2.2)}${dome(32, 27, 0.9, { fill: `url(#${u}g)` })}`;
    out += `<rect x="9" y="43.5" width="46" height="14" rx="3.2" fill="${C.tileDeep}"/>${seg7(14, 46, 7.6, 9, 1.9, D1, C.gold, C.tile)}${seg7(24, 46, 7.6, 9, 1.9, D2, C.gold, C.tile)}`;
    for (let i = 0; i < 3; i++)
      out += `<rect x="${f(37 + i * 5.8)}" y="46.6" width="4.4" height="8" rx="1.2" fill="${i === 0 ? C.buzzer : C.tile}"/>`;
    return out;
  });

add("stage", "st-2", "Stage hex",
  "Hex badge: dome with vibration arcs above a score readout.",
  (u) => {
    let out = `${defs(u)}${hexBadge()}${vibes(32, 22.5, [15.5, 19.4], [34, 24], C.gold, 2)}${dome(32, 22, 0.78, { fill: `url(#${u}g)` })}`;
    out += `<rect x="18" y="37.5" width="28" height="12.5" rx="2.8" fill="${C.tileDeep}"/>${seg7(23.6, 40, 7, 7.5, 1.7, D1, C.gold, C.tile)}${seg7(33.4, 40, 7, 7.5, 1.7, D2, C.gold, C.tile)}`;
    return out;
  });

add("stage", "st-3", "Score hex",
  "Hex badge led by a big seven-segment score; a small buzzer on top.",
  (u) => {
    let out = `${defs(u)}${hexBadge()}${vibes(32, 15.5, [9.6, 12.6], [40, 28], C.gold, 1.5)}${dome(32, 14.5, 0.5, { fill: `url(#${u}g)` })}`;
    out += `<rect x="14" y="26" width="36" height="25" rx="3.4" fill="${C.tileDeep}"/>${seg7(17.6, 29, 12.4, 19, 3.1, D1, C.gold, C.tile)}${seg7(34, 29, 12.4, 19, 3.1, D2, C.gold, C.tile)}`;
    return out;
  });

// ===========================================================================
// WORKS ANYWHERE: documents and title bars, light and dark
// ===========================================================================
add("anywhere", "un-1", "Ring dome",
  "Blue-rimmed hex with the navy core and gold arcs; dome on top.",
  (u) => `${defs(u)}${ringHex()}${vibes(32, 31.5, [19.5, 23.2], [34, 24], C.gold, 2.2)}${dome(32, 30.5, 1.0, { fill: `url(#${u}g)` })}`);

add("anywhere", "un-2", "Solid B-buzz",
  "Solid blue hex, white tile B, one round red buzzer tile.",
  (u) => {
    const cell = 5.6;
    const gap = 1.1;
    const w = 4 * cell + 3 * gap;
    const h = 5 * cell + 4 * gap;
    const x0 = (64 - w) / 2;
    const y0 = (64 - h) / 2;
    const lit = litCells(B5);
    const hot = hotB(HOT_B5);
    return `${defs(u)}${solidHex()}${lit
      .map(([x, y]) => {
        const px = x0 + x * (cell + gap);
        const py = y0 + y * (cell + gap);
        return hot[0] === x && hot[1] === y
          ? `<circle cx="${f(px + cell / 2)}" cy="${f(py + cell / 2)}" r="${f(cell * 0.78)}" fill="${C.paper}"/><circle cx="${f(px + cell / 2)}" cy="${f(py + cell / 2)}" r="${f(cell * 0.62)}" fill="url(#${u}g)"/>`
          : `<rect x="${f(px)}" y="${f(py)}" width="${cell}" height="${cell}" rx="1.2" fill="${C.paper}"/>`;
      })
      .join("")}`;
  });

add("anywhere", "un-3", "Solid grid",
  "Solid blue hex, 3x3 board of white tiles, buzzer in the centre.",
  (u) => {
    const cell = 8;
    const gap = 1.6;
    const x0 = 32 - (3 * cell + 2 * gap) / 2;
    const hot = [0, 2, 6, 8][pick("hot-grid2", 4)];
    let out = `${defs(u)}${solidHex()}`;
    [0, 1, 2, 3, 5, 6, 7, 8].forEach((idx) => {
      const x = idx % 3;
      const y = Math.floor(idx / 3);
      out += `<rect x="${f(x0 + x * (cell + gap))}" y="${f(x0 + y * (cell + gap))}" width="${cell}" height="${cell}" rx="1.4" fill="${idx === hot ? C.gold : C.paper}"/>`;
    });
    return `${out}<circle cx="32" cy="32" r="8.6" fill="${C.paper}"/><circle cx="32" cy="32" r="7.2" fill="url(#${u}g)"/>${gloss(30, 29.8, 2.5, 1.4)}`;
  });

add("anywhere", "un-4", "Mono hex",
  "One colour (inherits the text colour): hex, dome, score tiles.",
  (u) => {
    let out = `<defs><mask id="${u}m"><rect width="64" height="64" fill="#fff"/>${gloss(-4.5 * 0.85 + 32, -5.5 * 0.85 + 24, 5.4 * 0.85, 3 * 0.85, "#000", 1)}</mask></defs>`;
    out += `<polygon points="${pts(hexV(32, 32, 28.6))}" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linejoin="round"/>`;
    out += vibes(32, 24.5, [17.4, 21], [34, 24], "currentColor", 2);
    out += `<g mask="url(#${u}m)"><g transform="translate(32 24) scale(.85)"><ellipse cy="5.5" rx="14.5" ry="10.5" fill="currentColor" fill-opacity=".55"/><circle r="13.5" fill="currentColor"/></g></g>`;
    for (let i = 0; i < 3; i++)
      out += `<rect x="${f(19 + i * 9.8)}" y="42.5" width="7.4" height="6.2" rx="1.4" fill="currentColor"/>`;
    return out;
  }, true);

add("anywhere", "un-5", "Open B",
  "No container: blue tile B with a glossy red buzzer tile.",
  (u) => {
    const cell = 9.2;
    const gap = 1.8;
    const w = 4 * cell + 3 * gap;
    const h = 5 * cell + 4 * gap;
    const x0 = (64 - w) / 2;
    const y0 = (64 - h) / 2;
    const lit = litCells(B5);
    const hot = hotB(HOT_B5);
    return `${defs(u)}${lit
      .map(([x, y]) => {
        const px = x0 + x * (cell + gap);
        const py = y0 + y * (cell + gap);
        return hot[0] === x && hot[1] === y
          ? `<circle cx="${f(px + cell / 2)}" cy="${f(py + cell / 2)}" r="${f(cell * 0.62)}" fill="url(#${u}g)"/>${gloss(px + cell * 0.36, py + cell * 0.3, cell * 0.2, cell * 0.12)}`
          : `<rect x="${f(px)}" y="${f(py)}" width="${cell}" height="${cell}" rx="2.2" fill="${C.sky}"/>`;
      })
      .join("")}`;
  });

add("anywhere", "un-6", "Open dome",
  "No container: red dome, blue arcs, a blue score-tile row.",
  (u) => {
    let out = `${defs(u)}${vibes(32, 25, [20.5, 25], [34, 24], C.sky, 2.8)}${dome(32, 24, 1.02, { fill: `url(#${u}g)` })}`;
    const hot = pick("hot-panel", 4);
    for (let i = 0; i < 4; i++)
      out += `<rect x="${f(8.4 + i * 12.3)}" y="46.5" width="10" height="10" rx="2.4" fill="${i === hot ? C.buzzer : C.sky}"/>`;
    return out;
  });

// ===========================================================================
// REFERENCES: the four you picked (generated earlier by logo-lab2.mjs)
// ===========================================================================
const strip = (t) => t.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
const REFS = [
  ["hy-s1", "Hex B-buzz"],
  ["hy-s2", "Grid buzzer"],
  ["hy-s3", "Dome on board"],
  ["hy-e2", "Game-show stage"],
].map(([id, name]) => ({
  group: "ref",
  id,
  name,
  desc: "",
  mono: false,
  svg: () => strip(readFileSync(new URL(`./logos/${id}.svg`, import.meta.url), "utf8")),
}));

// ===========================================================================
// MEASURE: edge contrast (outer ~3px band of the silhouette) vs each background
// ===========================================================================
const BGS = [
  { key: "doc", name: "Document", hex: "#ffffff" },
  { key: "lbar", name: "Light title bar", hex: "#dddddd" },
  { key: "dbar", name: "Dark title bar", hex: "#3c3c3c" },
  { key: "ded", name: "Dark editor", hex: "#1e1e1e" },
];
async function edgeContrast(inner) {
  const N = 128;
  const R = 4;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${N}" height="${N}" viewBox="0 0 64 64">${inner}</svg>`;
  const { data } = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const a = (x, y) => (x < 0 || y < 0 || x >= N || y >= N ? 0 : data[(y * N + x) * 4 + 3]);
  const ls = [];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      if (a(x, y) < 250) continue;
      let edge = false;
      for (let dy = -R; dy <= R && !edge; dy++)
        for (let dx = -R; dx <= R; dx++)
          if (a(x + dx, y + dy) < 32) {
            edge = true;
            break;
          }
      if (edge) {
        const i = (y * N + x) * 4;
        ls.push(lum(data[i], data[i + 1], data[i + 2]));
      }
    }
  const res = {};
  for (const bg of BGS) {
    const bl = lum(...hexRgb(bg.hex));
    const cs = ls.map((l) => contrast(l, bl)).sort((p, q) => p - q);
    res[bg.key] = cs[Math.floor(cs.length / 2)];
  }
  return res;
}

// ===========================================================================
// OUTPUT
// ===========================================================================
const wrap = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${inner}</svg>`;
for (const l of logos) writeFileSync(new URL(`${l.id}.svg`, dir), wrap(l.svg(l.id)));

let uidN = 0;
const uid = (id) => `${id}-${uidN++}`;
const nest = (inner, x, y, size, color) =>
  `<svg x="${f(x)}" y="${f(y)}" width="${size}" height="${size}" viewBox="0 0 64 64"${color ? ` color="${color}"` : ""}>${inner}</svg>`;
const font = `font-family="DejaVu Sans, sans-serif"`;
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const wrapText = (s, n) => {
  if (s.length <= n) return [s];
  const i = s.lastIndexOf(" ", n);
  return [s.slice(0, i), s.slice(i + 1)];
};
const textOn = (bgHex) => (lum(...hexRgb(bgHex)) > 0.3 ? C.ink : C.paper);
const dot = (c) => (c >= 3 ? "#2e9d62" : c >= 2 ? "#e0a21b" : "#d64533");

const metrics = {};
for (const l of [...REFS, ...logos]) metrics[l.id] = l.mono ? null : await edgeContrast(l.svg(uid(l.id)));

// ---- sheet 1: reference strip + 3x3 grid ----------------------------------
{
  const W = 1800;
  const CELLW = 600;
  const CELLH = 392;
  const REFH = 220;
  const TOP = 64;
  const H = TOP + REFH + CELLH * 3;
  let s = `<rect width="${W}" height="${H}" fill="${C.paper}"/><text x="28" y="42" ${font} font-size="26" font-weight="bold" fill="${C.ink}">Round 2 · stage, hex and works-anywhere marks</text>`;
  s += `<rect x="0" y="${TOP}" width="${W}" height="${REFH}" fill="#ece6d8"/><text x="28" y="${TOP + 30}" ${font} font-size="15" font-weight="bold" fill="${C.ink}">KEEPING (reference): your four favourites from round 1</text>`;
  REFS.forEach((r, i) => {
    const x = 28 + i * 440;
    s += nest(r.svg(), x, TOP + 46, 120);
    s += `<text x="${x + 134}" y="${TOP + 100}" ${font} font-size="16" font-weight="bold" fill="${C.ink}">${esc(r.name)}</text><text x="${x + 134}" y="${TOP + 122}" ${font} font-size="12.5" fill="${C.ink}" fill-opacity=".7">${r.id}</text>`;
  });
  const groups = { stage: "Game-show stage, simple", anywhere: "Works anywhere" };
  logos.forEach((l, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const ox = col * CELLW;
    const oy = TOP + REFH + row * CELLH;
    s += `<text x="${ox + 24}" y="${oy + 32}" ${font} font-size="19" font-weight="bold" fill="${C.ink}">${i + 1} · ${esc(l.name)}</text><text x="${ox + CELLW - 24}" y="${oy + 32}" text-anchor="end" ${font} font-size="12.5" fill="${C.ink}" fill-opacity=".6">${l.id} · ${groups[l.group]}</text>`;
    [["#ffffff", 0], ["#1e1e1e", 1]].forEach(([bg, k]) => {
      const px = ox + 24 + k * 284;
      const ink = textOn(bg);
      s += `<rect x="${px}" y="${oy + 46}" width="268" height="268" rx="10" fill="${bg}" stroke="${C.ink}" stroke-opacity=".12"/>`;
      s += nest(l.svg(uid(l.id)), px + 49, oy + 62, 170, ink);
      [32, 24, 16].forEach((sz, j) => {
        s += nest(l.svg(uid(l.id)), px + 48 + j * 56, oy + 252 + (32 - sz) / 2, sz, ink);
      });
      s += nest(l.svg(uid(l.id)), px + 48 + 3 * 56 - 6, oy + 262, 20, ink);
    });
    const lines = wrapText(l.desc, 70);
    lines.forEach((ln, j) => {
      s += `<text x="${ox + 24}" y="${oy + 340 + j * 18}" ${font} font-size="13.5" fill="${C.ink}" fill-opacity=".85">${esc(ln)}</text>`;
    });
  });
  s += `<text x="28" y="${H - 10}" ${font} font-size="11.5" fill="${C.ink}" fill-opacity=".55">Left panels: white background. Right panels: #1e1e1e (VS Code dark). Small sizes: 32, 24, 16 and 20px.</text>`;
  const file = new URL("round2-grid.png", dir);
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${s}</svg>`), { density: 96 }).png().toFile(file.pathname);
}

// ---- sheet 2: contrast matrix on docs and title bars ----------------------
{
  const all = [...REFS, ...logos];
  const LABW = 250;
  const CW = 330;
  const RH = 66;
  const TOP = 84;
  const W = LABW + CW * 4;
  const H = TOP + RH * all.length + 34;
  let s = `<rect width="${W}" height="${H}" fill="${C.paper}"/><text x="24" y="38" ${font} font-size="24" font-weight="bold" fill="${C.ink}">Does it survive? Documents and title bars, light and dark</text><text x="24" y="60" ${font} font-size="12.5" fill="${C.ink}" fill-opacity=".7">Each cell: 48px · 24px · 16px · 20px next to a title. Number = median contrast of the outer edge against that background (dot: green 3+, amber 2-3, red under 2).</text>`;
  BGS.forEach((bg, k) => {
    s += `<text x="${LABW + k * CW + 12}" y="${TOP - 10}" ${font} font-size="13" font-weight="bold" fill="${C.ink}">${bg.name} ${bg.hex}</text>`;
  });
  all.forEach((l, i) => {
    const y = TOP + i * RH;
    if (i === REFS.length) s += `<rect x="0" y="${y - 2}" width="${W}" height="2" fill="${C.ink}" fill-opacity=".35"/>`;
    s += `<text x="24" y="${y + 28}" ${font} font-size="14" font-weight="bold" fill="${C.ink}">${esc(l.name)}</text><text x="24" y="${y + 46}" ${font} font-size="11.5" fill="${C.ink}" fill-opacity=".6">${l.id}${l.group === "ref" ? " · round 1 favourite" : ""}</text>`;
    BGS.forEach((bg, k) => {
      const x = LABW + k * CW;
      const ink = textOn(bg.hex);
      s += `<rect x="${x}" y="${y}" width="${CW}" height="${RH}" fill="${bg.hex}"/>`;
      s += nest(l.svg(uid(l.id)), x + 10, y + 9, 48, ink);
      s += nest(l.svg(uid(l.id)), x + 68, y + 21, 24, ink);
      s += nest(l.svg(uid(l.id)), x + 100, y + 25, 16, ink);
      s += nest(l.svg(uid(l.id)), x + 128, y + 23, 20, ink);
      s += `<text x="${x + 154}" y="${y + 38}" ${font} font-size="13" font-weight="bold" fill="${ink}">Buzz Board</text>`;
      const c = metrics[l.id]?.[bg.key];
      if (c != null) {
        s += `<circle cx="${x + CW - 50}" cy="${y + RH / 2 - 1}" r="4.5" fill="${dot(c)}"/><text x="${x + CW - 41}" y="${y + RH / 2 + 3.5}" ${font} font-size="12" fill="${ink}">${c.toFixed(1)}</text>`;
      } else {
        s += `<text x="${x + CW - 62}" y="${y + RH / 2 + 3.5}" ${font} font-size="11.5" fill="${ink}" fill-opacity=".75">mono</text>`;
      }
    });
  });
  s += `<text x="24" y="${H - 12}" ${font} font-size="11.5" fill="${C.ink}" fill-opacity=".55">Edge contrast is a measured heuristic for silhouette legibility, not a WCAG pass/fail. The title text uses a stand-in font here; the app uses Bricolage Grotesque.</text>`;
  const file = new URL("round2-context.png", dir);
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${s}</svg>`), { density: 96 }).png().toFile(file.pathname);
}

console.log("score:", SCORE);
for (const l of [...REFS, ...logos]) {
  const m = metrics[l.id];
  console.log(l.id.padEnd(6), m ? BGS.map((b) => `${b.key} ${m[b.key].toFixed(2)}`).join("  ") : "mono (inherits text colour)");
}
