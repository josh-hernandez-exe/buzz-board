import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";

import type { PublicGameState } from "@/types";
import {
  createGame,
  createUser,
  db,
  joinAsGuest,
  requestCaller,
} from "../support/integration";

it("allowlists only current Everyone bodies in the anonymous query and open stream", async () => {
  const { admin, game, gameTeams, host } = await createGame();
  const other = await createGame();
  const guest = await joinAsGuest(game.code, "Private Nickname");
  await guest.player.gameUser.changeTeams({ gameTeamId: gameTeams[0]!.id });
  const teamKey = `team:${gameTeams[0]!.id}`;
  const helper = async (role: "admin" | "moderator") => {
    const user = await createUser(`${role} private account`);
    await db.gameAdmin.create({
      data: { gameId: game.id, role, userId: user.id },
    });
    return requestCaller({ gameId: game.id, user });
  };
  const cohost = await helper("admin");
  const moderator = await helper("moderator");
  const anonymous = requestCaller({});
  const input = { gameId: game.id };
  for (const unauthorized of [
    anonymous,
    guest.player,
    moderator,
    requestCaller({ gameId: game.id, user: other.host }),
  ]) {
    await expect(
      unauthorized.chat.setProjection({ enabled: true }),
    ).rejects.toThrow();
  }
  await expect(
    anonymous.chat.channel({ channelKey: "game" }),
  ).rejects.toThrow();
  await expect(
    anonymous.chat.send({
      channelKey: "game",
      body: "no",
      requestId: randomUUID(),
    }),
  ).rejects.toThrow();
  await admin.chat.setEnabled({ enabled: true });
  await other.admin.chat.setEnabled({ enabled: true });
  await other.admin.chat.setProjection({ enabled: true });
  await other.admin.chat.send({
    channelKey: "game",
    body: "different room",
    requestId: randomUUID(),
  });

  const abort = new AbortController();
  const stream = await requestCaller({ signal: abort.signal }).public.gameState(
    input,
  );
  const received: PublicGameState[] = [];
  const listening = (async () => {
    for await (const state of stream) received.push(state);
  })();
  const shows = async (bodies: string[] | null) => {
    expect(
      (await anonymous.public.currentGameState(input)).projectedChat,
    ).toEqual(bodies);
    await expect
      .poll(() => received.at(-1)?.projectedChat, { timeout: 5000 })
      .toEqual(bodies);
  };
  const staffSay = (body: string) =>
    admin.chat.send({
      as: "staff",
      channelKey: "game",
      body,
      requestId: randomUUID(),
    });
  const teamSay = (body: string) =>
    guest.player.chat.send({
      channelKey: teamKey,
      body,
      requestId: randomUUID(),
    });
  try {
    await shows(null);
    await staffSay("private old Everyone");
    await teamSay("private old team");
    await cohost.chat.setProjection({ enabled: true });
    await shows([]);
    await expect(
      guest.player.chat.send({
        channelKey: "game",
        body: "unwarned draft",
        requestId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    const requestId = randomUUID();
    const sent = await guest.player.chat.send({
      channelKey: "game",
      body: "Fresh public text",
      projectionNoticeShown: true,
      requestId,
    });
    await teamSay("private new team");
    await cohost.chat.setProjection({ enabled: true }); // Retrying "on" doesn't reset the window.
    await shows(["Fresh public text"]);
    const current = await anonymous.public.currentGameState(input);
    for (const payload of [current, ...received]) {
      const wire = JSON.stringify(payload);
      for (const secret of [
        "private old Everyone",
        "private old team",
        "private new team",
        "unwarned draft",
        "Private Nickname",
        guest.gameUser.id,
        guest.token,
        host.id,
        sent.message.id,
        requestId,
        "actorKey",
        "bodyHash",
        "requestId",
        "chatProjectionAfterSequence",
      ])
        expect(wire).not.toContain(secret);
    }
    await moderator.chat.moderation.remove({ messageId: sent.message.id });
    await shows([]);
    await staffSay("clear this");
    await shows(["clear this"]);
    await moderator.chat.moderation.clear({ channelKey: "game" });
    await shows([]);

    await staffSay("before projection off");
    await shows(["before projection off"]);
    await cohost.chat.setProjection({ enabled: false });
    await shows(null);
    await staffSay("between windows");
    await cohost.chat.setProjection({ enabled: true });
    await shows([]);
    await staffSay("before game chat off");
    await shows(["before game chat off"]);
    await admin.chat.setEnabled({ enabled: false });
    await shows(null);
    await admin.chat.setEnabled({ enabled: true });
    await shows([]);
    expect(
      (await anonymous.public.currentGameState({ gameId: other.game.id }))
        .projectedChat,
    ).toEqual(["different room"]);
    const privateChannel = await guest.player.chat.channel({
      channelKey: teamKey,
    });
    expect(privateChannel.messages.map((m) => m.body)).toEqual([
      "private old team",
      "private new team",
    ]);
  } finally {
    abort.abort();
    await listening;
  }
});

it("caps the audience window and excludes expired bodies even before cleanup", async () => {
  const { admin, game } = await createGame();
  await admin.chat.setEnabled({ enabled: true });
  await admin.chat.setProjection({ enabled: true });
  for (const body of ["one", "two", "three", "four", "five"]) {
    await admin.chat.send({
      channelKey: "game",
      body,
      requestId: randomUUID(),
    });
  }
  const snapshot = () =>
    requestCaller({}).public.currentGameState({ gameId: game.id });
  expect((await snapshot()).projectedChat).toEqual([
    "five",
    "four",
    "three",
    "two",
  ]);
  await db.chatMessage.updateMany({
    where: { gameId: game.id, body: "five" },
    data: { createdAt: new Date(0) },
  });
  expect((await snapshot()).projectedChat).toEqual([
    "four",
    "three",
    "two",
    "one",
  ]);
});

it("orders an in-flight unwarned send against opening projection without exposing it", async () => {
  const { admin, game } = await createGame();
  const { player } = await joinAsGuest(game.code);
  await admin.chat.setEnabled({ enabled: true });
  const [send] = await Promise.all([
    player.chat
      .send({
        channelKey: "game",
        body: "private racing draft",
        requestId: randomUUID(),
      })
      .then(
        () => "sent",
        (e: { code: string }) => e.code,
      ),
    admin.chat.setProjection({ enabled: true }),
  ]);
  expect(["sent", "PRECONDITION_FAILED"]).toContain(send);
  expect(
    (await requestCaller({}).public.currentGameState({ gameId: game.id }))
      .projectedChat,
  ).toEqual([]);
});
