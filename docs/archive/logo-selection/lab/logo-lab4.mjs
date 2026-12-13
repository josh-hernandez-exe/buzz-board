// Logo lab 4: variations on your picks (un-2, un-3, un-4, un-6), including the
// Open B and Open dome reworked with a border.
// Same seed + palette in => byte-identical SVG out. Run: node logo-lab4.mjs
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import {
  C, f, pick, hexV, hexR, pts, S3, polar, defs, dome, gloss, vibes,
  B5, litCells, HOT_B5, hotB, lum, hexRgb, contrast,
} from "./logo-kit.mjs";

const sharp = createRequire(new URL("../../../../package.json", import.meta.url))("sharp");
const dir = new URL("./logos3/", import.meta.url);
mkdirSync(dir, { recursive: true });

const logos = [];
const add = (group, id, name, desc, svg, mono = false) =>
  logos.push({ group, id, name, desc, svg, mono });

// ---- shared pieces ---------------------------------------------------------
const solidHex = (fill = C.sky) => hexR(31, fill, 3);
// Hex with a sky border and a flat face. Inner radius 25.6 gives a ~4.7 unit rim.
const borderHex = (face, rim = C.sky) => `${hexR(31, rim, 3)}${hexR(25.6, face, 2)}`;
const buzzerBtn = (u, cx, cy, r) =>
  `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="url(#${u}g)"/>${gloss(cx - r * 0.3, cy - r * 0.36, r * 0.3, r * 0.18)}`;

// B built from tiles; the seeded hot cell becomes the round buzzer.
const tileB = (u, { cell, gap, tile, ring, buzzR, rx = 1.2 }) => {
  const w = 4 * cell + 3 * gap;
  const h = 5 * cell + 4 * gap;
  const x0 = 32 - w / 2;
  const y0 = 32 - h / 2;
  const hot = hotB(HOT_B5);
  return litCells(B5)
    .map(([x, y]) => {
      const px = x0 + x * (cell + gap);
      const py = y0 + y * (cell + gap);
      if (hot[0] === x && hot[1] === y) {
        const cx = px + cell / 2;
        const cy = py + cell / 2;
        return `${ring ? `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(buzzR + 1.1)}" fill="${ring}"/>` : ""}${buzzerBtn(u, cx, cy, buzzR)}`;
      }
      return `<rect x="${f(px)}" y="${f(py)}" width="${f(cell)}" height="${f(cell)}" rx="${rx}" fill="${tile}"/>`;
    })
    .join("");
};

// 3x3 board with the buzzer in the middle and one seeded gold tile.
const grid3 = (u, { cell, gap, tile, ring, hotTile }) => {
  const x0 = 32 - (3 * cell + 2 * gap) / 2;
  const hot = [0, 2, 6, 8][pick("hot-grid2", 4)];
  let out = "";
  [0, 1, 2, 3, 5, 6, 7, 8].forEach((idx) => {
    const x = idx % 3;
    const y = Math.floor(idx / 3);
    out += `<rect x="${f(x0 + x * (cell + gap))}" y="${f(x0 + y * (cell + gap))}" width="${cell}" height="${cell}" rx="${f(cell * 0.18)}" fill="${idx === hot ? hotTile : tile}"/>`;
  });
  return `${out}<circle cx="32" cy="32" r="${f(cell * 1.07)}" fill="${ring}"/>${buzzerBtn(u, 32, 32, cell * 0.9)}`;
};

