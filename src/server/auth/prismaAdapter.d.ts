import "@auth/prisma-adapter";

import type { Adapter } from "next-auth/adapters";

import type { PrismaClient } from "@/generated/prisma/client";

declare module "@auth/prisma-adapter" {
  export function PrismaAdapter(prisma: PrismaClient): Adapter;
}
