import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";
import { SITE_URL } from "./src/content/cta";

export default defineConfig({
  site: SITE_URL,
  output: "static",
  integrations: [react()],
  // Astro 7: `server.port` covers `astro dev`; preview port is CLI-only.
  server: { port: 4870 },
  vite: {
    plugins: [tailwindcss()],
  },
});
