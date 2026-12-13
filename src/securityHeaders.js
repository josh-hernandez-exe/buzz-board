/**
 * Response headers sent with every page and API response (see
 * `next.config.js`). Plain JavaScript because `next.config.js` loads it
 * before any TypeScript is compiled.
 *
 * The Content-Security-Policy has no nonces: nonces would force every page to
 * render dynamically. Inline scripts and styles are therefore allowed (the
 * theme bootstrap script and Tailwind's inline styles need them), and the
 * policy limits what a page can load and where it can send data:
 *
 * - `connect-src 'self'`: scripts can only call this app's own API, so a
 *   injected script cannot post a player token to another host.
 * - `img-src` / `media-src` allow any `https:` host, because question media
 *   comes from any site the host chooses (see `safeMediaUrl`).
 * - `frame-src` allows only the privacy-enhanced YouTube player.
 * - `form-action` is deliberately not set: Auth.js posts a form to
 *   `/api/auth/signin/<provider>` and redirects to the provider, which a
 *   `form-action 'self'` rule would block.
 */

/**
 * @param {{ isDev?: boolean }} [options] Development needs `eval` for React's
 *   debugging output and a WebSocket for hot reloading.
 * @returns {string}
 */
export function buildContentSecurityPolicy({ isDev = false } = {}) {
  const directives = [
    ["default-src", "'self'"],
    ["script-src", `'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`],
    ["style-src", "'self' 'unsafe-inline'"],
    ["img-src", "'self' data: blob: https:"],
    ["media-src", "'self' blob: data: https:"],
    ["font-src", "'self' data:"],
    ["connect-src", `'self'${isDev ? " ws: wss:" : ""}`],
    ["frame-src", "https://www.youtube-nocookie.com"],
    ["frame-ancestors", "'none'"],
    ["object-src", "'none'"],
    ["base-uri", "'self'"],
  ];
  return directives.map(([name, value]) => `${name} ${value}`).join("; ");
}

/**
 * @param {{ isDev?: boolean }} [options]
 * @returns {{ key: string; value: string }[]}
 */
export function buildSecurityHeaders({ isDev = false } = {}) {
  return [
    {
      key: "Content-Security-Policy",
      value: buildContentSecurityPolicy({ isDev }),
    },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    // Cross-origin requests (media hosts, YouTube) see only this site's
    // origin, never a game or recovery link path.
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=()",
    },
  ];
}
