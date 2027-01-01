/** Écrit les pages dans dist/, à côté des modules compilés par tsc. L'exemple vient des cas de référence. */
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { home, method, missing, sitemap } from "./pages.ts";
import type { Station } from "./src/detour.ts";

const dist = join(import.meta.dirname, "dist");
const cases = JSON.parse(readFileSync(join(import.meta.dirname, "reference/detour_cases.json"), "utf8")) as { now: string; stations: Station[] };
const example = ["26000013", "26000014"].map((id) => cases.stations.find((s) => s.id === id)!);

cpSync(join(import.meta.dirname, "public"), dist, { recursive: true });
const write = (path: string, html: string) => {
  mkdirSync(dirname(join(dist, path)), { recursive: true });
  writeFileSync(join(dist, path), html);
};
write("index.html", home("fr", example, cases.now));
write("en/index.html", home("en", example, cases.now));
write("methode/index.html", method("fr", example, cases.now));
write("en/method/index.html", method("en", example, cases.now));
write("404.html", missing());
write("sitemap.xml", sitemap());
