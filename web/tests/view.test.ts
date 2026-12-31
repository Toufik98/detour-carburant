import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { home } from "../pages.ts";
import type { Station } from "../src/detour.ts";
import { decode, encode, LIMITS, readNumber } from "../src/link.ts";
import { reason } from "../src/text.ts";
import * as view from "../src/view.ts";

const cases = JSON.parse(readFileSync(new URL("../reference/detour_cases.json", import.meta.url), "utf8")) as { now: string; stations: Station[] };
const station = (id: string) => cases.stations.find((s) => s.id === id)!;
const spaces = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");
const text = (html: string) => spaces(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const by = (from: number, to: number, km: number | null, perKm: number): view.Model => view.model({
  lang: "fr", fuel: "Gazole", litres: 40_000, perKm, now: Date.parse(cases.now), live: false, stations: [], from: null, to: null,
  typed: km === null ? {} : { "": km }, fixed: { from, to, by: "hand" }, scale: 0,
});

test("D2, verdicts dans l'ordre des règles", () => {
  for (const [from, to, km, perKm, expected] of [
    [1900, 1850, 12, 200, "Vous perdez 0,40 €"], [1900, 1850, 10, 200, "À l'équilibre"], [1900, 1850, 8, 200, "Vous gagnez 0,40 €"],
    [1900, 1850, 12, 0, "Pas de seuil : vous avez supposé un trajet gratuit"], [1900, 1900, 12, 200, "Pas moins cher : aucun détour ne rapporte"],
    [1900, 1900, 12, 0, "Pas moins cher : aucun détour ne rapporte"], [1850, 1880, 5, 200, "Pas moins cher : aucun détour ne rapporte"],
    [1850, 1880, 5, 0, "Pas moins cher : aucun détour ne rapporte"], [1900, 1850, null, 200, "Rentable sous 10,0 km de détour"],
  ] as const) {
    const m = by(from, to, km === null ? null : km * 1000, perKm);
    assert.equal(spaces(view.sign(m)), expected);
    const all = view.road(m) + view.sums(m) + view.table(m) + view.spoken(m);
    assert.doesNotMatch(all, /infini|NaN|undefined|null/i);
  }
});

test("verdict et vol d'oiseau : chaque phrase est vraie, sur un balayage", () => {
  const seen = new Map<string, number>();
  const start = station("26000013");
  // Du nord au sud, de 0,2 à 19 km aller-retour ; null : position inconnue.
  for (const north of [null, 0.001, 0.0133, 0.02652, 0.0267, 0.041, 0.085]) for (const perKm of [50, 200, 300, 1000, 10_000]) for (const checking of [true, false])
    for (let km = -1; km <= 21_000; km += km < 0 ? 1 : 37) {
      const end = { ...station("26000014"), lat: north === null ? null : start.lat! + north, lon: north === null ? null : start.lon };
      const m = view.model({ lang: "fr", fuel: "Gazole", litres: 40_000, perKm, now: Date.parse(cases.now), live: !checking, checking, stations: [start, end], from: start.id, to: end.id,
        typed: km < 0 ? {} : { [`${start.id}>${end.id}`]: km }, fixed: null, scale: 0 });
      const euros = (at: number) => 1.56 - (at * perKm) / 1e6;
      const straight = north === null ? null : 2 * 6371.0088 * 1000 * (north * Math.PI) / 180;
      const [sentence, where] = [spaces(view.sign(m)), `${north} ${perKm} ${km} ${checking}`];
      const kind = sentence.replace(/[\d,]+ (€|km)/, "x");
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
      const special = straight !== null && euros(straight) > 0;
      switch (kind) {
        case "Vous gagnez x": assert.ok(special && km >= straight! - 50 && euros(km) > 0, where); break;
        case "À l'équilibre": assert.ok(straight !== null && km >= straight - 50 && Math.abs(euros(km)) < 0.0051, where); break;
        case "Vous perdez x": assert.ok(km >= 0 && euros(km) < 0, where); break;
        case "Rentable sous x de détour": assert.ok(special && km < straight!, where); break;
        case "Rentable seulement si la station est sur votre trajet": assert.ok(straight !== null && !special && km >= 0 && km < straight && euros(km) > 0, where); break;
        case "Un aller-retour exprès ne peut pas rapporter": assert.ok(straight !== null && !special && (km < 0 || Math.abs(euros(km)) < 0.0051), where); break;
        case "On vérifie la distance : seuil à x": assert.ok(straight === null && checking, where); break;
        case "Distance non vérifiée : seuil à x de détour": assert.ok(straight === null && !checking && km >= 0, where); break;
        case "Distance inconnue : seuil à x de détour": assert.ok(straight === null && !checking && km < 0, where); break;
        default: assert.fail(`${where} : ${sentence}`);
      }
      const sure = /^Vous gagnez/.test(sentence) || (km < 0 && special);
      if (/total gain/.test(view.sums(m))) assert.ok(sure, where);
    }
  assert.equal(seen.size, 9);
});

test("un solde qui s'affiche 0,00 € est un équilibre", () => {
  assert.equal(view.sign(by(1900, 1850, 10_020, 200)), "À l'équilibre");
  assert.match(text(view.sums(by(1900, 1850, 10_020, 200))), /Solde 0,00 €/);
});

test("saisie : virgule, point, bornes", () => {
  for (const [typed, expected] of [["12", 12_000], ["12,5", 12_500], ["12.5", 12_500], [" 0,125 ", 125], ["", null], ["-1", null], ["1e3", null], ["5001", null], ["1,2,3", null], ["abc", null], ["1.2345", null]] as const)
    assert.equal(readNumber(typed, LIMITS.km), expected, typed);
  assert.equal(readNumber("0", LIMITS.litres), null);
});

test("D14, lien", () => {
  const hash = "#f=26000013&t=26000014&c=Gazole&l=40&k=0.20&km=12&p=1898-1859&d=2026-12-31T11:40&u=2026-12-31T08:59:36Z~2026-12-30T23:01:00Z";
  const shared = decode(hash);
  assert.ok(shared && shared !== "broken");
  assert.equal(encode(shared), hash);
  assert.equal(encode({ ...shared, km: null }), hash.replace("&km=12", ""));
  // Date inconnue, prix hors norme, fermetures : le lien les garde sans l'API.
  const states = { ...shared, seen: { ...shared.seen!, from: { price: 2900, updated_at: null, outlier: true, closure: null },
    to: { price: 1968, updated_at: "2026-12-18T09:08:55Z", outlier: false, closure: { type: "temporary" as const, from: null, until: "2026-12-31T23:00:00Z" } } } };
  assert.deepEqual(decode(encode(states)), states);
  assert.match(encode(states), /&u=~2026-12-18T09:08:55Z&s=o~c2026-12-31T23:00:00Z$/);
  assert.deepEqual((decode(hash.replace(/&u=.*/, "")) as typeof shared).seen!.from, { price: 1898, updated_at: null, outlier: false, closure: null });
  assert.equal(decode("#contenu"), null);
  for (const bad of ["#f=26000013", hash.replace("l=40", "l=-4"), hash.replace("1898", "x"), hash.replace("Gazole", "Eau"), hash.replace("km=12", "km=NaN"), hash.replace("f=26000013", "f=<b>"),
    hash.replace("12-31T11:40", "19-39T29:59"), hash.replace("12-31T11:40", "02-31T11:40"), hash.replace("12-30T23:01:00Z", "13-30T23:01:00Z"), `${hash}&s=z~`])
    assert.equal(decode(bad), "broken", bad);
});

test("D7 et D9, raisons en français et en anglais", () => {
  assert.equal(reason("closed", station("11100017"), "Gazole", "fr"), "Fermeture annoncée jusqu'au 1er janvier 2027");
  assert.equal(reason("closed", station("18350003"), "Gazole", "en"), "Closure announced until 4 January 2027");
  assert.equal(reason("shortage", station("10270009"), "SP95", "fr"), "Rupture signalée le 31 décembre");
  assert.equal(reason("too_old", { ...station("26000013"), fuels: { ...station("26000013").fuels, Gazole: { status: "priced", price: 1.9, updated_at: null } } }, "Gazole", "fr"), "Date du prix inconnue, non classé");
  assert.equal(reason("not_sold", station("10270009"), "GPLc", "fr"), "Carburant non vendu ici");
});

test("un texte de la source n'est jamais du HTML", () => {
  const evil = { ...station("26000014"), address: '<img src=x onerror="alert(1)">', city: "<b>" };
  const m = view.model({ lang: "fr", fuel: "Gazole", litres: 40_000, perKm: 200, now: Date.parse(cases.now), live: true, stations: [station("26000013"), evil], from: "26000013", to: "26000014", typed: {}, fixed: null, scale: 0 });
  assert.doesNotMatch(view.totems(m) + view.listHead(m) + view.ways(m).join("") + view.listTail(m, [evil]) + view.origins(m.state, [evil]), /<img|<b>\s*<\/b>|city"><b>/);
  assert.doesNotMatch(home("fr", [station("26000013"), { ...evil, address: "</script><script>" }], cases.now), /<\/script><script>/);
});

test("la première réponse est dans le HTML", () => {
  const stations = [station("26000013"), station("26000014")];
  const fr = text(home("fr", stations, cases.now));
  for (const part of ["Exemple aux prix du 31 décembre 2026 à 11:40, heure de Paris", "Rentable sous 7,8 km de détour", "Économie 1,56 €", "Au mieux 0,38 €", "à 09:59"]) assert.ok(fr.includes(part), part);
  const en = text(home("en", stations, cases.now));
  for (const part of ["Example with prices from 31 December 2026 at 11:40, Paris time", "Worth it under 7.8 km of detour", "At best €0.38"]) assert.ok(en.includes(part), part);
});
