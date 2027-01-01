/** Écrit public/apercu-fr.png et apercu-en.png, les images des liens partagés : l'exemple daté de la page d'accueil, en grand.
 * À relancer après un build si l'un d'eux change : npm run apercu (Chromium de Playwright). */
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { BASE } from "./pages.ts";
import { SIZE } from "./share.ts";

const file = (path: string) => new URL(path, import.meta.url);
const browser = await chromium.launch();
for (const [lang, home] of [["fr", "index.html"], ["en", "en/index.html"]] as const) {
  const page = await browser.newPage({ viewport: SIZE, javaScriptEnabled: false });
  await page.route("**/*", (route) => {
    const path = new URL(route.request().url()).pathname.replace(BASE, "/");
    return path === "/" ? route.fulfill({ contentType: "text/html; charset=utf-8", body: readFileSync(file(`dist/${home}`), "utf8").replace("</head>", `<style>
:root { --edge: 48px; }
body { height: 630px; overflow: hidden; }
.skip, .lang, .foot, noscript, form, .aside, .choose, .answer ~ *, .address, .when { display: none !important; }
.top, main { max-width: none; }
.top { min-height: 0; padding-top: 30px; }
.top h1 { font-size: 44px; padding: 0; }
.status { font-size: 25px; min-height: 0; }
.layout { display: block; }
.totems { grid-template-columns: 1fr 1fr; gap: 32px; margin-top: 18px; }
.totem { display: grid; grid-template-columns: 1fr auto; padding: 14px 22px 10px; font-size: 25px; margin-bottom: 24px; }
.totem::before, .totem::after { height: 24px; }
.price { grid-column: 1 / 3; font-size: 150px; }
.fuel { margin: 0; }
.city { align-self: center; }
.sign { margin-right: 0; }
.sign p { min-height: 104px; font-size: 58px; }
.sums dl { padding-top: 14px; gap: 48px; }
.sum dt, .sum small { font-size: 23px; }
.sum dd { font-size: 32px; }
.total dd { font-size: 56px; }
</style></head>`) })
      : route.fulfill({ body: readFileSync(file(`public${path}`)), contentType: path.endsWith(".css") ? "text/css" : path.endsWith(".svg") ? "image/svg+xml" : "font/woff2" });
  });
  await page.goto(`http://apercu.localhost${BASE}`);
  await page.screenshot({ path: file(`public/apercu-${lang}.png`).pathname });
}
await browser.close();
