/** Parcours d'acceptation, sur le serveur de test.sh et l'extrait de référence.
 * L'horloge du navigateur est fixée au 31 décembre 2026, 11:40:36 à Paris ; son fuseau est New York (D11).
 * Les stations dont l'état dépend de l'heure de l'import viennent des cas de référence, par interception. */
import { readFileSync } from "node:fs";
import { expect, type Page, type Route, test } from "@playwright/test";
import { FINDINGS } from "../pages.ts";
import type { Station } from "../src/detour.ts";

const cases = JSON.parse(readFileSync(new URL("../reference/detour_cases.json", import.meta.url), "utf8")) as { now: string; stations: Station[] };
const LINK = "#f=26000013&t=26000014&c=Gazole&l=40&k=0.20&km=12&p=1898-1859&d=2026-12-31T11:40&u=2026-12-31T08:59:36Z~2026-12-30T23:01:00Z";
const from = (id: string, to: string, more = "") => `#f=${id}&t=${to}&c=Gazole&l=40&k=0.20${more}`;

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(cases.now));
  page.on("pageerror", (error) => { throw error; });
});
const ready = (page: Page) => expect(page.locator("#reponse")).toHaveAttribute("data-phase", "ready");
async function open(page: Page, path = ""): Promise<void> {
  await page.goto(path || "./");
  await ready(page);
}
/** Remplace les fichiers d'un département par des stations des cas de référence. */
async function serve(page: Page, code: string, change: (s: Station) => Station = (s) => s): Promise<void> {
  const stations = cases.stations.filter((s) => s.postcode.startsWith(code)).map(change);
  await page.route(`**/api/v1/departments/${code}/stations`, (route) => route.fulfill({ json: { department: code, file_time: cases.now, stations } }));
  await page.route("**/api/v1/places", (route) => route.fulfill({
    json: stations.map((s) => ({ postcode: s.postcode, city: s.city, department: code, stations: 1 })),
  }));
}
async function choose(page: Page, search: string): Promise<void> {
  await page.getByLabel("Commune ou code postal").fill(search);
  await page.locator("#resultats button").first().click();
  // Le verdict s'il y en a un, sinon le choix d'une station.
  await expect(page.locator("#verdict:focus, #depart:focus")).toHaveCount(1);
}
/** Somme des déplacements de la page depuis son ouverture. */
const watchShift = (page: Page) => page.addInitScript(() => {
  Object.assign(window, { shift: 0 });
  new PerformanceObserver((list) => { for (const e of list.getEntries() as (PerformanceEntry & { value: number })[]) (window as unknown as { shift: number }).shift += e.value; }).observe({ type: "layout-shift", buffered: true });
});
const shift = (page: Page) => page.evaluate(() => (window as unknown as { shift: number }).shift);
/** Change l'état du fichier que donne l'API : fermetures d'il y a tant d'heures, prix en retard. */
const meta = (page: Page, change: () => { closures_file_time?: string; stale?: boolean }) => page.route("**/api/v1/meta", async (route) => {
  const response = await route.fetch();
  await route.fulfill({ response, json: { ...await response.json(), ...change() } });
});
const hoursAgo = (hours: number) => new Date(Date.parse(cases.now) - hours * 3_600_000).toISOString();
const down = (page: Page, path = "**/api/**") => page.route(path, (route) => route.fulfill({ status: 503, json: {} }));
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
  await expect(page.locator("#etat")).toContainText("Prix indisponibles. Réessayer Saisir deux prix à la main");
  await page.getByRole("button", { name: "Saisir deux prix à la main" }).click();
  await expect(page.getByLabel("Prix au départ")).toBeFocused();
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
  await page.locator("#suite summary").click();
  await expect(page.locator("#liste .way", { hasText: "114 Avenue de la Libération" })).toHaveCount(1);
  await open(page, from("26300005", "26300012"));
  await expect(page.locator("#liste .way", { hasText: "1, Av Dauphiné-Provence" })).toHaveCount(0);
  await expect(page.locator(".apart li", { hasText: "1, Av Dauphiné-Provence" })).toContainText("Prix trop ancien, non classé");
});

test("D6, prix hors norme", async ({ page }) => {
  await serve(page, "26", (s) => s.id === "26000014" ? { ...s, fuels: { ...s.fuels, Gazole: { ...s.fuels.Gazole, price: 0.9, outlier: true } } } : s);
  await open(page);
  await expect(page.locator(".totem-to")).toContainText("BOULEVARD GUSTAVE ANDRE");
  await expect(page.locator(".apart li", { hasText: "162 AVENUE DE PROVENCE" })).toHaveText(/0,900\s€ du 31 déc\. Prix inhabituel, non classé/);
  await serve(page, "75");
  // Son prix a aussi plus de 30 jours : le site ne la propose pas, le visiteur peut la choisir.
  await choose(page, "Paris");
  await expect(verdict(page)).toHaveText("Aucun départ au prix valable à 10 km");
  await page.locator("#depart").selectOption("75007003");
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
    await expect(verdict(page)).toHaveText("Aucun départ au prix valable à 10 km");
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
  await expect(page.locator("#depart option", { hasText: "Carburant non vendu ici" })).toHaveCount(1);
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
  await expect(page.locator("#etat strong")).toHaveText("Prix du 31 décembre 2026 à 11:40, heure de Paris. Mise à jour en retard.");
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
  const allowed = new RegExp(`^GET ${base}(en/|lien\\.js|style\\.css|favicon\\.svg|curseur(-minimum)?\\.svg|fonts/[\\w.-]+|app/\\w+\\.js|api/v1/(meta|places|departments/\\d\\d/stations))?  [^?#]*$`);
  expect(seen.length).toBeGreaterThan(15);
  expect(seen.filter((line) => !allowed.test(line))).toEqual([]);
});

