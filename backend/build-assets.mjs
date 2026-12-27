import { mkdir, copyFile } from "node:fs/promises";
await mkdir("dist", { recursive: true });
for (const name of ["index.html", "app.js", "lexicon.js", "deep-lexicon.js", "config.js"]) {
  await copyFile(name, `dist/${name}`);
}
console.log("Prepared 5 public website files for Cloudflare Workers.");
