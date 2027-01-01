/** Textes de l'interface et formats. Les pages rédigées sont dans pages.ts, hors du navigateur. */
import type { Exclusion, Fuel, Station } from "./detour.ts";

export type Lang = "fr" | "en";
const NBSP = "\u00a0";
const LOCALE = { fr: "fr-FR", en: "en-GB" } as const;

// ------------------------------------------------------------------ formats
/** Créer un format coûte bien plus que s'en servir : chacun est gardé. */
const numbers = new Map<string, Intl.NumberFormat>();
function number(value: number, lang: Lang, min: number, max = min): string {
  const key = `${lang}${min}${max}`;
  let format = numbers.get(key);
  if (!format) numbers.set(key, format = new Intl.NumberFormat(LOCALE[lang], { minimumFractionDigits: min, maximumFractionDigits: max }));
  return format.format(value);
}

/** Millionièmes d'euro, arrondis au centime. signed : le signe plus est écrit aussi. */
export function money(micros: number, lang: Lang, signed = false): string {
  const cents = Math.round(Math.abs(micros) / 10_000);
  const sign = cents === 0 ? "" : micros < 0 ? "−" : signed ? "+" : "";
  return sign + (lang === "fr" ? `${number(cents / 100, lang, 2)}${NBSP}€` : `€${number(cents / 100, lang, 2)}`);
}
export const isZero = (micros: number): boolean => Math.round(Math.abs(micros) / 10_000) === 0;

/** Comme pour money, le signe moins vient avant le symbole de l'euro. */
export function price(thousandth: number, lang: Lang): string {
  const amount = number(Math.abs(thousandth) / 1000, lang, 3);
  return (thousandth < 0 ? "−" : "") + (lang === "fr" ? `${amount}${NBSP}€` : `€${amount}`);
}

/** Un minimum ou un seuil a une décimale ; une saisie garde les siennes. */
export const kilometres = (thousandth: number, lang: Lang, typed = false): string =>
  `${number(thousandth / 1000, lang, typed ? 0 : 1, typed ? 3 : 1)}${NBSP}km`;

export const plain = (thousandth: number, lang: Lang, min = 0, max = 3): string =>
  number(thousandth / 1000, lang, min, max).replace(/\s/g, "").replace(lang === "en" ? /,/g : /$^/, "");

/** L'heure affichée est toujours celle de Paris, quel que soit le fuseau du navigateur. */
const dates = new Map<string, Intl.DateTimeFormat>();
function date(moment: number, locale: string, options: Intl.DateTimeFormatOptions, zone: string): string {
  const key = [locale, zone, ...Object.entries(options).flat()].join();
  let format = dates.get(key);
  if (!format) dates.set(key, format = new Intl.DateTimeFormat(locale, { ...options, timeZone: zone }));
  return format.format(moment);
}
const day = (moment: number, lang: Lang, options: Intl.DateTimeFormatOptions, zone = "Europe/Paris") =>
  date(moment, LOCALE[lang], options, zone).replace(/^1 /, lang === "fr" ? "1er " : "1 ");
const time = (moment: number, zone = "Europe/Paris") => date(moment, "fr-FR", { hour: "2-digit", minute: "2-digit" }, zone);
export const longDate = (iso: string, lang: Lang, year = true): string =>
  day(Date.parse(iso), lang, { day: "numeric", month: "long", ...(year && { year: "numeric" }) });
