/** De l'état à l'écran, sans toucher à la page : les mêmes fonctions écrivent le HTML du build et le mettent à jour ensuite. */
import {
  age, cheapest, compute, distanceKm, exclusion, type Exclusion, type Fuel, FUELS, RADIUS_KM, rank, recommended,
  type Result, type Row, type Station, thousandths, WARN_AGE,
} from "./detour.ts";
import { isZero, kilometres, type Lang, longMoment, money, plain, price, reason, shortMoment, TEXT } from "./text.ts";

export interface State {
  lang: Lang;
  fuel: Fuel;
  litres: number;
  perKm: number;
  now: number;
  stations: Station[];
  from: string | null;
  to: string | null;
  /** Kilomètres saisis, par station. */
  typed: Record<string, number>;
  /** Prix du lien ouvert, ou saisis à la main quand l'API ne répond pas. */
  fixed: { from: number | null; to: number | null; by: "link" | "hand" } | null;
  /** Échelle de la route, gardée pendant que le curseur bouge. */
  scale: number;
}

export interface Model {
  state: State;
  from: Station | null;
  to: Station | null;
  priceFrom: number | null;
  priceTo: number | null;
  /** Aller-retour à vol d'oiseau, en millièmes de kilomètre. */
  straight: number | null;
  km: number | null;
  typed: boolean;
  result: Result | null;
  rows: Row[];
  best: Row | null;
  cheap: Row | null;
  /** Curseur : maximum et pas des graduations, en kilomètres. */
  scale: number;
  step: number;
}

export const escape = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Clé des kilomètres saisis : la destination, ou les prix saisis à la main. */
export const typedKey = (state: State): string => (state.fixed?.by === "hand" ? "" : state.to ?? "");

const livePrice = (station: Station | null, fuel: Fuel): number | null =>
  station?.fuels[fuel].status === "priced" ? thousandths(station.fuels[fuel].price!) : null;

export function model(state: State): Model {
  const { fuel, litres, perKm, now, fixed } = state;
  const byHand = fixed?.by === "hand";
  const find = (id: string | null) => (byHand ? null : state.stations.find((s) => s.id === id) ?? null);
  const from = find(state.from);
  const to = find(state.to);
  const priceFrom = fixed ? fixed.from : livePrice(from, fuel);
  const priceTo = fixed ? fixed.to : livePrice(to, fuel);
  const distance = from && to ? distanceKm(from, to) : null;
  const straight = distance === null ? null : thousandths(2 * distance);
  const own = state.typed[typedKey(state)];
  const km = own ?? straight;
  const result = priceFrom === null || priceTo === null ? null : compute(litres, priceFrom, priceTo, km ?? 0, perKm);
  const rows = from ? rank(state.stations, from, fuel, litres, perKm, now, state.typed) : [];

  const reach = Math.max(result?.threshold_km ?? 0, (straight ?? 0) / 1000) * 1.35 || 10;
  const wanted = Math.min(Math.max(reach, state.scale, (own ?? 0) / 1000), 5000);
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => wanted / s <= 7) ?? 1000;
  return { state, from, to, priceFrom, priceTo, straight, km, typed: own !== undefined, result, rows,
    best: recommended(rows), cheap: cheapest(rows), step, scale: Math.ceil(wanted / step - 1e-9) * step };
}

// ------------------------------------------------------------------ réponse
export interface Verdict { tone: "gain" | "loss" | "even"; text: string }

