/** De l'état à l'écran, sans toucher à la page : les mêmes fonctions écrivent le HTML du build et le mettent à jour ensuite. */
import {
  age, around, cheapest, compute, distanceKm, exclusion, type Exclusion, type Fuel, FUELS, invalid, type Near, RADIUS_KM, rank, recommended,
  type Result, type Row, type Station, thousandths, WARN_AGE,
} from "./detour.ts";
import type { Seen } from "./link.ts";
import { capital, isZero, kilometres, type Lang, longDate, longMoment, lower, money, plain, price, reason, shortDate, shortMoment, TEXT } from "./text.ts";

export interface State {
  lang: Lang;
  fuel: Fuel;
  litres: number;
  perKm: number;
  now: number;
  /** Faux tant que les stations sont celles de l'exemple : elles ne disent rien de l'état actuel. */
  live: boolean;
  /** Vrai pendant le premier chargement : une distance encore inconnue peut arriver. */
  checking?: boolean;
  stations: Station[];
  from: string | null;
  to: string | null;
  /** Kilomètres saisis, sous la clé du trajet pour lequel ils valent : voir pairKey. */
  typed: Record<string, number>;
  /** Prix du lien ouvert, ou saisis à la main quand l'API ne répond pas. */
  fixed: (Seen & { by: "link" }) | { from: number | null; to: number | null; by: "hand" } | null;
  /** Échelle de la route, gardée pendant que le curseur bouge. */
  scale: number;
}

type Side = "from" | "to";
export interface Model {
  state: State;
  /** Stations telles qu'affichées : avec les prix du lien s'il en porte. */
  from: Station | null;
  to: Station | null;
  /** Les mêmes dans le fichier actuel, s'il est chargé. */
  current: Record<Side, Station | null>;
  /** Station fermée, absente du fichier, sans prix actuel ou au prix trop ancien : aucun détour à conseiller. */
  obstacle: { side: Side | "link"; text: string } | null;
  priceFrom: number | null;
  priceTo: number | null;
  /** Aller-retour à vol d'oiseau, en millièmes de kilomètre. */
  straight: number | null;
  km: number | null;
  typed: boolean;
  /** Pourquoi un gain calculé avec les kilomètres saisis n'est pas acquis. short : ils sont plus courts que le vol d'oiseau, ce qui n'est possible
   * que si la station est déjà sur le trajet. unknown : le vol d'oiseau manque, rien ne les vérifie. */
  doubt: "short" | "unknown" | null;
  /** Vrai si un aller-retour exprès rapporte au mieux, à vol d'oiseau. */
  pays: boolean;
  result: Result | null;
  rows: Row[];
  /** À la place du classement quand le départ n'a pas de prix valable ; null sinon. */
  near: Near[] | null;
  best: Row | null;
  cheap: Row | null;
  /** Curseur : maximum et pas des graduations, en kilomètres. */
  scale: number;
  step: number;
}

export const escape = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Trajet affiché : son départ et son arrivée, ou rien pour des prix saisis à la main. Une distance saisie ne vaut que pour lui. */
export const pairKey = ({ fixed, from, to }: Pick<State, "fixed" | "from" | "to">): string => (fixed?.by === "hand" ? "" : `${from}>${to}`);

/** Kilomètres saisis qui comptent dans le classement : ceux du trajet affiché, sauf s'ils sont plus courts que le vol d'oiseau. */
export function rankKm(state: State): Record<string, number> {
  const km = state.typed[`${state.from}>${state.to}`];
  const [from, to] = [state.from, state.to].map((id) => state.stations.find((s) => s.id === id));
  if (km === undefined || !from || !to) return {};
  const distance = distanceKm(from, to);
  return distance === null || km < thousandths(2 * distance) ? {} : { [to.id]: km };
}

const livePrice = (station: Station | null, fuel: Fuel): number | null =>
  station?.fuels[fuel].status === "priced" ? thousandths(station.fuels[fuel].price!) : null;

/** Station affichée : celle du fichier, avec le prix, la date et l'état portés par le lien. Le calcul et les avertissements suivent alors
 * le même chemin que pour des prix actuels. Une fermeture connue du fichier actuel remplace celle du lien. */
function shown(state: State, side: Side): Station | null {
  const { fuel, fixed, live } = state;
  const id = state[side];
  if (fixed?.by === "hand" || !id) return null;
  const known = state.stations.find((s) => s.id === id) ?? null;
  if (!fixed) return known;
  const { price: seen, updated_at, outlier, closure } = fixed[side];
  const base = known ?? { id, postcode: "", city: "", address: "", lat: null, lon: null, motorway: false, fuels: {} as Station["fuels"] };
  return { ...base, closure: live && known ? known.closure : closure, fuels: { ...base.fuels, [fuel]: { status: "priced", price: seen / 1000, updated_at, outlier } } };
}

