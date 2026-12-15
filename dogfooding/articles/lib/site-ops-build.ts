import { defineBuildPlugin, type PluginBuildContext } from "@kamski-js/frontend";

interface SiteOpsBuildOptions {
  disallow: string[];
}

function disallowPaths(options: SiteOpsBuildOptions): string[] {
  if (
    !Array.isArray(options.disallow) ||
    options.disallow.some((path) => typeof path !== "string" || !path.startsWith("/"))
  ) {
    throw new TypeError("site-ops build options disallow must be an array of absolute paths");
  }
  return options.disallow;
}

function robotsText(context: PluginBuildContext, disallow: string[]): string {
  const lines = ["User-agent: *", ...disallow.map((path) => `Disallow: ${path}`)];
  if (context.site !== undefined) {
    lines.push(`Sitemap: ${context.site}/sitemap.xml`);
  }
  return `${lines.join("\n")}\n`;
}

function llmsText(context: PluginBuildContext): string {
  const lines = [`# ${context.title}`, "", "## Pages", ""];
  for (const page of context.pages) {
    lines.push(`- ${context.site ?? ""}${page}`);
  }
  return `${lines.join("\n")}\n`;
}

export default defineBuildPlugin<SiteOpsBuildOptions>((options) => {
  const disallow = disallowPaths(options);
  return {
    outputs: [
      { content: (context) => robotsText(context, disallow), path: "/robots.txt" },
      { content: (context) => llmsText(context), path: "/llms.txt" },
    ],
  };
});