test("lien : prix vus différents, station disparue, lien abîmé", async ({ page }) => {
  await open(page, LINK.replace("1898-1859", "1950-1800"));
  await expect(page.locator("#etat")).toContainText("Prix partagés par un lien, lus dans le fichier du 31 décembre 2026 à 11:40, heure de Paris.");
  await expect(page.locator("#etat")).toContainText("Depuis, au moins un prix a changé ou a été redéclaré.");
  await expect(page.locator(".totem-from .price")).toContainText("1,950");
  await expect(page.locator(".totem-from")).toContainText("Prix actuel : 1,898 €, déclaré le 31 déc. à 09:59");
  await expect(verdict(page)).toHaveText("Vous gagnez 3,60 €");
  await page.getByRole("button", { name: "Utiliser les prix actuels" }).click();
  await expect(verdict(page)).toHaveText("Vous perdez 0,84 €");
  await open(page, LINK.replace("t=26000014", "t=26000099"));
  await page.reload();
  await expect(page.locator("#etat")).toContainText("Une station de ce lien n'est plus dans le fichier. Les prix partagés restent affichés ; vous pouvez en choisir une autre.");
  await expect(verdict(page)).toHaveText("Aucun détour utile : station absente du fichier actuel");
  await expect(page.locator(".totem-to")).toContainText("Déclaré le 31 déc. à 00:01");
  await expect(page.locator("#calcul")).toBeEmpty();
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
  await expect(verdict(page)).toBeFocused();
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
  await expect(page.locator("#etat")).toContainText("Exemple aux prix du 31 décembre 2026 à 11:40, heure de Paris. Chargement des prix actuels…");
  await page.getByLabel("Kilomètres en plus, aller-retour").fill("4,5");
  await expect(page.locator("#note-km")).toHaveText("Moins que le vol d'oiseau : possible si la station est sur votre trajet.");
  release();
  await ready(page);
  await expect(page.getByLabel("Kilomètres en plus, aller-retour")).toHaveValue("4,5");
  await expect(verdict(page)).toHaveText("Rentable sous 7,8 km de détour");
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

// ------------------------------------------------------------------ défauts trouvés par la recette
const priced = (s: Station, fuel: "Gazole" | "GPLc", change: object): Station => ({ ...s, fuels: { ...s.fuels, [fuel]: { ...s.fuels[fuel], ...change } } });
const narrow = (text: string) => text.replace(/\s+/g, " ").trim();
const neighbour = { ...cases.stations.find((s) => s.id === "11100017")!, id: "11100099", address: "1 rue Voisine", closure: null,
  fuels: { ...cases.stations.find((s) => s.id === "11100017")!.fuels, Gazole: { status: "priced" as const, price: 2.089, updated_at: "2026-12-31T08:00:00+01:00", outlier: false } } };
/** Narbonne : 11100017, fermée jusqu'au 1er janvier, et une voisine ouverte et plus chère. */
const narbonne = (page: Page) => page.route("**/api/v1/departments/11/stations", (route) => route.fulfill({
  json: { department: "11", file_time: cases.now, stations: [cases.stations.find((s) => s.id === "11100017"), neighbour] } }));

test("B1, le destinataire lit l'âge et l'avertissement de l'expéditeur", async ({ page, context, browser }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const old = (s: Station) => s.id === "26000013" ? priced(s, "GPLc", { price: 1.069, updated_at: "2026-10-08T09:44:00+02:00" })
    : s.id === "26000020" ? priced(s, "GPLc", { price: 1.065, updated_at: "2026-12-24T07:29:51+01:00" }) : s;
  await serve(page, "26", old);
  await open(page);
  await page.getByRole("radio", { name: "GPLc" }).check();
  // Le site propose un départ au prix valable : l'ancien est un choix du visiteur.
  await expect(page.locator(".totem-from")).not.toContainText("Prix trop ancien");
  await page.locator("#depart").selectOption("26000013");
  await page.locator('#mieux [data-to="26000020"]').click();
  const totems = narrow(await page.locator("#totems").innerText());
  expect(totems).toContain("Déclaré le 8 oct. à 09:44 Prix trop ancien, non classé");
  expect(totems).toContain("Prix déclaré il y a 7 jours. Vérifiez avant de partir.");
  await page.getByRole("button", { name: "Copier le lien" }).click();
  const url = await page.evaluate(() => navigator.clipboard.readText());

  const fresh = await browser.newContext({ timezoneId: "Asia/Tokyo", viewport: { width: 360, height: 740 } });
  const other = await fresh.newPage();
  await other.clock.setFixedTime(new Date(cases.now));
  await serve(other, "26", old);
  await other.goto(url);
  await ready(other);
  await expect(other.locator("#etat")).toContainText("Ils n'ont pas changé depuis.");
  expect(narrow(await other.locator("#totems").innerText())).toBe(totems);
  // Sans l'API, le lien suffit : dates, avertissements et saisie à la main (G4).
  await other.unrouteAll();
  await other.route("**/api/**", (route) => route.abort());
  await other.reload();
  await expect(other.locator(".caution")).toContainText("Prix actuels indisponibles");
  for (const part of ["Déclaré le 8 oct. à 09:44", "Prix trop ancien, non classé", "Prix déclaré il y a 7 jours"]) await expect(other.locator("#totems")).toContainText(part);
  await fresh.close();
});

test("B1, lien : fermeture, prix redéclaré, date absente, autre année", async ({ page }) => {
  await narbonne(page);
  const link = "#f=11100099&t=11100017&c=Gazole&l=40&k=0.20&p=2089-1968&d=2026-12-31T11:40";
  await open(page, `${link}&u=2026-12-31T07:00:00Z~2026-12-18T09:08:55Z`);
  await expect(page.locator(".totem-to")).toContainText("Déclaré le 18 déc. à 10:08");
  await expect(page.locator(".totem-to")).toContainText("Fermeture annoncée jusqu'au 1er janvier 2027");
  await expect(page.locator(".totem-to")).toContainText("Prix déclaré il y a 13 jours. Vérifiez avant de partir.");
  await expect(verdict(page)).toHaveText("Aucun détour utile : fermeture annoncée jusqu'au 1er janvier 2027");
  await page.goto("about:blank");
  await open(page, link);
  await expect(page.locator(".totem-from")).toContainText("Date du prix inconnue");
  await page.goto("about:blank");
  await page.clock.setFixedTime(new Date("2027-01-06T10:00:00+01:00"));
  await open(page, LINK);
  await expect(page.locator(".totem-from")).toContainText("Déclaré le 31 déc. 2026 à 09:59");
});

test("G1, aucune promesse vers une station fermée ou en rupture", async ({ page }) => {
  await narbonne(page);
  await open(page, from("11100099", "11100017"));
  await expect(verdict(page)).toHaveText("Aucun détour utile : fermeture annoncée jusqu'au 1er janvier 2027");
  for (const part of ["#calcul", "#route", "#annonce"]) await expect(page.locator(part)).not.toContainText(/au mieux|on gagne|rentable/i);
  await page.goto("about:blank");
  await open(page, from("11100017", "11100099"));
  await expect(verdict(page)).toHaveText("Départ à changer : fermeture annoncée jusqu'au 1er janvier 2027");
  // Prix qui n'est plus communiqué, d'un côté puis de l'autre, avec un lien puis sans prix partagés.
  for (const [id, text] of [["26000014", "Aucun détour utile : prix non communiqué"], ["26000013", "Départ à changer : prix non communiqué"]] as const) {
    await serve(page, "26", (s) => s.id === id ? { ...s, fuels: { ...s.fuels, Gazole: { status: "unknown" } } } : s);
    for (const link of [LINK, from("26000013", "26000014")]) {
      await page.goto("about:blank");
      await open(page, link);
      await expect(verdict(page)).toHaveText(text);
    }
  }
  await page.goto("about:blank");
  await open(page, LINK.replace("f=26000013", "f=26000099"));
  await expect(verdict(page)).toHaveText("Départ à changer : station absente du fichier actuel");
  // Rupture survenue depuis l'envoi du lien, puis lien sans prix.
  await serve(page, "26", (s) => s.id === "26000014" ? { ...s, fuels: { ...s.fuels, Gazole: { status: "shortage", since: "2026-12-31T08:14:20+01:00" } } } : s);
  for (const link of [LINK, from("26000013", "26000014")]) {
    await page.goto("about:blank");
    await open(page, link);
    await expect(verdict(page)).toHaveText("Aucun détour utile : rupture signalée le 31 décembre");
  }
});

test("G2, l'heure affichée est celle du fichier des prix", async ({ page }) => {
  const file = (time: string, price: number) => ({ department: "26", file_time: time, stations: cases.stations.filter((s) => s.postcode.startsWith("26")).map((s) => s.id === "26000013" ? priced(s, "Gazole", { price }) : s) });
  await page.route("**/api/v1/meta", (route) => route.fulfill({ json: { file_time: "2026-12-31T13:40:36+01:00", stale: false, sample: false } }));
  // Le premier appel rend l'ancien fichier, comme le ferait le cache ; la revalidation rend le nouveau.
  let updated = true;
  let calls = 0;
  await page.route("**/api/v1/departments/26/stations", (route) => route.fulfill({ json: ++calls > 1 && updated
    ? file("2026-12-31T13:40:36+01:00", 1.998) : file("2026-12-31T11:40:36+01:00", 1.898) }));
  await open(page);
  await expect(page.locator("#etat")).toContainText("à 13:40");
  await expect(page.locator(".totem-from .price")).toContainText("1,998");
  updated = false;
  await page.reload();
  await ready(page);
  await expect(page.locator("#etat")).toContainText("à 11:40");
  await expect(page.locator(".totem-from .price")).toContainText("1,898");
});

test("G3, recherche : le compte affiché et la suite ; M4, outre-mer", async ({ page }) => {
  await page.route("**/api/v1/places", (route) => route.fulfill({ json: Array.from({ length: 20 }, (_, i) => ({ postcode: String(75001 + i), city: "Paris", department: "75", stations: 1 })) }));
  await open(page);
  const field = page.getByLabel("Commune ou code postal");
  await field.fill("paris");
  await expect(page.locator("#recherche-etat")).toHaveText("6 communes affichées sur 20. Un code postal précise la recherche.");
  await page.getByRole("button", { name: "Voir les 12 suivantes" }).click();
  await expect(page.locator("#resultats [data-place]")).toHaveCount(18);
  await expect(page.locator("#resultats [data-place]").nth(6)).toBeFocused();
  await page.getByRole("button", { name: "Voir les 2 suivantes" }).click();
  await expect(page.locator("#recherche-etat")).toHaveText("20 communes trouvées");
  await field.fill("97400");
  await expect(page.locator("#recherche-etat")).toContainText("Le fichier officiel ne contient aucune station d'outre-mer.");
});

test("G4 et M8, département en échec : saisie à la main, message situé, focus", async ({ page }) => {
  await open(page);
  let down = true;
  await page.route("**/api/v1/departments/06/stations", (route) => down ? route.abort() : route.continue());
  await page.getByLabel("Commune ou code postal").fill("06670");
  await page.locator("#resultats button").first().click();
  await expect(page.locator("#etat")).toContainText(/Prix indisponibles pour 06670 colomars/i);
  await expect(page.locator("#etat")).toContainText("En attendant, le calcul précédent reste affiché.");
  const again = page.getByRole("button", { name: "Réessayer" });
  await expect(again).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(again).toBeFocused();
  await page.getByLabel("Prix au départ").fill("1,90");
  await page.getByLabel("Prix à destination").fill("1,85");
  await expect(verdict(page)).toHaveText("Rentable sous 10,0 km de détour");
  down = false;
  await again.click();
  await ready(page);
  await expect(page.locator(".totem-from")).toContainText("1,938");
  await expect(verdict(page)).toBeFocused();
  await expect(page.locator("#manuel")).toBeHidden();
});

test("G4, lien ouvert sans API : saisir, effacer, retrouver les prix du lien", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.goto(`./${LINK}`);
  await page.getByLabel("Prix au départ").fill("1,90");
  await page.getByLabel("Prix à destination").fill("1,85");
  await expect(page.locator("#etat")).not.toContainText("Prix partagés");
  await expect(page.locator(".totem-from")).toContainText("Prix saisi");
  await page.getByLabel("Prix au départ").fill("");
  await page.getByLabel("Prix à destination").fill("");
  await expect(page.locator("#etat")).toContainText("Prix partagés");
  await expect(verdict(page)).toHaveText("Vous perdez 0,84 €");
  // Stations inconnues sans l'API : changer de carburant quitte le lien, restent les deux champs, pas un chargement sans fin.
  await page.goto("about:blank");
  await page.goto(`./${from("26500004", "26000016")}&p=1905-1859&d=2026-12-31T11:40`);
  await expect(page.locator(".totem-from")).toContainText("Station 26500004");
  await page.getByRole("radio", { name: "E10" }).check();
  await expect(verdict(page)).toHaveText("Saisissez deux prix pour voir le seuil.");
  // Une recherche en échec ne promet pas de champs.
  await page.unrouteAll();
  await page.route("**/api/v1/places", (route) => route.abort());
  await page.reload();
  await ready(page);
  await page.getByLabel("Commune ou code postal").fill("lyon");
  await expect(page.locator("#recherche-etat")).toHaveText("Recherche indisponible. Réessayez dans un instant.");
});

test("G5, impression en noir sur blanc", async ({ page }) => {
  await open(page);
  await page.emulateMedia({ media: "print" });
  for (const path of ["./", "./methode/"]) {
    await page.goto(path);
    const pale = await page.evaluate(() => {
      const light = (color: string) => { const [r, g, b] = color.match(/[\d.]+/g)!.map((v) => { const c = Number(v) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
      return [...document.querySelectorAll<HTMLElement>("body *")].filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
        .filter((e) => { const style = getComputedStyle(e); return 1.05 / (light(e instanceof SVGElement ? style.fill : style.color) + 0.05) < 7; }).map((e) => `${e.id || e.className || e.tagName} ${e.textContent!.slice(0, 20)}`);
    });
    expect(pale, path).toEqual([]);
  }
  await expect(page.locator(".lang")).toBeHidden();
});

test("G6, un pas de curseur ne redessine que ce qui change", async ({ page }) => {
  await open(page, from("26000007", "26000014"));
  await expect(page.locator("#suite summary")).toBeVisible();
  const count = () => page.evaluate(async () => {
    const added: string[] = [];
    const watch = new MutationObserver((records) => { for (const r of records) for (const n of r.addedNodes) if (n instanceof Element) added.push(`${(r.target as Element).id || (r.target as Element).className || r.target.nodeName}`); });
    watch.observe(document.body, { childList: true, subtree: true });
    const cursor = document.querySelector<HTMLInputElement>("#curseur")!;
    for (const type of ["input", "change"]) { if (type === "input") cursor.stepUp(); cursor.dispatchEvent(new Event(type, { bubbles: true })); }
    await new Promise((done) => setTimeout(done));
    return added;
  });
  await count();
  const added = await count();
  expect(added.filter((name) => /totems|carburants|depart|etat|route|tableau|liste-suite/.test(name))).toEqual([]);
  expect(added.length).toBeLessThan(20);
  // La suite est écrite dès le clic, avant même que le volet s'ouvre, puis reste juste.
  const [shown, rest] = await page.evaluate(() => {
    const summary = document.querySelector<HTMLElement>("#suite summary")!;
    summary.click();
    return [document.querySelectorAll("#reste .way").length, Number(/\d+/.exec(summary.textContent!)![0])];
  });
  expect(shown).toBe(rest);
  const balances = await page.locator("#liste .way .amount").allInnerTexts();
  const values = balances.map((text) => Number(text.replace("−", "-").replace(",", ".").match(/[+-]?[\d.]+/)![0]));
  expect(values.length).toBeGreaterThan(8);
  expect(values).toEqual([...values].sort((a, b) => b - a));
  expect(await page.locator("#liste .rank").allInnerTexts()).toEqual(values.map((_, i) => String(i + 1)));
});

for (const width of [360, 768, 1440]) for (const lang of ["", "en/"]) test(`M1, un lien ne déplace pas la page en se chargeant, ${width} px ${lang}`, async ({ page }) => {
  await page.setViewportSize({ width, height: width === 360 ? 640 : 900 });
  await watchShift(page);
  await page.route("**/api/v1/departments/**", async (route) => { await new Promise((done) => setTimeout(done, 400)); await route.continue(); });
  for (const link of [
    "", from("26500004", "26000016"), from("26000013", "26000014"), LINK, LINK.replace("1898", "1888"), ...["", "&km=2", "&km=7", "&km=12"].map((typed) => `${from("26500004", "26000016")}${typed}&p=1905-1859&d=2026-12-31T11:40&u=2026-12-29T10:54:02Z~2026-12-30T23:01:00Z`)]) {
    await page.goto("about:blank");
    await open(page, `./${lang}${link}`);
    await page.waitForTimeout(200);
    expect(await shift(page), link).toBeLessThan(0.1);
  }
});

for (const [width, height] of [[360, 640], [390, 844], [768, 900], [1440, 900]] as const) for (const lang of ["", "en/"]) test(`D1, une panne ne déplace pas la page, ${width} px ${lang}`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  await watchShift(page);
  await page.route("**/api/v1/**", async (route) => { await new Promise((done) => setTimeout(done, 400)); await route.fulfill({ status: 503, json: {} }); });
  const seen = "&p=1905-1859&d=2026-12-31T11:40&u=2026-12-29T10:54:02Z~2026-12-30T23:01:00Z";
  for (const link of ["", LINK, from("26000013", "26000014"), from("26500004", "26000016"), from("26500004", "26000016", seen), from("26500004", "26000016", `&km=12${seen}`)]) {
    await page.goto("about:blank");
    await page.goto(`./${lang}${link}`);
    await expect(page.locator("#reponse")).toHaveAttribute("data-phase", "error");
    await page.waitForTimeout(200);
    await expect(page.locator("#manuel")).toBeVisible();
    expect(await shift(page), link).toBeLessThan(0.1);
  }
});

for (const [width, height] of [[360, 640], [390, 844], [768, 1024]] as const) for (const lang of ["", "en/"]) test(`un lien sans prix ne déplace pas la page, prix en retard ou fermetures anciennes, ${width} px ${lang}`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  await watchShift(page);
  let change = {};
  await meta(page, () => change);
  await page.route("**/api/v1/departments/**", async (route) => { await new Promise((done) => setTimeout(done, 400)); await route.continue(); });
  for (change of [{ stale: true }, { closures_file_time: hoursAgo(49) }, { stale: true, closures_file_time: hoursAgo(49) }]) {
    await page.goto("about:blank");
    await open(page, `./${lang}${from("26500004", "26000016")}`);
    await page.waitForTimeout(200);
    expect(await shift(page), JSON.stringify(change)).toBeLessThan(0.1);
  }
});

for (const [width, height] of [[1280, 720], [1366, 768], [1440, 900], [1280, 900], [1920, 1080]] as const) for (const lang of ["", "en/"]) test(`G3, l'avertissement des fermetures ne déplace pas l'accueil, ${width} × ${height} ${lang}`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  await watchShift(page);
  await meta(page, () => ({ closures_file_time: hoursAgo(49) }));
  await open(page, `./${lang}`);
  await expect(page.locator("#calcul .closures")).toBeVisible();
  await page.waitForTimeout(200);
  expect(await shift(page)).toBeLessThan(0.1);
});

test("G1, en panne, la page n'affirme rien sur les stations voisines", async ({ page }) => {
  const failed = async (text: string) => {
    await expect(page.locator("#reponse")).toHaveAttribute("data-phase", "error");
    await expect(verdict(page)).toHaveText(text);
  };
  // La page anglaise reçoit le trajet, dont l'arrivée n'est pas dans l'exemple.
  await open(page);
  await row(page, 2).click();
  await down(page);
  await page.locator("#langue").click();
  await failed("Type in two prices to see the threshold.");
  for (const link of [from("26000013", "26000016"), from("26500004", "26000016")]) {
    await page.goto("about:blank");
    await page.goto(`./${link}`);
    await failed("Saisissez deux prix pour voir le seuil.");
  }
  // Les deux stations de l'exemple ne disent rien des autres, quel que soit le carburant.
  await page.goto("about:blank");
  await page.goto("./");
  await failed("Rentable sous 7,8 km de détour");
  for (const fuel of await page.locator("[name=carburant]").all()) {
    await fuel.check();
    await expect(verdict(page)).not.toHaveText(/Aucun|Choisissez/);
  }
});

test("G2, l'avertissement des fermetures reste tant que le calcul reste", async ({ page }) => {
  await meta(page, () => ({ closures_file_time: hoursAgo(49) }));
  await open(page);
  const note = page.locator("#calcul .closures");
  await expect(note).toBeVisible();
  const before = await verdict(page).innerText();
  await down(page, "**/api/v1/departments/**");
  await page.getByLabel("Commune ou code postal").fill("06670");
  await page.locator("#resultats button").first().click();
  await expect(page.locator("#etat")).toContainText("En attendant, le calcul précédent reste affiché");
  await expect(verdict(page)).toHaveText(before);
  await expect(note).toHaveText("Fermetures des stations connues au 29 décembre 2026 : vérifiez avant de partir.");
  await expect(page.locator("#annonce")).toContainText("Fermetures des stations connues au 29 décembre 2026");
  // Deux prix saisis à la main ne viennent plus de ces données.
  await page.getByLabel("Prix au départ").fill("1,90");
  await page.getByLabel("Prix à destination").fill("1,85");
  await expect(verdict(page)).toHaveText("Rentable sous 10,0 km de détour");
  await expect(note).toHaveCount(0);
});

for (const [width, height] of [[360, 640], [390, 844], [768, 1024], [1440, 900]] as const) for (const lang of ["", "en/"] as const) test(`G4, le résultat reste à l'écran pendant la saisie des deux prix, ${width} px ${lang}`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  await down(page);
  await page.goto(`./${lang}`);
  await page.locator("[data-action=hand]").click();
  const recall = page.locator("#rappel");
  const see = async (text: string) => {
    await expect(verdict(page)).toHaveText(text);
    await expect(recall).toHaveText(text);
    await expect(recall).toBeInViewport({ ratio: 1 });
  };
  const tall = async () => (await page.locator("#manuel").boundingBox())!.height;
  const before = await tall();
  await page.keyboard.type("1.90");
  await see(lang ? "Type in two prices to see the threshold." : "Saisissez deux prix pour voir le seuil.");
  await page.keyboard.press("Tab");
  await expect(page.locator("#prix-destination")).toBeFocused();
  await page.keyboard.type("1.85");
  await see(lang ? "Worth it under 10.0 km of detour" : "Rentable sous 10,0 km de détour");
  // La suite de la page ne saute pas quand le résultat arrive.
  expect(await tall()).toBe(before);
  // Rappel pour les yeux : l'annonce le dit déjà, une seule fois.
  await expect(recall).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator("#annonce")).toContainText(lang ? "Worth it under" : "Rentable sous");
  expect((await page.locator("#annonce").textContent())!.split(lang ? "Worth it" : "Rentable").length).toBe(2);
  expect(await page.locator("#manuel").ariaSnapshot()).not.toMatch(/Worth it|Rentable/);
});