function findObstacle(shown: Model["current"], current: Model["current"], { fuel, now, lang, live, fixed }: State): Model["obstacle"] {
  const t = TEXT[lang];
  for (const side of ["from", "to"] as const) {
    const station = current[side] ?? shown[side];
    const why = station && invalid(station, fuel, now);
    // Tant que le prix actuel est inconnu, un prix de lien trop ancien met en cause le lien, pas la station : voir plus bas.
    const unsure = why === "too_old" && fixed?.by === "link" && !current[side];
    if (why === "too_old" && !unsure) return { side, text: station!.fuels[fuel].updated_at ? t.tooOld : t.undated };
    if (why && !unsure) return { side, text: lower(reason(why, station!, fuel, lang)) };
    // Un lien garde ses prix, mais une station sortie du fichier peut être fermée.
    if (live && fixed?.by === "link" && !current[side]) return { side, text: t.missing };
  }
  // Aucune station n'est en cause : seuls les prix du lien ont vieilli.
  const old = [shown.from, shown.to].filter((station) => station && invalid(station, fuel, now));
  if (old.length) return { side: "link", text: old.some((station) => station!.fuels[fuel].updated_at) ? t.oldLink : t.undatedLink };
  return null;
}

export function model(state: State): Model {
  const { fuel, litres, perKm, now, fixed } = state;
  const from = shown(state, "from");
  const to = shown(state, "to");
  const find = (id: string | null) => (state.live && fixed?.by !== "hand" ? state.stations.find((s) => s.id === id) ?? null : null);
  const current = { from: find(state.from), to: find(state.to) };
  const obstacle = findObstacle({ from, to }, current, state);
  const priceFrom = fixed?.by === "hand" ? fixed.from : livePrice(from, fuel);
  const priceTo = fixed?.by === "hand" ? fixed.to : livePrice(to, fuel);
  const distance = from && to ? distanceKm(from, to) : null;
  const straight = distance === null ? null : thousandths(2 * distance);
  const own = state.typed[pairKey(state)];
  const km = own ?? straight;
  const result = priceFrom === null || priceTo === null || obstacle ? null : compute(litres, priceFrom, priceTo, km ?? 0, perKm);
  const pays = straight !== null && priceFrom !== null && priceTo !== null && compute(litres, priceFrom, priceTo, straight, perKm).balance > 0;
  // À l'arrondi affiché près, sauf si cet arrondi suffit à faire un gain.
  const short = own !== undefined && straight !== null && own < (pays ? Math.min(straight, Math.round(straight / 100) * 100) : straight);
  const doubt = own === undefined || fixed?.by === "hand" ? null : straight === null ? "unknown" : short ? "short" : null;
  const refused = current.from !== null && invalid(current.from, fuel, now) !== null;
  const rows = current.from && !refused ? rank(state.stations, current.from, fuel, litres, perKm, now, rankKm(state)) : [];
  const near = refused ? around(state.stations, current.from!, fuel, now) : null;

  const reach = Math.max(result?.threshold_km ?? 0, (straight ?? 0) / 1000) * 1.35 || 10;
  const wanted = Math.min(Math.max(reach, state.scale, (own ?? 0) / 1000), 5000);
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => wanted / s <= 7) ?? 1000;
  return { state, from, to, current, obstacle, priceFrom, priceTo, straight, km, typed: own !== undefined, doubt, pays, result, rows, near,
    best: recommended(rows), cheap: cheapest(rows), step, scale: Math.ceil(wanted / step - 1e-9) * step };
}

// ------------------------------------------------------------------ réponse
export interface Verdict { tone: "gain" | "loss" | "even"; text: string }

/** Ordre des règles : écart, coût nul, perte, gain à vérifier ou acquis, puis minimum à vol d'oiseau face au seuil.
 * Une perte est toujours vraie : la route ne peut qu'être plus longue. Un gain ne se dit que si le vol d'oiseau le permet.
 * La table complète des cas est dans e2e/parcours.spec.ts, avec un essai par ligne. */