/** 2026-12-31T11:40, heure de Paris sans fuseau, ou date ISO complète. */
export function longMoment(iso: string, lang: Lang): string {
  const zone = iso.length === 16 ? "UTC" : "Europe/Paris";
  const moment = Date.parse(iso.length === 16 ? `${iso}Z` : iso);
  return `${day(moment, lang, { day: "numeric", month: "long", year: "numeric" }, zone)} ${lang === "fr" ? "à" : "at"} ${time(moment, zone)}`;
}
/** L'année est écrite dès que ce n'est plus celle du lecteur. */
export function shortDate(iso: string, lang: Lang, now: number): string {
  const moment = Date.parse(iso);
  const year = (at: number) => day(at, lang, { year: "numeric" });
  return day(moment, lang, { day: "numeric", month: "short", ...(year(moment) !== year(now) && { year: "numeric" }) });
}
export const shortMoment = (iso: string, lang: Lang, now: number): string => (lang === "fr"
  ? `déclaré le ${shortDate(iso, lang, now)} à\u00a0${time(Date.parse(iso))}`
  : `reported ${shortDate(iso, lang, now)} at\u00a0${time(Date.parse(iso))}`);
/** Majuscule en tête, ou minuscule pour placer une phrase après deux points. */
export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
export const lower = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

