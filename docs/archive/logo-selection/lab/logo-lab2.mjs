// Logo lab 2: 18 deterministic marks (3 themes x simple/elaborate x 3 styles).
// Same seed + palette in => byte-identical SVG out. Run: node logo-lab2.mjs
import { createRequire } from "node:module";
import { writeFileSync, mkdirSync } from "node:fs";

const sharp = createRequire(new URL("../../../../package.json", import.meta.url))("sharp");
const SEED = "buzz-board";
const dir = new URL("./logos/", import.meta.url);
mkdirSync(dir, { recursive: true });

// --- colour: brand tokens from globals.css (oklch) -> hex ------------------
function oklch(L, C, hDeg) {
  const h = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const enc = (v) => {
    v = Math.min(1, Math.max(0, v));
    return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  };
  return (
    "#" +
    lin
      .map((v) => Math.round(enc(v) * 255).toString(16).padStart(2, "0"))
      .join("")
  );
}
const C = {
  paper: oklch(0.975, 0.012, 85),
  ink: oklch(0.24, 0.045, 265),
  buzzer: oklch(0.56, 0.2, 30),
  buzzerDeep: oklch(0.48, 0.19, 30),
  buzzerLight: oklch(0.68, 0.2, 32),
  gold: oklch(0.84, 0.15, 85),
  goldDeep: oklch(0.7, 0.14, 78),
  navy: oklch(0.2, 0.06, 265),
  tile: oklch(0.33, 0.11, 262),
  tileLight: oklch(0.43, 0.11, 262),
  tileDeep: oklch(0.26, 0.09, 264),
};

// --- seeded randomness -----------------------------------------------------
function hash(str) {
  let h = 2166136261;
  for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}