export function verdict(m: Model): Verdict | null {
  const t = TEXT[m.state.lang];
  if (!m.result) return null;
  const { balance, threshold_case, threshold_km } = m.result;
  if (threshold_case === "no_detour_pays") return { tone: "loss", text: t.notCheaper };
  if (threshold_case === "no_threshold") return { tone: "gain", text: t.noThreshold };
  const amount = money(Math.abs(balance), m.state.lang);
  if (m.typed && balance < 0 && !isZero(balance)) return { tone: "loss", text: t.loss(amount) };
  if (m.typed && !m.doubt) return isZero(balance) ? { tone: "even", text: t.even } : { tone: "gain", text: t.gain(amount) };
  const limit = kilometres(threshold_km! * 1000, m.state.lang);
  // Sans distance, le seuil peut être plus court que le trajet le plus direct : le donner sans rien promettre.
  if (m.straight === null && m.state.fixed?.by !== "hand") return { tone: "even", text: (m.state.checking ? t.checking : m.typed ? t.unchecked : t.noDistance)(limit) };
  if (m.straight === null || m.pays) return { tone: "gain", text: t.threshold(limit) };
  return m.typed && !isZero(balance) ? { tone: "even", text: t.onlyOnTheWay } : { tone: "loss", text: t.impossible };
}

/** Vrai si seule la distance entre les stations manque pour conclure : aucun montant, aucune place sur la route, seulement le seuil.
 * Une perte ou un trajet gratuit n'en dépendent pas. */
export function unsettled(m: Model): boolean {
  if (m.result?.threshold_case !== "km" || m.straight !== null || m.state.fixed?.by === "hand") return false;
  return !m.typed || m.result.balance >= 0 || isZero(m.result.balance);
}

/** Étiquette européenne du carburant (norme EN 16942) : rond pour l'essence, carré pour le gazole, losange pour le gaz. */
const LABEL: Record<Fuel, [string, string]> = {
  Gazole: ["square", "B7"], E10: ["round", "E10"], SP95: ["round", "E5"], SP98: ["round", "E5"], E85: ["round", "E85"], GPLc: ["diamond", "LPG"],
};
export const fuelLabel = (fuel: Fuel): string =>
  `<span class="eu eu-${LABEL[fuel][0]}" aria-hidden="true"><span>${LABEL[fuel][1]}</span></span>`;

function digits(value: number, lang: Lang): string {
  const text = plain(value, lang, 3);
  return `<span class="visually-hidden">${price(value, lang)} ${TEXT[lang].perLitre}</span>`
    + `<span aria-hidden="true">${text.slice(0, -1)}<sup>${text.slice(-1)}</sup></span>`;
}

const oldPrice = (station: Station, fuel: Fuel, now: number, lang: Lang): string => {
  const state = station.fuels[fuel];
  if (state.status !== "priced") return "";
  const old = age(state, now);
  if (old === null) return TEXT[lang].unknownDate;
  return old > WARN_AGE ? TEXT[lang].oldPrice(Math.floor(old / 86_400_000)) : "";
};

/** Prix et date de déclaration, inséparables hors des totems. */
const dated = (station: Station, { fuel, lang, now }: State): string => {
  const state = station.fuels[fuel];
  return TEXT[lang].priceOn(price(thousandths(state.price!), lang), state.updated_at ? shortDate(state.updated_at, lang, now) : null);
};

/** « 31 déc. » finit déjà par un point. */
const sentences = (...parts: string[]): string => parts.map((part) => part.replace(/\.$/, "")).join(". ");

/** Le fichier actuel ne dit plus la même chose que le lien : autre prix, autre date, ou plus de prix. */
function moved(m: Model, side: Side): boolean {
  const { fuel } = m.state;
  const [seen, current] = [m[side], m.current[side]];
  if (m.state.fixed?.by !== "link" || !seen || !current) return false;
  const [then, today] = [seen.fuels[fuel], current.fuels[fuel]];
  return livePrice(seen, fuel) !== livePrice(current, fuel) || (then.updated_at ? Date.parse(then.updated_at) : null) !== (today.updated_at ? Date.parse(today.updated_at) : null);
}

/** Tout ce qu'il faut savoir avant de croire ce prix : état de la station, âge, puis prix actuel s'il a bougé depuis le lien. */
function notes(m: Model, side: Side, station: Station): string[] {
  const { lang, fuel, now } = m.state;
  const t = TEXT[lang];
  const why = exclusion(station, fuel, now);
  const found = why && why !== "motorway" && why !== "no_position" ? [reason(why, station, fuel, lang)] : [];
  if (why !== "too_old") found.push(oldPrice(station, fuel, now, lang));
  if (moved(m, side)) {
    const current = m.current[side]!;
    const state = current.fuels[fuel];
    const refused = exclusion({ ...current, closure: null, motorway: false, lat: 0 }, fuel, now);
    const moment = state.updated_at ? `, ${shortMoment(state.updated_at, lang, now)}` : "";
    const why = refused && reason(refused, current, fuel, lang);
    found.push(t.now(state.status === "priced" ? `${price(thousandths(state.price!), lang)}${moment}${why ? `. ${why}` : ""}` : lower(why!)));
  }
  return found.filter(Boolean);
}

