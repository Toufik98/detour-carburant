/** Pages complètes, écrites au build. Le premier écran existe donc sans JavaScript, avec un exemple daté. */
import { compute, distanceKm, rank, type Station, thousandths } from "./src/detour.ts";
import { kilometres, type Lang, longDate, longMoment, money, TEXT } from "./src/text.ts";
import * as view from "./src/view.ts";
import { type App, share as tags, sitemap as write } from "./share.ts";

export const BASE = "/projects/detour-carburant/";
const SITE = "https://tferhat.com";
const PATHS = { home: { fr: "", en: "en/" }, method: { fr: "methode/", en: "en/method/" }, missing: { fr: "", en: "en/" } } as const;
const APP: App = {
  root: SITE + BASE,
  home: PATHS.home,
  name: { fr: TEXT.fr.title, en: TEXT.en.title },
  summary: {
    fr: "Cette station est moins chère : jusqu'à combien de kilomètres de détour y gagnez-vous vraiment ?",
    en: "This station is cheaper: how many kilometres of detour before you lose money?",
  },
  category: "UtilitiesApplication",
  picture: {
    fr: "Exemple du 31 décembre 2026 à Valence : gazole à 1,898 € au départ, 1,859 € dans la station moins chère. Rentable sous 7,8 km de détour pour 40 L.",
    en: "Example from 31 December 2026 in Valence: diesel at €1.898 at the start, €1.859 at the cheaper station. Worth it under 7.8 km of detour for 40 L.",
  },
  data: [{
    name: { fr: "Prix des carburants", en: "Fuel prices" },
    description: { fr: "Prix, ruptures et fermetures déclarés par les stations-service françaises.", en: "Prices, shortages and closures reported by French filling stations." },
    url: "https://www.prix-carburants.gouv.fr/rubrique/opendata/",
    by: { publisher: { fr: "DGCCRF", en: "DGCCRF" } },
    license: { fr: "Licence Ouverte v2.0", en: "Open Licence v2.0" },
    licenseUrl: "https://www.etalab.gouv.fr/wp-content/uploads/2017/04/ETALAB-Licence-Ouverte-v2.0.pdf",
  }],
};
export const sitemap = (): string => write(APP, [PATHS.home, PATHS.method]);

/** Constats figés au 31 décembre 2026, les mêmes que « findings » dans /api/v1/meta : le parcours de test les compare. */
export const FINDINGS = { stations: 5001, losing: 2489, otherPays: 372, percent: "49,8", percentAt10: "29,3", older: "25,8" };
const none = FINDINGS.losing - FINDINGS.otherPays;
const direct = FINDINGS.stations - FINDINGS.losing;

const count = (n: number, lang: Lang) => n.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB");
const share = (n: number, lang: Lang) => `${(n / FINDINGS.stations * 100).toLocaleString(lang === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: 1, minimumFractionDigits: 1 })}${lang === "fr" ? "\u00a0%" : "%"}`;
const decimal = (text: string, lang: Lang) => (lang === "fr" ? `${text}\u00a0%` : `${text.replace(",", ".")}%`);

