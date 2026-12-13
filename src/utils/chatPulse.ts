/** The live chat signal a viewer receives (see `chat.live`). */
export type ChatPulseLike = {
  channels: { key: string; revision: number }[];
  rosterRevision: string;
};

export type ChatPulseChanges = {
  /** Channels whose messages, pin or settings changed: re-fetch them. */
  refetch: string[];
  /** Channels the viewer can no longer read: drop cached messages at once. */
  drop: string[];
  /** Names, teams or roles changed: re-fetch open channels for new headers. */
  rosterChanged: boolean;
};

/**
 * What a client must do after a new pulse. With no previous pulse (the first
 * one since the chat panel mounted) every channel is re-fetched. The hook
 * keeps its last pulse across reconnects, so afterwards only channels whose
 * revision moved are re-fetched, and a changed `rosterRevision` (which
 * carries a per-process prefix, so a different server process always
 * differs) re-fetches them all.
 */
export function chatPulseChanges(
  previous: ChatPulseLike | undefined,
  next: ChatPulseLike,
): ChatPulseChanges {
  if (!previous) {
    return {
      refetch: next.channels.map((c) => c.key),
      drop: [],
      rosterChanged: true,
    };
  }
  const before = new Map(previous.channels.map((c) => [c.key, c.revision]));
  const after = new Set(next.channels.map((c) => c.key));
  const rosterChanged = previous.rosterRevision !== next.rosterRevision;
  return {
    refetch: next.channels
      .filter((c) => rosterChanged || before.get(c.key) !== c.revision)
      .map((c) => c.key),
    drop: previous.channels.map((c) => c.key).filter((k) => !after.has(k)),
    rosterChanged,
  };
}