function role({ state, priceFrom, priceTo, obstacle }: Model, side: Side): string {
  const t = TEXT[state.lang];
  if (side === "from") return t.from;
  // Rien n'est moins cher qu'un prix refusé.
  if (obstacle?.side === "from") return t.toOther;
  return priceFrom === null || priceTo === null || priceTo < priceFrom ? t.to : t.toOther;
}

function totem(m: Model, side: Side): string {
  const { lang, fuel, now, fixed, live } = m.state;
  const t = TEXT[lang];
  const station = m[side];
  const value = side === "from" ? m.priceFrom : m.priceTo;
  const id = m.state[side];
  let place = "";
  if (station?.postcode) place = `<p class="address">${escape(station.address)}</p><p class="city">${escape(station.city)}</p>`;
  else if (fixed?.by === "hand") place = `<p class="address">${t.yourPrice}</p>`;
  // Le temps du chargement, la place de l'adresse est tenue.
  else if (id) place = `<p class="city">${t.station(escape(id))}</p>${live || m.state.checking ? `<p class="address">${live ? t.gone : t.addressComing}</p>` : ""}`;
  if (station) {
    const { updated_at } = station.fuels[fuel];
    place += (updated_at ? `<p class="when"><time datetime="${updated_at}">${capital(shortMoment(updated_at, lang, now))}</time></p>` : "")
      + notes(m, side, station).map((note) => `<p class="note">${note}</p>`).join("");
  }
  return `<div class="totem totem-${side}"><p class="role">${role(m, side)}</p>`
    + `<p class="price">${value === null ? `<span class="visually-hidden">${side === "to" && !id && !fixed ? t.noStation : t.unavailable}</span><span aria-hidden="true">-,--<sup>-</sup></span>` : digits(value, lang)}</p>`
    + `<p class="fuel">${fuelLabel(fuel)} ${fuel}</p>${place}</div>`;
}
export const totems = (m: Model): string => totem(m, "from") + totem(m, "to");

export function sign(m: Model): string {
  const t = TEXT[m.state.lang];
  const found = verdict(m);
  if (found) return found.text;
  if (m.obstacle?.side === "link") return m.obstacle.text;
  if (m.obstacle) return (m.obstacle.side === "from" ? t.startBlocked : t.noUse)(m.obstacle.text);
  if (m.state.fixed) return t.waitPrices;
  if (!m.state.stations.length || m.state.checking) return t.waiting;
  // Sans les prix actuels, rien n'est connu des autres stations : ne rien en dire.
  if (!m.state.live) return t.waitPrices;
  if (!m.state.from) return t.noStart;
  if (m.priceFrom === null) return t.noOrigin;
  return m.from?.lat === null ? t.noOriginPosition : t.noNeighbour;
}

export function sums(m: Model): string {
  const { lang, litres, perKm } = m.state;
  const t = TEXT[lang];
  if (!m.result || m.priceFrom === null || m.priceTo === null) return "";
  const { gross_saving, trip_cost, balance } = m.result;
  const missing = unsettled(m);
  const unsure = m.doubt === "short" && m.result.threshold_case === "km" && (balance >= 0 || isZero(balance));
  const tone = isZero(balance) || unsure ? "even" : balance > 0 ? "gain" : "loss";
  const part = (name: string, label: string, value: string, detail: string) =>
    `<div class="${name}"><dt>${label}</dt> <dd>${value}${detail && ` <small>${detail}</small>`}</dd></div>`;
  const known = m.km !== null;
  return `<dl>${part("sum", t.saving, money(gross_saving, lang), `${plain(litres, lang)} L × ${price(m.priceFrom - m.priceTo, lang)}`)}`
    + part("sum minus", t.trip, known ? money(trip_cost, lang) : "–", known ? `${kilometres(m.km!, lang, m.typed)} × ${rate(perKm, lang)}` : t.tripUnknown)
    + (missing ? part("sum total even", t.limit, kilometres(m.result.threshold_km! * 1000, lang), "")
      : known ? part(`sum total ${tone}`, unsure ? t.ifOnTheWay : m.typed ? t.balance : t.atBest, money(balance, lang, m.typed), "") : "") + "</dl>"
    + (missing ? `<p class="missing">${t.missingDistance}</p>` : "")
    + (m.from?.motorway || m.to?.motorway ? `<p class="toll">${t.motorway}</p>` : "");
}
const rate = (perKm: number, lang: Lang) => (lang === "fr" ? `${plain(perKm, lang, 2)}\u00a0€` : `€${plain(perKm, lang, 2)}`);

