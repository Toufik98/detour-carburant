/** Parcours d'acceptation, sur le serveur de test.sh et l'extrait de référence.
 * L'horloge du navigateur est fixée au 31 décembre 2026, 11:40:36 à Paris ; son fuseau est New York (D11).
 * Les stations dont l'état dépend de l'heure de l'import viennent des cas de référence, par interception. */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { FINDINGS } from "../pages.ts";
import type { Station } from "../src/detour.ts";

const cases = JSON.parse(readFileSync(new URL("../reference/detour_cases.json", import.meta.url), "utf8")) as { now: string; stations: Station[] };
const LINK = "#f=26000013&t=26000014&c=Gazole&l=40&k=0.20&km=12&p=1898-1859&d=2026-12-31T11:40";
const from = (id: string, to: string, more = "") => `#f=${id}&t=${to}&c=Gazole&l=40&k=0.20${more}`;

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(cases.now));
  page.on("pageerror", (error) => { throw error; });
});
const ready = (page: Page) => expect(page.locator("#etat")).toContainText(/^Pri(x du|ces from)/);
async function open(page: Page, path = ""): Promise<void> {
  await page.goto(path || "./");
  await ready(page);
}
/** Remplace les fichiers d'un département par des stations des cas de référence. */
async function serve(page: Page, code: string, change: (s: Station) => Station = (s) => s): Promise<void> {
  const stations = cases.stations.filter((s) => s.postcode.startsWith(code)).map(change);
  await page.route(`**/api/v1/departments/${code}/stations`, (route) => route.fulfill({ json: { department: code, stations } }));
  await page.route("**/api/v1/places", (route) => route.fulfill({
    json: stations.map((s) => ({ postcode: s.postcode, city: s.city, department: code, stations: 1 })),
  }));
}
async function choose(page: Page, search: string): Promise<void> {
  await page.getByLabel("Commune ou code postal").fill(search);
  await page.locator("#resultats button").first().click();
  await expect(page.locator("#depart")).toBeFocused();
}
const row = (page: Page, position: number) => page.locator("#liste .way").nth(position - 1);
const verdict = (page: Page) => page.locator("#verdict");

test("D1 et D11, état initial", async ({ page }) => {
  await open(page);
  await expect(page.locator(".totem-from")).toContainText("362 rue Faventines");
  await expect(page.locator(".totem-from")).toContainText("Déclaré le 31 déc. à 09:59");
  await expect(page.locator(".totem-to")).toContainText("162 AVENUE DE PROVENCE");
  await expect(verdict(page)).toHaveText("Rentable sous 7,8 km de détour");
  await expect(page.locator("#calcul")).toContainText(/Économie 1,56\s€/);
  await expect(page.locator("#calcul")).toContainText(/Au mieux 0,38\s€/);
  await expect(page.locator("#curseur")).toHaveValue("5.9");
  await expect(page.locator("#note-km")).toHaveText("Minimum : aller-retour à vol d'oiseau. La route est au moins aussi longue.");
  await expect(row(page, 1).locator(".tag")).toHaveText("La moins chère");
  await expect(page.locator(".tag")).toHaveCount(1);
});

