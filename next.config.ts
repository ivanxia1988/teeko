import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  ...(process.env.TEEKO_NODE_RUNTIME === "1"
    ? { distDir: ".next-node", typescript: { tsconfigPath: "tsconfig.node.json" } }
    : {}),
  async redirects() {
    return [
      { source: "/", destination: "/topics", permanent: false },
      { source: "/login", destination: "/topics/login", permanent: false },
      { source: "/courses", destination: "/topics", permanent: false },
      { source: "/onboarding", destination: "/topics", permanent: false },
    ];
  },
};

export default nextConfig;
