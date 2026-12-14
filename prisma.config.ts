import "dotenv/config";
import { definePrismaConfig } from "prisma/config";
import {
  defineConfig,
  postgres16,
  postgresDriver,
} from "@prisma/orm-postgres/config";

export default definePrismaConfig({
  orm: defineConfig({
    contract: {
      path: "prisma/contract.prisma",
      requiredCapabilities: [...postgres16, ...postgresDriver],
    },
    output: "src/server/db/prisma",
    migrations: { dir: "prisma/migrations" },
    db: {
      connection: process.env.DATABASE_URL,
    },
  }),
});