// Dome + vibration arcs + a row of score tiles, sized for the hex interior.
const domeScene = (u, { arcs, tiles, hotFill = C.buzzer }) => {
  let out = `${vibes(32, 22, [16.5], [32], arcs, 2.6)}${dome(32, 21.8, 0.8, { fill: `url(#${u}g)` })}`;
  const hot = pick("hot-panel", 4);
  for (let i = 0; i < 4; i++)
    out += `<rect x="${f(15 + i * 9)}" y="38.5" width="7" height="7" rx="1.8" fill="${i === hot ? hotFill : tiles}"/>`;
  return out;
};

// ===========================================================================
// FROM un-2 (Solid B-buzz)
// ===========================================================================
add("b", "b-1", "Bold B",
  "Solid blue hex, a bigger and tighter white B so it holds up at 24px; red buzzer ringed in white.",
  (u) => `${defs(u)}${solidHex()}${tileB(u, { cell: 6.7, gap: 0.9, tile: C.paper, ring: C.paper, buzzR: 3.9, rx: 1.3 })}`);

add("b", "b-2", "Bordered B",
  "The Open B with a border: paper hex, thick blue rim, blue tile B, glossy red buzzer.",
  (u) => `${defs(u)}${borderHex(C.paper)}${tileB(u, { cell: 5.9, gap: 1.0, tile: C.sky, ring: null, buzzR: 3.7, rx: 1.3 })}`);

// ===========================================================================
// FROM un-3 (Solid grid)
// ===========================================================================
add("g", "g-1", "Rimmed grid",
  "Blue-rimmed hex with the navy core: 3x3 white board, one gold tile, red buzzer in the middle.",
  (u) => `${defs(u)}${hexR(31, C.sky, 3)}${hexR(26.6, C.navy, 2)}${grid3(u, { cell: 7.4, gap: 1.5, tile: C.paper, ring: C.paper, hotTile: C.gold })}`);

add("g", "g-2", "Honeycomb board",
  "Hex tiles in a honeycomb (buzz, bees) on a solid blue hex; red buzzer at the centre, one gold tile.",
  (u) => {
    const r = 7.6;
    const d = S3 * r + 1.3;
    const hot = pick("hot-hive", 6);
    const cell = (cx, cy, fill) =>
      `<polygon points="${pts(hexV(cx, cy, r - 0.9))}" fill="${fill}" stroke="${fill}" stroke-width="1.8" stroke-linejoin="round"/>`;
    let out = `${defs(u)}${solidHex()}`;
    for (let k = 0; k < 6; k++) {
      const [cx, cy] = polar(32, 32, d, 60 * k);
      out += cell(cx, cy, k === hot ? C.gold : C.paper);
    }
    return `${out}<circle cx="32" cy="32" r="7.7" fill="${C.paper}"/>${buzzerBtn(u, 32, 32, 6.3)}`;
  });

// ===========================================================================
// FROM un-4 (Mono hex)
// ===========================================================================
add("m", "m-1", "Mono solid",
  "One colour, solid hex with the dome, arcs and score tiles knocked out; strongest silhouette at 16px.",
  (u) => {
    const cut = `<g transform="translate(32 25) scale(.8)"><ellipse cy="5.5" rx="14.5" ry="10.5" fill="#757575"/><circle r="13.5" fill="#000"/>${gloss(-4.5, -5.5, 5.4, 3, "#fff", 0.9)}</g>${vibes(32, 25, [15.5, 19.2], [34, 24], "#000", 2.2)}${[0, 1, 2].map((i) => `<rect x="${f(18.5 + i * 9.8)}" y="42" width="7.4" height="6.6" rx="1.4" fill="#000"/>`).join("")}`;
    return `<defs><mask id="${u}m"><rect width="64" height="64" fill="#fff"/>${cut}</mask></defs><polygon points="${pts(hexV(32, 32, 31 - 3 / S3))}" fill="currentColor" stroke="currentColor" stroke-width="3" stroke-linejoin="round" mask="url(#${u}m)"/>`;
  }, true);

add("m", "m-2", "Mono + red",
  "Outline hex, arcs and tiles inherit the text colour; the dome keeps the brand red.",
  (u) => {
    let out = `${defs(u)}<polygon points="${pts(hexV(32, 32, 28.6))}" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linejoin="round"/>`;
    out += `${vibes(32, 24.5, [17.4, 21], [34, 24], "currentColor", 2)}${dome(32, 24, 0.85, { fill: `url(#${u}g)` })}`;
    for (let i = 0; i < 3; i++)
      out += `<rect x="${f(19 + i * 9.8)}" y="42.5" width="7.4" height="6.2" rx="1.4" fill="currentColor"/>`;
    return out;
  }, true);

// ===========================================================================
// FROM un-6 (Open dome), now with a border
// ===========================================================================
add("o", "o-1", "Paper hex",
  "Open dome with a border: paper hex, thick blue rim, red dome, blue arcs and score tiles.",
  (u) => `${defs(u)}${borderHex(C.paper)}${domeScene(u, { arcs: C.sky, tiles: C.sky })}`);

add("o", "o-2", "Navy hex",
  "Open dome in the navy core with a blue rim, light-blue arcs and a score-tile row.",
  (u) => `${defs(u)}${hexR(31, C.sky, 3)}${hexR(26.6, C.navy, 2)}${domeScene(u, { arcs: C.skyLight, tiles: C.sky })}`);

add("o", "o-3", "Paper tile",
  "Open dome in a rounded square: paper face, blue border, two arc rings, wider score row.",
  (u) => {
    let out = `${defs(u)}<rect x="1" y="1" width="62" height="62" rx="15" fill="${C.sky}"/><rect x="5.6" y="5.6" width="52.8" height="52.8" rx="10.4" fill="${C.paper}"/>`;
    out += `${vibes(32, 24.5, [19, 22.8], [36, 28], C.sky, 2.6)}${dome(32, 24, 1, { fill: `url(#${u}g)` })}`;
    const hot = pick("hot-panel", 4);
    for (let i = 0; i < 4; i++)
      out += `<rect x="${f(9.3 + i * 12)}" y="44" width="9.4" height="8.6" rx="2.4" fill="${i === hot ? C.buzzer : C.sky}"/>`;
    return out;
  });

// ===========================================================================
// REFERENCES: your four picks from the last round
// ===========================================================================
const strip = (t) => t.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
const REFS = [
  ["un-2", "Solid B-buzz", false],
  ["un-3", "Solid grid", false],
  ["un-4", "Mono hex", true],
  ["un-6", "Open dome", false],
].map(([id, name, mono]) => ({
  group: "ref",
  id,
  name,
  desc: "",
  mono,
  svg: (u) => strip(readFileSync(new URL(`./logos2/${id}.svg`, import.meta.url), "utf8")).replaceAll(id, u),
}));

// ===========================================================================
// MEASURE: edge contrast (outer band of the silhouette) vs each background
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

const FAMILY = {
  b: "from un-2 · B-buzz",
  g: "from un-3 · grid",
  m: "from un-4 · mono",
  o: "from un-6 · bordered dome",
};

// ---- sheet 1: reference strip + 3x3 grid ----------------------------------
{
  const W = 1800;
  const CELLW = 600;
  const CELLH = 410;
  const REFH = 200;
  const TOP = 64;
  const H = TOP + REFH + CELLH * 3 + 26;
  let s = `<rect width="${W}" height="${H}" fill="${C.paper}"/><text x="28" y="42" ${font} font-size="26" font-weight="bold" fill="${C.ink}">Round 3 · variations on your four picks</text>`;
  s += `<rect x="0" y="${TOP}" width="${W}" height="${REFH}" fill="#ece6d8"/><text x="28" y="${TOP + 30}" ${font} font-size="15" font-weight="bold" fill="${C.ink}">KEEPING (reference): your four picks from round 2</text>`;
  REFS.forEach((r, i) => {
    const x = 28 + i * 440;
    s += nest(r.svg(uid(r.id)), x, TOP + 44, 120, C.ink);
    s += `<text x="${x + 134}" y="${TOP + 98}" ${font} font-size="16" font-weight="bold" fill="${C.ink}">${esc(r.name)}</text><text x="${x + 134}" y="${TOP + 120}" ${font} font-size="12.5" fill="${C.ink}" fill-opacity=".7">${r.id}</text>`;
  });
  logos.forEach((l, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const ox = col * CELLW;
    const oy = TOP + REFH + row * CELLH + 12;
    s += `<text x="${ox + 24}" y="${oy + 32}" ${font} font-size="19" font-weight="bold" fill="${C.ink}">${i + 1} · ${esc(l.name)}</text><text x="${ox + CELLW - 24}" y="${oy + 32}" text-anchor="end" ${font} font-size="12.5" fill="${C.ink}" fill-opacity=".6">${l.id} · ${FAMILY[l.group]}</text>`;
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
    wrapText(l.desc, 74).forEach((ln, j) => {
      s += `<text x="${ox + 24}" y="${oy + 340 + j * 18}" ${font} font-size="13.5" fill="${C.ink}" fill-opacity=".85">${esc(ln)}</text>`;
    });
  });
  s += `<text x="28" y="${H - 10}" ${font} font-size="11.5" fill="${C.ink}" fill-opacity=".55">Left panels: white background. Right panels: #1e1e1e (VS Code dark). Small sizes: 32, 24, 16 and 20px.</text>`;
  const file = new URL("round3-grid.png", dir);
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
    s += `<text x="24" y="${y + 28}" ${font} font-size="14" font-weight="bold" fill="${C.ink}">${esc(l.name)}</text><text x="24" y="${y + 46}" ${font} font-size="11.5" fill="${C.ink}" fill-opacity=".6">${l.id}${l.group === "ref" ? " · your pick" : ""}</text>`;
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
  const file = new URL("round3-context.png", dir);
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${s}</svg>`), { density: 96 }).png().toFile(file.pathname);
}

for (const l of [...REFS, ...logos]) {
  const m = metrics[l.id];
  console.log(l.id.padEnd(5), m ? BGS.map((b) => `${b.key} ${m[b.key].toFixed(2)}`).join("  ") : "mono (inherits text colour)");
}
