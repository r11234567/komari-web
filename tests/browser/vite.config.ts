import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

// Exercise the real TerminalSession component against an isolated synthetic
// transport. This harness never connects to a real panel or managed machine.
export default defineConfig({
  plugins: [react(),tailwindcss()],
  optimizeDeps: {
    // Scan the harness, not the product's virtual @komari-entry. Late
    // optimization reloads the page and destroys in-flight test contexts.
    entries: ["tests/browser/fixtures/terminal.html", "tests/browser/fixtures/account.html", "tests/browser/fixtures/management.html", "tests/browser/fixtures/workbench.html", "tests/browser/fixtures/transport.html", "tests/browser/fixtures/history.html", "tests/browser/fixtures/footer.html", "tests/browser/fixtures/traffic.html", "tests/browser/fixtures/traffic-report.html", "tests/browser/fixtures/ping-alerts.html", "tests/browser/fixtures/billing.html"],
    noDiscovery: true,
    include: [
      "react", "react-dom", "react-dom/client", "@radix-ui/themes", "recharts",
      "@xterm/addon-fit", "@xterm/addon-search", "@xterm/addon-web-links",
      "@xterm/xterm", "i18next", "react-i18next", "sonner", "lucide-react", "dompurify",
      "react-markdown", "remark-gfm", "react-router-dom",
    ],
    holdUntilCrawlEnd: true,
  },
  resolve: {
    alias: [
      { find: "@/api/connect/workspace", replacement: fileURLToPath(new URL("./fixtures/workspace.ts", import.meta.url)) },
      { find: "@/api/connect/trustedCredential", replacement: fileURLToPath(new URL("./fixtures/trusted.ts", import.meta.url)) },
      { find: "@/api/connect/remote", replacement: fileURLToPath(new URL("./fixtures/remote.ts", import.meta.url)) },
      { find: "@", replacement: fileURLToPath(new URL("../../src", import.meta.url)) },
    ],
  },
});
