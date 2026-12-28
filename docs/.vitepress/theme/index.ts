import { h } from "vue";
import DefaultTheme from "vitepress/theme";
import MotionToggle from "./MotionToggle.vue";
import "./custom.css";

export default {
  extends: DefaultTheme,
  Layout() {
    return h(DefaultTheme.Layout, null, {
      "layout-top": () =>
        h("div", { class: "gho-scroll-progress", "aria-hidden": "true" }),
      "nav-bar-content-after": () => h(MotionToggle),
    });
  },
};
