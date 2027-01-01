import { defaultOrigin, distanceKm, type Fuel, invalid, proposed, RADIUS_KM, rank, type Station, thousandths } from "./detour.ts";
import { decode, encode, LIMITS, readNumber, type SeenPrice, type Shared } from "./link.ts";
import { kilometres, type Lang, plain, TEXT } from "./text.ts";
import * as view from "./view.ts";

interface Place { postcode: string; city: string; department: string; stations: number }
interface Meta { file_time: string | null; closures_file_time: string | null; stale: boolean; sample: boolean }
interface Department { file_time: string | null; stations: Station[] }

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const lang = document.documentElement.lang as Lang;
const t = TEXT[lang];
const API = new URL("../api/v1/", import.meta.url);
const example = JSON.parse($("exemple").textContent!) as { now: string; stations: Station[] };
const cursor = $<HTMLInputElement>("curseur");
const inputs = { km: $<HTMLInputElement>("km"), litres: $<HTMLInputElement>("litres"), perKm: $<HTMLInputElement>("cout") };
const hand = { from: $<HTMLInputElement>("prix-depart"), to: $<HTMLInputElement>("prix-destination") };

/** L'exemple daté et les réglages de départ : ce que montre l'adresse sans lien. */
const initial = (): view.State => ({
  lang, fuel: "Gazole", litres: 40_000, perKm: 200, now: Date.parse(example.now), live: false, stations: example.stations,
  from: example.stations[0]!.id, to: example.stations[1]!.id, typed: {}, fixed: null, scale: 0,
});
const state = initial();
const source: view.Source = { phase: "example", fileTime: example.now, closuresTime: null, stale: false, sample: false, place: null, notice: null, cleared: false, reset: false };
let department = "26";
/** Commune affichée dans la liste des départs. */
let town: { postcode: string; key: string } | null = null;
/** Vrai si le visiteur ou son lien a choisi le départ : le site n'en change plus de lui-même. */
let picked = false;
/** Vrai si la commune affichée est celle de l'accueil, dont le départ a sa propre règle. */
let home = false;
/** Vrai si l'arrivée vient du visiteur ou de son lien, pas du classement. */
let aimed = false;
let places: Place[] | null = null;
let shared: Shared | null = null;
/** Prix du lien ouvert, repris si le visiteur efface ceux qu'il a saisis. */
let linked: view.State["fixed"] = null;
/** Kilomètres venus du lien, tant que le visiteur n'y a pas touché : le trajet auquel ils appartiennent. */
let lent: string | null = null;
/** Vrai si le visiteur a quitté l'accueil par un lien après avoir changé litres, coût ou carburant. */
let adjusted = false;
let request = 0;

const fold = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** Départs offerts : ceux de la commune, et celui que le site a trouvé à côté. */
const offered = () => {
  const found = here();
  const from = state.stations.find((s) => s.id === state.from);
  return from && town && !found.includes(from) ? [from, ...found] : found;
};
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

/** Lignes déjà à l'écran : seules celles qui changent sont réécrites ou déplacées. */
const lines = new WeakMap<Element, string>();
function fill(id: string, rows: [id: string, html: string][]): void {
  const node = $(id);
  const focused = node.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.to : undefined;
  const wanted = new Set(rows.map(([key]) => key));
  const known = new Map<string, HTMLElement>();
  for (const li of [...node.children] as HTMLElement[]) {
    if (wanted.has(li.dataset.row!)) known.set(li.dataset.row!, li);
    else li.remove();
  }
  let next = node.firstElementChild;
  for (const [key, html] of rows) {
    let li = known.get(key);
    if (!li) {
      li = document.createElement("li");
      li.dataset.row = key;
    }
    if (lines.get(li) !== html) {
      li.innerHTML = html;
      lines.set(li, html);
    }
    if (li === next) next = next.nextElementSibling;
    else node.insertBefore(li, next);
  }
  if (focused && document.activeElement === document.body) node.querySelector<HTMLElement>(`[data-to="${focused}"]`)?.focus();
}

let announcement = 0;
function announce(text: string): void {
  clearTimeout(announcement);
  announcement = window.setTimeout(() => { $("annonce").textContent = text; }, 600);
}

