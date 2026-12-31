/** Calcul du détour et classement, en entiers. Même formule que api/app/detour.py, vérifiée sur les mêmes cas.
 *
 * Litres, prix, kilomètres et coût au kilomètre sont en millièmes. Un montant est donc un nombre entier
 * de millionièmes d'euro : aucun arrondi avant l'affichage. */

export const FUELS = ["Gazole", "E10", "SP95", "SP98", "E85", "GPLc"] as const;
export type Fuel = (typeof FUELS)[number];

export interface FuelState {
  status: "priced" | "shortage" | "not_sold" | "unknown";
  price?: number;
  updated_at?: string | null;
  outlier?: boolean;
  since?: string;
}

export interface Station {
  id: string;
  postcode: string;
  city: string;
  address: string;
  lat: number | null;
  lon: number | null;
  motorway: boolean;
  closure: { type: "temporary" | "permanent"; from: string | null; until: string | null } | null;
  fuels: Record<Fuel, FuelState>;
}

export interface Result {
  gross_saving: number;
  trip_cost: number;
  balance: number;
  /** null : coût au kilomètre nul, donc pas de seuil. */
  threshold_km: number | null;
  threshold_case: "km" | "no_detour_pays" | "no_threshold";
}

export interface Row extends Result {
  id: string;
  price: number;
  km: number;
  typed: boolean;
}

export type Exclusion = "closed" | "shortage" | "not_sold" | "unknown" | "outlier" | "too_old" | "motorway" | "no_position";

export const EARTH_KM = 6371.0088;
export const RADIUS_KM = 10;
const DAY = 86_400_000;
export const WARN_AGE = 7 * DAY;
export const MAX_AGE = 30 * DAY;

export const thousandths = (value: number): number => Math.floor(value * 1000 + 0.5);

export function compute(litres: number, priceFrom: number, priceTo: number, km: number, perKm: number): Result {
  const saving = litres * (priceFrom - priceTo);
  const cost = km * perKm;
  return {
    gross_saving: saving,
    trip_cost: cost,
    balance: saving - cost,
    threshold_km: perKm ? Math.max(saving, 0) / (perKm * 1000) : null,
    // Une station pas moins chère le reste, même si le trajet est supposé gratuit.
    threshold_case: saving <= 0 ? "no_detour_pays" : perKm ? "km" : "no_threshold",
  };
}

/** Distance à vol d'oiseau, jamais une distance routière. null si une position manque. */
export function distanceKm(a: Station, b: Station): number | null {
  if (a.lat === null || a.lon === null || b.lat === null || b.lon === null) return null;
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(h));
}

/** Âge du prix en millisecondes, null si sa date est inconnue. */
export const age = (state: FuelState, now: number): number | null =>
  state.updated_at ? now - Date.parse(state.updated_at) : null;

/** Raison pour laquelle le prix d'une station ne permet aucun calcul, au départ comme à l'arrivée. */
export function invalid(station: Station, fuel: Fuel, now: number): "closed" | "shortage" | "not_sold" | "unknown" | "too_old" | null {
  const state = station.fuels[fuel];
  if (station.closure && (station.closure.until === null || Date.parse(station.closure.until) > now)) return "closed";
  if (state.status !== "priced") return state.status;
  const old = age(state, now);
  return old === null || old > MAX_AGE ? "too_old" : null;
}

/** Raison pour laquelle une station n'est pas proposée comme destination. */
export function exclusion(station: Station, fuel: Fuel, now: number): Exclusion | null {
  const why = invalid(station, fuel, now);
  if (why && why !== "too_old") return why;
  if (station.fuels[fuel].outlier) return "outlier";
  if (why) return why;
  if (station.motorway) return "motorway";
  return station.lat === null ? "no_position" : null;
}

/** Stations moins chères à 10 km au plus, par solde décroissant puis par kilomètres croissants.
 * typed : kilomètres saisis par station, en millièmes ; sinon, l'aller-retour à vol d'oiseau. */
export function rank(stations: Station[], origin: Station, fuel: Fuel, litres: number, perKm: number, now: number,
                     typed: Record<string, number> = {}): Row[] {
  const from = origin.fuels[fuel];
  if (from.status !== "priced") return [];
  const priceFrom = thousandths(from.price!);
  const rows: Row[] = [];
  for (const station of stations) {
    if (station.id === origin.id || exclusion(station, fuel, now)) continue;
    const price = thousandths(station.fuels[fuel].price!);
    const straight = distanceKm(origin, station);
    if (price >= priceFrom || straight === null || straight > RADIUS_KM) continue;
    const km = typed[station.id] ?? thousandths(2 * straight);
    rows.push({ id: station.id, price, km, typed: station.id in typed, ...compute(litres, priceFrom, price, km, perKm) });
  }
  return rows.sort((a, b) => b.balance - a.balance || a.km - b.km || Number(a.id) - Number(b.id));
}

/** Aucune station si le meilleur solde est nul ou négatif. */
export const recommended = (rows: Row[]): Row | null => (rows[0] && rows[0].balance > 0 ? rows[0] : null);

/** À prix égal, l'étiquette « La moins chère » va à la mieux classée. */
export const cheapest = (rows: Row[]): Row | null =>
  rows.reduce<Row | null>((best, row) => (!best || row.price < best.price ? row : best), null);

export interface Near { id: string; price: number; km: number }
/** Autour d'un départ sans prix valable : rien à calculer, seulement les prix des autres, puis leur distance à vol d'oiseau. */
export function around(stations: Station[], origin: Station, fuel: Fuel, now: number): Near[] {
  return stations.flatMap((s): Near[] => {
    const km = distanceKm(origin, s);
    return s.id === origin.id || exclusion(s, fuel, now) || km === null || km > RADIUS_KM ? []
      : [{ id: s.id, price: thousandths(s.fuels[fuel].price!), km: thousandths(km) }];
  }).sort((a, b) => a.price - b.price || a.km - b.km || Number(a.id) - Number(b.id));
}

/** Départ proposé dans une commune : jamais un prix sans valeur. La station déjà choisie si elle convient, une autre de la commune,
 * sinon la plus proche à 10 km. null s'il n'y en a aucune. */
export function proposed(stations: Station[], town: Station[], fuel: Fuel, now: number, kept: string | null = null): Station | null {
  const valid = town.filter((s) => !invalid(s, fuel, now));
  const inside = valid.find((s) => s.id === kept) ?? valid.find((s) => !exclusion(s, fuel, now)) ?? valid[0];
  if (inside) return inside;
  let [nearest, least]: [Station | null, number] = [null, RADIUS_KM];
  for (const s of stations) {
    if (exclusion(s, fuel, now)) continue;
    for (const from of town) {
      const km = distanceKm(from, s);
      if (km !== null && (km < least || (km === least && !nearest))) [nearest, least] = [s, km];
    }
  }
  return nearest;
}

/** Départ proposé sans saisie : 26000013, sinon la station suivante du même code postal au prix récent. */
export function defaultOrigin(stations: Station[], fuel: Fuel, now: number, first = "26000013", postcode = "26000"): Station | null {
  const usable = stations
    .filter((s) => s.postcode === postcode && s.lat !== null && !s.motorway && !exclusion(s, fuel, now) && age(s.fuels[fuel], now)! <= WARN_AGE)
    .sort((a, b) => Number(a.id) - Number(b.id));
  return usable.find((s) => Number(s.id) >= Number(first)) ?? usable[0] ?? null;
}
