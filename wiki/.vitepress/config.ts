import sections from "../sidebar.json";
import { defineConfig } from "vitepress";
import { execFileSync } from "node:child_process";

export default defineConfig({
  title: "Darkest Terminal Wiki",
  base: "/DarkestTerminal/",
  head: [["link", { rel: "icon", type: "image/svg+xml", href: "/DarkestTerminal/favicon.svg" }]],
  appearance: "force-dark",
  markdown: {
    config(md) {
      // Keep column names beside their values when wide tables stack on phones.
      md.core.ruler.push("wiki-table-labels", state => {
        let headers: string[] = [];
        let column = 0;
        for (const [i, token] of state.tokens.entries()) {
          if (token.type === "table_open") headers = [];
          if (token.type === "th_open") headers.push(state.tokens[i + 1].content);
          if (token.type === "tr_open") column = 0;
          if (token.type === "td_open" && headers.length > 2) token.attrSet("data-field", headers[column++]);
        }
      });
    },
  },
  themeConfig: {
    logo: { src: "/logo.svg", alt: "Darkest Terminal" },
    siteTitle: "Wiki",
    sidebar: [{ text: "Home", link: "/" }, { text: "Skills and passives", link: "/skills" }, ...sections],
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