/** Lien ouvert pendant une panne : rien ne dit que ses prix et ses stations tiennent encore. */
function caution(source: Source, m: Model): string {
  const t = TEXT[m.state.lang];
  if (source.phase !== "error" || m.state.fixed?.by !== "link") return "";
  return t.noCurrent + (m.result ? ` ${t.fromLink}` : "");
}
/** Arrivée choisie sans départ valable : elle sera gardée quand le départ changera. */
function heading({ state, obstacle, current }: Model): string {
  if (obstacle?.side !== "from" || !current.to || invalid(current.to, state.fuel, state.now)) return "";
  return TEXT[state.lang].heading(`${current.to.address}, ${current.to.city}`);
}
export function cautionNote(source: Source, m: Model): string {
  const { lang, live } = m.state;
  if (m.obstacle?.side === "link" && live) return `<p class="caution">${button("current", TEXT[lang].useCurrent)}</p>`;
  const text = [escape(heading(m)), caution(source, m)].filter(Boolean).join(" ");
  return text && `<p class="caution">${text}</p>`;
}
const OLD_CLOSURES = 48 * 3_600_000;
/** Une station a pu fermer depuis le dernier fichier des fermetures. Ne se dit qu'avec un trajet calculé entre deux stations du fichier,
 * même si l'API ne répond plus ensuite : le calcul resté à l'écran vient encore de ces données. */
function oldClosures({ closuresTime }: Source, m: Model): string {
  const { lang, live, fixed, now } = m.state;
  if (!live || fixed?.by === "hand" || !m.result || !closuresTime || now - Date.parse(closuresTime) <= OLD_CLOSURES) return "";
  return TEXT[lang].closures(longDate(closuresTime, lang));
}
export function closuresNote(source: Source, m: Model): string {
  const text = oldClosures(source, m);
  return text && `<p class="closures hint">${text}</p>`;
}
const button = (action: string, label: string) => `<button type="button" class="link" data-action="${action}">${label}</button>`;

/** Ce que valent les kilomètres affichés. */
export function kmNote(m: Model): string {
  const t = TEXT[m.state.lang];
  if (!m.result) return "";
  if (m.km === null) return unsettled(m) ? t.typeLoss : t.typeKm;
  if (!m.typed) return t.minimum;
  return m.doubt === "short" ? t.onTheWay : m.doubt ? t.uncheckedKm : t.ownKm;
}

/** La moins chère quand elle n'est pas la mieux classée, ou la mieux classée quand on regarde une autre station. */
export function aside(m: Model): string {
  const { lang, fixed, to } = m.state;
  const t = TEXT[lang];
  const [top] = m.rows;
  if (fixed || !top) return "";
  if (!m.best) return `<p>${t.noneWorth}</p>`;
  const go = (id: string, label: string) => ` <button type="button" class="link" data-to="${id}">${label}</button>`;
  if (to !== top.id) {
    const station = m.state.stations.find((s) => s.id === top.id)!;
    return `<p>${t.better(`${escape(station.address)}, <span class="town">${escape(station.city)}</span>`, money(top.balance, lang, true), !top.typed)}</p>${go(top.id, t.seeBetter)}`;
  }
  if (!m.cheap || m.cheap.id === top.id) return "";
  return `<p>${t.cheapestLoses(money(m.cheap.balance, lang, true), money(top.balance, lang, true), !m.cheap.typed, !top.typed)}</p>${go(m.cheap.id, t.seeCheapest)}`;
}

