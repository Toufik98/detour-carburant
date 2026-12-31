/** Lien partageable. Tout est après « # » : le navigateur ne l'envoie jamais au serveur. */
import { FUELS, type Fuel, type Station, thousandths } from "./detour.ts";

/** Prix vu par l'auteur du lien, avec de quoi le juger sans l'API : date de déclaration, prix hors norme, fermeture. */
export interface SeenPrice {
  price: number;
  updated_at: string | null;
  outlier: boolean;
  closure: Station["closure"];
}
/** at : heure du fichier, à ne pas confondre avec la date de déclaration de chaque prix. */
export interface Seen { from: SeenPrice; to: SeenPrice; at: string }

export interface Shared {
  from: string;
  to: string;
  fuel: Fuel;
  litres: number;
  perKm: number;
  /** Absent : minimum à vol d'oiseau. */
  km: number | null;
  /** Seulement si l'identifiant de la station de départ ne donne pas son département. */
  department?: string;
  /** Absent : prix actuels. */
  seen: Seen | null;
}

export const LIMITS = { litres: [1, 1000], perKm: [0, 10], km: [0, 5000], price: [0.1, 9.999] } as const;

/** Nombre saisi, en millièmes. Virgule et point admis ; null si illisible ou hors bornes. */
export function readNumber(text: string, [min, max]: readonly [number, number]): number | null {
  const clean = text.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  if (!/^(\d{1,4}(\.\d{0,3})?|\.\d{1,3})$/.test(clean)) return null;
  const value = Number(clean);
  return value >= min && value <= max ? thousandths(value) : null;
}

const utc = (iso: string) => `${new Date(iso).toISOString().slice(0, 19)}Z`;
/** Date qui existe vraiment : « 2026-02-31 » ne revient pas identique. */
const real = (iso: string) => !Number.isNaN(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso.slice(0, -1));

/** « o » : hors norme. « p » : fermée définitivement. « c », puis la date de fin si elle est connue : fermeture annoncée. */
const writeState = ({ outlier, closure }: SeenPrice) =>
  (outlier ? "o" : "") + (closure ? (closure.type === "permanent" ? "p" : `c${closure.until ? utc(closure.until) : ""}`) : "");
function readState(text: string): Pick<SeenPrice, "outlier" | "closure"> | null {
  const found = /^(o?)(?:(p)|(c)(20[\d:TZ-]{18})?)?$/.exec(text);
  if (!found || (found[4] && !real(found[4]))) return null;
  return { outlier: found[1] === "o", closure: found[2] ? { type: "permanent", from: null, until: null }
    : found[3] ? { type: "temporary", from: null, until: found[4] ?? null } : null };
}

export function encode(shared: Shared): string {
  const parts = [
    `f=${shared.from}`, `t=${shared.to}`, `c=${shared.fuel}`, `l=${shared.litres / 1000}`, `k=${(shared.perKm / 1000).toFixed(shared.perKm % 10 ? 3 : 2)}`,
  ];
  if (shared.km !== null) parts.push(`km=${shared.km / 1000}`);
  if (shared.seen) {
    const { from, to, at } = shared.seen;
    const both = (write: (seen: SeenPrice) => string) => `${write(from)}~${write(to)}`;
    parts.push(`p=${from.price}-${to.price}`, `d=${at}`, `u=${both(({ updated_at }) => (updated_at ? utc(updated_at) : ""))}`);
    if (both(writeState) !== "~") parts.push(`s=${both(writeState)}`);
  }
  if (shared.department && shared.department !== departmentOf(shared.from)) parts.push(`dep=${shared.department}`);
  return `#${parts.join("&")}`;
}

/** null si le fragment n'est pas un lien de calcul ; "broken" s'il est incomplet ou altéré. */
export function decode(hash: string): Shared | "broken" | null {
  const values = new URLSearchParams(hash.replace(/^#/, ""));
  if (!values.has("f")) return null;
  const get = (key: string) => values.get(key) ?? "";
  const fuel = FUELS.find((name) => name === get("c"));
  const litres = readNumber(get("l"), LIMITS.litres);
  const perKm = readNumber(get("k"), LIMITS.perKm);
  const km = values.has("km") ? readNumber(get("km"), LIMITS.km) : null;
  const prices = /^(\d{3,4})-(\d{3,4})$/.exec(get("p"));
  // Sans « u », la date de déclaration est inconnue : l'écran le dit.
  const declared = /^(20[\d:TZ-]{18})?~(20[\d:TZ-]{18})?$/.exec(values.has("u") ? get("u") : "~");
  const states = (values.has("s") ? get("s") : "~").split("~").map(readState);
  const [first, second] = states;
  const sound = /^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(get("d")) && real(`${get("d")}Z`)
    && declared?.slice(1).every((date) => !date || real(date)) && states.length === 2 && first && second;
  if (!/^\d{4,9}$/.test(get("f")) || !/^\d{4,9}$/.test(get("t")) || !fuel || litres === null || perKm === null
    || (values.has("km") && km === null) || (values.has("p") && !(prices && sound))) return "broken";
  return { from: get("f"), to: get("t"), fuel, litres, perKm, km,
    department: /^\d\d$/.test(get("dep")) ? get("dep") : departmentOf(get("f")),
    seen: prices && sound ? { from: { price: Number(prices[1]), updated_at: declared![1] ?? null, ...first },
      to: { price: Number(prices[2]), updated_at: declared![2] ?? null, ...second }, at: get("d") } : null };
}

/** Les identifiants à sept chiffres ont perdu le zéro initial de leur département. */
export const departmentOf = (id: string): string => id.padStart(8, "0").slice(0, 2);