function shell(lang: Lang, page: keyof typeof PATHS, title: string, description: string, body: string, script = ""): string {
  const other = lang === "fr" ? "en" : "fr";
  const heading = page === "home" ? `<h1>${TEXT[lang].title}</h1>` : `<p class="home"><a href="${BASE}${PATHS.home[lang]}">${TEXT[lang].title}</a></p>`;
  // Espaces insécables : pas de nombre séparé de son unité, ni de signe double en début de ligne.
  const text = body.replace(/(\d) (?=km|L\b|jours|days|minutes)/g, "$1\u00a0").replace(/ (?=[:;?!»÷×=])/g, "\u00a0").replace(/« /g, "«\u00a0");
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<meta name="theme-color" content="#1f2226">
${page === "missing" ? `<meta name="robots" content="noindex">` : tags(APP, lang, PATHS[page], title, description)}
<link rel="icon" href="${BASE}favicon.svg" type="image/svg+xml">
<link rel="preload" href="${BASE}fonts/overpass-4.000.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${BASE}style.css">
${script}</head>
<body>
<a class="skip" href="#contenu">${lang === "fr" ? "Aller au contenu" : "Skip to content"}</a>
<header class="top">${heading}<a id="langue" class="lang" href="${BASE}${PATHS[page][other]}" lang="${other}" hreflang="${other}">${other === "en" ? "English" : "Français"}</a></header>
<main id="contenu">
${text}
</main>
<footer class="foot">
<p>${lang === "fr" ? "Source : prix des carburants, DGCCRF," : "Source: fuel prices, DGCCRF,"} <a href="https://www.etalab.gouv.fr/wp-content/uploads/2017/04/ETALAB-Licence-Ouverte-v2.0.pdf">${lang === "fr" ? "Licence Ouverte v2.0" : "Open Licence v2.0"}</a>. ${
  lang === "fr" ? "Les enseignes n'y figurent pas." : "It does not include brand names."}</p>
<p>${page === "home" ? `<a href="${BASE}${PATHS.method[lang]}">${lang === "fr" ? "Méthode et limites" : "Method and limits"}</a>` : `<a href="${BASE}${PATHS.home[lang]}">${lang === "fr" ? "Retour au calcul" : "Back to the calculation"}</a>`}</p>
<p>${lang === "fr" ? "Un projet de" : "A project by"} <a href="https://tferhat.com/me/">Toufik Ferhat</a>.</p>
</footer>
</body>
</html>
`;
}

const field = (id: string, label: string, value: string, unit: string, extra = "") =>
  `<div class="field"><label for="${id}">${label}</label><span class="box"><input id="${id}" inputmode="decimal" autocomplete="off" value="${value}" aria-describedby="${id}-erreur"><span class="unit" aria-hidden="true">${unit}</span></span>${extra}<p id="${id}-erreur" class="error" role="alert"></p></div>`;

export function home(lang: Lang, stations: Station[], now: string): string {
  const fr = lang === "fr";
  const t = TEXT[lang];
  const state: view.State = { lang, fuel: "Gazole", litres: 40_000, perKm: 200, now: Date.parse(now), live: false, stations, from: stations[0]!.id, to: stations[1]!.id, typed: {}, fixed: null, scale: 0 };
  const m = view.model(state);
  const source: view.Source = { phase: "example", fileTime: now, closuresTime: null, stale: false, sample: false, place: null, notice: null, cleared: false, reset: false };
  const km = (m.km! / 1000).toFixed(1);
  const body = `<noscript><p class="noscript">${fr
    ? "Sans JavaScript, cette page montre un exemple daté. Le calcul : litres × écart de prix, moins kilomètres × coût au kilomètre."
    : "Without JavaScript, this page shows a dated example. The sum: litres × price gap, minus kilometres × cost per kilometre."}</p></noscript>
<div class="layout">
<section id="reponse" class="answer" aria-label="${fr ? "Réponse" : "Answer"}">
<p id="etat" class="status" role="status">${view.status(source, m)}</p>
<div id="totems" class="totems">${view.totems(m)}</div>
<div class="sign"><p id="verdict" tabindex="-1" data-tone="${view.verdict(m)!.tone}">${view.sign(m)}</p></div>
<div id="calcul" class="sums">${view.sums(m)}</div>
<div id="encart" class="aside">${view.aside(m)}</div>
<form id="formulaire">
<fieldset disabled><legend class="visually-hidden">${fr ? "Vos kilomètres et vos réglages" : "Your kilometres and settings"}</legend>
<div class="road"><div id="route" class="drawing">${view.road(m)}</div>
<input id="curseur" type="range" min="0" max="${m.scale}" step="0.1" value="${km}" aria-label="${fr ? "Mes kilomètres en plus" : "My extra kilometres"}" aria-valuetext="${view.spoken(m)}" aria-describedby="note-km"></div>
<div class="settings">
${field("km", fr ? "Kilomètres en plus, aller-retour" : "Extra kilometres, round trip", km.replace(".", fr ? "," : "."), "km",
    `<p id="note-km" class="hint">${view.kmNote(m)}</p><button id="minimum" type="button" class="link" hidden>${fr ? "Revenir au minimum" : "Reset to minimum"}</button>`)}
${field("litres", fr ? "Litres" : "Litres", "40", "L")}
${field("cout", fr ? "Coût au kilomètre (hypothèse à ajuster)" : "Cost per kilometre (assumption, adjust it)", fr ? "0,20" : "0.20", "€/km")}
</div></fieldset></form>
<fieldset id="manuel" class="manual" disabled hidden><legend>${fr ? "Deux prix à la main" : "Two prices by hand"}</legend>
${field("prix-depart", fr ? "Prix au départ" : "Starting price", "", "€/L")}${field("prix-destination", fr ? "Prix à destination" : "Destination price", "", "€/L")}
<p id="rappel" class="recall" aria-hidden="true"></p></fieldset>
<div class="actions"><a id="changer" class="button" href="#choisir">${fr ? "Changer de station" : "Change station"}</a>
<button id="copier" type="button" class="button quiet" hidden>${fr ? "Copier le lien" : "Copy link"}</button></div>
<p id="lien-etat" class="hint" role="status"></p><input id="lien" class="copy" readonly hidden aria-label="${fr ? "Lien à copier" : "Link to copy"}">
<details class="figures"><summary>${fr ? "Le calcul, kilomètre par kilomètre" : "The sum, kilometre by kilometre"}</summary><div id="tableau">${view.table(m)}</div></details>
<p id="annonce" class="visually-hidden" role="status"></p>
</section>
<section id="choisir" class="choose" aria-labelledby="titre-choisir">
<h2 id="titre-choisir">${fr ? "Choisir les stations" : "Choose the stations"}</h2>
<div class="field"><label for="recherche">${fr ? "Commune ou code postal" : "Town or postcode"}</label>
<input id="recherche" type="search" autocomplete="off" spellcheck="false" disabled aria-describedby="recherche-etat">
<ul id="resultats" class="results"></ul><p id="recherche-etat" class="hint" role="status"></p></div>
<fieldset disabled><legend>${fr ? "Carburant" : "Fuel"}</legend><div id="carburants" class="fuels">${view.fuels(state)}</div></fieldset>
<fieldset disabled><div class="field"><label for="depart">${fr ? "Station de départ" : "Starting station"}</label><select id="depart">${view.origins(state, [stations[0]!])}</select></div></fieldset>
<h3 id="titre-liste">${t.ranking}</h3>
<div id="liste"><div id="liste-avant"><p class="empty">${t.noList}</p></div><ol id="mieux" class="ways"></ol>
<details id="suite" hidden><summary id="suite-titre"></summary><ol id="reste" class="ways" start="${view.LONG + 1}"></ol></details><div id="liste-suite"></div></div>
<p class="export"><a id="csv" class="link" href="${BASE}api/v1/departments/26/stations.csv" download>${fr ? "Télécharger le CSV" : "Download CSV"}</a> <span class="hint">${fr ? "Tous les prix du département." : "Every price in the department."}</span></p>
</section>
${elsewhere(lang)}
</div>
<script type="application/json" id="exemple">${JSON.stringify({ now, stations }).replace(/</g, "\\u003c")}</script>`;
  return shell(lang, "home", t.title, APP.summary[lang], body,
  `<script src="${BASE}lien.js"></script>\n<script type="module" src="${BASE}app/app.js"></script>\n${["detour", "link", "text", "view"].map((name) => `<link rel="modulepreload" href="${BASE}app/${name}.js">\n`).join("")}`);
}

function elsewhere(lang: Lang): string {
  const fr = lang === "fr";
  const at = (n: number) => `${(n / FINDINGS.stations * 100).toFixed(2)}%`;
  const strip = `<svg class="strip" width="100%" height="56" aria-hidden="true" focusable="false"><defs><pattern id="hachures-2" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3" height="12"/></pattern></defs>
<rect class="zone-gain" width="${at(direct)}" height="56"/><rect class="zone-other" x="${at(direct)}" width="${at(FINDINGS.otherPays)}" height="56"/><rect class="zone-loss" x="${at(direct + FINDINGS.otherPays)}" width="${at(none)}" height="56"/><rect fill="url(#hachures-2)" x="${at(direct + FINDINGS.otherPays)}" width="${at(none)}" height="56"/><line class="dashes" x1="0" x2="100%" y1="28" y2="28"/></svg>`;
  const key = (tone: string, n: number, text: string) => `<li class="${tone}"><b>${share(n, lang)}</b> ${text} <small>${count(n, lang)} stations</small></li>`;
  return `<section class="elsewhere" aria-labelledby="titre-ailleurs">
<h2 id="titre-ailleurs">${fr ? "Et ailleurs ?" : "What about elsewhere?"}</h2>
<p class="lead">${fr
    ? `Parmi les stations qui ont une voisine moins chère à 10 km, une fois sur deux l'aller-retour vers la moins chère coûte plus qu'il ne rapporte.`
    : "Among stations with a cheaper neighbour within 10 km, half the time the round trip to the cheapest costs more than it saves."}</p>
${strip}
<ul class="key">${key("gain", direct, fr ? "l'aller-retour vers la moins chère peut rapporter" : "the round trip to the cheapest can pay off")}${
  key("other", FINDINGS.otherPays, fr ? "la moins chère fait perdre, mais une autre voisine moins chère reste rentable" : "the cheapest loses money, but another cheaper neighbour still pays off")}${
  key("loss", none, fr ? "aucune voisine ne rembourse le trajet" : "no neighbour pays for the trip")}</ul>
<p>${fr
    ? `Gazole, 40 L, 0,20 € par kilomètre, ${count(FINDINGS.stations, lang)} stations hors autoroute, le 31 décembre 2026. Distances à vol d'oiseau : par la route, les pertes sont au moins aussi nombreuses. À 0,10 € par kilomètre, la part de trajets perdants passe de ${decimal(FINDINGS.percent, lang)} à ${decimal(FINDINGS.percentAt10, lang)}.`
    : `Diesel (Gazole), 40 L, €0.20 per kilometre, ${count(FINDINGS.stations, lang)} stations off the motorway, on 31 December 2026. Straight-line distances: by road, at least as many trips lose money. At €0.10 per kilometre, the share of losing trips goes from ${decimal(FINDINGS.percent, lang)} to ${decimal(FINDINGS.percentAt10, lang)}.`}</p>
<p>${fr
    ? `Regardez aussi la date : ce jour-là, un prix du Gazole sur quatre avait plus de 7 jours (${decimal(FINDINGS.older, lang)}).`
    : `Check the date too: that day, one Gazole price in four was more than 7 days old (${decimal(FINDINGS.older, lang)}).`}</p>
</section>`;
}

export function method(lang: Lang, stations: Station[], now: string): string {
  const fr = lang === "fr";
  const [from, to] = stations as [Station, Station];
  const priceOf = (s: Station) => thousandths(s.fuels.Gazole.price!);
  const straight = thousandths(2 * distanceKm(from, to)!);
  const r = compute(40_000, priceOf(from), priceOf(to), straight, 200);
  if (rank(stations, from, "Gazole", 40_000, 200, Date.parse(now))[0]?.id !== to.id) throw new Error("L'exemple n'est plus la mieux classée");
  const [saving, cost, balance] = [r.gross_saving, r.trip_cost, r.balance].map((value) => money(value, lang));
  const [limit, least] = [kilometres(r.threshold_km! * 1000, lang), kilometres(straight, lang)];
  const title = fr ? "Méthode et limites" : "Method and limits";
  const feed = "https://www.prix-carburants.gouv.fr/rubrique/opendata/";
  const body = `<article class="text"><h1>${title}</h1>${fr ? `
<h2>Le calcul</h2>
<p class="formula">solde = litres × écart de prix − kilomètres en plus × coût au kilomètre</p>
<p class="formula">seuil = litres × écart de prix ÷ coût au kilomètre</p>
<p>Exemple du ${longDate(now, lang)}, du ${from.address} au ${to.address}, à Valence : 40 L de Gazole à 0,039 € d'écart économisent ${saving}. À 0,20 € par kilomètre, le détour rembourse jusqu'à ${limit}. L'aller-retour en ligne droite fait déjà ${least}, soit ${cost} : il reste au mieux ${balance}.</p>
<ul><li>Le calcul se fait sur les valeurs exactes. Seul l'affichage est arrondi : au centime et à 100 mètres.</li>
<li>Un trajet supposé gratuit n'a pas de seuil. Une station pas moins chère ne rembourse aucun détour.</li>
<li>0,20 € par kilomètre est une hypothèse, pas un tarif officiel. Mettez le coût de votre voiture.</li></ul>
<h2>Les kilomètres</h2>
<p>Le site ne connaît pas votre route. Sans saisie, il compte l'aller-retour à vol d'oiseau entre les deux stations. C'est un minimum, d'où la mention « au mieux ». Dès que vous donnez vos kilomètres, ils le remplacent, pour cette station seulement. Ils peuvent être plus courts si la station est déjà sur votre trajet.</p>
<p>Le temps passé, les péages et les sorties d'autoroute ne sont pas comptés.</p>
<h2>Le classement</h2>
<p>Les stations moins chères situées à 10 km ou moins sont triées par solde, pas par prix. À solde égal, la plus proche passe devant. Si le meilleur solde est nul ou négatif, aucune n'est recommandée. Si le départ n'a pas de prix valable, aucun solde n'est calculé : les stations proches sont triées par prix, puis par distance. Restent hors classement :</p>
<ul><li>les stations fermées, en rupture ou qui ne vendent pas ce carburant ;</li><li>les prix de plus de 30 jours (un avertissement apparaît dès 7 jours) ;</li>
<li>les prix inhabituels : plus d'un tiers sous la médiane nationale, ou plus de moitié au-dessus. Ils sont montrés tels quels, sans correction ;</li><li>les stations d'autoroute, qui ne peuvent servir que de départ.</li></ul>
<h2>Les données</h2>
<p>Les prix sont déclarés par les stations et publiés par la DGCCRF dans <a href="${feed}">deux fichiers ouverts</a>, sous Licence Ouverte v2.0. Le site les vérifie chaque heure et signale des prix non vérifiés depuis deux heures. Prix et ruptures viennent du flux instantané, fermetures du flux quotidien. Si le fichier des fermetures est indisponible, les prix continuent d'être mis à jour et le dernier fichier de fermetures reçu est gardé ; passé 48 heures, le résultat en donne la date. Toutes les heures sont celles de Paris.</p>
<ul><li>Une fermeture compte si elle a commencé et si sa fin est postérieure à maintenant. La source ne dit pas si une fin à minuit inclut ce jour.</li>
<li>Une rupture n'est présentée comme en cours que si elle date de 30 jours au plus. Une rupture « définitive » veut dire que le carburant n'est pas vendu.</li>
<li>Le flux ne contient aucune station d'outre-mer.</li>
<li>Les enseignes sont absentes de la source : la station est décrite par son adresse, comme elle l'a déclarée.</li>
<li>Un prix déclaré n'est pas vérifié. Celui de la pompe fait foi.</li></ul>
<h2>« Et ailleurs ? »</h2>
<p>Ces constats sont figés au ${longMoment(now, lang)}. Ils portent sur le Gazole, hors autoroute, avec des prix de 7 jours au plus. Une seule matinée, un 31 décembre : les fêtes ont pu vieillir les prix.</p>
<h2>Votre vie privée</h2>
<p>Le calcul se fait dans votre navigateur. Le serveur reçoit seulement le numéro du département consulté, jamais la station, les litres ou les kilomètres. Le lien partagé les écrit après « # », une partie que le navigateur n'envoie pas. Il garde aussi les prix vus, chacun avec sa date de déclaration, et l'heure du fichier d'où ils viennent. Ni compte, ni cookie, ni mesure d'audience.</p>` : `
<h2>The sum</h2>
<p class="formula">balance = litres × price gap − extra kilometres × cost per kilometre</p>
<p class="formula">threshold = litres × price gap ÷ cost per kilometre</p>
<p>Example from ${longDate(now, lang)}, ${from.address} to ${to.address}, in Valence: 40 L of Gazole (diesel) with a €0.039 gap saves ${saving}. At €0.20 per kilometre, the detour pays off up to ${limit}. The straight-line round trip is already ${least}, or ${cost}, which leaves ${balance} at best.</p>
<ul><li>Sums use exact values. Only the display is rounded, to the cent and to 100 metres.</li>
<li>A trip assumed to be free has no threshold. A station that is not cheaper never pays for a detour.</li>
<li>€0.20 per kilometre is an assumption, not an official rate. Enter the cost of your own car.</li></ul>
<h2>Kilometres</h2>
<p>The site does not know your route. Until you enter something, it counts the straight-line round trip between the two stations. That is a minimum, hence “at best”. Once you give your own kilometres, they replace it, for that station only. They can be shorter if the station is already on your way.</p>
<p>Time, tolls and motorway exits are not counted.</p>
<h2>Ranking</h2>
<p>Cheaper stations within 10 km are sorted by balance, not by price. When balances are equal, the closer one comes first. If the best balance is zero or negative, none is recommended. If the start has no valid price, no balance is worked out: nearby stations are sorted by price, then by distance. Not ranked:</p>
<ul><li>stations that are closed, out of stock or do not sell this fuel;</li><li>prices more than 30 days old (a warning appears after 7 days);</li>
<li>unusual prices: more than a third below the national median, or more than half above it. They are shown as they are, not corrected;</li><li>motorway stations, which can only be a starting point.</li></ul>
<h2>Data</h2>
<p>Prices are reported by the stations and published by the DGCCRF, the French consumer protection authority, in <a href="${feed}">two open files</a> under the Open Licence v2.0. The site checks them every hour and flags prices that have not been checked for two hours. Prices and shortages come from the live feed, closures from the daily one. If the closures file is unavailable, prices keep being updated and the last closures file received is kept; once it is more than 48 hours old, the result gives its date. All times are Paris time.</p>
<ul><li>A closure counts if it has started and ends later than now. The source does not say whether an end at midnight includes that day.</li>
<li>A shortage is shown as current only if it is 30 days old or less. A “permanent” shortage means the fuel is not sold there.</li>
<li>The feed has no stations in the French overseas territories.</li>
<li>The source has no brand names: a station is described by its address, as it was reported.</li>
<li>Reported prices are not verified. The price at the pump is the one that counts.</li></ul>
<h2>“What about elsewhere?”</h2>
<p>These findings are frozen at ${longMoment(now, lang)}, Paris time. They cover Gazole, off the motorway, with prices 7 days old or less. A single morning, on 31 December: the holidays may have made prices older.</p>
<h2>Your privacy</h2>
<p>The sum runs in your browser. The server only receives the number of the department you look at, never the station, the litres or the kilometres. A shared link puts them after “#”, a part the browser does not send. It also keeps the prices you saw, each with the date it was reported, and the time of the file they came from. No account, no cookie, no analytics.</p>`}
</article>`;
  return shell(lang, "method", `${title} · ${TEXT[lang].title}`, fr ? "Formule, sources, exclusions et limites du calcul de détour." : "Formula, sources, exclusions and limits of the detour calculation.", body);
}

export const missing = (): string => shell("fr", "missing", "Page introuvable", "Page introuvable", `<article class="text"><h1>Page introuvable</h1>
<p><a href="${BASE}">Le détour vaut-il le plein ?</a></p><p lang="en">Page not found. <a href="${BASE}en/">Is the detour worth the fill-up?</a></p></article>`);