// ------------------------------------------------------------------ route du seuil
/** Les positions sont en pourcentage de la course du curseur : le dessin suit la largeur sans déformer le texte. */
export function road(m: Model): string {
  const { lang } = m.state;
  const t = TEXT[lang];
  const at = (km: number) => `${Math.round((Math.min(Math.max(km / m.scale, 0), 1)) * 10_000) / 100}%`;
  const limit = !m.result ? 0 : m.result.threshold_case === "no_threshold" ? m.scale : m.result.threshold_km ?? 0;
  const share = limit / m.scale;
  const marks = Array.from({ length: Math.round(m.scale / m.step) + 1 }, (_, i) => i * m.step);
  // Trajet gratuit : aucun kilomètre ne fait perdre, le vert va jusqu'au bord.
  const free = m.result?.threshold_case === "no_threshold";
  const zones = m.result
    ? `<rect class="zone-gain" x="-40" y="64" width="40" height="48"${share > 0 ? "" : ' visibility="hidden"'}/><rect class="zone-gain" x="0" y="64" width="${at(limit)}" height="48"/>`
      + `<svg x="${at(limit)}" y="64" width="100%" height="48">${free ? '<rect class="zone-gain" width="100%" height="48"/>'
        : '<rect class="zone-loss" width="100%" height="48"/><rect fill="url(#hachures)" width="100%" height="48"/>'}</svg>`
      + (share <= 0 ? '<rect class="zone-loss" x="-40" y="64" width="40" height="48"/>' : "")
    : "";
  const words = m.result
    ? (share >= 0.24 ? `<text class="word-gain" x="0" y="54">${t.gains}</text>` : "")
      + (share <= 0.76 ? `<text class="word-loss" x="100%" y="54" text-anchor="end">${t.loses}</text>` : "")
    : "";
  const borne = m.result?.threshold_case === "km" && share <= 1
    ? `<svg x="${at(limit)}" y="0" overflow="visible"><g class="borne"><path class="stone" d="M-29 66V24a29 22 0 0 1 58 0v42z"/><path class="cap" d="M-29 26v-2a29 22 0 0 1 58 0v2z"/>`
      + `<text class="cap-text" y="20">${t.borne}</text><text class="stone-km" y="48">${plain(Math.round(limit * 10) * 100, lang, 1)}</text><text class="stone-unit" y="61">km</text></g></svg>`
      + `<line class="stop" x1="${at(limit)}" x2="${at(limit)}" y1="66" y2="112"/>`
    : "";
  const near = (m.straight ?? 0) / 1000 / m.scale;
  const straight = m.straight === null ? "" : `<line class="straight" x1="${at(m.straight / 1000)}" x2="${at(m.straight / 1000)}" y1="64" y2="114"/>`
    + `<text class="straight-text" x="${at(m.straight / 1000)}" dx="${near < 0.35 ? -4 : near > 0.65 ? 4 : 0}" y="154" text-anchor="${near < 0.35 ? "start" : near > 0.65 ? "end" : "middle"}">${t.straightMark(kilometres(m.straight, lang))}</text>`;
  return `<svg width="100%" height="160" overflow="visible" aria-hidden="true" focusable="false"><defs><pattern id="hachures" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3" height="12"/></pattern></defs>`
    + zones + '<line class="dashes" x1="-40" x2="0" y1="88" y2="88"/><line class="dashes" x1="0" x2="100%" y1="88" y2="88"/><svg x="100%" overflow="visible"><line class="dashes" x1="0" x2="40" y1="88" y2="88"/></svg>'
    + words + marks.map((km) => `<text class="mark" x="${at(km)}" y="128" text-anchor="middle">${plain(km * 1000, lang)}</text>`).join("")
    + straight + borne + "</svg>";
}

/** Phrase lue avec le curseur. */
export function spoken(m: Model): string {
  const found = verdict(m);
  if (!found || m.km === null) return sign(m);
  const { lang } = m.state;
  const t = TEXT[lang];
  const amount = m.typed ? "" : `. ${t.atBest} ${money(m.result!.balance, lang)}`;
  return t.sliderValue(kilometres(m.km, lang, m.typed), !m.typed, found.text + amount);
}

/** Annonce après une saisie ou un choix : la phrase, puis l'âge de chaque prix et ce qui le rend douteux. */
export function announced(source: Source, m: Model): string {
  const { lang, fuel, now } = m.state;
  const warning = [source.reset ? TEXT[lang].reset : "", source.cleared ? TEXT[lang].cleared : "", heading(m), caution(source, m)].filter(Boolean);
  if (m.obstacle) return sentences(sign(m), ...warning);
  const ages = (["from", "to"] as const).flatMap((side) => {
    const station = m[side];
    if (!station || m[side === "from" ? "priceFrom" : "priceTo"] === null) return [];
    const { updated_at } = station.fuels[fuel];
    const parts = [updated_at ? shortMoment(updated_at, lang, now) : "", ...notes(m, side, station)].filter(Boolean);
    return [TEXT[lang].aged(role(m, side), sentences(...parts))];
  });
  return sentences(spoken(m), ...warning, ...ages, ...[oldClosures(source, m)].filter(Boolean));
}

/** Mêmes valeurs que la route, en tableau. */
export function table(m: Model): string {
  const { lang, litres, perKm } = m.state;
  const t = TEXT[lang];
  if (!m.result || m.priceFrom === null || m.priceTo === null) return "";
  const lines = Array.from({ length: Math.round(m.scale / m.step) + 1 }, (_, i) => i * m.step * 1000);
  const here = unsettled(m) ? null : m.km;
  if (here !== null && !lines.includes(here)) lines.push(here);
  return `<table><thead><tr><th scope="col">${t.tableKm}</th><th scope="col">${t.tableCost}</th><th scope="col">${t.tableBalance}</th></tr></thead><tbody>${
    lines.sort((a, b) => a - b).map((km) => {
      const { trip_cost, balance } = compute(litres, m.priceFrom!, m.priceTo!, km, perKm);
      const tone = isZero(balance) ? "even" : balance > 0 ? "gain" : "loss";
      return `<tr${km === here ? ' class="here"' : ""}><th scope="row">${kilometres(km, lang)}</th><td>${money(trip_cost, lang)}</td><td class="${tone}">${money(balance, lang, true)}</td></tr>`;
    }).join("")}</tbody></table>`;
}

