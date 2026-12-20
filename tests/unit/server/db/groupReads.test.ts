import { expect, it, vi } from "vitest";
import { groupReads } from "@/server/db/groupReads";

it("shares queued reads only, isolating other keys and later callers even during a slow read", async () => {
  const read = groupReads<string>();
  let release!: (value: string) => void;
  const load = vi.fn(
    () =>
      new Promise<string>((resolve) => {
        release = resolve;
      }),
  );
  const first = read("game:a", load);
  const second = read("game:a", load);
  const other = read("game:b", async () => "b");
  await other;
  expect(await read("game:a", async () => "after")).toBe("after");
  release("before");
  expect(await Promise.all([first, second, other])).toEqual([
    "before",
    "before",
    "b",
  ]);
  expect(load).toHaveBeenCalledOnce();
});
