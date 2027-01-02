import { defineDirectives } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";
import { GuideNote } from "./components/GuideNote.tsx";

export default defineDirectives({
  note: {
    component: GuideNote,
    escape: "text",
    props: v.object({
      kind: v.union([v.literal("info"), v.literal("warning")]),
      title: v.string({ minLength: 1 }),
    }),
  },
});
