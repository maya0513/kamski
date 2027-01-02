import { defineDirectives } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";
import { Callout } from "./components/Callout.tsx";
import { Divider } from "./components/Divider.tsx";

export default defineDirectives({
  callout: {
    component: Callout,
    escape: "text",
    props: v.object({
      kind: v.string({ pattern: /^[a-z][a-z-]*$/u }),
      title: v.string({ minLength: 1 }),
    }),
  },
  divider: {
    component: Divider,
    escape: "text",
    props: v.object({
      label: v.default(v.string({ minLength: 1 }), "§"),
      level: v.default(v.coerce.number({ int: true, max: 3, min: 1 }), 2),
    }),
  },
});