// ------------------------------------------------------------------ choix
export function fuels(state: State): string {
  return FUELS.map((fuel) => `<label><input type="radio" name="carburant" value="${fuel}"${fuel === state.fuel ? " checked" : ""}>`
    + `<span>${fuelLabel(fuel)} ${fuel}</span></label>`).join("");
}

export function origins(state: State, here: Station[]): string {
  const { fuel, now, lang } = state;
  const usable = (s: Station) => s.fuels[fuel].status === "priced" && exclusion(s, fuel, now) !== "closed";
  const chosen = here.some((s) => s.id === state.from);
  return (chosen ? "" : `<option value="" selected disabled>${TEXT[lang].chooseStation}</option>`)
    + here.map((s) => {
      const why = exclusion(s, fuel, now);
      const value = !usable(s) ? reason(why!, s, fuel, lang) : why === "outlier" || why === "too_old" ? sentences(dated(s, state), reason(why, s, fuel, lang)) : dated(s, state);
      return `<option value="${s.id}"${s.id === state.from ? " selected" : ""}${usable(s) ? "" : " disabled"}>${escape(s.address)} : ${value}</option>`;
    }).join("");
}

function row(m: Model, item: Row, position: number, station: Station): string {
  const { lang, fuel, now, to } = m.state;
  const t = TEXT[lang];
  const tone = isZero(item.balance) ? "even" : item.balance > 0 ? "gain" : "loss";
  const warning = oldPrice(station, fuel, now, lang);
  return `<button type="button" class="way" data-to="${item.id}" aria-pressed="${item.id === to}">`
    + `<span class="rank">${position}</span>`
    + `<span class="where"><b class="town">${escape(station.city)}</b> <span>${escape(station.address)}</span></span>`
    + `<span class="amount ${tone}">${money(item.balance, lang, true)} ${item.typed ? "" : `<small>${t.atBest.toLowerCase()}</small>`}</span>`
    + `<span class="facts"><b>${dated(station, m.state)}</b> ${item.typed ? t.typedKm(kilometres(item.km, lang, true)) : t.minimumKm(kilometres(item.km, lang))}`
    + `${item.id === m.cheap?.id ? ` <span class="tag">${t.cheapest}</span>` : ""}</span>`
    + `${warning ? `<span class="warning">${warning}</span>` : ""}</button>`;
}

/** Station proche d'un départ refusé : prix et distance, aucun solde ; départ ou arrivée au choix. */
function nearRow(m: Model, item: Near, station: Station): string {
  const { lang, fuel, now, to } = m.state;
  const t = TEXT[lang];
  const warning = oldPrice(station, fuel, now, lang);
  const name = `<span class="visually-hidden"> ${escape(station.address)}, ${escape(station.city)}</span>`;
  return `<div class="near"><p class="where"><b class="town">${escape(station.city)}</b> <span>${escape(station.address)}</span></p>`
    + `<p class="facts"><b>${dated(station, m.state)}</b> ${t.crow(kilometres(item.km, lang))}</p>${warning ? `<p class="warning">${warning}</p>` : ""}`
    + `<p class="pick"><button type="button" class="link" data-from="${item.id}">${t.leave}${name}</button> `
    + `<button type="button" class="link" data-to="${item.id}" aria-pressed="${item.id === to}">${t.go}${name}</button></p></div>`;
}

/** Lignes visibles d'emblée ; les suivantes attendent dans un volet. */
export const LONG = 7;
/** Une ligne par station classée, avec son identifiant : l'écran ne remplace que celles qui changent. */
export function ways(m: Model, first = 0, end = Infinity): [id: string, html: string][] {
  const near = m.near?.slice(first, end);
  const wanted = near ?? m.rows.slice(first, end);
  const ids = new Set(wanted.map((item) => item.id));
  const stations = new Map(m.state.stations.filter((s) => ids.has(s.id)).map((s) => [s.id, s]));
  if (near) return near.map((item) => [item.id, nearRow(m, item, stations.get(item.id)!)]);
  return m.rows.slice(first, end).map((item, i) => [item.id, row(m, item, first + i + 1, stations.get(item.id)!)]);
}

