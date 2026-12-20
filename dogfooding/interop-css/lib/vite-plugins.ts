import { defineVitePlugin } from "@kamski-js/frontend";
import { vanillaExtractPlugin } from "@vanilla-extract/vite-plugin";
import { unplugin } from "@stylexjs/unplugin";

export const vanillaExtract = defineVitePlugin(() => vanillaExtractPlugin());

export const stylexPlugin = defineVitePlugin(() => unplugin.vite({ useCSSLayers: true }));
