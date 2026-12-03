import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@neondatabase/serverless", "ws"],
  // The Docker image builds with NEXT_OUTPUT=standalone to get a minimal, self-contained
  // server (.next/standalone). It is opt-in so `pnpm build && pnpm start` keeps working as before.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
};

export default nextConfig;
