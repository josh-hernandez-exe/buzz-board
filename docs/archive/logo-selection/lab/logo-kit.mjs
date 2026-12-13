// Shared helpers for the logo labs: palette, seeded randomness, geometry,
// reusable parts (dome, vibration arcs, 7-segment digits) and contrast maths.
export const SEED = "buzz-board";

export function oklch(L, C, hDeg) {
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

// Brand tokens from src/styles/globals.css, plus the "sky" family: a mid-tone
// blue chosen so it keeps contrast on both white and dark backgrounds.
export const C = {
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
  sky: oklch(0.6, 0.16, 258),
  skyDeep: oklch(0.45, 0.15, 262),
  skyLight: oklch(0.8, 0.07, 250),
};

// --- contrast --------------------------------------------------------------
const lin8 = (v) => {
  v /= 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
export const lum = (r, g, b) =>
  0.2126 * lin8(r) + 0.7152 * lin8(g) + 0.0722 * lin8(b);
export const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const contrast = (l1, l2) =>
  (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
export const contrastHex = (a, b) =>
  contrast(lum(...hexRgb(a)), lum(...hexRgb(b)));

// --- seeded randomness -----------------------------------------------------
export function hash(str) {
  let h = 2166136261;
  for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}
export function rng(seed) {
  let a = hash(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pick = (salt, n) => Math.floor(rng(`${SEED}:${salt}`)() * n);

// --- geometry --------------------------------------------------------------
export const f = (n) => +n.toFixed(2);
export const S3 = Math.sqrt(3);
export const polar = (cx, cy, r, deg) => [
  cx + r * Math.cos((deg * Math.PI) / 180),
  cy + r * Math.sin((deg * Math.PI) / 180),
];
export const arc = (cx, cy, r, a0, a1) => {
  const [x0, y0] = polar(cx, cy, r, a0);
  const [x1, y1] = polar(cx, cy, r, a1);
  return `M${f(x0)} ${f(y0)}A${r} ${r} 0 0 1 ${f(x1)} ${f(y1)}`;
};
export const hexV = (cx, cy, r) =>
  Array.from({ length: 6 }, (_, k) => polar(cx, cy, r, 60 * k - 30));
export const pts = (v) => v.map(([x, y]) => `${f(x)},${f(y)}`).join(" ");
// Pointy-top hexagon with rounded corners; r is the outer (visual) radius.
export const hexR = (r, fill, w = 2.4) =>
  `<polygon points="${pts(hexV(32, 32, r - w / S3))}" fill="${fill}" stroke="${fill}" stroke-width="${w}" stroke-linejoin="round"/>`;
export const hexBadge = () => `${hexR(30.5, C.gold, 3)}${hexR(27.4, C.navy, 2)}`;
export const tileFrame = (rim) =>
  rim
    ? `<rect x="1.5" y="1.5" width="61" height="61" rx="12.5" fill="${C.navy}" stroke="${C.gold}" stroke-width="3"/>`
    : `<rect width="64" height="64" rx="14" fill="${C.navy}"/>`;

// --- parts -----------------------------------------------------------------
export const defs = (u) =>
  `<defs><radialGradient id="${u}g" cx=".35" cy=".3" r=".85"><stop offset="0" stop-color="${C.buzzerLight}"/><stop offset=".6" stop-color="${C.buzzer}"/><stop offset="1" stop-color="${C.buzzerDeep}"/></radialGradient></defs>`;
export const gloss = (cx, cy, rx, ry, fill = "#fff", op = 0.38) =>
  `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" transform="rotate(-32 ${f(cx)} ${f(cy)})" fill="${fill}" fill-opacity="${op}"/>`;
// Side-on buzzer dome (centre of the dome at cx,cy).
export const dome = (cx, cy, s, { fill = C.buzzer, base = C.buzzerDeep, g = true } = {}) =>
  `<g transform="translate(${cx} ${cy}) scale(${s})"><ellipse cy="5.5" rx="14.5" ry="10.5" fill="${base}"/><circle r="13.5" fill="${fill}"/>${g ? gloss(-4.5, -5.5, 5.4, 3) : ""}</g>`;
export const vibes = (cx, cy, radii, spans, color, w = 2.8) =>
  [-1, 1]
    .flatMap((side) =>
      radii.map((r, i) => {
        const mid = side < 0 ? 180 : 0;
        return `<path d="${arc(cx, cy, r, mid - spans[i] / 2, mid + spans[i] / 2)}" stroke="${color}" stroke-opacity="${i ? 0.55 : 1}" stroke-width="${w}" stroke-linecap="round" fill="none"/>`;
      }),
    )
    .join("");

export const B5 = ["1110", "1001", "1110", "1001", "1110"];
export const litCells = (map) => {
  const out = [];
  map.forEach((row, y) =>
    [...row].forEach((v, x) => v === "1" && out.push([x, y])),
  );
  return out;
};
// The seed picks among cells that look intentional (the B's right-hand bowls).
export const HOT_B5 = [[3, 1], [3, 3]];
export const hotB = (cands) => cands[pick("hot-b", cands.length)];

export const SEG = {
  0: "abcdef", 1: "bc", 2: "abdeg", 3: "abcdg", 4: "bcfg", 5: "acdfg",
  6: "acdefg", 7: "abc", 8: "abcdefg", 9: "abcdfg",
};
// Chamfered (hexagonal) segments, like a real LED digit.
export function seg7(x, y, W, H, t, ch, on, off) {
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
    .map(([k, p]) => `<polygon points="${p}" fill="${SEG[ch].includes(k) ? on : off}"/>`)
    .join("");
}