function rng(seed) {
  let a = hash(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (salt, n) => Math.floor(rng(`${SEED}:${salt}`)() * n);

// --- geometry helpers ------------------------------------------------------
const f = (n) => +n.toFixed(2);
const S3 = Math.sqrt(3);
const polar = (cx, cy, r, deg) => [
  cx + r * Math.cos((deg * Math.PI) / 180),
  cy + r * Math.sin((deg * Math.PI) / 180),
];
const arc = (cx, cy, r, a0, a1) => {
  const [x0, y0] = polar(cx, cy, r, a0);
  const [x1, y1] = polar(cx, cy, r, a1);
  return `M${f(x0)} ${f(y0)}A${r} ${r} 0 0 1 ${f(x1)} ${f(y1)}`;
};
const hexV = (cx, cy, r) =>
  Array.from({ length: 6 }, (_, k) => polar(cx, cy, r, 60 * k - 30));
const pts = (v) => v.map(([x, y]) => `${f(x)},${f(y)}`).join(" ");
// Pointy-top hexagon with rounded corners; r is the outer (visual) radius.
const hexR = (r, fill, w = 2.4, extra = "") =>
  `<polygon points="${pts(hexV(32, 32, r - w / S3))}" fill="${fill}" stroke="${fill}" stroke-width="${w}" stroke-linejoin="round" ${extra}/>`;
const hexClip = (u, r) =>
  `<clipPath id="${u}c"><polygon points="${pts(hexV(32, 32, r))}"/></clipPath>`;

function rrectPts(x, y, w, h, r, n) {
  const sw = w - 2 * r;
  const sh = h - 2 * r;
  const q = (Math.PI * r) / 2;
  const L = 2 * sw + 2 * sh + 4 * q;
  const segs = [sw, q, sh, q, sw, q, sh, q];
  const out = [];
  for (let i = 0; i < n; i++) {
    let s = ((i + 0.5) / n) * L;
    let k = 0;
    while (s > segs[k]) {
      s -= segs[k];
      k++;
    }
    const a = (s / q) * 90;
    out.push(
      [
        [x + r + s, y],
        polar(x + w - r, y + r, r, -90 + a),
        [x + w, y + r + s],
        polar(x + w - r, y + h - r, r, a),
        [x + w - r - s, y + h],
        polar(x + r, y + h - r, r, 90 + a),
        [x, y + h - r - s],
        polar(x + r, y + r, r, 180 + a),
      ][k],
    );
  }
  return out;
}
function hexPerimeter(r, n) {
  const v = hexV(32, 32, r);
  const per = n / 6;
  const out = [];
  for (let e = 0; e < 6; e++)
    for (let j = 0; j < per; j++) {
      const t = (j + 0.5) / per;
      const [a, b] = [v[e], v[(e + 1) % 6]];
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  return out;
}
// "Chasing lights": every third bulb is lit; the seed picks the phase.
const bulbs = (points, size = 1.15) => {
  const phase = pick("bulbs", 3);
  return points
    .map(([x, y], i) =>
      (i + phase) % 3 === 0
        ? `<circle cx="${f(x)}" cy="${f(y)}" r="${size}" fill="${C.gold}"/>`
        : `<circle cx="${f(x)}" cy="${f(y)}" r="${size * 0.72}" fill="${C.goldDeep}" fill-opacity=".55"/>`,
    )
    .join("");
};
const sparkle = (x, y, r, fill, op = 1) =>
  `<path d="M${x} ${y - r}Q${x} ${y} ${x + r} ${y}Q${x} ${y} ${x} ${y + r}Q${x} ${y} ${x - r} ${y}Q${x} ${y} ${x} ${y - r}Z" fill="${fill}" fill-opacity="${op}"/>`;
const burst = (cx, cy, r0, r1, n, fill, op) => {
  const r = rng(`${SEED}:burst`);
  return Array.from({ length: n }, (_, i) => {
    const a = (i * 360) / n + 90 / n;
    const len = i % 2 ? r1 * 0.72 : r1 * (0.92 + r() * 0.14);
    const w = 180 / n / 2.6;
    const [x0, y0] = polar(cx, cy, r0, a - w);
    const [x1, y1] = polar(cx, cy, len, a);
    const [x2, y2] = polar(cx, cy, r0, a + w);
    return `<path d="M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}Z" fill="${fill}" fill-opacity="${op}"/>`;
  }).join("");
};
const wobble = (cx, cy, base, amp, k, w, op, salt) => {
  const phase = rng(`${SEED}:${salt}`)() * Math.PI * 2;
  const p = Array.from({ length: 96 }, (_, i) => {
    const t = (i / 96) * Math.PI * 2;
    const rad = base + amp * Math.sin(k * t + phase);
    return `${f(cx + rad * Math.cos(t))} ${f(cy + rad * Math.sin(t))}`;
  });
  return `<path d="M${p.join("L")}Z" fill="none" stroke="${C.gold}" stroke-opacity="${op}" stroke-width="${w}"/>`;
};

// --- shared parts ----------------------------------------------------------
const defs = (u) =>
  `<defs><radialGradient id="${u}g" cx=".35" cy=".3" r=".85"><stop offset="0" stop-color="${C.buzzerLight}"/><stop offset=".6" stop-color="${C.buzzer}"/><stop offset="1" stop-color="${C.buzzerDeep}"/></radialGradient></defs>`;
const gloss = (cx, cy, rx, ry) =>
  `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" transform="rotate(-32 ${f(cx)} ${f(cy)})" fill="#fff" fill-opacity=".38"/>`;
// Side-on buzzer dome (centre of the dome at cx,cy).
const dome = (cx, cy, s, { fill = C.buzzer, base = C.buzzerDeep, g = true } = {}) =>
  `<g transform="translate(${cx} ${cy}) scale(${s})"><ellipse cy="5.5" rx="14.5" ry="10.5" fill="${base}"/><circle r="13.5" fill="${fill}"/>${g ? gloss(-4.5, -5.5, 5.4, 3) : ""}</g>`;
// Top-down arcade button.
const button = (u, cx, cy, R, ring = C.gold) =>
  `<circle cx="${cx}" cy="${cy}" r="${R}" fill="${ring}"/><circle cx="${cx}" cy="${cy}" r="${f(R - R * 0.14)}" fill="${C.buzzerDeep}"/><circle cx="${cx}" cy="${cy}" r="${f(R - R * 0.26)}" fill="url(#${u}g)"/>${gloss(cx - R * 0.28, cy - R * 0.36, R * 0.34, R * 0.19)}`;
const vibes = (cx, cy, radii, spans, color, w = 2.8) =>
  [-1, 1]
    .flatMap((side) =>
      radii.map((r, i) => {
        const mid = side < 0 ? 180 : 0;
        return `<path d="${arc(cx, cy, r, mid - spans[i] / 2, mid + spans[i] / 2)}" stroke="${color}" stroke-opacity="${i ? 0.55 : 1}" stroke-width="${w}" stroke-linecap="round" fill="none"/>`;
      }),
    )
    .join("");

const tileFrame = (rim) =>
  rim
    ? `<rect x="1.5" y="1.5" width="61" height="61" rx="12.5" fill="${C.navy}" stroke="${C.gold}" stroke-width="3"/>`
    : `<rect width="64" height="64" rx="14" fill="${C.navy}"/>`;
const hexBadge = () => `${hexR(30.5, C.gold, 3)}${hexR(27.4, C.navy, 2)}`;
// Hex badge with a lit marquee band: gold edge, blue band, chasing bulbs.
const hexMarquee = () =>
  `${hexR(31.2, C.gold, 2)}${hexR(29.6, C.tile, 1.5)}${bulbs(hexPerimeter(27.2, 24))}${hexR(24.6, C.navy, 1.8)}<polygon points="${pts(hexV(32, 32, 23))}" fill="none" stroke="${C.gold}" stroke-opacity=".5" stroke-width=".8"/>`;

const B5 = ["1110", "1001", "1110", "1001", "1110"];
const B7 = ["11110", "10001", "10001", "11110", "10001", "10001", "11110"];
const litCells = (map) => {
  const out = [];
  map.forEach((row, y) =>
    [...row].forEach((v, x) => v === "1" && out.push([x, y])),
  );
  return out;
};
const bevel = (x, y, w, h, fill, deep, rx = 1) =>
  `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${rx}" fill="${deep}"/><rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h * 0.88)}" rx="${rx}" fill="${fill}"/><rect x="${f(x + w * 0.1)}" y="${f(y + h * 0.08)}" width="${f(w * 0.8)}" height="${f(h * 0.12)}" rx=".4" fill="#fff" fill-opacity=".4"/>`;

const SEG = {
  0: "abcdef", 1: "bc", 2: "abdeg", 3: "abcdg", 4: "bcfg", 5: "acdfg",
  6: "acdefg", 7: "abc", 8: "abcdefg", 9: "abcdfg", b: "cdefg",
};
// Chamfered (hexagonal) segments, like a real LED digit.
function seg7(x, y, W, H, t, ch, on, off) {
  const g = t * 0.16;
  const h = (x0, yc, len) =>
    pts([[x0, yc], [x0 + t / 2, yc - t / 2], [x0 + len - t / 2, yc - t / 2], [x0 + len, yc], [x0 + len - t / 2, yc + t / 2], [x0 + t / 2, yc + t / 2]]);
  const v = (xc, y0, len) =>
    pts([[xc, y0], [xc + t / 2, y0 + t / 2], [xc + t / 2, y0 + len - t / 2], [xc, y0 + len], [xc - t / 2, y0 + len - t / 2], [xc - t / 2, y0 + t / 2]]);
  const xl = x + t / 2;
  const xr = x + W - t / 2;
  const yt = y + t / 2;
  const ym = y + H / 2;
  const yb = y + H - t / 2;
  const hl = W - t - 2 * g;
  const vl = ym - yt - 2 * g;
  const r = {
    a: h(xl + g, yt, hl),
    g: h(xl + g, ym, hl),
    d: h(xl + g, yb, hl),
    f: v(xl, yt + g, vl),
    b: v(xr, yt + g, vl),
    e: v(xl, ym + g, vl),
    c: v(xr, ym + g, vl),
  };
  return Object.entries(r)
    .map(
      ([k, p]) =>
        `<polygon points="${p}" fill="${SEG[ch].includes(k) ? on : off}"/>`,
    )
    .join("");
}
// The seed picks among cells that look intentional (the B's right-hand bowls).
const HOT_B5 = [[3, 1], [3, 3]];
const HOT_B7 = [[4, 1], [4, 2], [4, 4], [4, 5]];
const hotB = (cands) => cands[pick("hot-b", cands.length)];

// ===========================================================================
// THE LOGOS
// ===========================================================================
const logos = [];
const add = (theme, level, id, name, desc, svg) =>
  logos.push({ theme, level, id, name, desc, svg });

// ---------------- BUZZER ONLY -----------------------------------------------
add("buzzer", "simple", "bz-s1", "Hex dome",
  "Gold hex badge, glossy dome. The one you liked.",
  (u) => `${hexBadge()}${dome(32, 30.5, 1.12)}`);

add("buzzer", "simple", "bz-s2", "Arcade",
  "Top-down arcade button in a round badge.",
  (u) => `${defs(u)}<circle cx="32" cy="32" r="31" fill="${C.gold}"/><circle cx="32" cy="32" r="28.2" fill="${C.navy}"/>${button(u, 32, 32, 19.5, C.tile)}`);

add("buzzer", "simple", "bz-s3", "Mono stamp",
  "One-colour gold mark: print, emboss, watermark.",
  (u) => `${hexR(30.5, C.gold, 3)}${hexR(27.4, C.navy, 2)}<ellipse cx="32" cy="38" rx="15.5" ry="11" fill="${C.gold}" fill-opacity=".55"/><circle cx="32" cy="32" r="14" fill="${C.gold}"/>${gloss(27, 26, 5.4, 3).replace('#fff" fill-opacity=".38', `${C.navy}" fill-opacity=".35`)}`);

add("buzzer", "elaborate", "bz-e1", "Marquee burst",
  "Marquee-light hex, sunburst, glossy dome, vibration arcs, sparkles.",
  (u) => `${defs(u)}${hexClip(u, 24.6)}${hexMarquee()}<g clip-path="url(#${u}c)">${burst(32, 32, 9, 26, 16, C.tileLight, 0.55)}</g>${vibes(32, 33, [17.5, 20.8], [34, 24], C.gold, 2)}${dome(32, 31, 0.96, { fill: `url(#${u}g)` })}${sparkle(43.5, 17.5, 3, C.paper)}${sparkle(20, 44.5, 2, C.paper, 0.8)}`);

add("buzzer", "elaborate", "bz-e2", "Ripple roundel",
  "Seeded wobbling ripples around a 3D arcade button.",
  (u) => `${defs(u)}<circle cx="32" cy="32" r="31" fill="${C.gold}"/><circle cx="32" cy="32" r="29" fill="${C.goldDeep}"/><circle cx="32" cy="32" r="27.6" fill="${C.navy}"/>${wobble(32, 32, 23.5, 0.6, 11, 1.6, 0.4, "r1")}${wobble(32, 32, 19.5, 0.5, 9, 2, 0.7, "r2")}${wobble(32, 32, 15.5, 0.4, 7, 2.4, 1, "r3")}${button(u, 32, 32, 11.5, C.goldDeep)}`);

add("buzzer", "elaborate", "bz-e3", "Spotlit desk",
  "Game-show desk under a spotlight; dome, sparkles, gold-edged tile.",
  (u) => `${defs(u)}<defs><linearGradient id="${u}s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".34"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>${tileFrame(true)}<path d="M26 3L38 3L56 49L8 49Z" fill="url(#${u}s)"/>${vibes(32, 29, [20, 24], [36, 26], C.gold, 2.4)}<ellipse cx="32" cy="42.5" rx="19" ry="4.6" fill="${C.tileLight}"/><ellipse cx="32" cy="41.4" rx="19" ry="4.2" fill="${C.tile}"/>${dome(32, 29, 0.98, { fill: `url(#${u}g)` })}<path d="M12 47L52 47L49 55.5Q48.6 57 47 57L17 57Q15.4 57 15 55.5Z" fill="${C.tile}"/><rect x="12" y="46.4" width="40" height="2.4" rx="1.2" fill="${C.gold}"/>${sparkle(48, 14, 3.2, C.paper)}${sparkle(15, 20, 2.2, C.paper, 0.8)}`);

// ---------------- SCOREBOARD ONLY -------------------------------------------
add("scoreboard", "simple", "sb-s1", "Pixel B",
  "Chunky tile-built B, one hot tile. Reads as a board.",
  (u) => {
    const cell = 7.4;
    const gap = 1.4;
    const w = 4 * cell + 3 * gap;
    const h = 5 * cell + 4 * gap;
    const x0 = (64 - w) / 2;
    const y0 = (64 - h) / 2;
    const lit = litCells(B5);
    const hot = hotB(HOT_B5);
    return `${tileFrame(false)}${lit
      .map(
        ([x, y]) =>
          `<rect x="${f(x0 + x * (cell + gap))}" y="${f(y0 + y * (cell + gap))}" width="${cell}" height="${cell}" rx="1.6" fill="${hot[0] === x && hot[1] === y ? C.buzzer : C.gold}"/>`,
      )
      .join("")}`;
  });

add("scoreboard", "simple", "sb-s2", "Category grid",
  "Jeopardy-style 3x3 board in a hex badge; one revealed tile.",
  (u) => {
    const cell = 8;
    const gap = 1.6;
    const x0 = 32 - (3 * cell + 2 * gap) / 2;
    const hot = pick("hot-grid", 6);
    let out = `${hexBadge()}`;
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 3; x++) {
        const px = x0 + x * (cell + gap);
        const py = x0 + y * (cell + gap);
        const head = y === 0;
        const isHot = !head && y * 3 + x - 3 === hot;
        out += `<rect x="${f(px)}" y="${f(py)}" width="${cell}" height="${cell}" rx="1.4" fill="${isHot ? C.gold : head ? C.tileLight : C.tile}"/><rect x="${f(px + 2)}" y="${f(py + cell / 2 - 0.9)}" width="${cell - 4}" height="1.8" rx=".9" fill="${isHot ? C.navy : C.gold}" fill-opacity="${isHot ? 0.8 : head ? 1 : 0.85}"/>`;
      }
    return out;
  });

add("scoreboard", "simple", "sb-s3", "Seven-segment b",
  "A lit 7-segment 'b', like a score readout. Red decimal point.",
  (u) => `${tileFrame(false)}<rect x="12" y="8" width="40" height="48" rx="7" fill="${C.tileDeep}" fill-opacity=".55"/>${seg7(19, 13, 26, 38, 6.4, "b", C.gold, C.tileDeep)}<circle cx="48.4" cy="50.2" r="3" fill="${C.buzzer}"/>`);

add("scoreboard", "elaborate", "sb-e1", "Marquee B",
  "Beveled tiles spelling B on a dim board, marquee bulbs, one red tile.",
  (u) => {
    const cell = 5.2;
    const gap = 1;
    const w = 5 * cell + 4 * gap;
    const h = 7 * cell + 6 * gap;
    const x0 = (64 - w) / 2;
    const y0 = (64 - h) / 2;
    const lit = litCells(B7);
    const hot = hotB(HOT_B7);
    let out = `<rect width="64" height="64" rx="14" fill="${C.gold}"/><rect x="1.6" y="1.6" width="60.8" height="60.8" rx="12.6" fill="${C.tile}"/>${bulbs(rrectPts(4.2, 4.2, 55.6, 55.6, 10, 28))}<rect x="8" y="8" width="48" height="48" rx="6" fill="${C.navy}"/><rect x="8.5" y="8.5" width="47" height="47" rx="5.5" fill="none" stroke="${C.gold}" stroke-opacity=".45" stroke-width=".8"/>`;
    B7.forEach((row, y) =>
      [...row].forEach((v, x) => {
        const px = x0 + x * (cell + gap);
        const py = y0 + y * (cell + gap);
        if (v === "0")
          out += `<rect x="${f(px)}" y="${f(py)}" width="${cell}" height="${cell}" rx=".9" fill="${C.tileDeep}"/>`;
        else if (hot[0] === x && hot[1] === y)
          out += bevel(px, py, cell, cell, C.buzzer, C.buzzerDeep, 1);
        else out += bevel(px, py, cell, cell, C.gold, C.goldDeep, 1);
      }),
    );
    return out;
  });

add("scoreboard", "elaborate", "sb-e2", "Category board",
  "4x4 Jeopardy board: category headers, values, answered tiles, a red daily double.",
  (u) => {
    const cell = 10;
    const gap = 1.8;
    const x0 = 32 - (4 * cell + 3 * gap) / 2;
    const r = rng(`${SEED}:board`);
    const dd = [1 + Math.floor(r() * 3), 1 + Math.floor(r() * 3)]; // not the header row
    const gone = new Set();
    while (gone.size < 3) {
      const g = `${Math.floor(r() * 4)},${1 + Math.floor(r() * 3)}`;
      if (g !== `${dd[0]},${dd[1]}`) gone.add(g);
    }
    let out = `${tileFrame(true)}<rect x="5.2" y="5.2" width="53.6" height="53.6" rx="9" fill="none" stroke="${C.gold}" stroke-opacity=".4" stroke-width=".8"/>`;
    for (let y = 0; y < 4; y++)
      for (let x = 0; x < 4; x++) {
        const px = x0 + x * (cell + gap);
        const py = x0 + y * (cell + gap);
        const key = `${x},${y}`;
        if (y === 0)
          out += `<rect x="${f(px)}" y="${f(py)}" width="${cell}" height="${cell}" rx="1.6" fill="${C.tileLight}"/><rect x="${f(px + 2)}" y="${f(py + 3)}" width="${cell - 4}" height="1.5" rx=".75" fill="${C.gold}"/><rect x="${f(px + 2)}" y="${f(py + 5.8)}" width="${cell - 7}" height="1.5" rx=".75" fill="${C.gold}" fill-opacity=".7"/>`;
        else if (key === `${dd[0]},${dd[1]}`)
          out += `<rect x="${f(px)}" y="${f(py)}" width="${cell}" height="${cell}" rx="1.6" fill="${C.buzzer}"/>${sparkle(f(px + cell / 2), f(py + cell / 2), 3.6, C.paper)}`;
        else if (gone.has(key))
          out += `<rect x="${f(px)}" y="${f(py)}" width="${cell}" height="${cell}" rx="1.6" fill="${C.tileDeep}"/>`;
        else
          out += `<rect x="${f(px)}" y="${f(py)}" width="${cell}" height="${cell}" rx="1.6" fill="${C.tile}"/><rect x="${f(px + 2.2)}" y="${f(py + cell / 2 - 0.9)}" width="${cell - 4.4}" height="1.8" rx=".9" fill="${C.gold}"/>`;
      }
    return out;
  });

add("scoreboard", "elaborate", "sb-e3", "Survey board",
  "Family-Feud-style ranked answers: slots, revealed rows, strike Xs, marquee.",
  (u) => {
    const rows = 4;
    const reveal = new Set([0, 1]);
    reveal.add(2 + pick("reveal", 2));
    let out = `<rect width="64" height="64" rx="14" fill="${C.gold}"/><rect x="1.6" y="1.6" width="60.8" height="60.8" rx="12.6" fill="${C.tile}"/>${bulbs(rrectPts(4.2, 4.2, 55.6, 55.6, 10, 28))}<rect x="8" y="8" width="48" height="48" rx="6" fill="${C.navy}"/><rect x="11" y="11" width="42" height="5.4" rx="1.6" fill="${C.tileLight}"/><rect x="25" y="12.9" width="14" height="1.6" rx=".8" fill="${C.gold}"/>`;
    for (let i = 0; i < rows; i++) {
      const y = 18.4 + i * 7.3;
      const on = reveal.has(i);
      out += `<circle cx="14.6" cy="${f(y + 2.9)}" r="2.7" fill="${on ? C.gold : C.tileLight}"/><rect x="19.6" y="${f(y)}" width="33.4" height="5.8" rx="1.5" fill="${on ? C.gold : C.tile}"/>`;
      if (on)
        out += `<rect x="21.6" y="${f(y + 1.9)}" width="${i === 0 ? 17 : i === 1 ? 13 : 10}" height="2" rx="1" fill="${C.navy}" fill-opacity=".75"/><rect x="45" y="${f(y + 1.1)}" width="6.4" height="3.6" rx="1" fill="${C.navy}" fill-opacity=".85"/>`;
    }
    for (let k = 0; k < 3; k++) {
      const cx = 24 + k * 8;
      const cy = 52.4;
      out += `<path d="M${cx - 2.4} ${cy - 2.4}L${cx + 2.4} ${cy + 2.4}M${cx + 2.4} ${cy - 2.4}L${cx - 2.4} ${cy + 2.4}" stroke="${C.buzzer}" stroke-width="1.9" stroke-linecap="round"/>`;
    }
    return out;
  });

// ---------------- HYBRIDS ---------------------------------------------------
add("hybrid", "simple", "hy-s1", "Hex B-buzz",
  "Tile-built B in a hex badge; one tile is a round red buzzer.",
  (u) => {
    const cell = 5.5;
    const gap = 1;
    const w = 4 * cell + 3 * gap;
    const h = 5 * cell + 4 * gap;
    const x0 = (64 - w) / 2;
    const y0 = (64 - h) / 2;
    const lit = litCells(B5);
    const hot = hotB(HOT_B5);
    return `${defs(u)}${hexBadge()}${lit
      .map(([x, y]) => {
        const px = x0 + x * (cell + gap);
        const py = y0 + y * (cell + gap);
        return hot[0] === x && hot[1] === y
          ? `<circle cx="${f(px + cell / 2)}" cy="${f(py + cell / 2)}" r="${cell * 0.62}" fill="url(#${u}g)"/>`
          : `<rect x="${f(px)}" y="${f(py)}" width="${cell}" height="${cell}" rx="1.1" fill="${C.gold}"/>`;
      })
      .join("")}`;
  });

add("hybrid", "simple", "hy-s2", "Grid buzzer",
  "3x3 board in a hex badge with the buzzer as the centre tile.",
  (u) => {
    const cell = 8;
    const gap = 1.6;
    const x0 = 32 - (3 * cell + 2 * gap) / 2;
    const hot = [0, 2, 6, 8][pick("hot-grid2", 4)];
    const ring = [0, 1, 2, 3, 5, 6, 7, 8];
    let out = `${defs(u)}${hexBadge()}`;
    ring.forEach((idx) => {
      const x = idx % 3;
      const y = Math.floor(idx / 3);
      out += `<rect x="${f(x0 + x * (cell + gap))}" y="${f(x0 + y * (cell + gap))}" width="${cell}" height="${cell}" rx="1.4" fill="${idx === hot ? C.gold : C.tileLight}"/>`;
    });
    return `${out}<circle cx="32" cy="32" r="8.2" fill="${C.navy}"/><circle cx="32" cy="32" r="6.8" fill="url(#${u}g)"/>${gloss(30, 29.8, 2.4, 1.3)}`;
  });

add("hybrid", "simple", "hy-s3", "Dome on board",
  "Buzzer sitting on a score panel of lit tiles.",
  (u) => {
    let out = `${tileFrame(false)}${vibes(32, 25, [19, 23.5], [34, 24], C.gold, 2.4)}${dome(32, 24, 0.96)}<rect x="9" y="41" width="46" height="15" rx="3.4" fill="${C.tile}"/>`;
    const hot = pick("hot-panel", 4);
    for (let i = 0; i < 4; i++)
      out += `<rect x="${f(12.5 + i * 10.6)}" y="44.5" width="8" height="8" rx="1.5" fill="${i === hot ? C.buzzer : C.gold}"/>`;
    return out;
  });

add("hybrid", "elaborate", "hy-e1", "B-buzz crest",
  "Marquee hex, beveled tile B with a glossy buzzer tile, vibration arcs.",
  (u) => {
    const cell = 4.2;
    const gap = 0.8;
    const w = 5 * cell + 4 * gap;
    const h = 7 * cell + 6 * gap;
    const x0 = (64 - w) / 2;
    const y0 = (64 - h) / 2;
    const lit = litCells(B7);
    const hot = hotB(HOT_B7);
    let out = `${defs(u)}${hexMarquee()}${vibes(32, 32, [17.2, 20.4], [32, 22], C.gold, 1.7)}`;
    lit.forEach(([x, y]) => {
      const px = x0 + x * (cell + gap);
      const py = y0 + y * (cell + gap);
      out +=
        hot[0] === x && hot[1] === y
          ? `<circle cx="${f(px + cell / 2)}" cy="${f(py + cell / 2)}" r="${cell * 0.72}" fill="url(#${u}g)"/>${gloss(px + cell * 0.32, py + cell * 0.28, cell * 0.24, cell * 0.14)}`
          : bevel(px, py, cell, cell, C.gold, C.goldDeep, 0.8);
    });
    return out;
  });

add("hybrid", "elaborate", "hy-e2", "Game-show stage",
  "Category strip, sunburst behind a glossy dome, 7-segment score readout.",
  (u) => {
    const r = rng(`${SEED}:score`);
    const d1 = Math.floor(r() * 9) + 1;
    const d2 = Math.floor(r() * 10);
    let out = `${defs(u)}<clipPath id="${u}c"><rect x="4.5" y="17" width="55" height="24"/></clipPath>${tileFrame(true)}`;
    for (let i = 0; i < 3; i++)
      out += `<rect x="${f(10 + i * 15.4)}" y="7.4" width="13.4" height="7" rx="1.6" fill="${C.tileLight}"/><rect x="${f(13 + i * 15.4)}" y="9.6" width="7.4" height="1.5" rx=".75" fill="${C.gold}"/>`;
    out += `<g clip-path="url(#${u}c)">${burst(32, 29, 8, 30, 18, C.tileLight, 0.5)}</g>${vibes(32, 30, [19.5, 23.5], [34, 24], C.gold, 2.2)}${dome(32, 28, 0.92, { fill: `url(#${u}g)` })}`;
    out += `<rect x="9" y="42" width="46" height="16" rx="3.4" fill="${C.tileDeep}"/>`;
    out += seg7(14, 45, 8.2, 10, 2.1, d1, C.gold, C.tile);
    out += seg7(25, 45, 8.2, 10, 2.1, d2, C.gold, C.tile);
    for (let i = 0; i < 3; i++)
      out += `<rect x="${f(37 + i * 6.2)}" y="46" width="4.8" height="8" rx="1.2" fill="${i === 0 ? C.buzzer : C.tile}"/>`;
    return out;
  });

add("hybrid", "elaborate", "hy-e3", "Ripple board",
  "Buzzer ripples over a dim score-tile grid inside a round badge.",
  (u) => {
    const cell = 7;
    const gap = 1.3;
    const n = 7;
    const x0 = 32 - (n * cell + (n - 1) * gap) / 2;
    const r = rng(`${SEED}:grid`);
    let tiles = "";
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++)
        tiles += `<rect x="${f(x0 + x * (cell + gap))}" y="${f(x0 + y * (cell + gap))}" width="${cell}" height="${cell}" rx="1.2" fill="${r() < 0.28 ? C.tileLight : C.tile}"/>`;
    return `${defs(u)}<clipPath id="${u}c"><circle cx="32" cy="32" r="27.6"/></clipPath><circle cx="32" cy="32" r="31" fill="${C.gold}"/><circle cx="32" cy="32" r="29" fill="${C.goldDeep}"/><circle cx="32" cy="32" r="27.6" fill="${C.navy}"/><g clip-path="url(#${u}c)" fill-opacity=".9">${tiles}</g><circle cx="32" cy="32" r="27.6" fill="${C.navy}" fill-opacity=".25"/>${wobble(32, 32, 21, 0.5, 9, 1.8, 0.55, "g1")}${wobble(32, 32, 16.5, 0.4, 7, 2.2, 0.85, "g2")}<circle cx="32" cy="32" r="13.2" fill="${C.navy}"/>${button(u, 32, 32, 11.6, C.gold)}`;
  });

// ===========================================================================
// OUTPUT: individual SVGs + contact sheets
// ===========================================================================
const wrap = (inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${inner}</svg>`;
const nest = (inner, x, y, size) =>
  `<svg x="${f(x)}" y="${f(y)}" width="${size}" height="${size}" viewBox="0 0 64 64">${inner}</svg>`;

for (const l of logos)
  writeFileSync(new URL(`${l.id}.svg`, dir), wrap(l.svg(l.id)));

const THEMES = {
  buzzer: "Buzzer only",
  scoreboard: "Scoreboard only",
  hybrid: "Buzzer + scoreboard hybrids",
};
const CELL_W = 500;
const CELL_H = 372;
const TITLE_H = 56;
const font = `font-family="DejaVu Sans, sans-serif"`;
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

for (const [theme, title] of Object.entries(THEMES)) {
  const W = CELL_W * 3;
  const H = TITLE_H + CELL_H * 2;
  let sheet = `<rect width="${W}" height="${H}" fill="${C.paper}"/><text x="24" y="38" ${font} font-size="26" font-weight="bold" fill="${C.ink}">${title}</text>`;
  for (const [row, level] of ["simple", "elaborate"].entries()) {
    const set = logos.filter((l) => l.theme === theme && l.level === level);
    set.forEach((l, col) => {
      const ox = col * CELL_W;
      const oy = TITLE_H + row * CELL_H;
      const t = (s) => `${l.id}${s}`;
      sheet += `<text x="${ox + 20}" y="${oy + 26}" ${font} font-size="17" font-weight="bold" fill="${C.ink}">${level === "simple" ? "Simple" : "Elaborate"} · ${esc(l.name)}</text>`;
      sheet += nest(l.svg(t("a")), ox + 20, oy + 40, 250);
      sheet += `<rect x="${ox + 284}" y="${oy + 40}" width="196" height="250" rx="10" fill="#14161f"/>`;
      sheet += nest(l.svg(t("b")), ox + 332, oy + 52, 100);
      sheet += nest(l.svg(t("c")), ox + 302, oy + 168, 64);
      sheet += nest(l.svg(t("d")), ox + 378, oy + 176, 40);
      sheet += nest(l.svg(t("e")), ox + 432, oy + 184, 32);
      sheet += nest(l.svg(t("f")), ox + 316, oy + 250, 16);
      sheet += nest(l.svg(t("g")), ox + 348, oy + 244, 24);
      sheet += `<text x="${ox + 20}" y="${oy + 314}" ${font} font-size="13.5" fill="${C.ink}" fill-opacity=".85">${esc(l.desc.length > 62 ? l.desc.slice(0, l.desc.lastIndexOf(" ", 62)) : l.desc)}</text>`;
      if (l.desc.length > 62)
        sheet += `<text x="${ox + 20}" y="${oy + 332}" ${font} font-size="13.5" fill="${C.ink}" fill-opacity=".85">${esc(l.desc.slice(l.desc.lastIndexOf(" ", 62) + 1))}</text>`;
    });
  }
  const file = new URL(`sheet-${theme}.png`, dir);
  await sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${sheet}</svg>`,
    ),
    { density: 96 },
  )
    .png()
    .toFile(file.pathname);
}
console.log(logos.length, "logos written to", dir.pathname);
