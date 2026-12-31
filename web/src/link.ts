/** Lien partageable. Tout est après « # » : le navigateur ne l'envoie jamais au serveur. */
import { FUELS, type Fuel, thousandths } from "./detour.ts";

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
  /** Prix vus par l'auteur du lien et heure de leur fichier. Absents : prix actuels. */
  seen: { from: number; to: number; at: string } | null;
}

export const LIMITS = { litres: [1, 1000], perKm: [0, 10], km: [0, 5000], price: [0.1, 9.999] } as const;

/** Nombre saisi, en millièmes. Virgule et point admis ; null si illisible ou hors bornes. */
export function readNumber(text: string, [min, max]: readonly [number, number]): number | null {
  const clean = text.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  if (!/^(\d{1,4}(\.\d{0,3})?|\.\d{1,3})$/.test(clean)) return null;
  const value = Number(clean);
  return value >= min && value <= max ? thousandths(value) : null;
}

export function encode(shared: Shared): string {
  const parts = [
    `f=${shared.from}`, `t=${shared.to}`, `c=${shared.fuel}`, `l=${shared.litres / 1000}`, `k=${(shared.perKm / 1000).toFixed(shared.perKm % 10 ? 3 : 2)}`,
  ];
  if (shared.km !== null) parts.push(`km=${shared.km / 1000}`);
  if (shared.seen) parts.push(`p=${shared.seen.from}-${shared.seen.to}`, `d=${shared.seen.at}`);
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
  const dated = /^20\d\d-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d$/.test(get("d"));
  if (!/^\d{4,9}$/.test(get("f")) || !/^\d{4,9}$/.test(get("t")) || !fuel || litres === null || perKm === null
    || (values.has("km") && km === null) || (values.has("p") && !(prices && dated))) return "broken";
  return { from: get("f"), to: get("t"), fuel, litres, perKm, km,
    department: /^\d\d$/.test(get("dep")) ? get("dep") : departmentOf(get("f")),
    seen: prices ? { from: Number(prices[1]), to: Number(prices[2]), at: get("d") } : null };
}

/** Les identifiants à sept chiffres ont perdu le zéro initial de leur département. */
export const departmentOf = (id: string): string => id.padStart(8, "0").slice(0, 2);