const figures = document.querySelector<HTMLDetailsElement>(".figures")!;
const more = $<HTMLDetailsElement>("suite");
/** Trajet dont les kilomètres sont dans le champ. */
let shownPair = "";
/** Ce qui dépend des kilomètres. Un volet fermé attend d'être ouvert pour être écrit ; opening est celui qui va s'ouvrir. */
function renderTrip(opening?: HTMLDetailsElement): view.Model {
  const open = (details: HTMLDetailsElement) => details.open || details === opening;
  const m = view.model(state);
  state.scale = m.scale;
  const sign = view.sign(m);
  if ($("verdict").textContent !== sign) $("verdict").textContent = sign;
  $("verdict").dataset.tone = view.verdict(m)?.tone ?? "none";
  // Rappel près des deux prix saisis : le panneau jaune est alors souvent hors de l'écran.
  $("rappel").textContent = state.fixed?.by === "hand" ? sign : "";
  swap("calcul", view.cautionNote(source, m) + view.sums(m) + view.closuresNote(source, m));
  swap("encart", view.aside(m));
  swap("route", view.road(m));
  swap("note-km", view.kmNote(m));
  figures.hidden = !m.result;
  if (open(figures)) swap("tableau", view.table(m));
  swap("liste-avant", state.live ? view.listHead(m) : `<p class="empty">${source.phase === "error" ? t.noList : t.waiting}</p>`);
  fill("mieux", view.ways(m, 0, view.LONG));
  $("titre-liste").textContent = m.near ? t.around : t.ranking;
  const rest = (m.near ?? m.rows).length - view.LONG;
  more.hidden = rest <= 0;
  if (rest > 0) swap("suite-titre", t.others(rest));
  fill("reste", open(more) ? view.ways(m, view.LONG) : []);

  cursor.max = String(m.scale);
  cursor.value = String((m.km ?? 0) / 1000);
  cursor.disabled = inputs.km.disabled = !m.result;
  cursor.classList.toggle("typed", m.typed);
  cursor.classList.toggle("unsure", view.unsettled(m));
  cursor.setAttribute("aria-valuetext", view.spoken(m));
  // Un autre trajet reprend le champ, même occupé ou mal rempli.
  const changed = shownPair !== (shownPair = view.pairKey(state));
  if (changed) complain(inputs.km, null);
  if (changed || (document.activeElement !== inputs.km && inputs.km.getAttribute("aria-invalid") !== "true")) inputs.km.value = m.km === null ? "" : m.typed ? plain(m.km, lang) : plain(m.km, lang, 1, 1);
  $("minimum").hidden = !m.typed || m.straight === null;
  $("copier").hidden = m.priceFrom === null || m.priceTo === null || !shareable(m, true);
  $<HTMLAnchorElement>("langue").hash = shareable(m, state.fixed?.by === "link") ?? "";
  return m;
}

/** Vrai tant que l'effacement des kilomètres n'a pas été annoncé. */
let unsaid = false;
/** Une distance saisie appartient à un départ et à une arrivée : dès que l'un des deux change, par quelque chemin que ce soit, elle est effacée.
 * Des prix saisis à la main cachent le trajet du lien sans le changer. */
function forgetKm(): void {
  const kept = [view.pairKey(state), view.pairKey({ ...state, fixed: null })];
  for (const key of Object.keys(state.typed)) {
    if (kept.includes(key)) continue;
    delete state.typed[key];
    source.cleared = unsaid = true;
  }
}

/** Tout l'écran, après un changement de prix, de station ou de réglage. */
function render(spoken = false): void {
  state.checking = source.phase === "loading" && !state.live;
  forgetKm();
  const m = renderTrip();
  swap("etat", view.status(source, m));
  swap("totems", view.totems(m));
  swap("carburants", view.fuels(state));
  swap("depart", view.origins(state, offered()));
  swap("liste-suite", state.live ? view.listTail(m, here()) : "");
  $("reponse").dataset.phase = source.phase;
  // En panne, la place reste gardée : des prix saisis à la main viendront la remplir.
  if (source.phase === "ready") delete document.documentElement.dataset.link;
  document.documentElement.toggleAttribute("data-wait", state.checking);
  $("manuel").hidden = source.phase !== "error";
  $<HTMLAnchorElement>("csv").href = new URL(`departments/${department}/stations.csv`, API).href;
  if (spoken || (unsaid && source.phase !== "loading")) {
    unsaid = false;
    announce(view.announced(source, m));
  }
}
for (const details of [figures, more]) {
  // Écrit dès le clic : « toggle » n'arrive qu'après l'ouverture, qui montrerait un volet vide. Il reste utile aux autres façons d'ouvrir.
  details.querySelector("summary")!.addEventListener("click", () => { if (!details.open) renderTrip(details); });
  details.addEventListener("toggle", () => renderTrip());
}

