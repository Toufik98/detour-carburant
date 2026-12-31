/** D1 à D6, D12, D16 à D18 : la formule TypeScript sur les cas de la version Python. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { age, cheapest, compute, defaultOrigin, distanceKm, exclusion, type Fuel, rank, recommended, type Station, thousandths, WARN_AGE } from "../src/detour.ts";

interface Cases {
  now: string;
  detour: ({ litres: number; price_from: number; price_to: number; extra_km: number; eur_per_km: number; expected: Record<string, unknown> })[];
  rankings: { name: string; origin: string; fuel: Fuel; litres: number; eur_per_km: number; typed_km: Record<string, number>; recommended: string | null; rows: Record<string, unknown>[] }[];
  exclusions: { station: string; fuel: Fuel; reason: string | null }[];
  warnings: { station: string; fuel: Fuel; warn: boolean }[];
  stations: Station[];
}
const cases = JSON.parse(readFileSync(new URL("../reference/detour_cases.json", import.meta.url), "utf8")) as Cases;
const now = Date.parse(cases.now);
const station = (id: string) => cases.stations.find((s) => s.id === id)!;
const UNITS: Record<string, number> = { gross_saving: 1e6, trip_cost: 1e6, balance: 1e6, price: 1000, km: 1000 };
const DECIMALS: Record<string, number> = { km: 1, threshold_km: 1, price: 3 };
const ranking = (c: Cases["rankings"][number]) => rank(cases.stations, station(c.origin), c.fuel, thousandths(c.litres), thousandths(c.eur_per_km), now,
  Object.fromEntries(Object.entries(c.typed_km).map(([id, km]) => [id, thousandths(km)])));

test("calcul", () => {
  assert.ok(cases.detour.length >= 11);
  for (const c of cases.detour) {
    const result = compute(...([c.litres, c.price_from, c.price_to, c.extra_km, c.eur_per_km].map(thousandths) as [number, number, number, number, number]));
    const euros = Object.fromEntries(Object.entries(result).map(([key, value]) => [key, key in UNITS ? (value as number) / UNITS[key]! : value]));
    assert.deepEqual(euros, c.expected);
  }
});

for (const c of cases.rankings) {
  test(`classement ${c.name}`, () => {
    const found = ranking(c);
    assert.equal(recommended(found)?.id ?? null, c.recommended);
    for (const { rank: position, ...expected } of c.rows) {
      const row = found[position as number - 1] as unknown as Record<string, unknown>;
      for (const [key, value] of Object.entries(expected)) {
        const actual = typeof row[key] === "number" ? Number((row[key] / (UNITS[key] ?? 1)).toFixed(DECIMALS[key] ?? 2)) : row[key];
        assert.equal(actual, value, `${row.id} ${key}`);
      }
    }
  });
}

test("à prix égal, l'étiquette va à la mieux classée", () => {
  const rows = ranking(cases.rankings[0]!);
  assert.deepEqual(rows.filter((r) => r.price === 1859).map((r) => r.id), ["26000014", "26000016"]);
  assert.equal(cheapest(rows)!.id, "26000014");
});

test("exclusions", () => {
  for (const c of cases.exclusions) assert.equal(exclusion(station(c.station), c.fuel, now), c.reason, `${c.station} ${c.fuel}`);
});
test("prix de plus de 7 jours", () => {
  for (const c of cases.warnings) assert.equal(age(station(c.station).fuels[c.fuel], now)! > WARN_AGE, c.warn, c.station);
});
test("D12, distances", () => {
  for (const [a, b, km] of [["26000005", "26000007", 0.369], ["26000005", "26000013", 2.274]] as const)
    assert.ok(Math.abs(distanceKm(station(a), station(b))! - km) <= 0.001);
});

test("départ sans saisie : la station suivante si le prix manque ou a plus de 7 jours", () => {
  const without = (id: string) => cases.stations.map((s) => s.id === id ? { ...s, fuels: { ...s.fuels, Gazole: { status: "unknown" as const } } } : s);
  assert.equal(defaultOrigin(cases.stations, "Gazole", now)!.id, "26000013");
  assert.equal(defaultOrigin(without("26000013"), "Gazole", now)!.id, "26000014");
  assert.equal(defaultOrigin(cases.stations.filter((s) => s.id === "26000005"), "Gazole", now), null);
});