test("M2, le verdict est annoncé et visible après le choix d'une commune", async ({ page }) => {
  for (const [width, motion] of [[360, "no-preference"], [360, "reduce"], [1440, "no-preference"]] as const) {
    await page.setViewportSize({ width, height: 740 });
    await page.emulateMedia({ reducedMotion: motion });
    await page.goto("about:blank");
    await open(page);
    await choose(page, "06670");
    await expect(page.locator("#annonce")).toContainText("Aucune station moins chère à 10 km, à vol d'oiseau.");
    await expect(verdict(page)).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".totem-from .price")).toBeInViewport({ ratio: 1 });
    // En deux colonnes, rien ne bouge : le visiteur continue ses choix.
    await expect(page.locator(width === 360 ? "#verdict" : "#depart")).toBeFocused();
  }
});

test("l'annonce dit l'âge des prix, sans le répéter à chaque pas du curseur", async ({ page }) => {
  await open(page, from("26000007", "26000005"));
  await page.getByLabel("Litres").fill("50");
  await expect(page.locator("#annonce")).toContainText("Départ : déclaré le 31 déc. à 07:31.");
  await expect(page.locator("#annonce")).toContainText("Moins chère : déclaré le 24 déc. à 07:29. Prix déclaré il y a 7 jours. Vérifiez avant de partir");
  await page.locator("#curseur").press("ArrowRight");
  await expect(page.locator("#annonce")).not.toContainText("déclaré");
});

test("nuit du 31 décembre : l'année est écrite, l'accueil tient", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.clock.setFixedTime(new Date("2027-01-01T00:30:00+01:00"));
  await open(page);
  await expect(verdict(page)).toHaveText("Rentable sous 7,8 km de détour");
  await expect(page.locator(".totem-from")).toContainText("Déclaré le 31 déc. 2026 à 09:59");
  await expect(row(page, 1).locator(".facts")).toContainText(/1,859\s€ du 31 déc\. 2026/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("le rang reste sur une ligne au-delà de 99", async ({ page }) => {
  await open(page);
  const lines = await page.locator("#liste .rank").first().evaluate((rank) => {
    rank.textContent = "100";
    const range = document.createRange();
    range.selectNodeContents(rank);
    return range.getClientRects().length;
  });
  expect(lines).toBe(1);
});

test("M3, trajet gratuit : aucune zone de perte", async ({ page }) => {
  await open(page);
  await page.getByLabel("Coût au kilomètre").fill("0");
  await expect(page.locator("#route .zone-loss")).toHaveCount(0);
});

test("M5 et M6, liens impossibles", async ({ page }) => {
  for (const [link, notice] of [[LINK.replace("d=2026-12-31T11:40", "d=2026-19-39T29:59"), "Ce lien est incomplet : voici le cas de départ."],
    [from("97000001", "26000014"), "Une station de ce lien n'est plus dans le fichier : le site l'a remplacée."],
    [LINK.replace("f=26000013", "f=97000001"), "Une station de ce lien n'est plus dans le fichier. Les prix partagés restent affichés"]] as const) {
    await page.goto("about:blank");
    await open(page, link);
    await expect(page.locator("#etat")).toContainText(notice);
    await expect(page.locator("body")).not.toContainText(/Invalid|NaN/);
  }
});

test("M7, texte seul à 200 % à 360 px", async ({ page }) => {
  await open(page);
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const cut = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".fuels label > span")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
  expect(cut).toEqual([]);
  // Tableau ouvert : il défile dans son cadre, pas la page.
  await page.locator(".figures summary").click();
  await expect(page.locator("#tableau tr.here")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("M9, sans JavaScript, pas de bouton vers des champs inactifs", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(baseURL!);
  await expect(page.locator("#changer")).toBeHidden();
  await context.close();
});

test("M10, le contour de focus entoure le champ et son unité", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Tab");
  await page.getByLabel("Litres").focus();
  expect(await page.evaluate(() => { const box = document.querySelector("#litres")!.parentElement!; return [getComputedStyle(box).outlineStyle, getComputedStyle(box.querySelector("input")!).outlineStyle]; })).toEqual(["solid", "none"]);
});

test("un prix est toujours affiché avec sa date et son état", async ({ page }) => {
  await open(page, from("26000005", "26000014"));
  await expect(page.locator("#depart option[value='26000013']")).toHaveText(/1,898\s€ du 31 déc\./);
  await expect(page.locator("#depart option[value='26000019']")).toHaveText(/1,999\s€ du 11 déc\./);
  await expect(row(page, 1).locator(".facts")).toContainText(/1,859\s€ du 31 déc\./);
  await expect(page.locator(".apart li", { hasText: "Station d'autoroute" }).first()).toContainText(/€ du \d+ déc\./);
});

const SHARED = { "": ["Prix actuels indisponibles. Calcul fait avec les prix du lien, à vérifier avant de partir.", "Vous perdez 0,84 €"],
  "en/": ["Current prices unavailable. Worked out with the prices in the link: check them before you go.", "You lose €0.84"] } as const;
for (const lang of ["", "en/"] as const) test(`lien ouvert pendant une panne : la réserve est au verdict et dans l'annonce ${lang}`, async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.goto(`./${lang}${LINK}`);
  const [warning, answer] = SHARED[lang];
  await expect(verdict(page)).toHaveText(answer);
  await expect(page.locator(".sign + #calcul .caution")).toHaveText(warning);
  await expect(page.locator("#annonce")).toContainText(answer);
  await expect(page.locator("#annonce")).toContainText(warning.replace(/\.$/, ""));
  await expect(page.locator("#etat")).not.toContainText(/Prix indisponibles|Prices unavailable/);
  // Une station déjà fermée au partage : aucun calcul, donc rien à en dire.
  await page.goto("about:blank");
  await page.goto(`./${lang}${LINK}&s=~c2027-01-04T23:00:00Z`);
  await expect(page.locator(".caution")).toHaveText(lang ? "Current prices unavailable." : "Prix actuels indisponibles.");
  // Prix revenus : la réserve disparaît.
  await page.unroute("**/api/**");
  await page.locator('[data-action="retry"]').click();
  await ready(page);
  await expect(page.locator(".caution")).toHaveCount(0);
});

test("distance inconnue : elle est dite, le seuil n'est pas promis rentable", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.goto(`./${from("26500004", "26000016")}&p=1863-1859&d=2026-12-31T11:40&u=2026-12-29T10:54:02Z~2026-12-30T23:01:00Z`);
  await expect(page.locator(".totem-from")).toContainText("Station 26500004");
  await expect(verdict(page)).toHaveText("Distance inconnue : seuil à 0,8 km de détour");
  await expect(page.locator("#annonce")).toContainText("Distance inconnue : seuil à 0,8 km de détour");
  await expect(page.locator("#reponse")).not.toContainText("Rentable sous");
  await page.getByLabel("Kilomètres en plus, aller-retour").fill("2");
  await expect(verdict(page)).toHaveText("Vous perdez 0,24 €");
});