/** Ordre des règles : écart, coût nul, kilomètres saisis, puis minimum à vol d'oiseau face au seuil. */
export function verdict(m: Model): Verdict | null {
  const t = TEXT[m.state.lang];
  if (!m.result) return null;
  const { balance, threshold_case, threshold_km } = m.result;
  if (threshold_case === "no_detour_pays") return { tone: "loss", text: t.notCheaper };
  if (threshold_case === "no_threshold") return { tone: "gain", text: t.noThreshold };
  if (m.typed) {
    if (isZero(balance)) return { tone: "even", text: t.even };
    const amount = money(Math.abs(balance), m.state.lang);
    return balance > 0 ? { tone: "gain", text: t.gain(amount) } : { tone: "loss", text: t.loss(amount) };
  }
  if (m.straight !== null && balance <= 0) return { tone: "loss", text: t.impossible };
  return { tone: "gain", text: t.threshold(kilometres(threshold_km! * 1000, m.state.lang)) };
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

function totem(m: Model, side: "from" | "to"): string {
  const { lang, fuel, now, fixed } = m.state;
  const t = TEXT[lang];
  const station = m[side];
  const value = side === "from" ? m.priceFrom : m.priceTo;
  const id = m.state[side];
  const cheaper = m.priceFrom === null || value === null || value < m.priceFrom;
  const role = side === "from" ? t.from : cheaper ? t.to : t.toOther;
  let place = "";
  if (station) {
    const why = exclusion(station, fuel, now);
    const state = station.fuels[fuel];
    const note = why && why !== "motorway" && why !== "no_position" ? reason(why, station, fuel, lang) : oldPrice(station, fuel, now, lang);
    place = `<p class="address">${escape(station.address)}</p><p class="city">${escape(station.city)}</p>`
      + (state.updated_at && !fixed ? `<p class="when"><time datetime="${state.updated_at}">${shortMoment(state.updated_at, lang)}</time></p>` : "")
      + (note && !fixed ? `<p class="note">${note}</p>` : "");
  } else if (fixed?.by === "hand") place = `<p class="address">${t.yourPrice}</p>`;
  else if (id) place = `<p class="city">${t.station(escape(id))}</p>${m.state.stations.length ? `<p class="address">${t.gone}</p>` : ""}`;
  return `<div class="totem totem-${side}"><p class="role">${role}</p>`
    + `<p class="price">${value === null ? `<span class="visually-hidden">${t.unavailable}</span><span aria-hidden="true">-,--<sup>-</sup></span>` : digits(value, lang)}</p>`
    + `<p class="fuel">${fuelLabel(fuel)} ${fuel}</p>${place}</div>`;
}
export const totems = (m: Model): string => totem(m, "from") + totem(m, "to");

export function sign(m: Model): string {
  const t = TEXT[m.state.lang];
  const found = verdict(m);
  if (found) return found.text;
  if (m.state.fixed) return t.waitPrices;
  if (!m.state.stations.length) return t.waiting;
  if (m.priceFrom === null) return t.noOrigin;
  return m.from?.lat === null ? t.noOriginPosition : t.noNeighbour;
}

export function sums(m: Model): string {
  const { lang, litres, perKm } = m.state;
  const t = TEXT[lang];
  if (!m.result || m.priceFrom === null || m.priceTo === null) return "";
  const { gross_saving, trip_cost, balance } = m.result;
  const tone = isZero(balance) ? "even" : balance > 0 ? "gain" : "loss";
  const part = (name: string, label: string, value: string, detail: string) =>
    `<div class="${name}"><dt>${label}</dt> <dd>${value}${detail && ` <small>${detail}</small>`}</dd></div>`;
  const known = m.km !== null;
  return `<dl>${part("sum", t.saving, money(gross_saving, lang), `${plain(litres, lang)} L × ${price(m.priceFrom - m.priceTo, lang).replace("-", "−")}`)}`
    + part("sum minus", t.trip, known ? money(trip_cost, lang) : "–", known ? `${kilometres(m.km!, lang, m.typed)} × ${rate(perKm, lang)}` : t.tripUnknown)
    + (known ? part(`sum total ${tone}`, m.typed ? t.balance : t.atBest, money(balance, lang, m.typed), "") : "") + "</dl>"
    + (m.from?.motorway || m.to?.motorway ? `<p class="toll">${t.motorway}</p>` : "");
}
const rate = (perKm: number, lang: Lang) => (lang === "fr" ? `${plain(perKm, lang, 2)}\u00a0€` : `€${plain(perKm, lang, 2)}`);

/** Ce que valent les kilomètres affichés. */
export function kmNote(m: Model): string {
  const t = TEXT[m.state.lang];
  if (!m.result) return "";
  if (m.km === null) return t.typeKm;
  if (!m.typed) return t.minimum;
  return m.straight !== null && m.km < m.straight ? t.onTheWay : t.straight;
}

/** La moins chère quand elle n'est pas la mieux classée, ou la mieux classée quand on regarde une autre station. */
export function aside(m: Model): string {
  const { lang, fixed, to } = m.state;
  const t = TEXT[lang];
  const [top] = m.rows;
  if (fixed || !top || !m.result) return "";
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
  const zones = m.result
    ? `<rect class="zone-gain" x="-40" y="64" width="40" height="48"${share > 0 ? "" : ' visibility="hidden"'}/><rect class="zone-gain" x="0" y="64" width="${at(limit)}" height="48"/>`
      + `<svg x="${at(limit)}" y="64" width="100%" height="48"><rect class="zone-loss" width="100%" height="48"/><rect fill="url(#hachures)" width="100%" height="48"/></svg>`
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

/** Phrase lue avec le curseur, et annoncée après une saisie. */
export function spoken(m: Model): string {
  const found = verdict(m);
  if (!found || m.km === null) return sign(m);
  const { lang } = m.state;
  const t = TEXT[lang];
  const amount = m.typed ? "" : `. ${t.atBest} ${money(m.result!.balance, lang)}`;
  return t.sliderValue(kilometres(m.km, lang, m.typed), !m.typed, found.text + amount);
}

/** Mêmes valeurs que la route, en tableau. */
export function table(m: Model): string {
  const { lang, litres, perKm } = m.state;
  const t = TEXT[lang];
  if (m.priceFrom === null || m.priceTo === null) return "";
  const lines = Array.from({ length: Math.round(m.scale / m.step) + 1 }, (_, i) => i * m.step * 1000);
  if (m.km !== null && !lines.includes(m.km)) lines.push(m.km);
  return `<table><thead><tr><th scope="col">${t.tableKm}</th><th scope="col">${t.tableCost}</th><th scope="col">${t.tableBalance}</th></tr></thead><tbody>${
    lines.sort((a, b) => a - b).map((km) => {
      const { trip_cost, balance } = compute(litres, m.priceFrom!, m.priceTo!, km, perKm);
      const tone = isZero(balance) ? "even" : balance > 0 ? "gain" : "loss";
      return `<tr${km === m.km ? ' class="here"' : ""}><th scope="row">${kilometres(km, lang)}</th><td>${money(trip_cost, lang)}</td><td class="${tone}">${money(balance, lang, true)}</td></tr>`;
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
      const value = usable(s) ? price(thousandths(s.fuels[fuel].price!), lang) : reason(why!, s, fuel, lang);
      return `<option value="${s.id}"${s.id === state.from ? " selected" : ""}${usable(s) ? "" : " disabled"}>${escape(s.address)} : ${value}</option>`;
    }).join("");
}

function row(m: Model, item: Row, position: number): string {
  const { lang, fuel, now, to } = m.state;
  const t = TEXT[lang];
  const station = m.state.stations.find((s) => s.id === item.id)!;
  const tone = isZero(item.balance) ? "even" : item.balance > 0 ? "gain" : "loss";
  const warning = oldPrice(station, fuel, now, lang);
  return `<li><button type="button" class="way" data-to="${item.id}" aria-pressed="${item.id === to}">`
    + `<span class="rank">${position}</span>`
    + `<span class="where"><b class="town">${escape(station.city)}</b> <span>${escape(station.address)}</span></span>`
    + `<span class="amount ${tone}">${money(item.balance, lang, true)} ${item.typed ? "" : `<small>${t.atBest.toLowerCase()}</small>`}</span>`
    + `<span class="facts"><b>${price(item.price, lang)}</b> ${item.typed ? t.typedKm(kilometres(item.km, lang, true)) : t.minimumKm(kilometres(item.km, lang))}`
    + `${item.id === m.cheap?.id ? ` <span class="tag">${t.cheapest}</span>` : ""}</span>`
    + `${warning ? `<span class="warning">${warning}</span>` : ""}</button></li>`;
}

const LONG = 7;
export function list(m: Model, here: Station[]): string {
  const { lang, fuel, now, stations, fixed } = m.state;
  const t = TEXT[lang];
  if (!stations.length) return `<p class="empty">${t.noList}</p>`;
  const apart = (found: [Station, Exclusion][]) => {
    const shown = found.filter(([, why]) => why !== "not_sold");
    const hidden = found.length - shown.length;
    return (shown.length ? `<details id="non-classees"${shown.length <= 5 ? " open" : ""}><summary>${t.excluded(shown.length)}</summary><ul class="apart">${
      shown.map(([s, why]) => {
        const state = s.fuels[fuel];
        return `<li><b class="town">${escape(s.city)}</b> ${escape(s.address)} <span>${state.status === "priced" ? `${price(thousandths(state.price!), lang)}. ` : ""}${reason(why, s, fuel, lang)}</span></li>`;
      }).join("")}</ul></details>` : "") + (hidden ? `<p class="count">${t.notSold(hidden)}</p>` : "");
  };
  const excluded = (among: Station[]) => among.flatMap((s): [Station, Exclusion][] => {
    const why = exclusion(s, fuel, now);
    return why ? [[s, why]] : [];
  });
  const priceFrom = livePrice(m.from, fuel);
  if (!m.from || priceFrom === null) return `<p class="empty">${t.noOrigin}</p>${apart(excluded(here))}`;
  if (m.from.lat === null) return `<p class="empty">${t.noOriginPosition}</p>`;
  const near = stations.filter((s) => s.id !== m.from!.id && (distanceKm(m.from!, s) ?? Infinity) <= RADIUS_KM);
  const pricier = near.filter((s) => !exclusion(s, fuel, now) && livePrice(s, fuel)! >= priceFrom).length;
  const items = m.rows.map((item, i) => row(m, item, i + 1));
  return (fixed ? `<p class="count">${t.currentPrices}</p>` : "")
    + (items.length ? "" : `<p class="empty">${t.noNeighbour}</p>`)
    + (items.length && !m.best ? `<p class="empty">${t.noneWorth}</p>` : "")
    + (items.length ? `<ol class="ways">${items.slice(0, LONG).join("")}</ol>` : "")
    + (items.length > LONG ? `<details id="suite"><summary>${t.others(items.length - LONG)}</summary><ol class="ways" start="${LONG + 1}">${items.slice(LONG).join("")}</ol></details>` : "")
    + apart(excluded(near)) + (pricier ? `<p class="count">${t.pricier(pricier)}</p>` : "");
}

// ------------------------------------------------------------------ état des données
export type Phase = "example" | "loading" | "ready" | "error";
export interface Source {
  phase: Phase;
  /** Faux tant que les stations affichées sont celles de l'exemple. */
  live: boolean;
  fileTime: string | null;
  stale: boolean;
  sample: boolean;
  /** Heure des prix d'un lien ouvert. */
  seenAt: string | null;
  notice: "seenGone" | "broken" | null;
}

export function status(source: Source, lang: Lang): string {
  const t = TEXT[lang];
  const button = (action: string, label: string) => ` <button type="button" class="link" data-action="${action}">${label}</button>`;
  const moment = source.seenAt ?? source.fileTime;
  let text = moment ? (source.live || source.seenAt ? t.prices : t.example)(longMoment(moment, lang)) : "";
  if (source.phase === "loading") text += ` ${t.loading}`;
  if (source.live && !source.seenAt) {
    if (source.stale) text = `<strong>${text} ${t.late}</strong>`;
    if (source.sample) text += ` ${t.sample}`;
  }
  if (source.phase === "ready" && source.seenAt) text += button("current", t.useCurrent);
  if (source.phase === "error") text = `<strong>${t.error}</strong>${button("retry", t.retry)} ${text}`;
  return text + (source.notice ? ` <span class="notice">${t[source.notice]}</span>` : "");
}
