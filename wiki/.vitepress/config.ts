import sections from "../sidebar.json";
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
    search: {
      provider: "local",
      options: {
        _render(source, env, md) {
          const html = md.render(source.replace(/^::: details Spoilers[^\n]*\n[\s\S]*?^:::$/gm, ""), env);
          return env.frontmatter?.search === false ? "" : html;
        },
      },
    },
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
