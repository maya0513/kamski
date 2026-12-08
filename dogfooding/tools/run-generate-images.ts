import { generateImages } from "./generate-images.ts";

const written = generateImages("images");
console.log(`generated ${written.length} images in images/`);
