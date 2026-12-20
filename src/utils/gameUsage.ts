/** Generic 13-board game with one display. See docs/operations.md for calibration. */
export function estimateGameSql({
  players,
  minutes,
  messages,
  chat,
  projection,
  instances = 1,
  teams = 8,
  readers = players,
}: {
  players: number;
  minutes: number;
  messages: number;
  chat: boolean;
  projection: boolean;
  instances?: number;
  /** Zero means Everyone only. */
  teams?: number;
  readers?: number;
}) {
  const changes = 208;
  const core =
    7600 + 20 * (players - 50) + (instances - 1) * 4 * (changes + players);
  if (!chat) return Math.ceil(core);
  const everyone = teams ? 0.2 : 1;
  // Allow five statements per group of up to five simultaneous readers,
  // rounding up separately for Everyone and smaller team audiences.
  const groups = (audience: number) => Math.ceil(audience / 5);
  const delivery =
    5 *
    (everyone * groups(readers) +
      (1 - everyone) * groups(readers / Math.max(teams, 1)));
  const chatCost =
    (teams ? 8 : 6) * readers +
    instances * (changes + messages + 12 * minutes) +
    messages * (16 + delivery);
  const display = projection
    ? changes + players + 24 * minutes + 2 * everyone * messages
    : 0;
  return Math.ceil(core + chatCost + display);
}

export function gamesRemaining(
  allowance: number,
  statements: number,
  used = 0,
) {
  return Math.floor(Math.max(0, allowance * 0.8 - used) / statements);
}
