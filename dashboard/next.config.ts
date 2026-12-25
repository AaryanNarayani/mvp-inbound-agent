import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every page reads live agent data; keep rendering fully dynamic.
  cacheComponents: false,
  // The floating dev badge overlaps the sidebar footer; it adds nothing here.
  devIndicators: false,
  // Keep our hand-written AGENTS.md; Next would otherwise regenerate it on dev start.
  agentRules: false,
  experimental: { agentUpgrade: false },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
