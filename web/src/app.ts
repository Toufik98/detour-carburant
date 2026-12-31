import { defaultOrigin, exclusion, type Fuel, rank, type Station } from "./detour.ts";
import { decode, encode, LIMITS, readNumber, type Shared } from "./link.ts";
import { type Lang, plain, TEXT } from "./text.ts";
import * as view from "./view.ts";

interface Place { postcode: string; city: string; department: string; stations: number }
interface Meta { file_time: string | null; stale: boolean; sample: boolean }

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const lang = document.documentElement.lang as Lang;
const t = TEXT[lang];
const API = new URL("../api/v1/", import.meta.url);
const example = JSON.parse($("exemple").textContent!) as { now: string; stations: Station[] };
const cursor = $<HTMLInputElement>("curseur");
const inputs = { km: $<HTMLInputElement>("km"), litres: $<HTMLInputElement>("litres"), perKm: $<HTMLInputElement>("cout") };
const hand = { from: $<HTMLInputElement>("prix-depart"), to: $<HTMLInputElement>("prix-destination") };

const state: view.State = {
  lang, fuel: "Gazole", litres: 40_000, perKm: 200, now: Date.parse(example.now), stations: example.stations,
  from: example.stations[0]!.id, to: example.stations[1]!.id, typed: {}, fixed: null, scale: 0,
};
const source: view.Source = { phase: "example", live: false, fileTime: example.now, stale: false, sample: false, seenAt: null, notice: null };
let department = "26";
/** Commune affichée dans la liste des départs. */
let town: { postcode: string; key: string } | null = null;
let places: Place[] | null = null;
let shared: Shared | null = null;
let request = 0;

const fold = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const here = () => state.stations.filter((s) => town && s.postcode === town.postcode && fold(s.city) === town.key);

// ------------------------------------------------------------------ affichage
const written = new Map<string, string>();
/** Remplace un contenu sans perdre le focus ni les volets ouverts. */
function swap(id: string, html: string): void {
  const node = $(id);
  if (written.get(id) === html) return;
  written.set(id, html);
  const active = node.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
  const folds = new Map([...node.querySelectorAll("details")].map((d) => [d.id, d.open]));
  node.innerHTML = html;
  for (const d of node.querySelectorAll("details")) d.open = folds.get(d.id) ?? d.open;
  if (active?.dataset.to) node.querySelector<HTMLElement>(`[data-to="${active.dataset.to}"]`)?.focus();
}

let announcement = 0;
function render(announce = false): view.Model {
  const m = view.model(state);
  state.scale = m.scale;
  swap("etat", view.status(source, lang));
  swap("totems", view.totems(m));
  $("verdict").textContent = view.sign(m);
  $("verdict").dataset.tone = view.verdict(m)?.tone ?? "none";
  swap("calcul", view.sums(m));
  swap("encart", view.aside(m));
  swap("route", view.road(m));
  swap("note-km", view.kmNote(m));
  swap("tableau", view.table(m));
  swap("carburants", view.fuels(state));
  swap("depart", view.origins(state, here()));
  swap("liste", source.live ? view.list(m, here()) : `<p class="empty">${source.phase === "error" ? t.noList : t.waiting}</p>`);

  cursor.max = String(m.scale);
  cursor.value = String((m.km ?? 0) / 1000);
  cursor.disabled = inputs.km.disabled = !m.result;
  cursor.classList.toggle("typed", m.typed);
  cursor.setAttribute("aria-valuetext", view.spoken(m));
  if (document.activeElement !== inputs.km && inputs.km.getAttribute("aria-invalid") !== "true") inputs.km.value = m.km === null ? "" : m.typed ? plain(m.km, lang) : plain(m.km, lang, 1, 1);
  $("minimum").hidden = !m.typed || m.straight === null;
  $("manuel").hidden = source.phase !== "error" || source.live || state.fixed?.by === "link";
  $("copier").hidden = !shareable(m, true);
  $<HTMLAnchorElement>("csv").href = new URL(`departments/${department}/stations.csv`, API).href;
  const other = $<HTMLAnchorElement>("langue");
  other.hash = shareable(m, source.seenAt !== null) ?? "";
  if (announce) {
    clearTimeout(announcement);
    announcement = window.setTimeout(() => { $("annonce").textContent = view.spoken(m); }, 600);
  }
  return m;
}

const complain = (input: HTMLInputElement, message: string | null) => {
  $(`${input.id}-erreur`).textContent = message ?? "";
  input.setAttribute("aria-invalid", String(message !== null));
};

