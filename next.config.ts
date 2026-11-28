import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Native SQLite driver and the Cursor SDK must load from node_modules at runtime.
  serverExternalPackages: ["better-sqlite3", "@cursor/sdk", "@modelcontextprotocol/sdk"],
};

export default nextConfig;