const complain = (input: HTMLInputElement, message: string | null) => {
  $(`${input.id}-erreur`).textContent = message ?? "";
  input.setAttribute("aria-invalid", String(message !== null));
};

// ------------------------------------------------------------------ données
class Late extends Error {}
class Unknown extends Error {}
/** Une requête coupée sans réponse, comme au passage du wifi à la 4G, est relancée une seule fois. Une erreur du serveur est une réponse. */
async function get<T>(path: string, cache: RequestCache = "default", again = true): Promise<T> {
  const response = await fetch(new URL(path, API), { cache, signal: AbortSignal.timeout(15_000) }).catch((error: unknown) => {
    // TypeError : connexion coupée. Les 15 secondes écoulées donnent une autre erreur, et l'attente a déjà été longue.
    if (!again || !(error instanceof TypeError)) throw error;
    return new Promise<void>((done) => { setTimeout(done, 1000); });
  });
  if (!response) return get(path, cache, false);
  if (response.status === 404) throw new Unknown();
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return await response.json() as T;
}

/** Charge un département, puis laisse choisir les stations. La requête ne nomme que le département.
 * Vrai si les nouveaux prix sont à l'écran. */
async function load(code: string, choose: () => void, place: string | null = null): Promise<boolean> {
  const mine = ++request;
  const spoken = place !== null || source.phase === "error";
  source.phase = "loading";
  retry = () => load(code, choose, place);
  render();
  try {
    const path = `departments/${code}/stations`;
    let [meta, found] = await Promise.all([get<Meta>("meta"), get<Department>(path)]);
    // Le cache peut rendre un fichier plus ancien que meta : le redemander. L'heure affichée reste celle du fichier reçu.
    if (found.file_time !== meta.file_time) found = await get<Department>(path, "no-cache").catch(() => found);
    if (mine !== request) throw new Late();
    Object.assign(source, { phase: "ready", fileTime: found.file_time, closuresTime: meta.closures_file_time, stale: meta.stale, sample: meta.sample, place: null });
    Object.assign(state, { stations: found.stations, live: true, now: Date.now() });
    department = code;
    if (state.fixed?.by === "hand") state.fixed = linked;
    clearHand();
    choose();
    state.scale = 0;
    render(spoken);
    return true;
  } catch (error) {
    if (error instanceof Late || mine !== request) return false;
    // Département absent du fichier : réessayer n'y changerait rien.
    if (error instanceof Unknown && code !== "26") return load("26", choose);
    Object.assign(source, { phase: "error", place });
    // Rien à afficher, pas même l'exemple : place aux deux prix saisis à la main.
    if (!state.stations.length) state.fixed ??= { from: null, to: null, by: "hand" };
    render(true);
    return false;
  }
}
let retry: () => Promise<boolean> = () => start();
const retryButton = () => document.querySelector<HTMLElement>('[data-action="retry"]');

const find = (id: string | null) => state.stations.find((s) => s.id === id);
const valid = (station: Station | undefined): station is Station => station !== undefined && !invalid(station, state.fuel, state.now);
/** Arrivée proposée par le site : la mieux classée, s'il y en a une. */
function goToBest(): void {
  const from = find(state.from);
  aimed = false;
  state.to = valid(from) ? rank(state.stations, from, state.fuel, state.litres, state.perKm, state.now, view.rankKm(state))[0]?.id ?? null : null;
}
function setTown(station: Station | undefined): void {
  if (!station) return;
  town = { postcode: station.postcode, key: fold(station.city) };
  home = false;
}
const chosen = () => (aimed ? find(state.to) : undefined);
/** Arrivée à garder si le départ change : celle choisie alors que le départ n'avait pas de prix valable. */
const waiting = () => (valid(find(state.from)) ? undefined : chosen());
const named = (s: Station) => `${view.escape(s.address)}, <span class="town">${view.escape(s.city)}</span>`;
const say = (sentence: string) => { source.notice = source.notice ? `${source.notice} ${sentence}` : sentence; };
/** Garde l'arrivée choisie si son prix est valable et, quand le départ a changé, si elle est dans les 10 km du classement.
 * Sinon la mieux classée la remplace, et la page le dit. */