// ------------------------------------------------------------------ données
class Late extends Error {}
async function get<T>(path: string): Promise<T> {
  const response = await fetch(new URL(path, API), { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return await response.json() as T;
}

/** Charge un département, puis laisse choisir les stations. La requête ne nomme que le département. */
async function load(code: string, choose: () => void): Promise<void> {
  const mine = ++request;
  const failed = source.phase === "error";
  source.phase = "loading";
  retry = () => load(code, choose);
  render();
  try {
    const [meta, found] = await Promise.all([get<Meta>("meta"), get<{ stations: Station[] }>(`departments/${code}/stations`)]);
    if (mine !== request) throw new Late();
    Object.assign(source, { phase: "ready", live: true, fileTime: meta.file_time, stale: meta.stale, sample: meta.sample });
    state.stations = found.stations;
    state.now = Date.now();
    department = code;
    if (state.fixed?.by === "hand") state.fixed = null;
    choose();
    state.scale = 0;
    render(failed);
  } catch (error) {
    if (error instanceof Late || mine !== request) return;
    source.phase = "error";
    // Rien à afficher, pas même l'exemple : place aux deux prix saisis à la main.
    if (!state.stations.length) state.fixed ??= { from: null, to: null, by: "hand" };
    render(true);
  }
}
let retry: () => Promise<void> = () => start();

const best = () => {
  const from = state.stations.find((s) => s.id === state.from);
  return from ? rank(state.stations, from, state.fuel, state.litres, state.perKm, state.now, state.typed)[0]?.id ?? null : null;
};
function setTown(station: Station | undefined): void {
  if (station) town = { postcode: station.postcode, key: fold(station.city) };
}
function chooseOrigin(id: string | null): void {
  state.from = id;
  state.to = best();
  setTown(state.stations.find((s) => s.id === id));
}

/** Toute action sur les stations quitte les prix du lien. */
function leaveLink(): void {
  shared = null;
  state.fixed = null;
  source.seenAt = source.notice = null;
  if (location.hash.includes("f=")) history.replaceState(null, "", location.pathname);
}

function useDefault(): void {
  chooseOrigin(defaultOrigin(state.stations, state.fuel, state.now)?.id ?? null);
  if (!state.from) town = { postcode: "26000", key: "valence" };
}

async function start(): Promise<void> {
  const read = decode(location.hash);
  shared = read === "broken" ? null : read;
  source.notice = read === "broken" ? "broken" : null;
  source.seenAt = null;
  state.fixed = null;
  state.typed = {};
  state.scale = 0;
  if (!shared) return load("26", useDefault);
  const link = shared;
  Object.assign(state, { fuel: link.fuel, litres: link.litres, perKm: link.perKm, from: link.from, to: link.to });
  if (link.km !== null) state.typed[link.to] = link.km;
  if (link.seen) {
    state.fixed = { from: link.seen.from, to: link.seen.to, by: "link" };
    source.seenAt = link.seen.at;
  }
  if (!state.stations.some((s) => s.id === link.from)) state.stations = [];
  writeSettings();
  return load(link.department!, () => {
    const from = state.stations.find((s) => s.id === link.from);
    const to = state.stations.find((s) => s.id === link.to);
    setTown(from);
    if (from && to) return;
    if (link.seen) source.notice = "seenGone";
    else if (from) state.to = best();
    else useDefault();
  });
}

function writeSettings(): void {
  inputs.litres.value = plain(state.litres, lang);
  inputs.perKm.value = plain(state.perKm, lang, 2);
  for (const input of Object.values(inputs)) complain(input, null);
}

// ------------------------------------------------------------------ réglages
cursor.addEventListener("input", () => {
  state.typed[view.typedKey(state)] = Math.round(Number(cursor.value) * 1000);
  complain(inputs.km, null);
  render();
});
cursor.addEventListener("change", () => render(true));
function resetKm(): void {
  delete state.typed[view.typedKey(state)];
  state.scale = 0;
  complain(inputs.km, null);
}
inputs.km.addEventListener("input", () => {
  const value = readNumber(inputs.km.value, LIMITS.km);
  if (inputs.km.value.trim() === "") resetKm();
  else {
    complain(inputs.km, value === null ? t.badKm : null);
    if (value === null) return;
    state.typed[view.typedKey(state)] = value;
    state.scale = 0;
  }
  render(true);
});
$("minimum").addEventListener("click", () => {
  resetKm();
  render(true);
  inputs.km.focus();
});
for (const [name, message] of [["litres", t.badLitres], ["perKm", t.badCost]] as const) {
  inputs[name].addEventListener("input", () => {
    const value = readNumber(inputs[name].value, LIMITS[name]);
    complain(inputs[name], value === null ? message : null);
    if (value === null) return;
    state[name] = value;
    state.scale = 0;
    render(true);
  });
}
// Laissé vide, le champ reprend le minimum.
inputs.km.addEventListener("blur", () => render());
for (const input of Object.values(hand)) {
  input.addEventListener("input", () => {
    const [from, to] = [hand.from, hand.to].map((field) => readNumber(field.value, LIMITS.price));
    complain(input, input.value && readNumber(input.value, LIMITS.price) === null ? t.badPrice : null);
    state.fixed = from == null && to == null && state.stations.length ? null : { from: from ?? null, to: to ?? null, by: "hand" };
    state.scale = 0;
    render(true);
  });
}
$("formulaire").addEventListener("submit", (event) => event.preventDefault());

// ------------------------------------------------------------------ choix
document.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLElement>("[data-to],[data-action]");
  if (!button) return;
  if (button.dataset.action === "retry") void retry();
  if (button.dataset.action === "current") {
    const { from, to } = state;
    leaveLink();
    if (!state.stations.some((s) => s.id === from)) useDefault();
    else if (!state.stations.some((s) => s.id === to)) state.to = best();
    state.scale = 0;
    render(true);
    $("verdict").focus();
  }
  if (button.dataset.to) {
    leaveLink();
    state.to = button.dataset.to;
    state.scale = 0;
    render(true);
    // Sur une colonne, la réponse est plus haut : y ramener le visiteur. Sinon, ne bouger que si le bouton a disparu.
    const column = !matchMedia("(min-width: 68rem)").matches;
    if (column || document.activeElement === document.body) {
      $("verdict").focus({ preventScroll: true });
      $("reponse").scrollIntoView({ block: column ? "start" : "nearest" });
    }
  }
});