test("prix de plus de 30 jours : aucun gain annoncé, même sans l'API", async ({ page }) => {
  const old = "&km=8&p=1998-1700&d=2026-11-30T10:00&u=2026-12-30T08:00:00Z~2026-10-01T08:00:00Z";
  const swapped = old.replace(/u=(.*)~(.*)/, "u=$2~$1");
  for (const down of [false, true]) {
    if (down) await page.route("**/api/**", (route) => route.abort());
    // Avec l'API, les deux stations ont un prix actuel valable ; en panne, il est inconnu. Seul le lien est en cause.
    for (const [link, text] of [[old, "Prix du lien trop anciens"], [swapped, "Prix du lien trop anciens"], [old.replace(/&u=.*/, ""), "Prix du lien sans date"]] as const) {
      await page.goto("about:blank");
      await page.goto(`./${from("26000013", "26000014", link)}`);
      await expect(page.locator("#reponse")).toHaveAttribute("data-phase", down ? "error" : "ready");
      await expect(verdict(page)).toHaveText(text);
      await expect(page.locator("#calcul")).not.toContainText("€");
    }
  }
});

test("lien ouvert des semaines plus tard pendant une panne : l'âge des prix est celui du jour", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.clock.setFixedTime(new Date("2027-02-15T10:00:00+01:00"));
  await page.goto(`./${LINK.replace("1898-1859", "1998-1700")}`);
  await expect(page.locator("#reponse")).toHaveAttribute("data-phase", "error");
  await expect(verdict(page)).toHaveText("Prix du lien trop anciens");
  await expect(page.locator(".totem-to")).toContainText("Prix trop ancien, non classé");
  // Le lien quitté, l'exemple daté se lit de nouveau à sa date.
  await page.getByRole("radio", { name: "E10" }).check();
  await page.getByRole("radio", { name: "Gazole" }).check();
  await expect(page.locator("#etat")).toContainText("Exemple aux prix du 31 décembre 2026 à 11:40");
  await expect(verdict(page)).toHaveText("Vous perdez 0,84 €");
});

test("anglais, 360 px, texte agrandi : le signe reste avec son montant", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page, `en/${from("26000016", "26600014")}`);
  await page.locator(".figures summary").click();
  for (const size of ["100%", "150%", "200%"]) {
    await page.evaluate((value) => { document.documentElement.style.fontSize = value; }, size);
    const [seen, apart] = await page.evaluate(() => {
      const found: string[] = [], cut: string[] = [];
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) for (const match of walk.currentNode.textContent!.matchAll(/[−+]€/g)) {
        const top = (at: number) => { const range = document.createRange(); range.setStart(walk.currentNode, at); range.setEnd(walk.currentNode, at + 1); return range.getClientRects()[0]?.top; };
        if (top(match.index) === undefined) continue;
        found.push(match[0]);
        if (top(match.index) !== top(match.index + 1)) cut.push(walk.currentNode.textContent!);
      }
      return [found.length, cut];
    });
    expect(seen).toBeGreaterThan(8);
    expect(apart, size).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), size).toBeLessThanOrEqual(0);
  }
});

test("sans verdict, pas de volet de calcul vide", async ({ page }) => {
  await open(page);
  await expect(page.locator(".figures")).toBeVisible();
  await page.goto("about:blank");
  await open(page, LINK.replace("t=26000014", "t=26000099"));
  await expect(verdict(page)).toHaveText("Aucun détour utile : station absente du fichier actuel");
  await expect(page.locator(".figures")).toBeHidden();
  await page.getByRole("button", { name: "Utiliser les prix actuels" }).click();
  await expect(page.locator(".figures")).toBeVisible();
});

/** Bandol et ses voisines, relevées dans le fichier du 31 décembre 2026 à 11:40 : numéro, commune, adresse, position, Gazole, GPLc. */
const BANDOL = ([
  ["83150001", "Bandol", "1103 Avenue Dei Reganeu", 43.15392, 5.74431, 1.889, "2026-12-23T12:07:31+01:00"],
  ["83150002", "BANDOL", "6 Route du Beausset", 43.14936, 5.76446, 1.889, "2026-12-31T09:00:05+01:00"],
  ["83150003", "BANDOL", "CAPITAINERIE DU PORT", 43.134082, 5.757068, 2.81, "2026-09-24T15:40:56+02:00"],
  ["83110002", "Sanary-sur-Mer", "255 Rte de Bandol, RN559", 43.124086, 5.790495, 1.86, "2026-12-31T00:01:00+01:00"],
  ["83190001", "OLLIOULES", "55 Chemin de la Bouyère", 43.12487, 5.87574, 1.881, "2026-12-30T22:43:00+01:00", 1.049],
  ["83190004", "Ollioules", "427 Avenue de la Résistance", 43.133, 5.846, 1.899, "2026-12-18T20:00:00+01:00"],
  ["83270003", "Saint-Cyr-sur-Mer", "ZAC DES PRADEAUX", 43.183229, 5.695113, 1.879, "2026-12-31T08:16:13+01:00"],
] as const).map(([id, city, address, lat, lon, gazole, updated_at, lpg]): Station => ({
  id, city, address, lat, lon, postcode: id.slice(0, 5), motorway: false, closure: null,
  fuels: { ...Object.fromEntries(["E10", "SP95", "SP98", "E85"].map((fuel) => [fuel, { status: "not_sold" }])), Gazole: { status: "priced", price: gazole, updated_at, outlier: false },
    GPLc: lpg ? { status: "priced", price: lpg, updated_at, outlier: false } : { status: "not_sold" } } as Station["fuels"],
}));
async function bandol(page: Page, change: (s: Station) => Station = (s) => s): Promise<void> {
  await page.route("**/api/v1/departments/83/stations", (route) => route.fulfill({ json: { department: "83", file_time: cases.now, stations: BANDOL.map(change) } }));
  await page.route("**/api/v1/places", (route) => route.fulfill({ json: [{ postcode: "83150", city: "BANDOL", department: "83", stations: 3 }] }));
}
const aged = (s: Station): Station => s.postcode === "83150" ? { ...s, fuels: { ...s.fuels, Gazole: { ...s.fuels.Gazole, updated_at: "2026-09-24T15:40:56+02:00" } } } : s;

test("départ proposé : un prix valable, dans la commune ou au plus près, et la page le dit", async ({ page }) => {
  await bandol(page, aged);
  await open(page);
  await choose(page, "bandol");
  await expect(page.locator(".totem-from")).toContainText("255 Rte de Bandol, RN559");
  await expect(page.locator("#etat")).toContainText(/Aucun prix valable pour ce carburant à 83150 Bandol\s: départ proposé à la station la plus proche qui en a un, à 83110 Sanary-sur-Mer,/i);
  await expect(page.locator("#depart option:checked")).toContainText("255 Rte de Bandol, RN559");
  // Les stations de la commune restent offertes, avec leur état.
  await expect(page.locator("#depart option", { hasText: "CAPITAINERIE" })).toContainText("Prix trop ancien");
});

test("départ proposé en GPLc : le carburant change, le départ aussi", async ({ page }) => {
  await bandol(page);
  await open(page);
  await choose(page, "bandol");
  await expect(page.locator(".totem-from")).toContainText("1103 Avenue Dei Reganeu");
  await expect(page.locator("#etat")).not.toContainText("Aucun prix valable");
  await page.getByRole("radio", { name: "GPLc" }).check();
  await expect(page.locator(".totem-from")).toContainText("55 Chemin de la Bouyère");
  await expect(page.locator("#etat")).toContainText(/à 83150 Bandol\s: départ proposé .*, à 83190 Ollioules,/i);
  await page.getByRole("radio", { name: "Gazole" }).check();
  await expect(page.locator(".totem-from")).toContainText("1103 Avenue Dei Reganeu");
});

test("aucun prix valable à 10 km : la commune reste, et la page le dit", async ({ page }) => {
  await bandol(page, (s) => s.postcode === "83150" ? aged(s) : { ...s, closure: { type: "permanent", from: null, until: null } });
  await open(page);
  await choose(page, "bandol");
  await expect(page.locator("#depart")).toBeFocused();
  await expect(verdict(page)).toHaveText("Aucun départ au prix valable à 10 km");
  await expect(page.locator("#etat")).toContainText(/Aucun prix valable pour ce carburant à 83150 Bandol, ni à 10 km\./i);
  await expect(page.locator("#depart option")).toHaveCount(4);
  await expect(page.locator(".totem-from .price")).toContainText("Pas de prix");
});

const nothingComputed = async (page: Page) => {
  await expect(page.locator("#calcul dl")).toHaveCount(0);
  await expect(page.locator("#calcul")).not.toContainText("€");
  await expect(page.locator("#encart")).toBeEmpty();
  await expect(page.locator(".amount, #reponse .gain, #choisir .gain, #route .zone-gain").filter({ visible: true })).toHaveCount(0);
  await expect(page.locator("#choisir")).not.toContainText(/au mieux|solde au moins bon|même prix ou plus/i);
};
test("départ trop ancien choisi par le visiteur : prix et distances, aucun solde", async ({ page }) => {
  await bandol(page);
  await open(page);
  await choose(page, "bandol");
  await page.locator("#depart").selectOption("83150003");
  await expect(verdict(page)).toHaveText("Départ à changer : prix déclaré il y a plus de 30 jours");
  await nothingComputed(page);
  await expect(page.getByRole("heading", { name: "Stations proches, par prix puis par distance" })).toBeVisible();
  // Prix d'abord ; à prix égal, 1,889 €, la plus proche.
  await expect(page.locator("#mieux .where > span")).toHaveText(["255 Rte de Bandol, RN559", "ZAC DES PRADEAUX", "55 Chemin de la Bouyère", "6 Route du Beausset", "1103 Avenue Dei Reganeu", "427 Avenue de la Résistance"]);
  await expect(page.locator("#mieux li").first()).toContainText(/1,860\s€ du 31 déc\. à 2,9\skm à vol d'oiseau/);
  // Arrivée : elle s'affiche, toujours sans calcul.
  await page.getByRole("button", { name: "Y aller 255 Rte de Bandol" }).click();
  await expect(page.locator(".totem-to")).toContainText("255 Rte de Bandol, RN559");
  await expect(verdict(page)).toHaveText(/^Départ à changer/);
  await nothingComputed(page);
  // Départ : le calcul reprend.
  await page.getByRole("button", { name: "En partir 6 Route du Beausset" }).click();
  await expect(page.locator(".totem-from")).toContainText("6 Route du Beausset");
  await expect(verdict(page)).toHaveText(/^Rentable sous|^Un aller-retour/);
  await expect(page.getByRole("heading", { name: "Où aller, du meilleur solde au moins bon" })).toBeVisible();
});

test("départ fermé ou trop ancien venu d'un lien : aucun solde, liste utilisable à 360 px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const [change, text] of [[{ closure: { type: "permanent", from: null, until: null } }, "Départ à changer : fermée définitivement"], [{}, "Départ à changer : prix déclaré il y a plus de 30 jours"]] as const) {
    await serve(page, "26", (s) => s.id !== "26000013" ? s : { ...s, ...change, fuels: { ...s.fuels, Gazole: { ...s.fuels.Gazole, updated_at: "2026-11-01T08:00:00+01:00" } } });
    for (const lang of ["", "en/"]) {
      await page.goto("about:blank");
      await open(page, `${lang}${from("26000013", "26000014")}`);
      if (!lang) await expect(verdict(page)).toHaveText(text);
      await nothingComputed(page);
      await expect(page.locator("#mieux .near")).toHaveCount(7);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      expect(await page.locator("#mieux button").evaluateAll((all) => all.filter((e) => e.getBoundingClientRect().height < 43.5).length)).toBe(0);
    }
  }
});