function goTo(kept: Station | undefined, before: string | null): void {
  goToBest();
  if (!kept || kept.id === state.from) return;
  const [from, to] = [find(state.from), find(kept.id)];
  const moved = state.from !== before;
  const far = moved && !(from && to && (distanceKm(from, to) ?? Infinity) <= RADIUS_KM);
  if (valid(to) && !far) {
    aimed = true;
    state.to = to.id;
    return;
  }
  say(t.lost(named(kept), to && !valid(to) ? t.noValidPrice : t.tooFar, state.to !== null));
}
/** Départ choisi par le visiteur. */
function chooseOrigin(id: string): void {
  const [kept, before] = [waiting(), state.from];
  picked = true;
  state.from = id;
  goTo(kept, before);
  if (!here().some((s) => s.id === id)) setTown(state.stations.find((s) => s.id === id));
}
/** Départ choisi par le site dans la commune affichée, ou au plus près : la page dit alors pourquoi.
 * Il ne dépend que de la commune et du carburant, sauf si le visiteur a choisi l'arrivée : le trajet reste alors le sien tant qu'il est valable. */
function propose(kept?: Station, before = state.from): void {
  picked = false;
  const inside = here();
  const first = home ? defaultOrigin(state.stations, state.fuel, state.now) : null;
  const best = proposed(state.stations, inside, state.fuel, state.now, first?.id);
  const now = find(state.from);
  const found = valid(now) && valid(kept) ? now : best;
  state.from = found?.id ?? null;
  if (found !== best) say(t.startKept);
  else if (inside[0] && !(found && inside.includes(found))) {
    const name = (s: Station) => `${view.escape(s.postcode)} <span class="town">${view.escape(s.city)}</span>`;
    const km = found && Math.min(...inside.map((s) => distanceKm(s, found) ?? Infinity));
    source.notice ??= found ? t.elsewhere(name(inside[0]), name(found), t.crow(kilometres(thousandths(km!), lang))) : t.nowhere(name(inside[0]));
  }
  if (kept && found?.id === kept.id && before !== kept.id) say(t.nowStart(named(kept)));
  goTo(kept, before);
}

function clearHand(): void {
  for (const input of Object.values(hand)) {
    input.value = "";
    complain(input, null);
  }
}
/** Toute action sur les stations quitte les prix du lien, ou ceux saisis à la main. */
function leaveLink(): void {
  shared = null;
  linked = null;
  state.fixed = state.stations.length ? null : { from: null, to: null, by: "hand" };
  clearHand();
  source.notice = null;
  source.cleared = source.reset = false;
  if (!state.live) state.now = Date.parse(example.now);
  if (location.hash.includes("f=")) history.replaceState(history.state, "", location.pathname);
}

function useDefault(): void {
  town = { postcode: "26000", key: "valence" };
  home = true;
  propose();
}

/** Marque du trajet affiché, gardée par le navigateur avec chaque adresse visitée : voir travel. */
let shown = 0;
async function start(): Promise<boolean> {
  shown = Math.random();
  history.replaceState({ shown }, "");
  const read = decode(location.hash);
  const begin = initial();
  const changed = state.fuel !== begin.fuel || state.litres !== begin.litres || state.perKm !== begin.perKm;
  if (!shared && changed) adjusted = true;
  shared = read === "broken" ? null : read;
  source.notice = read === "broken" ? t.broken : null;
  source.cleared = false;
  source.reset = !shared && (adjusted || changed);
  const left = Object.keys(state.typed).filter((key) => key !== lent);
  lent = null;
  state.fixed = linked = null;
  state.scale = 0;
  clearHand();
  if (!shared) {
    // Comme à l'ouverture de la page : rien ne reste du trajet d'avant, même si l'API ne répond plus.
    Object.assign(state, begin);
    adjusted = false;
    if (source.reset) unsaid = true;
    source.fileTime = example.now;
    town = null;
    picked = aimed = home = false;
    if (left.some((old) => old !== view.pairKey(state))) source.cleared = unsaid = true;
    writeSettings();
    return load("26", useDefault);
  }
  if (!state.live) state.now = Date.parse(example.now);
  const link = shared;
  Object.assign(state, { fuel: link.fuel, litres: link.litres, perKm: link.perKm, from: link.from, to: link.to });
  aimed = true;
  // Le lien dit tout de son trajet : ses kilomètres, ou aucun.
  const key = view.pairKey(state);
  state.typed = link.km === null ? {} : { [key]: link.km };
  if (link.km !== null) lent = key;
  if (left.some((old) => old !== key)) source.cleared = unsaid = true;
  if (link.seen) {
    state.fixed = linked = { ...link.seen, by: "link" };
    // L'âge des prix du lien se compte d'aujourd'hui, même sans l'API ; seul l'exemple se lit à sa date.
    state.now = Date.now();
  }
  // Une seule des deux stations connue ne suffit pas : sans l'autre, aucun calcul.
  if (![link.from, link.to].every((id) => state.stations.some((s) => s.id === id))) Object.assign(state, { stations: [], live: false });
  writeSettings();
  return load(link.department!, () => {
    const from = state.stations.find((s) => s.id === link.from);
    const to = state.stations.find((s) => s.id === link.to);
    setTown(from);
    picked = true;
    if (from && to) return;
    source.notice = link.seen ? t.seenGone : t.replaced;
    if (link.seen) return;
    if (from) goToBest();
    else useDefault();
  });
}

