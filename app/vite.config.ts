import react from "@vitejs/plugin-react";
import { type Plugin, defineConfig, loadEnv } from "vite";

/**
 * The page holds keys, so it may only run its own code and only talk to the
 * hosts it needs. Dev mode is exempt because hot reloading injects scripts.
 */
const csp = (hosts: string[]): Plugin => ({
  name: "csp",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      injectTo: "head-prepend",
      attrs: {
        "http-equiv": "Content-Security-Policy",
        content: [
          "default-src 'self'",
          "script-src 'self'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob:",
          "font-src 'self' data:",
          `connect-src 'self' ${hosts.join(" ")}`,
          "object-src 'none'",
          "base-uri 'none'",
          "form-action 'none'",
        ].join("; "),
      },
    },
  ],
});

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, "VITE_");
  const hosts = [
    env.VITE_RPC_URL || "https://soroban-testnet.stellar.org",
    env.VITE_HORIZON_URL || "https://horizon-testnet.stellar.org",
    "https://friendbot.stellar.org",
    "https://horizon.stellar.org", // the Radar can look an address up on Mainnet
  ].map((u) => new URL(u).origin);
  return {
    plugins: [react(), csp([...new Set(hosts)])],
    build: { target: "es2022", chunkSizeWarningLimit: 1500 },
    server: { port: 5173 },
  };
});
