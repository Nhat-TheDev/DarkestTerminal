import DefaultTheme from "vitepress/theme";
import StatGrowth from "./StatGrowth.vue";
import Catalog from "./Catalog.vue";
import type { Theme } from "vitepress";
import WikiSearch from "./WikiSearch.vue";
import { h } from "vue";
import "./style.css";

export default {
  extends: DefaultTheme,
  Layout: () => h(DefaultTheme.Layout, null, { "nav-bar-content-before": () => h(WikiSearch) }),
  enhanceApp({ app }) {
    app.component("WikiSearch", WikiSearch);
    app.component("StatGrowth", StatGrowth);
    app.component("Catalog", Catalog);
  },
} satisfies Theme;