for (const lang of ["", "en/"]) {
  test(`D1, sans JavaScript et sans défilement ${lang}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 360, height: 640 } });
    const page = await context.newPage();
    await page.goto(baseURL + lang);
    await expect(verdict(page)).toHaveText(lang ? "Worth it under 7.8 km of detour" : "Rentable sous 7,8 km de détour");
    for (const part of [".totem-from .price", ".totem-to .price", "#verdict", "#calcul .total"]) await expect(page.locator(part)).toBeInViewport({ ratio: 1 });
    await context.close();
  });
}

test("D2, calcul à la main quand l'API est arrêtée, puis reprise", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.goto("./");
  await expect(page.locator("#etat")).toContainText("Prix indisponibles. Vous pouvez saisir deux prix à la main.");
  await expect(page.locator("#etat")).toContainText("Exemple aux prix du 31 décembre 2026 à 11:40");
  await expect(verdict(page)).toHaveText("Rentable sous 7,8 km de détour");
  await page.getByLabel("Prix au départ").fill("1,90");
  await expect(verdict(page)).toHaveText("Saisissez deux prix pour voir le seuil.");
  await page.getByLabel("Prix à destination").fill("1.85");
  await expect(verdict(page)).toHaveText("Rentable sous 10,0 km de détour");
  const km = page.getByLabel("Kilomètres en plus, aller-retour");
  const cost = page.getByLabel("Coût au kilomètre");
  await km.fill("12");
  await expect(verdict(page)).toHaveText("Vous perdez 0,40 €");
  await km.fill("10");
  await expect(verdict(page)).toHaveText("À l'équilibre");
  await cost.fill("0");
  await expect(verdict(page)).toHaveText("Pas de seuil : vous avez supposé un trajet gratuit");
  await page.getByLabel("Prix à destination").fill("1,93");
  await expect(verdict(page)).toHaveText("Pas moins cher : aucun détour ne rapporte");
  await expect(page.locator("body")).not.toContainText(/infini|NaN/i);
  await page.unroute("**/api/**");
  await page.getByRole("button", { name: "Réessayer" }).click();
  await ready(page);
  await expect(page.locator("#manuel")).toBeHidden();
  await expect(page.locator(".totem-from")).toContainText("362 rue Faventines");
});

test("D3 et D18, perte certaine et aucune rentable", async ({ page }) => {
  await open(page, from("26000016", "26600014"));
  await expect(verdict(page)).toHaveText("Un aller-retour exprès ne peut pas rapporter");
  await expect(page.locator("#calcul")).toContainText(/0,40\s€/);
  await expect(page.locator("#route .stone-km")).toHaveText("2,0");
  await expect(page.locator("#route .straight-text")).toContainText("16,4");
  await expect(page.locator("#encart")).toHaveText("Aucune station proche ne rembourse un aller-retour exprès.");
  await expect(row(page, 1)).toContainText(/−2,88\s€ au mieux/);
});

test("D4, départ sur autoroute", async ({ page }) => {
  await open(page, from("26800007", "26800005"));
  await expect(verdict(page)).toHaveText("Rentable sous 54,2 km de détour");
  await expect(page.locator("#calcul")).toContainText(/Économie 10,84\s€/);
  await expect(page.locator("#calcul")).toContainText("Sortie, péage et temps non comptés");
  await expect(row(page, 1)).toContainText("Les Basseaux");
  await expect(row(page, 3)).toContainText("162 AVENUE DE PROVENCE");
  await expect(page.locator("#liste .way", { hasText: /AUTOROUTE|A7/ })).toHaveCount(0);
});

test("D5, prix anciens", async ({ page }) => {
  await open(page, from("26000007", "26000005"));
  await expect(page.locator(".totem-to")).toContainText("Prix déclaré il y a 7 jours. Vérifiez avant de partir.");
  await expect(page.locator("#liste .way", { hasText: "114 Avenue de la Libération" })).toHaveCount(1);
  await open(page, from("26300005", "26300012"));
  await expect(page.locator("#liste .way", { hasText: "1, Av Dauphiné-Provence" })).toHaveCount(0);
  await expect(page.locator(".apart li", { hasText: "1, Av Dauphiné-Provence" })).toContainText("Prix trop ancien, non classé");
});

test("D6, prix hors norme", async ({ page }) => {
  await serve(page, "26", (s) => s.id === "26000014" ? { ...s, fuels: { ...s.fuels, Gazole: { ...s.fuels.Gazole, price: 0.9, outlier: true } } } : s);
  await open(page);
  await expect(page.locator(".totem-to")).toContainText("BOULEVARD GUSTAVE ANDRE");
  await expect(page.locator(".apart li", { hasText: "162 AVENUE DE PROVENCE" })).toHaveText(/0,900\s€\. Prix inhabituel, non classé/);
  await serve(page, "75");
  await choose(page, "Paris");
  await expect(page.locator(".totem-from")).toContainText("Prix inhabituel, non classé");
  await expect(page.locator(".totem-from .price")).toContainText("2,900");
});

for (const [code, city, until] of [["11", "Narbonne", "1er janvier 2027"], ["18", "Blet", "4 janvier 2027"], ["33", "Cadillac", ""]] as const) {
  test(`D7, fermeture à ${city}`, async ({ page }) => {
    await serve(page, code);
    await open(page);
    await choose(page, city);
    await expect(page.locator("#liste .way")).toHaveCount(0);
    await expect(page.locator(".apart li")).toContainText(`Fermeture annoncée${until && ` jusqu'au ${until}`}`);
    await expect(verdict(page)).toHaveText("Choisissez une station de départ qui affiche un prix.");
  });
}

test("D8, fermeture finie", async ({ page }) => {
  await open(page);
  await choose(page, "06670");
  await expect(page.locator(".totem-from")).toContainText("1,938");
  await expect(page.locator(".totem-from")).not.toContainText("Fermeture");
  await expect(verdict(page)).toHaveText("Aucune station moins chère à 10 km, à vol d'oiseau.");
});

test("D9, ruptures", async ({ page }) => {
  await serve(page, "10");
  await open(page);
  await choose(page, "Lusigny");
  await page.getByRole("radio", { name: "SP95" }).check();
  await expect(page.locator(".apart li")).toContainText("Rupture signalée le 31 décembre");
  await page.getByRole("radio", { name: "GPLc" }).check();
  await expect(page.locator(".totem-from")).toContainText("Carburant non vendu ici");
  await page.unrouteAll();
  await page.goto("./");
  await expect(page.locator(".apart li", { hasText: "Quartier les Rollands" })).not.toContainText("Rupture");
});

test("D13, mise à jour en retard", async ({ page }) => {
  await page.route("**/api/v1/meta", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), stale: true } });
  });
  await open(page);
  await expect(page.locator("#etat strong")).toHaveText("Prix du 31 décembre 2026 à 11:40. Mise à jour en retard.");
  await expect(verdict(page)).toHaveText("Rentable sous 7,8 km de détour");
});

test("D14, lien copié, session neuve, aucune donnée envoyée", async ({ page, context, browser, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const seen: string[] = [];
  const watch = (p: Page) => p.on("request", (r) => seen.push([r.method(), new URL(r.url()).pathname + new URL(r.url()).search, r.postData() ?? "", r.headers().referer ?? ""].join(" ")));
  watch(page);
  await open(page);
  await page.getByLabel("Kilomètres en plus, aller-retour").fill("12");
  await expect(verdict(page)).toHaveText("Vous perdez 0,84 €");
  await page.getByRole("button", { name: "Copier le lien" }).click();
  await expect(page.locator("#lien-etat")).toHaveText("Lien copié.");
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toBe(baseURL + LINK);

  const fresh = await browser.newContext({ timezoneId: "Asia/Tokyo" });
  const other = await fresh.newPage();
  await other.clock.setFixedTime(new Date(cases.now));
  watch(other);
  await other.goto(url);
  await ready(other);
  await expect(verdict(other)).toHaveText("Vous perdez 0,84 €");
  await expect(other.locator("#calcul")).not.toContainText("Au mieux");
  await other.getByRole("button", { name: "Utiliser les prix actuels" }).click();
  await expect(verdict(other)).toHaveText("Vous perdez 0,84 €");
  await other.locator("#langue").click();
  await expect(other.locator("#verdict")).toHaveText("You lose €0.84");
  await fresh.close();

  const base = new URL(baseURL!).pathname;
  const allowed = new RegExp(`^GET ${base}(en/|style\\.css|favicon\\.svg|curseur(-minimum)?\\.svg|fonts/[\\w.-]+|app/\\w+\\.js|api/v1/(meta|places|departments/\\d\\d/stations))?  [^?#]*$`);
  expect(seen.length).toBeGreaterThan(15);
  expect(seen.filter((line) => !allowed.test(line))).toEqual([]);
});

test("lien : prix vus différents, station disparue, lien abîmé", async ({ page }) => {
  await open(page, LINK.replace("1898-1859", "1950-1800"));
  await expect(page.locator("#etat")).toContainText("Prix du 31 décembre 2026 à 11:40.");
  await expect(page.locator(".totem-from .price")).toContainText("1,950");
  await expect(verdict(page)).toHaveText("Vous gagnez 3,60 €");
  await page.getByRole("button", { name: "Utiliser les prix actuels" }).click();
  await expect(verdict(page)).toHaveText("Vous perdez 0,84 €");
  await open(page, LINK.replace("t=26000014", "t=26000099"));
  await page.reload();
  await expect(page.locator("#etat")).toContainText("Une station de ce lien n'est plus dans le fichier.");
  await expect(verdict(page)).toHaveText("Vous perdez 0,84 €");
  await open(page, "#f=26000013&t=x");
  await page.reload();
  await expect(page.locator("#etat")).toContainText("Ce lien est incomplet : voici le cas de départ.");
});

test("D16 et D17, la moins chère fait perdre, la saisie change le rang", async ({ page }) => {
  await open(page);
  await choose(page, "bourg les valence");
  await page.locator("#depart").selectOption("26500004");
  const expected = [["BOULEVARD GUSTAVE ANDRE", "+0,96"], ["Les Chabanneries", "+0,69"]] as const;
  const check = async () => {
    for (const [i, [address, balance]] of expected.entries()) {
      await expect(row(page, i + 1)).toContainText(address);
      await expect(row(page, i + 1)).toContainText(balance);
      await expect(row(page, i + 1)).toContainText("au mieux");
    }
    await expect(page.locator("#encart")).toContainText(/au mieux, −0,20\s€ contre \+0,96\s€ ici/);
  };
  await check();
  await expect(page.locator("#liste .way", { hasText: "La moins chère" })).toContainText("RN7");
  await expect(verdict(page)).toHaveText("Rentable sous 9,2 km de détour");

  await page.getByLabel("Kilomètres en plus, aller-retour").fill("12");
  await expect(verdict(page)).toHaveText("Vous perdez 0,56 €");
  await expect(page.locator("#note-km")).toHaveText("Vos kilomètres, pour cette station seulement.");
  await expect(page.locator("#calcul")).not.toContainText("Au mieux");
  await expect(row(page, 1)).toContainText("Les Chabanneries");
  await expect(row(page, 1)).toContainText(/3,8\s+km au minimum/);
  const typed = page.locator("#liste .way", { hasText: "GUSTAVE ANDRE" });
  await expect(typed).toContainText(/−0,56\s€/);
  await expect(typed).not.toContainText("au mieux");
  await page.getByRole("button", { name: "Revenir au minimum" }).click();
  await check();
  await page.getByRole("button", { name: "Voir la moins chère" }).click();
  await expect(page.locator(".totem-to")).toContainText("RN7");
  await expect(verdict(page)).toBeFocused();
});

test("D15, clavier seul à 360 px", async ({ page }) => {
  await open(page);
  const press = async (key: string, until: string) => {
    for (let i = 0; i < 60; i++) {
      if (await page.evaluate((selector) => document.activeElement?.matches(selector) ?? false, until)) return;
      await page.keyboard.press(key);
    }
    throw new Error(`${until} hors d'atteinte`);
  };
  await press("Tab", "#curseur");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#curseur")).toHaveValue("6");
  await expect(page.locator("#curseur")).toHaveAttribute("aria-valuetext", /^6\skm\. Vous gagnez 0,36\s€$/);
  await expect(page.locator("#calcul")).not.toContainText("Au mieux");
  await press("Tab", "#minimum");
  await page.keyboard.press("Enter");
  await expect(page.locator("#calcul")).toContainText("Au mieux");
  await press("Tab", "#changer");
  await page.keyboard.press("Enter");
  await expect(page.locator("#recherche")).toBeFocused();
  await page.keyboard.type("bourg les val");
  await expect(page.locator("#resultats button")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.locator("#depart")).toBeFocused();
  await press("Tab", ".way");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(verdict(page)).toBeFocused();
  await expect(verdict(page)).toBeInViewport({ ratio: 1 });
});

for (const width of [320, 360, 768, 1100, 1440]) {
  test(`D15, aucun débordement à ${width} px, cibles de 44 px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ["./", "./en/", "./methode/", "./en/method/"]) {
      await page.goto(path);
      if (!path.includes("eth")) await ready(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
      const cut = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".price, .totem p, #verdict, .way span, .box, .button")]
        .filter((e) => e.offsetParent && !e.classList.contains("visually-hidden") && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline").map((e) => e.className || e.id));
      expect(cut, path).toEqual([]);
      const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main button, main select, main input, .lang, summary, .fuels label")]
        .filter((e) => e.offsetParent && e.getBoundingClientRect().height < 43.5).map((e) => `${e.id || e.className} ${e.getBoundingClientRect().height}`));
      expect(small, path).toEqual([]);
    }
  });
}

test("mouvement réduit", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe("auto");
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test("latence : l'exemple daté reste lisible, la saisie est gardée", async ({ page }) => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/v1/meta", async (route) => { await gate; await route.continue(); });
  await page.goto("./");
  await expect(page.locator("#etat")).toContainText("Exemple aux prix du 31 décembre 2026 à 11:40. Chargement des prix actuels…");
  await page.getByLabel("Kilomètres en plus, aller-retour").fill("4,5");
  await expect(page.locator("#note-km")).toHaveText("Moins que le vol d'oiseau : possible si la station est sur votre trajet.");
  release();
  await ready(page);
  await expect(page.getByLabel("Kilomètres en plus, aller-retour")).toHaveValue("4,5");
  await expect(verdict(page)).toHaveText("Vous gagnez 0,66 €");
});

test("saisie refusée, zone vide", async ({ page }) => {
  await open(page);
  await page.getByLabel("Litres").fill("-4");
  await expect(page.locator("#litres-erreur")).toHaveText("Entre 1 et 1 000 litres.");
  await expect(page.locator("#calcul")).toContainText("40 L");
  await page.getByLabel("Commune ou code postal").fill("zzzz");
  await expect(page.locator("#recherche-etat")).toHaveText("Aucune station pour cette recherche. Essayez un code postal voisin.");
});

test("constats, export et D10", async ({ page, request }) => {
  const { findings } = await (await request.get("api/v1/meta")).json();
  expect(FINDINGS).toEqual({ stations: findings.stations_with_cheaper_neighbour, losing: findings.trips[0].losing, otherPays: findings.trips[0].other_neighbour_pays,
    percent: String(findings.trips[0].percent).replace(".", ","), percentAt10: String(findings.trips[1].percent).replace(".", ","), older: String(findings.percent_older_than_7_days).replace(".", ",") });
  await open(page);
  const waiting = page.waitForEvent("download");
  await page.getByRole("link", { name: "Télécharger le CSV" }).click();
  expect((await waiting).suggestedFilename()).toBe("prix-carburants-26.csv");
  await page.getByLabel("Commune ou code postal").fill("99999");
  await expect(page.locator("#resultats button")).toHaveCount(0);
});
