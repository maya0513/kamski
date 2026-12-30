import { defineDirectives } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";
import { Callout } from "./components/Callout.tsx";

export default defineDirectives({
  callout: {
    component: Callout,
    escape: "text",
    props: v.object({
      kind: v.string({ pattern: /^[a-z][a-z-]*$/u }),
      title: v.string({ minLength: 1 }),
    }),
  },
});