// ------------------------------------------------------------------ textes
const FR = {
  title: "Le détour vaut-il le plein ?",
  from: "Départ",
  to: "Moins chère",
  toOther: "Destination",
  perLitre: "le litre",
  threshold: (x: string) => `Rentable sous ${x} de détour`,
  noDistance: (x: string) => `Distance inconnue : seuil à ${x} de détour`,
  /** Remplacé en un instant : pas plus de lignes que le verdict qui suit, pour ne pas déplacer la page. */
  checking: (x: string) => `On vérifie la distance : seuil à ${x}`,
  unchecked: (x: string) => `Distance non vérifiée : seuil à ${x} de détour`,
  impossible: "Un aller-retour exprès ne peut pas rapporter",
  onlyOnTheWay: "Rentable seulement si la station est sur votre trajet",
  gain: (x: string) => `Vous gagnez ${x}`,
  loss: (x: string) => `Vous perdez ${x}`,
  even: "À l'équilibre",
  notCheaper: "Pas moins cher : aucun détour ne rapporte",
  noThreshold: "Pas de seuil : vous avez supposé un trajet gratuit",
  noUse: (why: string) => `Aucun détour utile : ${why}`,
  startBlocked: (why: string) => `Départ à changer : ${why}`,
  oldLink: "Prix du lien trop anciens",
  undatedLink: "Prix du lien sans date",
  noStart: "Aucun départ au prix valable à 10 km",
  noNeighbour: "Aucune station moins chère à 10 km, à vol d'oiseau.",
  noOrigin: "Choisissez une station de départ qui affiche un prix.",
  noOriginPosition: "La position de cette station est inconnue : aucune distance à calculer.",
  waitPrices: "Saisissez deux prix pour voir le seuil.",
  waiting: "Chargement des prix…",
  saving: "Économie",
  trip: "Trajet",
  atBest: "Au mieux",
  balance: "Solde",
  ifOnTheWay: "Si sur votre trajet",
  limit: "Seuil",
  missingDistance: "Pour conclure, il manque la distance.",
  tripUnknown: "à saisir",
  minimum: "Minimum : aller-retour à vol d'oiseau. La route est au moins aussi longue.",
  ownKm: "Vos kilomètres, pour cette station seulement.",
  typeLoss: "Indiquez vos kilomètres : au-delà du seuil, la perte est sûre.",
  typeKm: "Indiquez vos kilomètres en plus pour voir le solde.",
  onTheWay: "Moins que le vol d'oiseau : possible si la station est sur votre trajet.",
  uncheckedKm: "Vol d'oiseau inconnu : ces kilomètres ne sont pas vérifiés.",
  motorway: "Sortie, péage et temps non comptés",
  straightMark: (x: string) => `aller-retour à vol d'oiseau : ${x}`,
  borne: "seuil",
  gains: "on gagne",
  loses: "on perd",
  sliderValue: (km: string, minimum: boolean, verdict: string) => `${km}${minimum ? ", minimum à vol d'oiseau" : ""}. ${verdict}`,
  // {a} et {b} portent tous deux « au mieux » s'ils partent du minimum.
  cheapestLoses: (a: string, b: string, aMin: boolean, bMin: boolean) => bMin
    ? `La moins chère n'est pas la plus rentable : au mieux, ${a} contre ${b} ici.`
    : `La moins chère n'est pas la plus rentable : ${a}${aMin ? " au mieux" : ""}, contre ${b} ici.`,
  seeCheapest: "Voir la moins chère",
  better: (where: string, x: string, min: boolean) => `Mieux classée : ${where}, ${x}${min ? " au mieux" : ""}.`,
  seeBetter: "Voir la mieux classée",
  noneWorth: "Aucune station proche ne rembourse un aller-retour exprès.",
  cheapest: "La moins chère",
  minimumKm: (x: string) => `${x} au minimum`,
  typedKm: (x: string) => `${x} saisis`,
  ranking: "Où aller, du meilleur solde au moins bon",
  around: "Stations proches, par prix puis par distance",
  aroundWhy: "Sans prix de départ valable, aucun solde. Partez d'une de ces stations, ou choisissez-la comme arrivée.",
  noAround: "Aucune autre station au prix valable à 10 km, à vol d'oiseau.",
  crow: (x: string) => `à ${x} à vol d'oiseau`,
  noneAround: "Aucune station proche n'a de prix valable pour ce carburant.",
  leave: "En partir",
  go: "Y aller",
  oldPrice: (n: number) => `Prix déclaré il y a ${n} jours. Vérifiez avant de partir.`,
  unknownDate: "Date du prix inconnue",
  priceOn: (price: string, date: string | null) => date ? `${price} du ${date}` : `${price}, date inconnue`,
  now: (x: string) => `Prix actuel : ${x}`,
  others: (n: number) => n > 1 ? `Voir les ${n} stations suivantes` : "Voir la station suivante",
  excluded: (n: number) => n > 1 ? `${n} stations non classées` : "1 station non classée",
  pricier: (n: number) => n > 1 ? `${n} stations au même prix ou plus chères` : "1 station au même prix ou plus chère",
  notSold: (n: number) => n > 1 ? `${n} stations sans ce carburant` : "1 station sans ce carburant",
  noList: "Le classement a besoin des prix actuels.",
  currentPrices: "Classement aux prix actuels",
  gone: "absente du fichier actuel",
  addressComing: "Adresse à venir…",
  missing: "station absente du fichier actuel",
  tooOld: "prix déclaré il y a plus de 30 jours",
  undated: "date du prix inconnue",
  aged: (who: string, what: string) => `${who} : ${what}`,
  station: (id: string) => `Station ${id}`,
  yourPrice: "Prix saisi",
  unavailable: "Pas de prix",
  noStation: "Aucune station choisie",
  heading: (where: string) => `Destination : ${where} ; choisissez un départ.`,
  example: (x: string) => `Exemple aux prix du ${x}, heure de Paris.`,
  loading: "Chargement des prix actuels…",
  prices: (x: string) => `Prix du ${x}, heure de Paris.`,
  shared: (x: string) => `Prix partagés par un lien, lus dans le fichier du ${x}, heure de Paris.`,
  unchanged: "Ils n'ont pas changé depuis.",
  changed: "Depuis, au moins un prix a changé ou a été redéclaré.",
  sample: "Extrait de test, pas tout le pays.",
  closures: (date: string) => `Fermetures des stations connues au ${date}\u00a0: vérifiez avant de partir.`,
  late: "Mise à jour en retard.",
  error: (where: string | null) => `Prix indisponibles${where ? ` pour ${where}` : ""}.`,
  noCurrent: "Prix actuels indisponibles.",
  fromLink: "Calcul fait avec les prix du lien, à vérifier avant de partir.",
  byHand: "Saisir deux prix à la main",
  kept: "En attendant, le calcul précédent reste affiché.",
  retry: "Réessayer",
  useCurrent: "Utiliser les prix actuels",
  seenGone: "Une station de ce lien n'est plus dans le fichier. Les prix partagés restent affichés ; vous pouvez en choisir une autre.",
  replaced: "Une station de ce lien n'est plus dans le fichier : le site l'a remplacée.",
  elsewhere: (town: string, other: string, distance: string) => `Aucun prix valable pour ce carburant à ${town} : départ proposé à la station la plus proche qui en a un, à ${other}, ${distance}.`,
  nowhere: (town: string) => `Aucun prix valable pour ce carburant à ${town}, ni à 10 km. Essayez un autre carburant ou une autre commune.`,
  tooFar: "est trop loin, à plus de 10 km à vol d'oiseau",
  noValidPrice: "n'a pas de prix valable pour ce carburant",
  lost: (name: string, why: string, replaced: boolean) => `L'arrivée choisie, ${name}, ${why} : ${replaced ? "la mieux classée la remplace" : "elle n'est pas gardée"}.`,
  startKept: "Départ gardé, avec l'arrivée que vous avez choisie.",
  nowStart: (name: string) => `L'arrivée choisie, ${name}, devient le départ proposé.`,
  cleared: "Les kilomètres saisis valaient pour un autre trajet : ils sont effacés.",
  reset: "Litres, coût et carburant sont revenus à leurs valeurs de départ.",
  broken: "Ce lien est incomplet : voici le cas de départ.",
  copied: "Lien copié.",
  copyByHand: "Copie refusée par le navigateur. Voici le lien :",
  results: (n: number) => n > 1 ? `${n} communes trouvées` : "1 commune trouvée",
  someResults: (shown: number, n: number) => `${shown} communes affichées sur ${n}. Un code postal précise la recherche.`,
  moreResults: (n: number) => n > 1 ? `Voir les ${n} suivantes` : "Voir la suivante",
  searchError: "Recherche indisponible. Réessayez dans un instant.",
  overseas: "Le fichier officiel ne contient aucune station d'outre-mer.",
  noPlace: "Aucune station pour cette recherche. Essayez un code postal voisin.",
  stations: (n: number) => n > 1 ? `${n} stations` : "1 station",
  chooseStation: "Choisir une station",
  badLitres: "Entre 1 et 1 000 litres.",
  badKm: "Entre 0 et 5 000 km.",
  badCost: "Entre 0 et 10 € par kilomètre.",
  badPrice: "Un prix au litre, par exemple 1,859.",
  tableKm: "Kilomètres en plus",
  tableCost: "Coût du trajet",
  tableBalance: "Solde",
};