/** Au-dessus des lignes : ce qui empêche de classer, ou de recommander. */
export function listHead(m: Model): string {
  const { lang, fuel, stations, fixed } = m.state;
  const t = TEXT[lang];
  const empty = (text: string) => `<p class="empty">${text}</p>`;
  if (!stations.length) return empty(t.noList);
  if (m.current.from?.lat === null) return empty(t.noOriginPosition);
  if (m.near) return empty(m.near.length ? t.aroundWhy : t.noAround);
  if (!m.state.from) return empty(t.noneAround);
  if (livePrice(m.current.from, fuel) === null) return empty(t.noOrigin);
  return (fixed ? `<p class="count">${t.currentPrices}</p>` : "") + (m.rows.length ? m.best ? "" : empty(t.noneWorth) : empty(t.noNeighbour));
}

/** Sous les lignes : stations écartées avec leur raison, puis comptes. Ne dépend pas des kilomètres saisis. */
export function listTail(m: Model, here: Station[]): string {
  const { lang, fuel, now, stations } = m.state;
  const t = TEXT[lang];
  const from = m.current.from;
  const priceFrom = m.near ? null : livePrice(from, fuel);
  if (from && from.lat === null) return "";
  const near = !from ? here : stations.filter((s) => s.id !== from.id && (distanceKm(from, s) ?? Infinity) <= RADIUS_KM);
  const apart = near.flatMap((s): [Station, Exclusion][] => {
    const why = exclusion(s, fuel, now);
    return why ? [[s, why]] : [];
  });
  const named = apart.filter(([, why]) => why !== "not_sold");
  const pricier = priceFrom === null ? 0 : near.filter((s) => !exclusion(s, fuel, now) && livePrice(s, fuel)! >= priceFrom).length;
  return (named.length ? `<details id="non-classees"${named.length <= 5 ? " open" : ""}><summary>${t.excluded(named.length)}</summary><ul class="apart">${
    named.map(([s, why]) => `<li><b class="town">${escape(s.city)}</b> ${escape(s.address)} <span>${s.fuels[fuel].status === "priced" ? sentences(dated(s, m.state), reason(why, s, fuel, lang)) : reason(why, s, fuel, lang)}</span></li>`).join("")
  }</ul></details>` : "") + (apart.length > named.length ? `<p class="count">${t.notSold(apart.length - named.length)}</p>` : "")
    + (pricier ? `<p class="count">${t.pricier(pricier)}</p>` : "");
}

// ------------------------------------------------------------------ état des données
export type Phase = "example" | "loading" | "ready" | "error";
export interface Source {
  phase: Phase;
  /** Heure du fichier dont viennent les stations affichées. */
  fileTime: string | null;
  /** Heure du fichier des fermetures. Il peut rester en panne chez le producteur alors que les prix avancent. */
  closuresTime: string | null;
  stale: boolean;
  sample: boolean;
  /** Commune demandée, pour dire ce qui manque en cas de panne. */
  place: string | null;
  /** Ce que le site a changé ou n'a pas pu faire, en HTML. */
  notice: string | null;
  /** Des kilomètres saisis pour un autre trajet viennent d'être effacés. */
  cleared: boolean;
  /** Le retour à l'accueil vient de remettre litres, coût et carburant à leurs valeurs de départ. */
  reset: boolean;
}

export function status(source: Source, m: Model): string {
  const { lang, live, fixed } = m.state;
  const t = TEXT[lang];
  let text = "";
  // Des prix saisis à la main n'ont pas d'heure de fichier.
  if (fixed?.by === "link") text = t.shared(longMoment(fixed.at, lang));
  else if (!fixed && source.fileTime) text = (live ? t.prices : t.example)(longMoment(source.fileTime, lang));
  if (source.phase === "loading") text += ` ${t.loading}`;
  if (live && !fixed) {
    if (source.stale) text = `<strong>${text} ${t.late}</strong>`;
    if (source.sample) text += ` ${t.sample}`;
  }
  if (source.phase === "ready" && fixed?.by === "link") {
    if (moved(m, "from") || moved(m, "to")) text += ` <strong>${t.changed}</strong>`;
    else if (m.current.from && m.current.to) text += ` ${t.unchanged}`;
    // Prix du lien trop anciens : le bouton est déjà sous le verdict.
    if (m.obstacle?.side !== "link") text += ` ${button("current", t.useCurrent)}`;
  }
  if (source.phase === "error") text = `${fixed?.by === "link" ? "" : `<strong>${t.error(source.place && escape(source.place))}</strong> `}${button("retry", t.retry)} ${button("hand", t.byHand)} ${live && !fixed ? `${t.kept} ` : ""}${text}`;
  const notice = [source.notice, source.reset && t.reset, source.cleared && t.cleared].filter(Boolean).join(" ");
  return text + (notice ? ` <span class="notice">${notice}</span>` : "");
}
