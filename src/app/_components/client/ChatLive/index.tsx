"use client";

import { useQueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { useRef } from "react";

import { api, type RouterOutputs } from "@/trpc/react";
import type { ChatPulse } from "@/server/chat/chatLive";
import { mergeChannelView, sinceFor } from "@/utils/chatChannelMerge";
import { CHAT_LIMITS } from "@/utils/chatLimits";
import { chatPulseChanges } from "@/utils/chatPulse";

type ChannelView = RouterOutputs["chat"]["channel"];
type ChannelInput = {
  as: "player" | "staff";
  channelKey: string;
  limit?: number;
};

/**
 * Opens the page's one chat stream and keeps cached chat queries current:
 * changed channels are re-fetched (with access checked again), channels the
 * viewer lost are dropped at once, and a name or role change refreshes open
 * channels' author headers. The stream never carries message text.
 *
 * Returns the latest pulse (posting state and channel list) and the stream
 * status for "reconnecting" notices.
 */
export function useChatLive(as: "player" | "staff", enabled = true) {
  const utils = api.useUtils();
  const queryClient = useQueryClient();
  const previous = useRef<ChatPulse | undefined>(undefined);
  const inFlight = useRef(new Set<string>());
  const dirty = useRef(new Set<string>());

  /**
   * Brings this channel's cached views up to date with only the messages
   * that are new (src/utils/chatChannelMerge.ts). With many viewers, re-
   * fetching the whole recent window on every message was the busiest path
   * (docs/load-scaling.md). One fetch per channel at a time; a change that
   * arrives meanwhile triggers one more.
   */
  const extend = async (channelKey: string) => {
    if (inFlight.current.has(channelKey)) {
      dirty.current.add(channelKey);
      return;
    }
    inFlight.current.add(channelKey);
    try {
      do {
        dirty.current.delete(channelKey);
        const cached = queryClient.getQueryCache().findAll({
          queryKey: getQueryKey(api.chat.channel, { as, channelKey }, "query"),
          type: "active",
        });
        for (const query of cached) {
          const key = query.queryKey;
          // Invalidating an initial fetch can reuse its pre-pulse response.
          // Let any full read finish first, then catch up from that revision.
          if (query.state.fetchStatus === "fetching") await query.promise;
          if (!query.isActive()) continue;
          const held = queryClient.getQueryData<ChannelView>(key);
          const input = (key[1] as { input?: ChannelInput } | undefined)?.input;
          if (!input || !held) {
            void queryClient.invalidateQueries({ queryKey: key });
            continue;
          }
          const fetched = await utils.client.chat.channel.query({
            ...input,
            since: sinceFor(held),
          });
          // A full refresh or loss of access can overtake this request.
          // Never recreate a dropped view with a late response.
          const current = queryClient.getQueryData<ChannelView>(key);
          if (current !== held) {
            if (current && current.revision < fetched.revision)
              dirty.current.add(channelKey);
            continue;
          }
          queryClient.setQueryData<ChannelView>(
            key,
            mergeChannelView(
              current,
              fetched,
              input.limit ?? CHAT_LIMITS.initialMessages,
            ),
          );
        }
      } while (dirty.current.has(channelKey));
    } catch {
      // Lost access, or a network error: fall back to a normal refetch,
      // which shows the error the usual way.
      void utils.chat.channel.invalidate({ as, channelKey });
    } finally {
      inFlight.current.delete(channelKey);
    }
  };

  const subscription = api.chat.live.useSubscription(
    { as },
    {
      enabled,
      onData(pulse) {
        const last = previous.current;
        const changes = chatPulseChanges(last, pulse);
        previous.current = pulse;
        for (const channelKey of changes.drop) {
          queryClient.removeQueries({
            queryKey: getQueryKey(
              api.chat.channel,
              { as, channelKey },
              "query",
            ),
          });
        }
        for (const channelKey of changes.refetch) {
          // Names or roles changed: headers of held messages may be out of
          // date, so fetch whole views. Otherwise only what's new.
          if (changes.rosterChanged) {
            void utils.chat.channel.invalidate({ as, channelKey });
          } else {
            void extend(channelKey);
          }
        }
        // Posting rules come from the pulse. Only a roster or membership
        // change needs fresh labels; a message never changes the mute list.
        if (
          changes.rosterChanged ||
          changes.drop.length ||
          last?.channels.length !== pulse.channels.length
        )
          void utils.chat.status.invalidate({ as });
        if (as === "staff") {
          if (changes.refetch.length || changes.drop.length)
            void utils.chat.moderation.recent.invalidate();
          if (
            changes.rosterChanged ||
            last?.muteRevision !== pulse.muteRevision
          )
            void utils.chat.moderation.mutes.invalidate();
        }
      },
    },
  );

  return { pulse: subscription.data, status: subscription.status };
}