$("carburants").addEventListener("change", (event) => {
  leaveLink();
  state.fuel = (event.target as HTMLInputElement).value as Fuel;
  state.to = best();
  state.scale = 0;
  render(true);
  $("carburants").querySelector<HTMLInputElement>(":checked")?.focus();
});
$("depart").addEventListener("change", (event) => {
  leaveLink();
  chooseOrigin((event.target as HTMLSelectElement).value);
  state.scale = 0;
  render(true);
});

const search = $<HTMLInputElement>("recherche");
let found: Place[] = [];
async function look(): Promise<void> {
  const wanted = fold(search.value);
  const box = $("resultats");
  if (wanted.length < 2) {
    found = [];
    box.innerHTML = "";
    $("recherche-etat").textContent = "";
    return;
  }
  if (!places) {
    $("recherche-etat").textContent = t.waiting;
    try {
      places = await get<Place[]>("places");
    } catch {
      $("recherche-etat").textContent = t.error;
      return;
    }
    return look();
  }
  const matches = places.map((place) => {
    const key = `${place.postcode} ${fold(place.city)}`;
    const at = /^\d/.test(wanted) ? (key.startsWith(wanted) ? 0 : -1) : ` ${fold(place.city)}`.indexOf(` ${wanted}`);
    return { place, at, exact: fold(place.city) === wanted };
  }).filter((match) => match.at >= 0).sort((a, b) => Number(b.exact) - Number(a.exact) || a.at - b.at || b.place.stations - a.place.stations);
  found = matches.slice(0, 6).map((match) => match.place);
  box.innerHTML = found.map((place, i) => `<li><button type="button" data-place="${i}"><b>${view.escape(place.postcode)}</b> <span class="town">${
    view.escape(place.city)}</span> <small>${t.stations(place.stations)}</small></button></li>`).join("");
  $("recherche-etat").textContent = matches.length ? t.results(matches.length) : t.noPlace;
}
function choosePlace(place: Place): void {
  search.value = `${place.postcode} ${place.city}`;
  $("resultats").innerHTML = "";
  $("recherche-etat").textContent = "";
  leaveLink();
  const choose = () => {
    town = { postcode: place.postcode, key: fold(place.city) };
    const priced = here().filter((s) => s.fuels[state.fuel].status === "priced");
    const first = priced.find((s) => !exclusion(s, state.fuel, state.now)) ?? priced.find((s) => exclusion(s, state.fuel, state.now) !== "closed");
    state.from = first?.id ?? null;
    state.to = best();
  };
  void load(place.department, choose).then(() => $("depart").focus());
}
search.addEventListener("input", () => void look());
search.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && found[0]) choosePlace(found[0]);
});
$("resultats").addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLElement>("[data-place]");
  if (button) choosePlace(found[Number(button.dataset.place)]!);
});
$("changer").addEventListener("click", (event) => {
  event.preventDefault();
  $("choisir").scrollIntoView({ block: "start" });
  search.focus({ preventScroll: true });
});

// ------------------------------------------------------------------ lien
function shareable(m: view.Model, prices: boolean): string | null {
  if (!state.from || !state.to || !m.result || state.fixed?.by === "hand") return null;
  if (!source.live && !shared) return null;
  const at = source.seenAt ?? source.fileTime?.slice(0, 16);
  const from = state.stations.find((s) => s.id === state.from);
  return encode({ from: state.from, to: state.to, fuel: state.fuel, litres: state.litres, perKm: state.perKm,
    km: state.typed[state.to] ?? null, department: from?.postcode.slice(0, 2) ?? shared?.department,
    seen: prices && at && m.priceFrom !== null && m.priceTo !== null ? { from: m.priceFrom, to: m.priceTo, at } : null });
}
$("copier").addEventListener("click", async () => {
  const hash = shareable(view.model(state), true);
  if (!hash) return;
  const url = location.origin + location.pathname + hash;
  const field = $<HTMLInputElement>("lien");
  try {
    await navigator.clipboard.writeText(url);
    $("lien-etat").textContent = t.copied;
    field.hidden = true;
  } catch {
    $("lien-etat").textContent = t.copyByHand;
    field.hidden = false;
    field.value = url;
    field.select();
  }
});
addEventListener("hashchange", () => {
  if (location.hash.includes("f=")) void start();
});

for (const fieldset of document.querySelectorAll("fieldset")) fieldset.disabled = false;
search.disabled = false;
void start();