test("lien de plus de 30 jours, prix actuels valables : le lien est en cause, pas le départ", async ({ page }) => {
  const base = from("26000013", "26000014", "&p=1998-1700&d=2026-11-30T10:00");
  for (const [dates, text] of [["&u=2026-11-20T08:00:00Z~2026-11-30T08:00:00Z", "Prix du lien trop anciens"], ["&u=2026-12-30T08:00:00Z~2026-10-01T08:00:00Z", "Prix du lien trop anciens"], ["", "Prix du lien sans date"]] as const) {
    await page.goto("about:blank");
    await open(page, base + dates);
    await expect(verdict(page)).toHaveText(text);
    await expect(page.locator("#calcul")).not.toContainText("€");
    const button = page.getByRole("button", { name: "Utiliser les prix actuels" });
    await expect(button).toHaveCount(1);
    await expect(page.locator(".sign + #calcul button")).toHaveCount(1);
    await button.click();
    await expect(verdict(page)).toHaveText("Rentable sous 7,8 km de détour");
    await expect(verdict(page)).toBeFocused();
  }
});

for (const lang of ["", "en/"]) test(`panne : « prix actuels indisponibles » une seule fois ${lang}`, async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  for (const link of [LINK, LINK.replace("2026-12-30T23", "2026-10-01T23")]) {
    await page.goto("about:blank");
    await page.goto(`./${lang}${link}`);
    await expect(page.locator(".caution")).toBeVisible();
    // Sans l'annonce, réservée aux lecteurs d'écran, qui la répète exprès.
    const text = await page.locator("#reponse").evaluate((node) => [...node.children].filter((e) => e.id !== "annonce").map((e) => (e as HTMLElement).innerText).join(" "));
    expect(text.match(lang ? /current prices unavailable/gi : /prix actuels indisponibles/gi)).toHaveLength(1);
  }
});

test("« Y aller » sans départ valable : l'arrivée est gardée quand le départ change, et la page le dit", async ({ page }) => {
  await bandol(page);
  await open(page);
  const start = async () => {
    await choose(page, "bandol");
    await page.locator("#depart").selectOption("83150003");
    await page.getByRole("button", { name: "Y aller ZAC DES PRADEAUX" }).click();
    await expect(verdict(page)).toHaveText(/^Départ à changer/);
    await expect(page.locator(".caution")).toHaveText("Destination : ZAC DES PRADEAUX, Saint-Cyr-sur-Mer ; choisissez un départ.");
    await expect(page.locator("#annonce")).toContainText("Destination : ZAC DES PRADEAUX, Saint-Cyr-sur-Mer ; choisissez un départ");
  };
  const kept = async () => {
    await expect(page.locator(".totem-to")).toContainText("ZAC DES PRADEAUX");
    await expect(page.locator(".caution")).toHaveCount(0);
    await expect(page.locator("#calcul")).toContainText("€");
  };
  // Par la ligne, par la liste des départs, puis par une nouvelle recherche.
  await start();
  await page.getByRole("button", { name: "En partir 6 Route du Beausset" }).click();
  await kept();
  await start();
  await page.locator("#depart").selectOption("83150001");
  await kept();
  await start();
  await choose(page, "bandol");
  await kept();
  // Avec un départ valable, changer de départ redonne la mieux classée ; l'arrivée devenue départ aussi.
  await page.locator("#depart").selectOption("83150002");
  await expect(page.locator(".totem-to")).toContainText("255 Rte de Bandol");
  await start();
  await page.getByRole("button", { name: "En partir ZAC DES PRADEAUX" }).click();
  await expect(page.locator(".totem-from")).toContainText("ZAC DES PRADEAUX");
  await expect(page.locator(".totem-to")).not.toContainText("ZAC DES PRADEAUX");
});

test("lien ancien : tant que le prix actuel est inconnu, seul le lien est mis en cause", async ({ page }) => {
  const link = from("26000013", "26000014", "&p=1998-1700&d=2026-11-30T10:00&u=2026-11-20T08:00:00Z~2026-11-30T08:00:00Z");
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route("**/api/v1/departments/26/stations", async (route) => { await held; await route.continue(); });
  await page.goto(`./${link}`);
  await expect(page.locator("#reponse")).toHaveAttribute("data-phase", "loading");
  await expect(verdict(page)).toHaveText("Prix du lien trop anciens");
  await expect(page.getByRole("button", { name: "Utiliser les prix actuels" })).toHaveCount(0);
  release();
  await ready(page);
  await expect(page.getByRole("button", { name: "Utiliser les prix actuels" })).toHaveCount(1);
  await page.unroute("**/api/v1/departments/26/stations");
  await page.route("**/api/**", (route) => route.abort());
  await page.reload();
  await expect(page.locator("#reponse")).toHaveAttribute("data-phase", "error");
  await expect(verdict(page)).toHaveText("Prix du lien trop anciens");
  await expect(page.locator(".caution")).toHaveText("Prix actuels indisponibles.");
  await expect(page.getByRole("button", { name: "Utiliser les prix actuels" })).toHaveCount(0);
  // Fermée au moment du partage : c'est la station qui est en cause.
  await page.goto("about:blank");
  await page.goto(`./${link}&s=~c2027-01-04T23:00:00Z`);
  await expect(verdict(page)).toHaveText("Aucun détour utile : fermeture annoncée jusqu'au 5 janvier 2027");
});

