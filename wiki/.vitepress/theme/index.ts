import DefaultTheme from "vitepress/theme";
import StatGrowth from "./StatGrowth.vue";
import Catalog from "./Catalog.vue";
import type { Theme } from "vitepress";
import "./style.css";

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component("StatGrowth", StatGrowth);
    app.component("Catalog", Catalog);
  },
} satisfies Theme;
