import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  title: "Field Notes",
  lang: "en",
  site: "https://field-notes.example",
  clientNavigation: true,
  csp: {
    directives: {
      "frame-ancestors": ["'none'"],
      "img-src": ["'self'", "data:"],
    },
  },
});