const EN: typeof FR = {
  title: "Is the detour worth the fill-up?",
  from: "Start",
  to: "Cheaper",
  toOther: "Destination",
  perLitre: "per litre",
  threshold: (x) => `Worth it under ${x} of detour`,
  noDistance: (x) => `Distance unknown: break-even at ${x} of detour`,
  checking: (x) => `Checking distance: break-even at ${x}`,
  unchecked: (x) => `Distance not checked: break-even at ${x} of detour`,
  impossible: "A special trip cannot pay off",
  onlyOnTheWay: "Only worth it if the station is on your way",
  gain: (x) => `You save ${x}`,
  loss: (x) => `You lose ${x}`,
  even: "Break-even",
  notCheaper: "Not cheaper: no detour pays off",
  noThreshold: "No threshold: you assumed a free trip",
  noUse: (why) => `No point in a detour: ${why}`,
  startBlocked: (why) => `Change the start: ${why}`,
  oldLink: "Prices in the link are too old",
  undatedLink: "Prices in the link have no date",
  noStart: "No start with a valid price within 10 km",
  noNeighbour: "No cheaper station within 10 km, straight line.",
  noOrigin: "Choose a starting station that shows a price.",
  noOriginPosition: "This station has no known position, so no distance can be worked out.",
  waitPrices: "Type in two prices to see the threshold.",
  waiting: "Loading prices…",
  saving: "Saving",
  trip: "Trip",
  atBest: "At best",
  balance: "Balance",
  ifOnTheWay: "If on your way",
  limit: "Break-even at",
  missingDistance: "To conclude, the distance is missing.",
  tripUnknown: "to enter",
  minimum: "Minimum: straight-line round trip. The road is at least as long.",
  ownKm: "Your kilometres, for this station only.",
  typeLoss: "Enter your kilometres: past the break-even point, you are sure to lose.",
  typeKm: "Enter your extra kilometres to see the balance.",
  onTheWay: "Less than the straight line: possible if the station is on your way.",
  uncheckedKm: "Straight line unknown: these kilometres are not checked.",
  motorway: "Exit, toll and time not included",
  straightMark: (x) => `straight-line round trip: ${x}`,
  borne: "limit",
  gains: "you save",
  loses: "you lose",
  sliderValue: (km, minimum, verdict) => `${km}${minimum ? ", straight-line minimum" : ""}. ${verdict}`,
  cheapestLoses: (a, b, aMin, bMin) => bMin
    ? `The cheapest is not the best deal: at best, ${a} versus ${b} here.`
    : `The cheapest is not the best deal: ${a}${aMin ? " at best" : ""}, versus ${b} here.`,
  seeCheapest: "See the cheapest",
  better: (where, x, min) => `Ranked higher: ${where}, ${x}${min ? " at best" : ""}.`,
  seeBetter: "See the top-ranked",
  noneWorth: "No nearby station pays for a special trip.",
  cheapest: "Cheapest",
  minimumKm: (x) => `${x} minimum`,
  typedKm: (x) => `${x} entered`,
  ranking: "Where to go, best balance first",
  around: "Nearby stations, by price then distance",
  aroundWhy: "Without a valid starting price, there is no balance. Start from one of these stations, or make it the destination.",
  noAround: "No other station with a valid price within 10 km, straight line.",
  crow: (x) => `${x} away, straight line`,
  noneAround: "No nearby station has a valid price for this fuel.",
  leave: "Start here",
  go: "Go there",
  oldPrice: (n) => `Price reported ${n} days ago. Check before you go.`,
  unknownDate: "Price date unknown",
  priceOn: (price, date) => date ? `${price} from ${date}` : `${price}, date unknown`,
  now: (x) => `Current price: ${x}`,
  others: (n) => n > 1 ? `Show the next ${n} stations` : "Show the next station",
  excluded: (n) => n > 1 ? `${n} stations not ranked` : "1 station not ranked",
  pricier: (n) => n > 1 ? `${n} stations at the same price or dearer` : "1 station at the same price or dearer",
  notSold: (n) => n > 1 ? `${n} stations without this fuel` : "1 station without this fuel",
  noList: "The ranking needs current prices.",
  currentPrices: "Ranking at current prices",
  gone: "missing from the current file",
  addressComing: "Address loading…",
  missing: "station missing from the current file",
  tooOld: "price reported more than 30 days ago",
  undated: "price date unknown",
  aged: (who, what) => `${who}: ${what}`,
  station: (id) => `Station ${id}`,
  yourPrice: "Price entered",
  unavailable: "No price",
  noStation: "No station chosen",
  heading: (where) => `Destination: ${where}. Now choose a start.`,
  example: (x) => `Example with prices from ${x}, Paris time.`,
  loading: "Loading current prices…",
  prices: (x) => `Prices from ${x}, Paris time.`,
  shared: (x) => `Prices shared through a link, read in the file of ${x}, Paris time.`,
  unchanged: "They have not changed since.",
  changed: "Since then, at least one price has changed or been reported again.",
  sample: "Test extract, not the whole country.",
  closures: (date: string) => `Station closures known as of ${date}: check before you go.`,
  late: "Update delayed.",
  error: (where) => `Prices unavailable${where ? ` for ${where}` : ""}.`,
  noCurrent: "Current prices unavailable.",
  fromLink: "Worked out with the prices in the link: check them before you go.",
  byHand: "Type in two prices",
  kept: "In the meantime, the previous calculation stays on screen.",
  retry: "Retry",
  useCurrent: "Use current prices",
  seenGone: "A station in this link is no longer in the file. The shared prices stay on screen; you can choose another station.",
  replaced: "A station in this link is no longer in the file, so the site has replaced it.",
  elsewhere: (town, other, distance) => `No valid price for this fuel in ${town}: the start is the nearest station that has one, in ${other}, ${distance}.`,
  nowhere: (town) => `No valid price for this fuel in ${town}, nor within 10 km. Try another fuel or another town.`,
  tooFar: "is too far, more than 10 km in a straight line",
  noValidPrice: "has no valid price for this fuel",
  lost: (name, why, replaced) => `The destination you chose, ${name}, ${why}: ${replaced ? "the top-ranked station replaces it" : "it has not been kept"}.`,
  startKept: "Start kept, with the destination you chose.",
  nowStart: (name) => `The destination you chose, ${name}, is now the suggested start.`,
  cleared: "The kilometres entered were for another trip, so they have been cleared.",
  reset: "Litres, cost and fuel are back to their starting values.",
  broken: "This link is incomplete, so here is the starting case.",
  copied: "Link copied.",
  copyByHand: "The browser refused to copy. Here is the link:",
  results: (n) => n > 1 ? `${n} towns found` : "1 town found",
  someResults: (shown, n) => `${shown} of ${n} towns shown. A postcode narrows the search.`,
  moreResults: (n) => n > 1 ? `Show the next ${n}` : "Show the next one",
  searchError: "Search unavailable. Try again in a moment.",
  overseas: "The official file has no stations in the French overseas territories.",
  noPlace: "No station found. Try a nearby postcode.",
  stations: (n) => n > 1 ? `${n} stations` : "1 station",
  chooseStation: "Choose a station",
  badLitres: "Between 1 and 1,000 litres.",
  badKm: "Between 0 and 5,000 km.",
  badCost: "Between €0 and €10 per kilometre.",
  badPrice: "A price per litre, for example 1.859.",
  tableKm: "Extra kilometres",
  tableCost: "Trip cost",
  tableBalance: "Balance",
};