function writeSettings(): void {
  inputs.litres.value = plain(state.litres, lang);
  inputs.perKm.value = plain(state.perKm, lang, 2);
  for (const input of Object.values(inputs)) complain(input, null);
}

// ------------------------------------------------------------------ réglages
function typeKm(value: number): void {
  state.typed[view.pairKey(state)] = value;
  lent = null;
  if (!source.cleared) return;
  source.cleared = false;
  swap("etat", view.status(source, view.model(state)));
}
cursor.addEventListener("input", () => {
  typeKm(Math.round(Number(cursor.value) * 1000));
  complain(inputs.km, null);
  announce(view.spoken(renderTrip()));
});
function resetKm(): void {
  delete state.typed[view.pairKey(state)];
  state.scale = 0;
  complain(inputs.km, null);
}
inputs.km.addEventListener("input", () => {
  const value = readNumber(inputs.km.value, LIMITS.km);
  if (inputs.km.value.trim() === "") resetKm();
  else {
    complain(inputs.km, value === null ? t.badKm : null);
    if (value === null) return;
    typeKm(value);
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
    source.reset = false;
    render(true);
  });
}
// Laissé vide, le champ reprend le minimum.
inputs.km.addEventListener("blur", () => renderTrip());
for (const input of Object.values(hand)) {
  input.addEventListener("input", () => {
    const [from, to] = [hand.from, hand.to].map((field) => readNumber(field.value, LIMITS.price));
    complain(input, input.value && readNumber(input.value, LIMITS.price) === null ? t.badPrice : null);
    const none = from == null && to == null;
    state.fixed = none && (linked || state.stations.length) ? linked : { from: from ?? null, to: to ?? null, by: "hand" };
    state.scale = 0;
    render(true);
    if (state.fixed?.by === "hand") $("rappel").scrollIntoView({ block: "nearest", behavior: "instant" });
  });
}
$("formulaire").addEventListener("submit", (event) => event.preventDefault());

// ------------------------------------------------------------------ choix
const oneColumn = () => !matchMedia("(min-width: 68rem)").matches;
/** Sur une colonne, la réponse est plus haut : y ramener le visiteur. Le défilement est animé par le style, sauf mouvement réduit. */
function showAnswer(): void {
  $("verdict").focus({ preventScroll: true });
  $("reponse").scrollIntoView({ block: oneColumn() ? "start" : "nearest" });
}

document.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLElement>("[data-from],[data-to],[data-action]");
  if (!button) return;
  if (button.dataset.action === "retry") {
    // Le bouton disparaît pendant l'essai : le focus attend sur le verdict, puis revient au bouton si l'essai échoue.
    $("verdict").focus({ preventScroll: true });
    void retry().then((done) => { if (!done) retryButton()?.focus(); });
  }
  if (button.dataset.action === "hand") hand.from.focus();
  if (button.dataset.action === "current") {
    const { from, to } = state;
    leaveLink();
    if (!state.stations.some((s) => s.id === from)) useDefault();
    else if (!state.stations.some((s) => s.id === to)) goToBest();
    state.scale = 0;
    render(true);
    $("verdict").focus();
  }
  if (button.dataset.from || button.dataset.to) {
    leaveLink();
    if (button.dataset.from) chooseOrigin(button.dataset.from);
    else {
      state.to = button.dataset.to!;
      aimed = true;
    }
    state.scale = 0;
    render(true);
    // En deux colonnes, ne bouger que si le bouton a disparu.
    if (oneColumn() || document.activeElement === document.body) showAnswer();
  }
});