for (const lang of ["", "en/"]) test(`départ proposé à côté : la distance est donnée ${lang}`, async ({ page }) => {
  await bandol(page, aged);
  await page.goto(`./${lang}`);
  await ready(page);
  await page.locator("#recherche").fill("bandol");
  await page.locator("#resultats button").first().click();
  await expect(page.locator("#etat")).toContainText(lang ? /in 83110 Sanary-sur-Mer, 2\.9\skm away, straight line\./ : /à 83110 Sanary-sur-Mer, à 2,9\skm à vol d'oiseau\./);
});

test("sans arrivée ou sans départ possible, les textes disent ce qui manque", async ({ page }) => {
  await bandol(page);
  await open(page);
  await choose(page, "bandol");
  await page.locator("#depart").selectOption("83150003");
  await expect(page.locator(".totem-to .price")).toContainText("Aucune station choisie");
  await expect(page.locator(".totem-to .price")).not.toContainText("Pas de prix");
  await bandol(page, (s) => ({ ...s, closure: { type: "permanent", from: null, until: null } }));
  await choose(page, "bandol");
  await expect(verdict(page)).toHaveText("Aucun départ au prix valable à 10 km");
  await expect(page.locator("#liste-avant")).toHaveText("Aucune station proche n'a de prix valable pour ce carburant.");
  await expect(page.locator("body")).not.toContainText("Choisissez une station de départ qui affiche un prix");
});

const PRADEAUX = "83270003", BEAUSSET = "83150002", CAPITAINERIE = "83150003";
/** Toutes vendent aussi de l'E10, au prix du Gazole, sauf celles qui sont nommées. */
const withE10 = (...without: string[]) => (s: Station): Station => without.includes(s.id) ? s
  : { ...s, fuels: { ...s.fuels, E10: s.id === CAPITAINERIE ? { ...s.fuels.Gazole, updated_at: "2026-12-31T09:00:05+01:00" } : s.fuels.Gazole } };
const LOST = {
  "": { far: "L'arrivée choisie, 255 Rte de Bandol, RN559, Sanary-sur-Mer, est trop loin, à plus de 10 km à vol d'oiseau", fuel: "L'arrivée choisie, ZAC DES PRADEAUX, Saint-Cyr-sur-Mer, n'a pas de prix valable pour ce carburant",
    replaced: " : la mieux classée la remplace.", dropped: " : elle n'est pas gardée." },
  "en/": { far: "The destination you chose, 255 Rte de Bandol, RN559, Sanary-sur-Mer, is too far, more than 10 km in a straight line", fuel: "The destination you chose, ZAC DES PRADEAUX, Saint-Cyr-sur-Mer, has no valid price for this fuel",
    replaced: ": the top-ranked station replaces it.", dropped: ": it has not been kept." },
} as const;
const LOST_ANY = /arrivée choisie|destination you chose/;

for (const lang of ["", "en/"] as const) test(`arrivée gardée : à 10 km du nouveau départ seulement, sinon la page le dit ${lang}`, async ({ page }) => {
  // Fréjus est à une soixantaine de kilomètres de Bandol, dans le même département.
  const frejus = (n: number, price: number): Station => ({ ...BANDOL[0]!, id: `8360000${n}`, postcode: "83600", city: "Fréjus", address: `Station ${n}`, lat: 43.43 + n / 100, lon: 6.73,
    fuels: { ...BANDOL[0]!.fuels, Gazole: { status: "priced", price, updated_at: cases.now, outlier: false } } });
  for (const [others, end] of [[[frejus(1, 1.95), frejus(2, 1.85)], LOST[lang].replaced], [[frejus(1, 1.95)], LOST[lang].dropped]] as const) {
    await bandol(page);
    await page.route("**/api/v1/departments/83/stations", (route) => route.fulfill({ json: { department: "83", file_time: cases.now, stations: [...BANDOL, ...others] } }));
    await page.route("**/api/v1/places", (route) => route.fulfill({ json: [{ postcode: "83600", city: "FREJUS", department: "83", stations: 2 }] }));
    await page.goto("about:blank");
    await open(page, `${lang}${from(CAPITAINERIE, BEAUSSET)}`);
    await page.locator('#mieux [data-to="83110002"]').click();
    await page.locator("#recherche").fill("frejus");
    await page.locator("#resultats button").first().click();
    await expect(page.locator(".totem-from")).toContainText("Station 1");
    await expect(page.locator(".totem-to")).not.toContainText("255 Rte de Bandol");
    if (others.length > 1) await expect(page.locator(".totem-to")).toContainText("Station 2");
    await expect(page.locator("#etat")).toContainText(LOST[lang].far + end);
  }
});

for (const lang of ["", "en/"] as const) test(`changement de carburant : l'arrivée choisie reste si son prix est valable, sinon la page le dit ${lang}`, async ({ page }) => {
  const fuel = (name: string) => page.getByRole("radio", { name, exact: true }).check();
  await bandol(page, withE10());
  await open(page, `${lang}${from(BEAUSSET, "83110002")}`);
  await page.locator(`#mieux [data-to="${PRADEAUX}"]`).click();
  await fuel("E10");
  await expect(page.locator(".totem-to")).toContainText("ZAC DES PRADEAUX");
  await expect(page.locator("#calcul")).toContainText("€");
  await expect(page.locator("#etat")).not.toContainText(LOST_ANY);
  // Départ sans prix valable en Gazole, valable en E10 : l'arrivée suit dans les deux sens.
  await page.locator("#depart").selectOption(CAPITAINERIE);
  await fuel("Gazole");
  await page.locator(`#mieux [data-to="${PRADEAUX}"]`).click();
  await fuel("E10");
  await expect(page.locator(".totem-to")).toContainText("ZAC DES PRADEAUX");
  await fuel("Gazole");
  await expect(page.locator(".totem-to")).toContainText("ZAC DES PRADEAUX");
  // Sans prix valable : dit une fois ; le premier carburant ne la rend pas.
  await bandol(page, withE10(PRADEAUX));
  await page.goto("about:blank");
  await open(page, `${lang}${from(BEAUSSET, "83110002")}`);
  await page.locator(`#mieux [data-to="${PRADEAUX}"]`).click();
  await fuel("E10");
  await expect(page.locator(".totem-to")).toContainText("255 Rte de Bandol");
  await expect(page.locator("#etat")).toContainText(LOST[lang].fuel + LOST[lang].replaced);
  await fuel("Gazole");
  await expect(page.locator(".totem-to")).toContainText("255 Rte de Bandol");
  await expect(page.locator("#etat")).not.toContainText(LOST_ANY);
  // GPLc : ni arrivée ni remplaçante.
  await page.locator(`#mieux [data-to="${PRADEAUX}"]`).click();
  await fuel("GPLc");
  await expect(page.locator("#etat")).toContainText(LOST[lang].fuel + LOST[lang].dropped);
});

test("arrivée d'un lien : gardée au changement de carburant, et au changement d'un départ non valable", async ({ page }) => {
  await bandol(page, withE10());
  const dates = "&p=1899-1879&d=2026-12-31T11:40&u=2026-12-31T08:00:05Z~2026-12-31T07:16:13Z";
  for (const more of ["", dates]) {
    await page.goto("about:blank");
    await open(page, from(BEAUSSET, PRADEAUX, more));
    await page.getByRole("radio", { name: "E10" }).check();
    await expect(page.locator(".totem-to")).toContainText("ZAC DES PRADEAUX");
    // Les kilomètres du lien valaient pour son départ, pas pour le suivant.
    await page.goto("about:blank");
    await open(page, from(CAPITAINERIE, PRADEAUX, `&km=30${more}`));
    await page.locator("#depart").selectOption(BEAUSSET);
    await expect(page.locator(".totem-to")).toContainText("ZAC DES PRADEAUX");
    await expect(page.locator("#note-km")).toHaveText(/^Minimum/);
    await expect(page.locator("#etat")).not.toContainText(LOST_ANY);
  }
  // Une arrivée proposée par le site n'a pas à être gardée, ni regrettée.
  await page.goto("about:blank");
  await bandol(page, withE10("83110002"));
  await open(page);
  await choose(page, "bandol");
  await expect(page.locator(".totem-to")).toContainText("255 Rte de Bandol");
  await page.getByRole("radio", { name: "E10" }).check();
  await expect(page.locator(".totem-to")).not.toContainText("255 Rte de Bandol");
  await expect(page.locator("#etat")).not.toContainText(LOST_ANY);
});

for (const lang of ["", "en/"]) test(`requête coupée : un seul nouvel essai, seulement sans réponse ${lang}`, async ({ page }) => {
  const again = page.getByRole("button", { name: lang ? "Retry" : "Réessayer" });
  let asked: number[] = [];
  let answer: (route: Route) => Promise<void> = (route) => route.abort("failed");
  await page.route("**/api/v1/departments/26/stations", (route) => { asked.push(Date.now()); return answer(route); });
  // Coupée deux fois : « Réessayer », sans insister.
  await page.goto(`./${lang}`);
  await expect(again).toBeVisible();
  expect(asked).toHaveLength(2);
  expect(asked[1]! - asked[0]!).toBeGreaterThan(800);
  await page.waitForTimeout(1500);
  expect(asked).toHaveLength(2);
  // Coupée une fois : les prix arrivent sans rien demander au visiteur.
  asked = [];
  answer = (route) => asked.length === 1 ? route.abort("failed") : route.continue();
  await page.goto("about:blank");
  await page.goto(`./${lang}`);
  await ready(page);
  await expect(again).toHaveCount(0);
  expect(asked).toHaveLength(2);
  // Une erreur du serveur est une réponse.
  asked = [];
  answer = (route) => route.fulfill({ status: 503, body: "" });
  await page.goto("about:blank");
  await page.goto(`./${lang}`);
  await expect(again).toBeVisible();
  await page.waitForTimeout(1500);
  expect(asked).toHaveLength(1);
});

// ---- Kilomètres saisis : ils appartiennent à un départ et à une arrivée.
const CLEARED = { "": "Les kilomètres saisis valaient pour un autre trajet : ils sont effacés.", "en/": "The kilometres entered were for another trip, so they have been cleared." } as const;
const km = (page: Page) => page.locator("#km");
const plainly = (text: string) => text.replace(/\s+/g, " ");
/** Effacés partout, et dit une fois à l'écran et une fois dans l'annonce. */
async function cleared(page: Page, lang: "" | "en/", typed: string): Promise<void> {
  await expect(page.locator("#etat")).toContainText(CLEARED[lang]);
  await expect(page.locator("#annonce")).toContainText(CLEARED[lang].replace(/\.$/, ""));
  await expect(km(page)).not.toHaveValue(typed);
  await expect(page.locator("#curseur")).not.toHaveClass(/typed/);
  await expect(page.locator("#minimum")).toBeHidden();
  expect(plainly(await page.locator("#etat").innerText()).split(CLEARED[lang])).toHaveLength(2);
  await expect(page.locator("#mieux")).not.toContainText(/saisis|entered/);
}
const place = async (page: Page, name: string) => {
  await page.locator("#recherche").fill(name);
  await page.locator("#resultats button").first().click();
};
const fuelled = (page: Page, name: string) => page.locator(`[name=carburant][value=${name}]`).check();
const SANARY = "83110002";
/** Un essai par chemin qui change le départ ou l'arrivée. */
const PATHS: Record<string, { change: (page: Page) => Promise<unknown>; before?: (page: Page) => Promise<unknown>; link?: string; stations?: (s: Station) => Station }> = {
  "recherche de commune": { change: (page) => place(page, "sanary") },
  "liste des départs": { change: (page) => page.locator("#depart").selectOption("83150001") },
  "autre arrivée": { change: (page) => page.locator(`#mieux [data-to="${SANARY}"]`).click() },
  "carburant, arrivée remplacée": { change: (page) => fuelled(page, "E10"), stations: withE10(PRADEAUX) },
  "carburant, arrivée perdue": { change: (page) => fuelled(page, "GPLc") },
  "carburant, départ changé par le site": { before: (page) => place(page, "bandol"), change: (page) => fuelled(page, "GPLc") },
  "« En partir » d'un départ refusé": { link: from(CAPITAINERIE, PRADEAUX, "&km=20"), change: (page) => page.locator(`#mieux [data-from="${BEAUSSET}"]`).click() },
  "autre lien": { change: (page) => page.evaluate((hash) => { location.hash = hash; }, from(BEAUSSET, SANARY)) },
  "prix actuels, station disparue": { link: from(BEAUSSET, "83999999", "&km=20&p=1889-1700&d=2026-12-31T11:40&u=2026-12-31T08:00:05Z~2026-12-31T07:16:13Z"), change: (page) => page.locator('[data-action="current"]').click() },
};
for (const [name, path] of Object.entries(PATHS)) for (const lang of ["", "en/"] as const) test(`kilomètres saisis, effacés et dit : ${name} ${lang}`, async ({ page }) => {
  await bandol(page, path.stations);
  await page.route("**/api/v1/places", (route) => route.fulfill({ json: [["83150", "BANDOL"], ["83110", "Sanary-sur-Mer"]].map(([postcode, city]) => ({ postcode, city, department: "83", stations: 3 })) }));
  await open(page, `${lang}${path.link ?? from(BEAUSSET, PRADEAUX)}`);
  await path.before?.(page);
  if (path.before) await expect(page.locator(".totem-from")).toContainText("1103 Avenue Dei Reganeu");
  if (!path.link) await km(page).fill("20");
  await expect(page.locator("#etat")).not.toContainText(CLEARED[lang]);
  await path.change(page);
  await cleared(page, lang, "20");
});

test("kilomètres saisis : le cas de Bourg-lès-Valence n'annonce plus un gain", async ({ page }) => {
  await open(page);
  await km(page).fill("3");
  await place(page, "bourg les valence");
  await cleared(page, "", "3");
  await page.locator("#depart").selectOption("26500004");
  await expect(verdict(page)).toHaveText("Rentable sous 9,2 km de détour");
  await expect(page.locator("#note-km")).toHaveText(/^Minimum/);
});

test("kilomètres saisis : jamais rendus au retour, gardés tant que le trajet est le même", async ({ page }) => {
  await bandol(page, withE10());
  await open(page, from(BEAUSSET, PRADEAUX));
  await km(page).fill("20");
  // Même trajet : litres, carburant et prix changent, les kilomètres restent.
  await page.getByLabel("Litres").fill("50");
  await fuelled(page, "E10");
  await expect(km(page)).toHaveValue("20");
  await expect(page.locator("#etat")).not.toContainText(CLEARED[""]);
  // Aller et retour.
  await page.locator(`#mieux [data-to="${SANARY}"]`).click();
  await cleared(page, "", "20");
  await page.locator(`#mieux [data-to="${PRADEAUX}"]`).click();
  await expect(page.locator(".totem-to")).toContainText("ZAC DES PRADEAUX");
  await expect(page.locator("#note-km")).toHaveText(/^Minimum/);
  await expect(page.locator("#etat")).not.toContainText(CLEARED[""]);
  // La phrase s'efface dès une nouvelle saisie, au clavier comme au curseur.
  for (const type of [() => km(page).fill("21"), () => page.locator("#curseur").press("ArrowRight")]) {
    await km(page).fill("20");
    await page.locator("#depart").selectOption(await page.locator("#depart").inputValue() === "83150001" ? BEAUSSET : "83150001");
    await expect(page.locator("#etat")).toContainText(CLEARED[""]);
    await type();
    await expect(page.locator("#etat")).not.toContainText(CLEARED[""]);
  }
  // Une saisie refusée ne reste pas non plus dans le champ.
  await km(page).fill("abc");
  await page.locator("#depart").selectOption(CAPITAINERIE);
  await expect(km(page)).not.toHaveValue("abc");
  await expect(page.locator("#km-erreur")).toBeEmpty();
});

test("bouton retour : les kilomètres affichés sont toujours ceux du trajet affiché", async ({ page }) => {
  await bandol(page);
  const [first, second] = [from(BEAUSSET, PRADEAUX, "&km=20"), from(BEAUSSET, SANARY)];
  await open(page, first);
  await expect(km(page)).toHaveValue("20");
  // Le visiteur n'a rien saisi : les kilomètres du premier lien partent sans rien annoncer.
  const silent = async () => {
    await expect(page.locator(".totem-to")).toContainText("255 Rte de Bandol");
    await ready(page);
    await expect(km(page)).not.toHaveValue("20");
    await expect(page.locator("#note-km")).toHaveText(/^Minimum/);
    await expect(page.locator("#etat")).not.toContainText(CLEARED[""]);
  };
  await page.evaluate((hash) => { location.hash = hash; }, second);
  await silent();
  // Le lien précédent porte ses propres kilomètres : ce n'est pas une saisie restaurée.
  await page.goBack();
  await expect(page.locator(".totem-to")).toContainText("ZAC DES PRADEAUX");
  await expect(km(page)).toHaveValue("20");
  await page.goForward();
  await silent();
  // Kilomètres du lien modifiés par le visiteur : leur perte est dite.
  await page.goBack();
  await expect(km(page)).toHaveValue("20");
  await km(page).fill("21");
  await page.goForward();
  await cleared(page, "", "21");
  // Depuis une autre page.
  await km(page).fill("9");
  await page.goto("./methode/");
  await page.goBack();
  await ready(page);
  await expect(page.locator(".totem-to")).toContainText("255 Rte de Bandol");
  if (await km(page).inputValue() === "9") await expect(page.locator("#curseur")).toHaveClass(/typed/);
  else await expect(page.locator("#note-km")).toHaveText(/^Minimum/);
});

for (const [lang, sentence] of [["", "Fermetures des stations connues au 29 décembre 2026 : vérifiez avant de partir."], ["en/", "Station closures known as of 29 December 2026: check before you go."]] as const)
  test(`fermetures de plus de 48 heures : dites sous le calcul, avec leur date ${lang}`, async ({ page }) => {
    let hours = 47;
    await meta(page, () => ({ closures_file_time: hoursAgo(hours) }));
    const note = page.locator("#calcul .closures");
    await open(page, `./${lang}`);
    await expect(page.locator("#calcul dl")).toBeVisible();
    await expect(note).toHaveCount(0);
    hours = 49;
    for (const width of [360, 1440]) {
      await page.setViewportSize({ width, height: 740 });
      await page.goto("about:blank");
      await open(page, `./${lang}`);
      await expect(note).toHaveText(sentence);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    }
    // Dite aussi dans l'annonce, et avec les prix d'un lien.
    await page.getByLabel("Litres").fill("50");
    await expect(page.locator("#annonce")).toContainText(sentence.replace(/\.$/, ""));
    await page.goto("about:blank");
    await open(page, `./${lang}${LINK}`);
    await expect(note).toHaveText(sentence);
    // Aucune arrivée, donc aucun calcul : rien à en dire.
    await page.goto("about:blank");
    await open(page, `./${lang}`);
    await page.locator("[name=carburant][value=GPLc]").check();
    await expect(page.locator("#calcul dl")).toHaveCount(0);
    await expect(note).toHaveCount(0);
    // En panne, aucune date reçue : rien à en dire non plus.
    await page.route("**/api/**", (route) => route.fulfill({ status: 503, json: {} }));
    await page.goto("about:blank");
    await page.goto(`./${lang}`);
    await expect(page.locator("#reponse")).toHaveAttribute("data-phase", "error");
    await expect(note).toHaveCount(0);
  });

const RESET = { "": "Litres, coût et carburant sont revenus à leurs valeurs de départ.", "en/": "Litres, cost and fuel are back to their starting values." } as const;
for (const lang of ["", "en/"] as const) test(`retour à l'accueil : réglages remis au départ, et dit ${lang}`, async ({ page }) => {
  const state = page.locator("#etat");
  const go = (hash: string) => page.evaluate((value) => { location.hash = value; }, hash);
  await open(page, `./${lang}`);
  await expect(state).not.toContainText(RESET[lang]);
  // Un lien ordinaire, puis le retour : rien n'a changé, rien à dire.
  await go(from("26000005", "26000014"));
  await expect(page.locator(".totem-from")).not.toContainText("362 rue Faventines");
  await page.goBack();
  await expect(page.locator(".totem-from")).toContainText("362 rue Faventines");
  await ready(page);
  await expect(state).not.toContainText(RESET[lang]);
  // Réglages du visiteur, perdus en passant par un lien qui a ceux de départ.
  await page.locator("#litres").fill("55");
  await go(from("26000005", "26000014"));
  await expect(page.locator("#litres")).toHaveValue("40");
  await expect(state).not.toContainText(RESET[lang]);
  await page.goBack();
  await expect(state).toContainText(RESET[lang]);
  await expect(page.locator("#annonce")).toContainText(RESET[lang].replace(/\.$/, ""));
  // Dite jusqu'au prochain réglage.
  await page.locator("#litres").fill("50");
  await expect(state).not.toContainText(RESET[lang]);
  // Réglages venus du lien : ils changent aussi sous les yeux du visiteur.
  await go(from("26000005", "26000014").replace("k=0.20", "k=0.30"));
  await page.goBack();
  await expect(state).toContainText(RESET[lang]);
  await page.locator('[name=carburant][value=E10]').check();
  await expect(state).not.toContainText(RESET[lang]);
});

/** Verdict d'un trajet moins cher, au coût non nul. S : seuil. V : aller-retour à vol d'oiseau. K : kilomètres saisis, au clavier, au curseur ou par un lien.
 * Une perte est toujours vraie : la route ne peut qu'être plus longue. Un gain ne se dit que si V est connu, et ne dépasse ni K ni S.
 *
 *  n° | V                  | aller-retour exprès | K                | français                                               | anglais
 *  ---|--------------------|---------------------|------------------|--------------------------------------------------------|--------------------------------------------
 *   1 | connu              | rentable (V < S)    | non saisi        | Rentable sous S de détour                              | Worth it under S of detour
 *   2 | connu              | rentable            | K < V            | Rentable sous S de détour                              | Worth it under S of detour
 *   3 | connu              | rentable            | V ≤ K < S        | Vous gagnez x                                          | You save x
 *   4 | connu              | rentable            | K = S            | À l'équilibre                                          | Break-even
 *   5 | connu              | rentable            | K > S            | Vous perdez x                                          | You lose x
 *   6 | connu              | non (V ≥ S)         | non saisi        | Un aller-retour exprès ne peut pas rapporter           | A special trip cannot pay off
 *   7 | connu              | non                 | K < S            | Rentable seulement si la station est sur votre trajet  | Only worth it if the station is on your way
 *   8 | connu              | non                 | K = S            | Un aller-retour exprès ne peut pas rapporter           | A special trip cannot pay off
 *   9 | connu              | non                 | S < K < V        | Vous perdez x                                          | You lose x
 *  10 | connu              | non                 | K ≥ V            | Vous perdez x                                          | You lose x
 *  11 | pas encore chargé  | inconnu             | non saisi        | On vérifie la distance : seuil à S                     | Checking distance: break-even at S
 *  12 | pas encore chargé  | inconnu             | K < S            | On vérifie la distance : seuil à S                     | Checking distance: break-even at S
 *  13 | pas encore chargé  | inconnu             | K = S            | On vérifie la distance : seuil à S                     | Checking distance: break-even at S
 *  14 | pas encore chargé  | inconnu             | K > S            | Vous perdez x                                          | You lose x
 *  15 | panne              | inconnu             | non saisi        | Distance inconnue : seuil à S de détour                | Distance unknown: break-even at S of detour
 *  16 | panne              | inconnu             | K < S            | Distance non vérifiée : seuil à S de détour            | Distance not checked: break-even at S of detour
 *  17 | panne              | inconnu             | K = S            | Distance non vérifiée : seuil à S de détour            | Distance not checked: break-even at S of detour
 *  18 | panne              | inconnu             | K > S            | Vous perdez x                                          | You lose x
 *  19 | station sans position | inconnu          | non saisi        | comme 15                                               |
 *  20 | station sans position | inconnu          | K < S            | comme 16                                               |
 *  21 | deux prix à la main, sans station | sans objet | non saisi  | Rentable sous S de détour                              | Worth it under S of detour
 *  22 | deux prix à la main, sans station | sans objet | K < S      | Vous gagnez x                                          | You save x
 *
 * Avant ces règles, dans tous les cas : pas moins cher, « Pas moins cher : aucun détour ne rapporte » ; trajet gratuit, « Pas de seuil : vous avez supposé
 * un trajet gratuit ». Le montant suit : « Au mieux » sans saisie ; « Si sur votre trajet » en 2, 7 et 8 ; sinon « Solde ».
 * De 11 à 20, sauf perte, aucun montant ni flèche : le seuil S, et ce qui manque pour conclure. */
type Trip = "connu" | "attente" | "panne" | "sans position" | "à la main";
const under = (s: string): [string, string] => [`Rentable sous ${s} km de détour`, `Worth it under ${s.replace(",", ".")} km of detour`];
const limitOnly = (fr: string, en: string) => (s: string): [string, string] => [`${fr} : seuil à ${s} km de détour`, `${en}: break-even at ${s.replace(",", ".")} km of detour`];
const checking = (s: string): [string, string] => [`On vérifie la distance : seuil à ${s} km`, `Checking distance: break-even at ${s.replace(",", ".")} km`];
const [unchecked, unknown] = [limitOnly("Distance non vérifiée", "Distance not checked"), limitOnly("Distance inconnue", "Distance unknown")];
const win = (x: string): [string, string] => [`Vous gagnez ${x} €`, `You save €${x.replace(",", ".")}`];
const lose = (x: string): [string, string] => [`Vous perdez ${x} €`, `You lose €${x.replace(",", ".")}`];
const special: [string, string] = ["Un aller-retour exprès ne peut pas rapporter", "A special trip cannot pay off"];
const BEST: [string, string] = ["Au mieux", "At best"], TOTAL: [string, string] = ["Solde", "Balance"], WAY: [string, string] = ["Si sur votre trajet", "If on your way"];
const LIMIT: [string, string] = ["Seuil", "Break-even at"];
// 40 L à 0,039 € d'écart, soit 1,56 €. V = 5,9 km. À 0,20 €/km, S = 7,8 km ; à 0,30 €/km, S = 5,2 km.
const VERDICTS: [n: number, trip: Trip, cost: string, km: string | null, verdict: [string, string], label: [string, string] | null][] = [
  [1, "connu", "0.20", null, under("7,8"), BEST],
  [2, "connu", "0.20", "3", under("7,8"), WAY],
  [3, "connu", "0.20", "7", win("0,16"), TOTAL],
  [4, "connu", "0.20", "7.8", ["À l'équilibre", "Break-even"], TOTAL],
  [5, "connu", "0.20", "12", lose("0,84"), TOTAL],
  [6, "connu", "0.30", null, special, BEST],
  [7, "connu", "0.30", "3", ["Rentable seulement si la station est sur votre trajet", "Only worth it if the station is on your way"], WAY],
  [8, "connu", "0.30", "5.2", special, WAY],
  [9, "connu", "0.30", "5.5", lose("0,09"), TOTAL],
  [10, "connu", "0.30", "7", lose("0,54"), TOTAL],
  [11, "attente", "0.20", null, checking("7,8"), LIMIT],
  [12, "attente", "0.20", "3", checking("7,8"), LIMIT],
  [13, "attente", "0.20", "7.8", checking("7,8"), LIMIT],
  [14, "attente", "0.20", "12", lose("0,84"), TOTAL],
  [15, "panne", "0.20", null, unknown("7,8"), LIMIT],
  [16, "panne", "0.20", "3", unchecked("7,8"), LIMIT],
  [17, "panne", "0.20", "7.8", unchecked("7,8"), LIMIT],
  [18, "panne", "0.20", "12", lose("0,84"), TOTAL],
  [19, "sans position", "0.20", null, unknown("7,8"), LIMIT],
  [20, "sans position", "0.20", "3", unchecked("7,8"), LIMIT],
  [21, "à la main", "0.20", null, under("7,8"), null],
  [22, "à la main", "0.20", "3", win("0,96"), TOTAL],
];
/** Lien du trajet de référence. */
const shared = (cost: string, km: string | null, prices = true) => `#f=26000005&t=26000014&c=Gazole&l=40&k=${cost}${km ? `&km=${km}` : ""}${
  prices ? "&p=1898-1859&d=2026-12-31T11:40&u=2026-12-31T08:59:36Z~2026-12-30T23:01:00Z" : ""}`;
for (const lang of ["", "en/"] as const) for (const [n, trip, cost, value, sentence, label] of VERDICTS)
  test(`verdict ${n}, ${trip}, ${cost} €/km, ${value ? `${value} km saisis` : "sans saisie"} ${lang}`, async ({ page }) => {
    const at = lang ? 1 : 0;
    // 26000005 prend la place et le prix de 26000013 : elle n'est pas dans l'exemple, sa position n'est donc connue qu'une fois le fichier chargé.
    const start = cases.stations.find((s) => s.id === "26000013")!;
    const stations = [{ ...start, id: "26000005" }, { ...cases.stations.find((s) => s.id === "26000014")!, ...(trip === "sans position" && { lat: null, lon: null }) }];
    await page.route("**/api/v1/departments/26/stations", (route) => trip === "attente" ? undefined : trip === "panne" || trip === "à la main" ? route.abort()
      : route.fulfill({ json: { department: "26", file_time: cases.now, stations } }));
    await page.goto(`./${lang}${shared(cost, trip === "à la main" ? null : value, trip !== "sans position")}`);
    if (trip !== "attente") await expect(page.locator("#reponse")).toHaveAttribute("data-phase", trip === "panne" || trip === "à la main" ? "error" : "ready");
    if (trip === "à la main") {
      await page.locator("#prix-depart").fill("1.898");
      await page.locator("#prix-destination").fill("1.859");
      if (value) await km(page).fill(value);
    }
    await expect(verdict(page)).toHaveText(sentence[at]!);
    const total = page.locator("#calcul .total dt");
    if (label) await expect(total).toHaveText(label[at]!);
    else await expect(total).toHaveCount(0);
    // Le vert est réservé à ce qui est acquis.
    const sure = label === BEST || label === TOTAL;
    if (!sure) await expect(page.locator("#calcul .gain")).toHaveCount(0);
    // Sans distance connue, rien ne ressemble à un gain : ni montant, ni flèche, ni ligne marquée du tableau.
    await expect(page.locator("#curseur.unsure")).toHaveCount(label === LIMIT ? 1 : 0);
    await page.locator(".figures summary").click();
    await expect(page.locator("#tableau .here")).toHaveCount(label === LIMIT || (trip === "à la main" && !value) ? 0 : 1);
    if (label === LIMIT) {
      await expect(page.locator("#calcul .total dd")).toHaveText(lang ? "7.8 km" : "7,8 km");
      await expect(page.locator("#calcul")).not.toContainText("+");
      await expect(page.locator("#calcul .missing")).toHaveText(lang ? "To conclude, the distance is missing." : "Pour conclure, il manque la distance.");
      if (!value) await expect(page.locator("#note-km")).toHaveText(lang ? "Enter your kilometres: past the break-even point, you are sure to lose." : "Indiquez vos kilomètres : au-delà du seuil, la perte est sûre.");
    } else await expect(page.locator("#calcul .missing")).toHaveCount(0);
    if (trip !== "à la main" && !sure && value) await expect(page.locator("#note-km")).toHaveText(label === WAY
      ? lang ? "Less than the straight line: possible if the station is on your way." : "Moins que le vol d'oiseau : possible si la station est sur votre trajet."
      : lang ? "Straight line unknown: these kilometres are not checked." : "Vol d'oiseau inconnu : ces kilomètres ne sont pas vérifiés.");
  });

for (const lang of ["", "en/"] as const) for (const [value, last] of [["3", under("7,8")], ["7", win("0,16")]] as const)
  test(`lien ouvert, API lente : aucun gain avant le vol d'oiseau, même un instant, ${value} km ${lang}`, async ({ page }) => {
    await page.addInitScript(() => {
      const film: string[] = [];
      Object.assign(window, { film });
      new MutationObserver(() => {
        const text = `${document.querySelector("#reponse")?.getAttribute("data-phase")} ${document.querySelector("#verdict")?.textContent} ${document.querySelector("#calcul .gain") ? "vert" : ""}`;
        if (document.querySelector(".totem-from")?.textContent?.includes("Station 26000005") && film.at(-1) !== text) film.push(text);
      }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const stations = [{ ...cases.stations.find((s) => s.id === "26000013")!, id: "26000005" }, cases.stations.find((s) => s.id === "26000014")];
    await page.route("**/api/v1/departments/26/stations", async (route) => { await gate; await route.fulfill({ json: { department: "26", file_time: cases.now, stations } }); });
    await page.goto(`./${lang}${shared("0.20", value)}`);
    const at = lang ? 1 : 0;
    await expect(verdict(page)).toHaveText(checking("7,8")[at]!);
    await page.waitForTimeout(700);
    release();
    await ready(page);
    await expect(verdict(page)).toHaveText(last[at]!);
    const film = await page.evaluate(() => (window as unknown as { film: string[] }).film);
    expect(film.length).toBeGreaterThan(0);
    expect(film.filter((state) => /Vous gagnez|You save|vert/.test(state) && !state.startsWith("ready"))).toEqual([]);
  });

test("moins que le vol d'oiseau : le classement garde le minimum", async ({ page }) => {
  await open(page);
  const list = await page.locator("#mieux").innerText();
  for (const value of ["3", "0"]) {
    await km(page).fill(value);
    await expect(page.locator("#calcul .total dt")).toHaveText("Si sur votre trajet");
    await expect(page.locator("#annonce")).toContainText("Rentable sous 7,8 km de détour");
    expect(await page.locator("#mieux").innerText()).toBe(list);
  }
  // Au minimum affiché, le gain se dit de nouveau.
  await km(page).fill("5,9");
  await expect(verdict(page)).toHaveText(/^Vous gagnez/);
});

for (const lang of ["", "en/"] as const) test(`l'arrivée choisie devient le départ proposé, et la page le dit ${lang}`, async ({ page }) => {
  await open(page, lang);
  await page.locator('#mieux [data-to="26000020"]').click();
  await fuelled(page, "GPLc");
  await expect(page.locator(".totem-from")).toContainText("CHANTECOURIOL");
  await expect(page.locator("#etat")).toContainText(lang ? /The destination you chose, .*CHANTECOURIOL.*, is now the suggested start\./i : /L'arrivée choisie, .*CHANTECOURIOL.*, devient le départ proposé\./i);
});

for (const lang of ["", "en/"] as const) test(`retour au gazole : le départ redevient celui que le site propose ${lang}`, async ({ page }) => {
  await open(page, lang);
  await page.locator('#mieux [data-to="26000020"]').click();
  await fuelled(page, "GPLc");
  await expect(page.locator(".totem-from")).toContainText("CHANTECOURIOL");
  await fuelled(page, "Gazole");
  await expect(page.locator(".totem-from")).toContainText("362 rue Faventines");
  await expect(verdict(page)).toHaveText(lang ? "Worth it under 7.8 km of detour" : "Rentable sous 7,8 km de détour");
});

for (const lang of ["", "en/"] as const) test(`changement de carburant : un trajet choisi garde son départ, et la page dit pourquoi ${lang}`, async ({ page }) => {
  // Le site proposerait 83150001 en gazole ; elle ne vend pas d'E10.
  await bandol(page, (s) => s.id === "83150001" ? s : withE10()(s));
  await open(page, lang);
  await place(page, "bandol");
  await expect(page.locator(".totem-from")).toContainText("1103 Avenue Dei Reganeu");
  await fuelled(page, "E10");
  await expect(page.locator(".totem-from")).toContainText("6 Route du Beausset");
  const kept = lang ? "Start kept, with the destination you chose." : "Départ gardé, avec l'arrivée que vous avez choisie.";
  await expect(page.locator("#etat")).not.toContainText(kept);
  await page.locator(`#mieux [data-to="${SANARY}"]`).click();
  await fuelled(page, "Gazole");
  await expect(page.locator(".totem-from")).toContainText("6 Route du Beausset");
  await expect(page.locator(".totem-to")).toContainText("255 Rte de Bandol");
  await expect(page.locator("#etat")).toContainText(kept);
});

test("recherche pendant une coupure : une seule requête et un seul nouvel essai", async ({ page }) => {
  await open(page);
  let asked = 0;
  await page.route("**/api/v1/places", (route) => { asked++; return route.abort("failed"); });
  await page.locator("#recherche").pressSequentially("lyon", { delay: 60 });
  await expect(page.locator("#recherche-etat")).toHaveText("Recherche indisponible. Réessayez dans un instant.");
  await page.waitForTimeout(1500);
  expect(asked).toBe(2);
  // Coupure finie : la frappe suivante relance, et trouve.
  await page.unroute("**/api/v1/places");
  await page.locator("#recherche").fill("valence");
  await expect(page.locator("#resultats button").first()).toBeVisible();
});

for (const lang of ["", "en/"] as const) test(`I1, impression avec les arrière-plans : chaque texte se lit sur son fond ${lang}`, async ({ page }) => {
  await page.emulateMedia({ media: "print" });
  for (const path of [`./${lang}`, `./${lang}${LINK}`, lang ? "./en/method/" : "./methode/"]) {
    await page.goto("about:blank");
    await page.goto(path);
    if (!/meth/.test(path)) await ready(page);
    const unread = await page.evaluate(() => {
      const parts = (color: string) => color.match(/[\d.]+/g)!.map(Number);
      const light = (color: string) => { const [r, g, b] = parts(color).map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
      const behind = (e: Element | null): string => { if (!e) return "rgb(255, 255, 255)"; const color = getComputedStyle(e).backgroundColor; return parts(color)[3] === 0 ? behind(e.parentElement) : color; };
      return [...document.querySelectorAll<HTMLElement>("body *")].filter((e) => !(e instanceof SVGElement) && e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
        .filter((e) => { const [a, b] = [light(getComputedStyle(e).color), light(behind(e))].sort((x, y) => y - x); return (a! + 0.05) / (b! + 0.05) < 7; }).map((e) => `${e.id || e.className || e.tagName} ${e.textContent!.slice(0, 20)}`);
    });
    expect(unread, path).toEqual([]);
  }
});

for (const lang of ["", "en/"] as const) test(`retour du navigateur : l'adresse et le trajet vont ensemble ${lang}`, async ({ page }) => {
  await bandol(page);
  await open(page, `./${lang}`);
  const home = async () => {
    await expect(page).toHaveURL(new RegExp(`detour-carburant/${lang}$`));
    await ready(page);
    await expect(page.locator(".totem-from")).toContainText("362 rue Faventines");
    await expect(verdict(page)).toHaveText(under("7,8")[lang ? 1 : 0]!);
    await expect(page.getByLabel(lang ? "Litres" : "Litres")).toHaveValue("40");
    await expect(page.locator("[name=carburant]:checked")).toHaveValue("Gazole");
    await expect(page.locator("#note-km")).toHaveText(/^Minimum/);
  };
  const linked = async () => {
    await expect(page.locator(".totem-to")).toContainText("ZAC DES PRADEAUX");
    await expect(page.getByLabel("Litres")).toHaveValue("55");
    await expect(km(page)).toHaveValue("20");
  };
  await home();
  await page.evaluate((hash) => { location.hash = hash; }, from(BEAUSSET, PRADEAUX, "&km=20").replace("l=40", "l=55"));
  await linked();
  await page.goBack();
  await home();
  await page.goForward();
  await linked();
  // Une ancre de la page ne change pas de trajet, à l'aller comme au retour.
  await page.getByLabel("Litres").fill("60");
  await page.evaluate(() => { location.hash = "#contenu"; });
  await page.waitForTimeout(300);
  await expect(page.getByLabel("Litres")).toHaveValue("60");
  await page.goBack();
  await page.waitForTimeout(300);
  await expect(page.getByLabel("Litres")).toHaveValue("60");
  // Station changée après un lien : l'adresse perd le lien, le retour ramène quand même à l'accueil.
  await page.locator(`#mieux [data-to="${SANARY}"]`).click();
  await page.goBack();
  await home();
});

test("retour du navigateur pendant une panne : l'exemple daté, pas le trajet du lien", async ({ page }) => {
  await bandol(page);
  await open(page);
  await page.evaluate((hash) => { location.hash = hash; }, from(BEAUSSET, PRADEAUX));
  await expect(page.locator(".totem-to")).toContainText("ZAC DES PRADEAUX");
  await page.route("**/api/**", (route) => route.abort());
  await page.goBack();
  await expect(page.locator("#reponse")).toHaveAttribute("data-phase", "error");
  await expect(page.locator(".totem-from")).toContainText("362 rue Faventines");
  await expect(page.locator("#etat")).toContainText("Exemple aux prix du 31 décembre 2026 à 11:40");
});

for (const lang of ["", "en/"] as const) test(`A1, le signe moins est toujours devant le montant ${lang}`, async ({ page }) => {
  await open(page, `./${lang}${from("26000014", "26000013")}&p=1859-1959&d=2026-12-31T11:40&u=2026-12-31T08:59:36Z~2026-12-30T23:01:00Z`);
  await expect(page.locator("#calcul .sum small").first()).toHaveText(lang ? "40 L × −€0.100" : "40 L × −0,100 €");
  await expect(page.locator("#calcul .sum dd").first()).toContainText(lang ? "−€4.00" : "−4,00 €");
  await page.locator(".figures summary").click();
  expect(await page.locator("#reponse").innerText()).not.toMatch(lang ? /€[-−]/ : /-\d+,\d+\s*€/);
});
