import heroes from "../sidebar.json";
import { defineConfig } from "vitepress";
import { execFileSync } from "node:child_process";

export default defineConfig({
  title: "Darkest Terminal Wiki",
  base: "/DarkestTerminal/",
  head: [["link", { rel: "icon", type: "image/svg+xml", href: "/DarkestTerminal/favicon.svg" }]],
  appearance: "force-dark",
  themeConfig: {
    logo: { src: "/logo.svg", alt: "Darkest Terminal" },
    siteTitle: "Wiki",
    search: { provider: "local" },
    sidebar: [{ text: "Hero roster", link: "/" }, { text: "Skills and passives", link: "/skills" }, { text: "Heroes", items: heroes }],
    socialLinks: [{ icon: "github", link: "https://github.com/Nhat-TheDev/DarkestTerminal" }],
  },
  vite: {
    plugins: [{
      name: "refresh-game-data",
      configureServer(server) {
        server.watcher.add("../data");
        server.watcher.on("change", path => {
          if (path.endsWith(".json") && path.includes("/data/")) {
            execFileSync("bun", ["run", "wiki:generate"], { cwd: ".." });
          }
        });
      },
    }],
  },
});
