import { PrismaClient } from "@prisma/client";
import { installProgramScope } from "./programScope";

declare global {
  var __prisma: PrismaClient | undefined;
}

export const prisma = globalThis.__prisma ?? new PrismaClient();

installProgramScope(prisma);

if (process.env.NODE_ENV !== "production") {
  globalThis.__prisma = prisma;
}
