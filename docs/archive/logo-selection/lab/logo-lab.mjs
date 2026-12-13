// Scratch logo lab: deterministic SVG marks derived from the brand tokens.
// Same seed in => byte-identical SVG out.
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";

const sharp = createRequire(new URL("../../../../package.json", import.meta.url))("sharp");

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
      .map((v) =>
        Math.round(enc(v) * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
const C = {
  paper: oklch(0.975, 0.012, 85),
  ink: oklch(0.24, 0.045, 265),
  buzzer: oklch(0.56, 0.2, 30),
  buzzerDeep: oklch(0.48, 0.19, 30),
  gold: oklch(0.84, 0.15, 85),
  navy: oklch(0.2, 0.06, 265),
  tile: oklch(0.33, 0.11, 262),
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
const f = (n) => +n.toFixed(2);
const polar = (cx, cy, r, deg) => [
  cx + r * Math.cos((deg * Math.PI) / 180),
  cy + r * Math.sin((deg * Math.PI) / 180),
];
const arc = (cx, cy, r, a0, a1) => {
  const [x0, y0] = polar(cx, cy, r, a0);
  const [x1, y1] = polar(cx, cy, r, a1);
  return `M${f(x0)} ${f(y0)}A${r} ${r} 0 0 1 ${f(x1)} ${f(y1)}`;
};
const bg = `<rect width="64" height="64" rx="14" fill="${C.navy}"/>`;

// --- concepts (all 64x64 viewBox) -------------------------------------------
const concepts = {
  // 1. The buzzer itself, with vibration arcs.
  "1 Buzzer": () => {
    const arcs = [-1, 1]
      .flatMap((side) =>
        [21, 26.5].map((r, i) => {
          const mid = side < 0 ? 180 : 0;
          const span = i === 0 ? 38 : 28;
          return `<path d="${arc(32, 33, r, mid - span / 2, mid + span / 2)}" stroke="${C.gold}" stroke-opacity="${i ? 0.55 : 1}" stroke-width="2.8" stroke-linecap="round" fill="none"/>`;
        }),
      )
      .join("");
    return `${bg}${arcs}
<ellipse cx="32" cy="37.5" rx="14.5" ry="10.5" fill="${C.buzzerDeep}"/>
<circle cx="32" cy="32" r="13.5" fill="${C.buzzer}"/>
<ellipse cx="27.5" cy="26.5" rx="5.4" ry="3" transform="rotate(-32 27.5 26.5)" fill="#fff" fill-opacity=".38"/>`;
  },

  // 2. Honeycomb board: "buzz" (bee) + "board" (tile grid), one cell lit.
  "2 Hive": () => {
    const R = 9.6;
    const dirs = [0, 60, 120, 180, 240, 300];
    const hex = (cx, cy, r) =>
      Array.from({ length: 6 }, (_, k) => {
        const [x, y] = polar(cx, cy, r, 60 * k - 30);
        return `${f(x)},${f(y)}`;
      }).join(" ");
    const lit = Math.floor(rng("buzz-board")() * 6);
    const cells = dirs
      .map((d, i) => {
        const [x, y] = polar(32, 32, R * Math.sqrt(3), d);
        const fill = i === lit ? C.gold : C.tile;
        return `<polygon points="${hex(x, y, 7.2)}" fill="${fill}" stroke="${fill}" stroke-width="2.4" stroke-linejoin="round"/>`;
      })
      .join("");
    return `${bg}${cells}<polygon points="${hex(32, 32, 7.2)}" fill="${C.buzzer}" stroke="${C.buzzer}" stroke-width="2.4" stroke-linejoin="round"/>`;
  },

  // 3. Pixel "B" on a scoreboard grid; one seeded tile is the buzz.
  "3 Tiles": () => {
    const map = ["1110", "1001", "1110", "1001", "1110"];
    const cell = 8.4;
    const gap = 1.6;
    const x0 = (64 - (4 * cell + 3 * gap)) / 2;
    const y0 = (64 - (5 * cell + 4 * gap)) / 2;
    const litCells = [];
    map.forEach((row, y) =>
      [...row].forEach((v, x) => v === "1" && litCells.push([x, y])),
    );
    const buzz = litCells[Math.floor(rng("buzz-board")() * litCells.length)];
    const tiles = map
      .flatMap((row, y) =>
        [...row].map((v, x) => {
          const isBuzz = buzz[0] === x && buzz[1] === y;
          const fill = isBuzz ? C.buzzer : v === "1" ? C.gold : C.tile;
          return `<rect x="${f(x0 + x * (cell + gap))}" y="${f(y0 + y * (cell + gap))}" width="${cell}" height="${cell}" rx="1.6" fill="${fill}"/>`;
        }),
      )
      .join("");
    return `${bg}${tiles}`;
  },

  // 4. Ripple: a buzzer dot whose rings wobble, seeded, like a vibration.
  "4 Ripple": () => {
    const r = rng("buzz-board");
    const ring = (base, amp, k, w, op) => {
      const phase = r() * Math.PI * 2;
      const pts = Array.from({ length: 96 }, (_, i) => {
        const t = (i / 96) * Math.PI * 2;
        const rad = base + amp * Math.sin(k * t + phase);
        return `${f(32 + rad * Math.cos(t))} ${f(32 + rad * Math.sin(t))}`;
      });
      return `<path d="M${pts.join("L")}Z" fill="none" stroke="${C.gold}" stroke-opacity="${op}" stroke-width="${w}"/>`;
    };
    return `${bg}${ring(26, 0.55, 11, 2.2, 0.45)}${ring(20.5, 0.45, 9, 2.6, 0.75)}${ring(15.5, 0.35, 7, 3, 1)}<circle cx="32" cy="32" r="9" fill="${C.buzzer}"/><ellipse cx="29" cy="28.5" rx="3.2" ry="1.9" transform="rotate(-32 29 28.5)" fill="#fff" fill-opacity=".38"/>`;
  },

  // 5. Identicon: 5x5 mirrored seed pattern, buzzer dot at the centre.
  // The same generator could give every game code its own badge.
  "5 Identicon": () => {
    const r = rng("buzz-board");
    const cell = 8;
    const gap = 1.4;
    const x0 = (64 - (5 * cell + 4 * gap)) / 2;
    const rects = [];
    for (let y = 0; y < 5; y++) {
      const half = [r() < 0.55, r() < 0.55, r() < 0.55];
      const row = [...half, half[1], half[0]];
      row.forEach((on, x) => {
        const centre = x === 2 && y === 2;
        const fill = centre ? C.buzzer : on ? C.gold : C.tile;
        rects.push(
          `<rect x="${f(x0 + x * (cell + gap))}" y="${f(x0 + y * (cell + gap))}" width="${cell}" height="${cell}" rx="${centre ? 4 : 1.6}" fill="${fill}"/>`,
        );
      });
    }
    return `${bg}${rects.join("")}`;
  },
};

// --- Buzzer refinements ------------------------------------------------------
const paperDeep = oklch(0.94, 0.02, 80);
const buzzer = ({ dome, base, arcs, gloss }) => {
  const arcSvg = arcs
    ? [-1, 1]
        .flatMap((side) =>
          [21, 26.5].map((r, i) => {
            const mid = side < 0 ? 180 : 0;
            const span = i === 0 ? 38 : 28;
            return `<path d="${arc(32, 33, r, mid - span / 2, mid + span / 2)}" stroke="${arcs}" stroke-opacity="${i ? 0.55 : 1}" stroke-width="2.8" stroke-linecap="round" fill="none"/>`;
          }),
        )
        .join("")
    : "";
  return `${arcSvg}<ellipse cx="32" cy="37.5" rx="14.5" ry="10.5" fill="${base}"/><circle cx="32" cy="32" r="13.5" fill="${dome}"/>${gloss ? `<ellipse cx="27.5" cy="26.5" rx="5.4" ry="3" transform="rotate(-32 27.5 26.5)" fill="#fff" fill-opacity=".38"/>` : ""}`;
};
const hexPts = (cx, cy, r) =>
  Array.from({ length: 6 }, (_, k) => {
    const [x, y] = polar(cx, cy, r, 60 * k - 30);
    return `${f(x)},${f(y)}`;
  }).join(" ");
const variants = {
  "A Glossy tile": () =>
    `${bg}${buzzer({ dome: C.buzzer, base: C.buzzerDeep, arcs: C.gold, gloss: true })}`,
  "B Flat tile": () =>
    `${bg}${buzzer({ dome: C.buzzer, base: C.buzzerDeep, arcs: C.gold, gloss: false })}`,
  "C Hex badge": () =>
    `<polygon points="${hexPts(32, 32, 29)}" fill="${C.navy}" stroke="${C.gold}" stroke-width="3" stroke-linejoin="round"/><g transform="translate(32 33) scale(1.12) translate(-32 -34)">${buzzer({ dome: C.buzzer, base: C.buzzerDeep, arcs: null, gloss: true })}</g>`,
  "D Red tile": () =>
    `<rect width="64" height="64" rx="14" fill="${C.buzzer}"/>${buzzer({ dome: C.paper, base: paperDeep, arcs: C.paper, gloss: false })}`,
  "E Header, no tile": () =>
    buzzer({ dome: C.buzzer, base: C.buzzerDeep, arcs: "currentColor", gloss: true }),
};

// --- contact sheet ---------------------------------------------------------
const setName = process.env.SET === "variants" ? "variants" : "concepts";
const set = setName === "variants" ? variants : concepts;
const names = Object.keys(set);
const W = 1500;
const colW = W / names.length;
const place = (svg, x, y, size, color) =>
  `<svg x="${f(x)}" y="${f(y)}" width="${size}" height="${size}" viewBox="0 0 64 64" color="${color}">${svg}</svg>`;
let sheet = `<rect width="${W}" height="560" fill="${C.paper}"/><rect y="290" width="${W}" height="270" fill="#14161f"/>`;
names.forEach((name, i) => {
  const svg = set[name]();
  const cx = i * colW;
  sheet += `<text x="${f(cx + colW / 2)}" y="30" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="20" font-weight="bold" fill="${C.ink}">${name}</text>`;
  sheet += place(svg, cx + (colW - 200) / 2, 45, 200, C.ink);
  sheet += place(svg, cx + (colW - 200) / 2, 305, 200, C.paper);
  writeFileSync(new URL(`./${setName === "variants" ? "var" : "out"}-${name.replace(/\W+/g, "-")}.svg`, import.meta.url), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${svg}</svg>`);
});
// 32px, 16px and 32px again, to judge favicon legibility
names.forEach((name, i) => {
  const svg = set[name]();
  const cx = i * colW + colW / 2;
  sheet += place(svg, cx - 60, 515, 32, C.paper);
  sheet += place(svg, cx - 12, 523, 16, C.paper);
  sheet += place(svg, cx + 20, 515, 32, C.paper);
});
const out = new URL(`./logo-${setName === "variants" ? "variants" : "sheet"}.png`, import.meta.url);
await sharp(
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="560">${sheet}</svg>`,
  ),
  { density: 144 },
)
  .resize(W)
  .png()
  .toFile(out.pathname);
console.log("wrote", out.pathname, C);
