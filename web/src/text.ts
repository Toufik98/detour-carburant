/** Textes de l'interface et formats. Les pages rédigées sont dans pages.ts, hors du navigateur. */
import type { Exclusion, Fuel, Station } from "./detour.ts";

export type Lang = "fr" | "en";
const NBSP = "\u00a0";
const LOCALE = { fr: "fr-FR", en: "en-GB" } as const;

// ------------------------------------------------------------------ formats
const number = (value: number, lang: Lang, min: number, max = min) =>
  value.toLocaleString(LOCALE[lang], { minimumFractionDigits: min, maximumFractionDigits: max });

/** Millionièmes d'euro, arrondis au centime. signed : le signe plus est écrit aussi. */
export function money(micros: number, lang: Lang, signed = false): string {
  const cents = Math.round(Math.abs(micros) / 10_000);
  const sign = cents === 0 ? "" : micros < 0 ? "−" : signed ? "+" : "";
  return sign + (lang === "fr" ? `${number(cents / 100, lang, 2)}${NBSP}€` : `€${number(cents / 100, lang, 2)}`);
}
export const isZero = (micros: number): boolean => Math.round(Math.abs(micros) / 10_000) === 0;

export const price = (thousandth: number, lang: Lang): string =>
  lang === "fr" ? `${number(thousandth / 1000, lang, 3)}${NBSP}€` : `€${number(thousandth / 1000, lang, 3)}`;

/** Un minimum ou un seuil a une décimale ; une saisie garde les siennes. */
export const kilometres = (thousandth: number, lang: Lang, typed = false): string =>
  `${number(thousandth / 1000, lang, typed ? 0 : 1, typed ? 3 : 1)}${NBSP}km`;

export const plain = (thousandth: number, lang: Lang, min = 0, max = 3): string =>
  number(thousandth / 1000, lang, min, max).replace(/\s/g, "").replace(lang === "en" ? /,/g : /$^/, "");

/** L'heure affichée est toujours celle de Paris, quel que soit le fuseau du navigateur. */
function day(moment: number, lang: Lang, options: Intl.DateTimeFormatOptions, zone = "Europe/Paris"): string {
  return new Date(moment).toLocaleDateString(LOCALE[lang], { ...options, timeZone: zone }).replace(/^1 /, lang === "fr" ? "1er " : "1 ");
}
const time = (moment: number, zone = "Europe/Paris") =>
  new Date(moment).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: zone });
export const longDate = (iso: string, lang: Lang, year = true): string =>
  day(Date.parse(iso), lang, { day: "numeric", month: "long", ...(year && { year: "numeric" }) });
/** 2026-12-31T11:40, heure de Paris sans fuseau, ou date ISO complète. */
export function longMoment(iso: string, lang: Lang): string {
  const zone = iso.length === 16 ? "UTC" : "Europe/Paris";
  const moment = Date.parse(iso.length === 16 ? `${iso}Z` : iso);
  return `${day(moment, lang, { day: "numeric", month: "long", year: "numeric" }, zone)} ${lang === "fr" ? "à" : "at"} ${time(moment, zone)}`;
}
export const shortMoment = (iso: string, lang: Lang): string =>
  lang === "fr"
  ? `Déclaré le ${day(Date.parse(iso), lang, { day: "numeric", month: "short" })} à\u00a0${time(Date.parse(iso))}`
  : `Reported ${day(Date.parse(iso), lang, { day: "numeric", month: "short" })} at\u00a0${time(Date.parse(iso))}`;