export const TEXT = { fr: FR, en: EN };

/** Pourquoi une station n'est pas classée. */
export function reason(why: Exclusion, station: Station, fuel: Fuel, lang: Lang): string {
  const fr = lang === "fr";
  const closure = station.closure;
  switch (why) {
    case "closed":
      if (closure?.type === "permanent") return fr ? "Fermée définitivement" : "Permanently closed";
      if (!closure?.until) return fr ? "Fermeture annoncée" : "Closure announced";
      return fr ? `Fermeture annoncée jusqu'au ${longDate(closure.until, lang)}` : `Closure announced until ${longDate(closure.until, lang)}`;
    case "shortage": {
      const since = longDate(station.fuels[fuel].since!, lang, false);
      return fr ? `Rupture signalée le ${since}` : `Out of stock since ${since}`;
    }
    case "not_sold": return fr ? "Carburant non vendu ici" : "Fuel not sold here";
    case "unknown": return fr ? "Prix non communiqué" : "No price reported";
    case "outlier": return fr ? "Prix inhabituel, non classé" : "Unusual price, not ranked";
    case "too_old":
      if (!station.fuels[fuel].updated_at) return fr ? "Date du prix inconnue, non classé" : "Price date unknown, not ranked";
      return fr ? "Prix trop ancien, non classé" : "Price too old, not ranked";
    case "motorway": return fr ? "Station d'autoroute, non proposée comme détour" : "Motorway station, not offered as a detour";
    case "no_position": return fr ? "Position inconnue" : "Unknown position";
  }
}