$("carburants").addEventListener("change", (event) => {
  leaveLink();
  const kept = chosen();
  state.fuel = (event.target as HTMLInputElement).value as Fuel;
  if (picked || !state.live) goTo(kept, state.from);
  else propose(kept);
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
/** Liste des communes en route : les frappes suivantes attendent la même réponse. */
let coming: Promise<Place[]> | null = null;
async function look(shown = 6): Promise<void> {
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
      coming ??= get<Place[]>("places").finally(() => { coming = null; });
      places = await coming;
    } catch {
      $("recherche-etat").textContent = t.searchError;
      return;
    }
    return look();
  }
  const matches = places.map((place) => {
    const key = `${place.postcode} ${fold(place.city)}`;
    const at = /^\d/.test(wanted) ? (key.startsWith(wanted) ? 0 : -1) : ` ${fold(place.city)}`.indexOf(` ${wanted}`);
    return { place, at, exact: fold(place.city) === wanted };
  }).filter((match) => match.at >= 0).sort((a, b) => Number(b.exact) - Number(a.exact) || a.at - b.at || b.place.stations - a.place.stations);
  found = matches.slice(0, shown).map((match) => match.place);
  const left = matches.length - found.length;
  box.innerHTML = found.map((place, i) => `<li><button type="button" data-place="${i}"><b>${view.escape(place.postcode)}</b> <span class="town">${
    view.escape(place.city)}</span> <small>${t.stations(place.stations)}</small></button></li>`).join("")
    + (left > 0 ? `<li><button type="button" class="more" data-shown="${found.length}">${t.moreResults(Math.min(left, 12))}</button></li>` : "");
  $("recherche-etat").textContent = left > 0 ? t.someResults(found.length, matches.length) : matches.length ? t.results(matches.length)
    : /^9[78]/.test(wanted) ? t.overseas : t.noPlace;
}
function choosePlace(place: Place): void {
  const name = search.value = `${place.postcode} ${place.city}`;
  $("resultats").innerHTML = "";
  $("recherche-etat").textContent = "";
  leaveLink();
  const [kept, before] = [waiting(), state.from];
  const choose = () => {
    town = { postcode: place.postcode, key: fold(place.city) };
    home = false;
    state.from = null;
    propose(kept, before);
  };
  void load(place.department, choose, name).then((done) => {
    if (!done) retryButton()?.focus();
    // Sans station de départ, il n'y a pas de réponse à montrer : le choix se fait ici.
    else if (state.from && oneColumn()) showAnswer();
    else $("depart").focus();
  });
}
search.addEventListener("input", () => void look());
search.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && found[0]) choosePlace(found[0]);
});
$("resultats").addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLElement>("[data-place],[data-shown]");
  if (button?.dataset.place) choosePlace(found[Number(button.dataset.place)]!);
  else if (button) {
    const before = Number(button.dataset.shown);
    void look(before + 12);
    $("resultats").querySelector<HTMLElement>(`[data-place="${before}"]`)?.focus();
  }
});
$("changer").addEventListener("click", (event) => {
  event.preventDefault();
  $("choisir").scrollIntoView({ block: "start" });
  search.focus({ preventScroll: true });
});

// ------------------------------------------------------------------ lien
const seen = (station: Station, price: number): SeenPrice => {
  const { updated_at = null, outlier = false } = station.fuels[state.fuel];
  return { price, updated_at, outlier, closure: station.closure };
};
function shareable(m: view.Model, prices: boolean): string | null {
  if (!state.from || !state.to || state.fixed?.by === "hand") return null;
  if (!state.live && !shared) return null;
  const at = state.fixed?.at ?? source.fileTime?.slice(0, 16);
  const from = state.stations.find((s) => s.id === state.from);
  return encode({ from: state.from, to: state.to, fuel: state.fuel, litres: state.litres, perKm: state.perKm,
    km: state.typed[view.pairKey(state)] ?? null, department: from?.postcode.slice(0, 2) ?? shared?.department,
    seen: prices && at && m.priceFrom !== null && m.priceTo !== null ? { from: seen(m.from!, m.priceFrom), to: seen(m.to!, m.priceTo), at } : null });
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
/** Lien ouvert dans la page, ou adresse précédente ou suivante : le trajet suit l'adresse. Une ancre de la page garde le trajet affiché. */
function travel(): void {
  const mark = (history.state as { shown?: number } | null)?.shown;
  if (mark === shown) return;
  if (mark === undefined && !location.hash.includes("f=")) history.replaceState({ shown }, "");
  else void start();
}
addEventListener("popstate", travel);
addEventListener("hashchange", travel);

for (const fieldset of document.querySelectorAll("fieldset")) fieldset.disabled = false;
search.disabled = false;
void start();