// ------------------------------------------------------------------ textes
const FR = {
  title: "Le détour vaut-il le plein ?",
  from: "Départ",
  to: "Moins chère",
  toOther: "Destination",
  perLitre: "le litre",
  threshold: (x: string) => `Rentable sous ${x} de détour`,
  impossible: "Un aller-retour exprès ne peut pas rapporter",
  gain: (x: string) => `Vous gagnez ${x}`,
  loss: (x: string) => `Vous perdez ${x}`,
  even: "À l'équilibre",
  notCheaper: "Pas moins cher : aucun détour ne rapporte",
  noThreshold: "Pas de seuil : vous avez supposé un trajet gratuit",
  noNeighbour: "Aucune station moins chère à 10 km, à vol d'oiseau.",
  noOrigin: "Choisissez une station de départ qui affiche un prix.",
  noOriginPosition: "La position de cette station est inconnue : aucune distance à calculer.",
  waitPrices: "Saisissez deux prix pour voir le seuil.",
  waiting: "Chargement des prix…",
  saving: "Économie",
  trip: "Trajet",
  atBest: "Au mieux",
  balance: "Solde",
  tripUnknown: "à saisir",
  minimum: "Minimum : aller-retour à vol d'oiseau. La route est au moins aussi longue.",
  straight: "À vol d'oiseau. La route est au moins aussi longue : indiquez vos kilomètres.",
  typeKm: "Indiquez vos kilomètres en plus pour voir le solde.",
  onTheWay: "Moins que le vol d'oiseau : possible si la station est sur votre trajet.",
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
  oldPrice: (n: number) => `Prix déclaré il y a ${n} jours. Vérifiez avant de partir.`,
  unknownDate: "Date du prix inconnue",
  others: (n: number) => n > 1 ? `Voir les ${n} stations suivantes` : "Voir la station suivante",
  excluded: (n: number) => n > 1 ? `${n} stations non classées` : "1 station non classée",
  pricier: (n: number) => n > 1 ? `${n} stations au même prix ou plus chères` : "1 station au même prix ou plus chère",
  notSold: (n: number) => n > 1 ? `${n} stations sans ce carburant` : "1 station sans ce carburant",
  noList: "Le classement a besoin des prix actuels.",
  currentPrices: "Classement aux prix actuels",
  gone: "absente du fichier actuel",
  station: (id: string) => `Station ${id}`,
  yourPrice: "Prix saisi",
  unavailable: "Pas de prix",
  example: (x: string) => `Exemple aux prix du ${x}.`,
  loading: "Chargement des prix actuels…",
  prices: (x: string) => `Prix du ${x}.`,
  sample: "Extrait de test, pas tout le pays.",
  late: "Mise à jour en retard.",
  error: "Prix indisponibles. Vous pouvez saisir deux prix à la main.",
  retry: "Réessayer",
  useCurrent: "Utiliser les prix actuels",
  seenGone: "Une station de ce lien n'est plus dans le fichier. Le calcul est conservé ; vous pouvez en choisir une autre.",
  broken: "Ce lien est incomplet : voici le cas de départ.",
  copied: "Lien copié.",
  copyByHand: "Copie refusée par le navigateur. Voici le lien :",
  results: (n: number) => n > 1 ? `${n} communes trouvées` : "1 commune trouvée",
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
  impossible: "A special trip cannot pay off",
  gain: (x) => `You save ${x}`,
  loss: (x) => `You lose ${x}`,
  even: "Break-even",
  notCheaper: "Not cheaper: no detour pays off",
  noThreshold: "No threshold: you assumed a free trip",
  noNeighbour: "No cheaper station within 10 km, straight line.",
  noOrigin: "Choose a starting station that shows a price.",
  noOriginPosition: "This station has no known position, so no distance can be worked out.",
  waitPrices: "Type in two prices to see the threshold.",
  waiting: "Loading prices…",
  saving: "Saving",
  trip: "Trip",
  atBest: "At best",
  balance: "Balance",
  tripUnknown: "to enter",
  minimum: "Minimum: straight-line round trip. The road is at least as long.",
  straight: "Straight line. The road is at least as long: enter your own kilometres.",
  typeKm: "Enter your extra kilometres to see the balance.",
  onTheWay: "Less than the straight line: possible if the station is on your way.",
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
  oldPrice: (n) => `Price reported ${n} days ago. Check before you go.`,
  unknownDate: "Price date unknown",
  others: (n) => n > 1 ? `Show the next ${n} stations` : "Show the next station",
  excluded: (n) => n > 1 ? `${n} stations not ranked` : "1 station not ranked",
  pricier: (n) => n > 1 ? `${n} stations at the same price or dearer` : "1 station at the same price or dearer",
  notSold: (n) => n > 1 ? `${n} stations without this fuel` : "1 station without this fuel",
  noList: "The ranking needs current prices.",
  currentPrices: "Ranking at current prices",
  gone: "missing from the current file",
  station: (id) => `Station ${id}`,
  yourPrice: "Price entered",
  unavailable: "No price",
  example: (x) => `Example with prices from ${x}.`,
  loading: "Loading current prices…",
  prices: (x) => `Prices from ${x}, Paris time.`,
  sample: "Test extract, not the whole country.",
  late: "Update delayed.",
  error: "Prices unavailable. You can type in two prices.",
  retry: "Retry",
  useCurrent: "Use current prices",
  seenGone: "A station in this link is no longer in the file. The calculation is kept; you can choose another station.",
  broken: "This link is incomplete, so here is the starting case.",
  copied: "Link copied.",
  copyByHand: "The browser refused to copy. Here is the link:",
  results: (n) => n > 1 ? `${n} towns found` : "1 town found",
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
    case "too_old": return fr ? "Prix trop ancien, non classé" : "Price too old, not ranked";
    case "motorway": return fr ? "Station d'autoroute, non proposée comme détour" : "Motorway station, not offered as a detour";
    case "no_position": return fr ? "Position inconnue" : "Unknown position";
  }
}
