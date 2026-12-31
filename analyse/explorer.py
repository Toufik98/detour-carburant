# /// script
# requires-python = ">=3.12"
# dependencies = ["duckdb==2.0.1"]
# ///
"""Exploration reproductible des données de « Le détour vaut-il le plein ? ».

    uv run analyse/explorer.py                télécharge les versions nouvelles (ETag), puis analyse
    uv run analyse/explorer.py --hors-ligne   rejoue l'analyse sur les fichiers cités dans resultats.json
    uv run analyse/explorer.py --reference    régénère aussi analyse/reference/

Écrit analyse/resultats.json. Aucun résultat n'est saisi à la main.
"""
import argparse, csv, datetime as dt, email.utils, gzip, hashlib, io, json, pathlib, tempfile, urllib.error, urllib.request, zipfile
import xml.etree.ElementTree as ET
from zoneinfo import ZoneInfo

import duckdb

RACINE = pathlib.Path(__file__).resolve().parent.parent
BRUT, REF = RACINE / "data/raw", RACINE / "analyse/reference"
TMP = RACINE / "data/tmp"
MANIFESTE, RESULTATS = BRUT / "manifeste.json", RACINE / "analyse/resultats.json"
AGENT = {"User-Agent": "exploration-donnees-ouvertes/1.0"}
ODS = "https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets"
FLUX = "https://donnees.roulez-eco.fr/opendata"
MAXI = 30_000_000
LO2 = {"licence": "Licence Ouverte v2.0 (Etalab)",
       "licence_url": "https://www.etalab.gouv.fr/wp-content/uploads/2017/04/ETALAB-Licence-Ouverte-v2.0.pdf"}
FICHE_I = {"fiche_data_gouv": "https://www.data.gouv.fr/datasets/prix-des-carburants-en-france-flux-instantane-v2-amelioree"}
FICHE_Q = {"fiche_data_gouv": "https://www.data.gouv.fr/datasets/prix-des-carburants-en-france-flux-quotidien-1"}
SOURCES = {
    "xml_instantane": {"url": f"{FLUX}/instantane_ruptures", "ext": "zip", **LO2, **FICHE_I, "role": "source amont citée par la fiche"},
    "xml_quotidien": {"url": f"{FLUX}/jour", "ext": "zip", **LO2, **FICHE_Q, "role": "source amont citée par la fiche"},
    "portail_instantane": {"jeu": "prix-des-carburants-en-france-flux-instantane-v2", "ext": "parquet", **FICHE_I,
                           "ressource_data_gouv": "edd67f5b-46d0-4663-9de9-e5db1c880160"},
    "portail_quotidien": {"jeu": "prix-carburants-quotidien", "ext": "parquet", **FICHE_Q,
                          "ressource_data_gouv": "336c34b5-a527-4c35-b84d-18462daa7c51"},
}
DEPARTEMENT_REFERENCE = "26"
CAS_PARTICULIERS = {"99999001", "95470008", "1430003", "2600007", "30360002", "6670007", "10270009"}


# ---------------------------------------------------------------- acquisition
def ouvrir(url, **entetes):
    return urllib.request.urlopen(urllib.request.Request(url, headers=AGENT | entetes), timeout=180)


def sha(b):
    return hashlib.sha256(b).hexdigest()


def acquerir(nom, versions):
    s = SOURCES[nom]
    dernier = versions[-1] if versions else {}
    fiche = {k: v for k, v in s.items() if k not in ("ext",)}
    if "jeu" in s:
        with ouvrir(f"{ODS}/{s['jeu']}") as r:
            b = r.read(MAXI)
        m = json.loads(gzip.decompress(b) if b[:2] == b"\x1f\x8b" else b)["metas"]["default"]
        if dernier.get("traite_le") == m["data_processed"]:
            return versions, "inchangé"
        url = f"{ODS}/{s['jeu']}/exports/parquet"
        fiche |= {"url": url, "licence": m["license"], "licence_url": m["license_url"], "traite_le": m["data_processed"], "lignes_annoncees": m["records_count"]}
        rep = ouvrir(url)
    else:
        try:
            rep = ouvrir(s["url"], **({"If-None-Match": dernier["etag"]} if dernier else {}))
        except urllib.error.HTTPError as e:
            if e.code == 304:
                return versions, "inchangé (304)"
            raise
    with rep:
        contenu, h = rep.read(MAXI + 1), rep.headers
    if len(contenu) > MAXI:
        raise SystemExit(f"{nom} : dépasse la borne de {MAXI} octets")
    if s["ext"] == "parquet" and contenu[-4:] != b"PAR1":
        raise SystemExit(f"{nom} : fichier Parquet tronqué")
    e = sha(contenu)
    chemin = BRUT / nom / f"{e[:12]}.{s['ext']}"
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_bytes(contenu)
    v = {**fiche, "producteur": "DGCCRF, ministères économiques et financiers", "fichier": str(chemin.relative_to(BRUT)), "octets": len(contenu),
         "sha256": e, "etag": h.get("ETag"), "publie_le": h.get("Last-Modified"), "extrait_le": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"),
         "quota": h.get("X-RateLimit-Limit"), "quota_remise_a_zero": h.get("X-RateLimit-Reset")}
    return [x for x in versions if x["sha256"] != e] + [v], "téléchargé"


# ---------------------------------------------------------------- lecture
def lire_xml(octets):
    if octets[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(octets)) as z:
            i, = z.infolist()
            if i.file_size > 200_000_000:
                raise SystemExit("archive décompressée anormalement grande")
            octets = z.read(i)
    return ET.fromstring(octets)


def charger(c, prefixe, racine, dossier):
    """Une table par nature de noeud : <prefixe>_stations, _prix, _ruptures, _fermetures. Les textes restent bruts."""
    T = {"stations": [["id", "lat", "lon", "cp", "pop", "adresse", "ville", "automate"]],
         "prix": [["id", "carburant_id", "carburant", "maj", "valeur"]],
         "ruptures": [["id", "carburant_id", "carburant", "debut", "fin", "type"]],
         "fermetures": [["id", "type", "debut", "fin"]]}
    for p in racine:
        i, h = p.get("id"), p.find("horaires")
        T["stations"].append([i, p.get("latitude"), p.get("longitude"), p.get("cp"), p.get("pop"), p.findtext("adresse"), p.findtext("ville"),
                              "absent" if h is None else "oui" if h.get("automate-24-24") == "1" else "non"])
        T["prix"] += [[i, *(x.get(k) for k in ("id", "nom", "maj", "valeur"))] for x in p.findall("prix")]
        T["ruptures"] += [[i, *(x.get(k) for k in ("id", "nom", "debut", "fin", "type"))] for x in p.findall("rupture")]
        T["fermetures"] += [[i, *(x.get(k) for k in ("type", "debut", "fin"))] for x in p.findall("fermeture")]
    ts = lambda x: f"try_cast(replace({x}, 'T', ' ') as timestamp) as {x}"
    typage = {"stations": "* replace (try_cast(lat as double)/1e5 as lat, try_cast(lon as double)/1e5 as lon)",
              "prix": f"id, carburant_id, carburant, {ts('maj')}, try_cast(valeur as double) as valeur",
              "ruptures": f"id, carburant_id, carburant, debut as debut_brut, {ts('debut')}, {ts('fin')}, coalesce(nullif(type,''),'non précisé') as type",
              "fermetures": f"id, type, {ts('debut')}, {ts('fin')}"}
    for t, L in T.items():
        f = pathlib.Path(dossier) / f"{prefixe}_{t}.csv"
        with open(f, "w", newline="", encoding="utf-8") as h:
            csv.writer(h).writerows(L)
        c.execute(f"create or replace table {prefixe}_{t} as select {typage[t]} from read_csv('{f}', header=true, all_varchar=true, delim=',', quote='\"', escape='\"')")


# ---------------------------------------------------------------- requêtes publiées avec leurs résultats
DISTANCE = """2*6371.0088*asin(sqrt(pow(sin(radians(b.lat-a.lat)/2),2)
         + cos(radians(a.lat))*cos(radians(b.lat))*pow(sin(radians(b.lon-a.lon)/2),2)))"""
ACTIVE = "(debut is null or debut <= {ref}) and (fin is null or fin > {ref})"
CONSTAT_1 = """
with recents as (
  select p.id, p.carburant, p.valeur, s.lat, s.lon
  from i_prix p join i_stations s using (id)
  where s.pop = 'R' and p.carburant in ('Gazole', 'E10') and p.maj >= {ref} - interval 7 day
), voisins as (
  select a.id, a.carburant, a.valeur as prix, b.valeur as prix_voisin, {distance} as km
  from recents a join recents b on a.carburant = b.carburant and a.id <> b.id
   and abs(a.lat - b.lat) <= 0.0905 and abs(a.lon - b.lon) <= 0.15
), moins_cher as (  -- la voisine la moins chère à 10 km ou moins ; à prix égal, la plus proche
  select id, carburant, any_value(prix) as prix, min(prix_voisin) as prix_voisin, arg_min(km, (prix_voisin, km)) as km
  from voisins where km <= 10 group by id, carburant
)
select carburant, {litres} as litres, {cout} as euros_par_km, count(*) as stations_avec_voisine,
       count(*) filter (where prix > prix_voisin) as avec_voisine_moins_chere,
       count(*) filter (where prix > prix_voisin and {litres}*(prix - prix_voisin) < 2*km*{cout}) as detour_perdant_meme_en_ligne_droite,
       round(100.0 * detour_perdant_meme_en_ligne_droite / avec_voisine_moins_chere, 1) as pct_perdant,
       round(median({litres}*(prix - prix_voisin)) filter (where prix > prix_voisin), 2) as gain_brut_median_eur
from moins_cher group by carburant order by carburant"""
CONSTAT_2 = """
select carburant, count(*) filter (where pop = 'A') as stations_autoroute, count(*) filter (where pop = 'R') as stations_route,
       round(median(valeur) filter (where pop = 'A'), 3) as mediane_autoroute, round(median(valeur) filter (where pop = 'R'), 3) as mediane_route,
       round(mediane_autoroute - mediane_route, 3) as ecart_eur_litre, round(40 * ecart_eur_litre, 2) as ecart_40_litres_eur,
       round(40 * ecart_eur_litre / 0.20, 1) as seuil_km_a_020
from i_prix join i_stations using (id) group by carburant having stations_autoroute >= 30 order by carburant"""
NUANCE_1 = """
with recents as (
  select p.id, p.valeur, s.pop, s.lat, s.lon from i_prix p join i_stations s using (id)
  where p.carburant = 'Gazole' and s.pop = 'R' and p.maj >= {ref} - interval 7 day
), voisins as (
  select a.id, a.valeur as prix, b.valeur as prix_voisin, {distance} as km
  from recents a join recents b on a.id <> b.id and abs(a.lat - b.lat) <= 0.0905 and abs(a.lon - b.lon) <= 0.15
), par_station as (
  select id, bool_or(prix > prix_voisin) as moins_chere, arg_min(40*(prix - prix_voisin) - 2*km*0.20, (prix_voisin, km)) as solde_de_la_moins_chere,
         max(40*(prix - prix_voisin) - 2*km*0.20) filter (where prix > prix_voisin) as meilleur_solde
  from voisins where km <= 10 group by id
)
select count(*) as avec_voisine, count(*) filter (where moins_chere) as avec_voisine_moins_chere,
       count(*) filter (where moins_chere and solde_de_la_moins_chere < 0) as la_moins_chere_fait_perdre,
       count(*) filter (where moins_chere and solde_de_la_moins_chere < 0 and meilleur_solde > 0) as dont_une_autre_reste_rentable,
       count(*) filter (where moins_chere and meilleur_solde <= 0) as aucune_rentable
from par_station"""
NUANCE_2 = """
with recents as (
  select p.id, p.valeur, s.pop, s.lat, s.lon from i_prix p join i_stations s using (id) where p.carburant = 'Gazole' and p.maj >= {ref} - interval 7 day
), voisins as (
  select a.id, a.valeur as prix, b.valeur as prix_voisin, {distance} as km
  from recents a join recents b on a.pop = 'A' and b.pop = 'R' and abs(a.lat - b.lat) <= 0.0905 and abs(a.lon - b.lon) <= 0.15
), ecarts as (select id, any_value(prix) - median(prix_voisin) as ecart from voisins where km <= 10 group by id)
select count(*) as stations_autoroute, round(40*median(ecart), 2) as ecart_median_40_litres_eur, round(40*median(ecart)/0.20, 1) as seuil_km_a_020 from ecarts"""
CONSTAT_3 = """
select carburant, count(*) as prix, round(median(epoch({ref} - maj)) / 3600, 1) as age_median_h,
       round(100.0 * avg((maj < {ref} - interval 1 day)::int), 1) as pct_plus_1_jour,
       round(100.0 * avg((maj < {ref} - interval 7 day)::int), 1) as pct_plus_7_jours,
       round(100.0 * avg((maj < {ref} - interval 30 day)::int), 1) as pct_plus_30_jours
from i_prix group by carburant order by prix desc"""


def outils(c):
    def lignes(sql):
        r = c.execute(sql)
        cols = [d[0] for d in r.description]
        return [dict(zip(cols, x)) for x in r.fetchall()]
    return lignes, lambda sql: lignes(sql)[0]


def analyser(c, ref, publie_utc):
    lignes, un = outils(c)
    R = {"instant_reference_paris": ref[11:-1]}
    R["horodatage"] = un(f"""select max(maj)::varchar as dernier_prix_affiche, '{publie_utc}' as fichier_publie_utc,
        round((epoch(max(maj)) - epoch(timestamp '{publie_utc}'))/3600, 2) as avance_apparente_h from i_prix""")
    for p, nom in (("i", "instantane"), ("q", "quotidien")):
        R[nom] = {
            "grain": "noeud pdv (station) ; prix : station x carburant ; rupture : station x carburant x début",
            "stations": un(f"""select count(*) as lignes, count(distinct id) as cles, count(*) filter (where coalesce(lat,0)=0 or coalesce(lon,0)=0) as sans_coordonnees,
                min(nullif(lat,0)) as lat_min, max(lat) as lat_max, min(lon) as lon_min, max(lon) as lon_max, count(*) filter (where pop='A') as autoroute,
                count(*) filter (where pop='R') as route, count(*) filter (where automate='absent') as sans_noeud_horaires, count(*) filter (where automate='oui') as automate_24_24,
                count(*) filter (where cp='99999' or id like '99999%') as stations_de_test from {p}_stations"""),
            "stations_sans_aucun_prix": un(f"select count(*) as n from {p}_stations s where not exists (from {p}_prix x where x.id=s.id)")["n"],
            "prix": lignes(f"""select carburant_id, carburant, count(*) as prix, count(*)-count(valeur) as valeur_vide, count(*)-count(maj) as maj_vide, min(valeur) as min,
                round(quantile_cont(valeur,0.01),3) as p01, round(median(valeur),3) as mediane, round(quantile_cont(valeur,0.99),3) as p99, max(valeur) as max,
                min(maj)::varchar as plus_ancien, max(maj)::varchar as plus_recent from {p}_prix group by all order by carburant_id"""),
            "doublons_station_carburant": lignes(f"select id, carburant, count(*) as n, count(distinct (valeur,maj)) as valeurs_distinctes from {p}_prix group by all having n>1 order by all"),
            "prix_eloignes_de_la_mediane": lignes(f"""with m as (select carburant, median(valeur) as med from {p}_prix group by carburant)
                select carburant, id, valeur, med as mediane, maj::varchar as maj from {p}_prix join m using (carburant)
                where valeur < 0.67*med or valeur > 1.5*med order by carburant, valeur, id"""),
            "prix_de_plus_d_un_an": un(f"select count(*) as n from {p}_prix where maj < {ref} - interval 365 day")["n"],
            "ruptures": lignes(f"""select r.type, count(*) as noeuds, count(distinct r.id) as stations, count(r.fin) as avec_fin, min(debut_brut) as plus_ancienne, max(debut_brut) as plus_recente,
                count(*) filter (where r.fin is null and r.debut < {ref} - interval 30 day) as ouvertes_plus_30_jours,
                count(*) filter (where exists (from {p}_prix x where x.id=r.id and x.carburant_id=r.carburant_id)) as avec_prix_simultane,
                count(*) filter (where r.fin is null and exists (from {p}_prix x where x.id=r.id and x.carburant_id=r.carburant_id)) as ouvertes_avec_prix
                from {p}_ruptures r group by r.type order by r.type"""),
            "fermetures": lignes(f"""select type, count(*) as noeuds, count(distinct id) as stations, count(fin) as avec_fin, count(distinct id) filter (where {ACTIVE.format(ref=ref)}) as stations_encore_fermees, count(*) filter (where debut > {ref}) as debut_a_venir,
                min(debut)::varchar as plus_ancienne from {p}_fermetures group by type order by type"""),
        }
    R["fermees_mais_dans_instantane"] = lignes(f"""select f.id, f.type, f.debut::varchar as debut, f.fin::varchar as fin, (select count(*) from i_prix p where p.id=f.id) as prix_instantane
        from q_fermetures f where {ACTIVE.format(ref=ref)} and exists (from i_stations s where s.id=f.id) order by f.id""")
    R["ruptures_temporaires_par_carburant"] = lignes(f"""select carburant, count(*) as ruptures, count(*) filter (where debut < {ref} - interval 30 day) as plus_30_jours,
        round(100.0*count(*)/(count(*)+(select count(*) from i_prix p where p.carburant=r.carburant)),1) as pct_des_points_proposant
        from i_ruptures r where type='temporaire' group by carburant order by ruptures desc""")
    R["jointure_stations"] = un("""select count(*) filter (where i.id is not null and q.id is not null) as communes, count(*) filter (where q.id is null) as instantane_seul,
        count(*) filter (where i.id is null) as quotidien_seul, count(*) filter (where i.id is null and exists (from q_fermetures f where f.id=q.id)) as quotidien_seul_avec_fermeture
        from i_stations i full join q_stations q on i.id=q.id""")
    R["accord_flux"] = lignes("""with q as (select distinct * from q_prix)
        select coalesce(i.carburant,q.carburant) as carburant, count(*) filter (where i.id is not null and q.id is not null) as communs,
          count(*) filter (where q.id is null) as instantane_seul, count(*) filter (where i.id is null) as quotidien_seul,
          count(*) filter (where i.maj=q.maj) as meme_horodatage, count(*) filter (where i.maj=q.maj and i.valeur=q.valeur) as meme_horodatage_meme_prix,
          count(*) filter (where i.maj>q.maj) as mis_a_jour_depuis, count(*) filter (where i.maj>q.maj and i.valeur=q.valeur) as redeclare_sans_changement,
          count(*) filter (where i.maj<q.maj) as instantane_plus_ancien,
          round(median(abs(i.valeur-q.valeur)) filter (where i.valeur<>q.valeur),3) as ecart_median_si_change
        from i_prix i full join q using (id, carburant_id) group by 1 order by communs desc""")
    pi, pq = f"read_parquet('{R_FICHIERS['portail_instantane']}')", f"read_parquet('{R_FICHIERS['portail_quotidien']}')"
    R["portail"] = {
        "schema_instantane": lignes(f"select column_name as colonne, column_type as type from (describe select * from {pi})"),
        "schema_quotidien": lignes(f"select column_name as colonne, column_type as type from (describe select * from {pq})"),
        "instantane": un(f"""select count(*) as lignes, count(distinct id) as stations, max(gazole_maj)::varchar as dernier_gazole_maj_etiquete_utc,
            (select count(*) from {pi} v join i_prix p on p.id=v.id::varchar and p.carburant='Gazole' and p.valeur=v.gazole_prix and p.maj=v.gazole_maj::timestamp) as gazole_meme_heure_murale_que_xml from {pi}"""),
        "quotidien": un(f"""select count(*) as lignes, count(distinct id) as stations, (select count(*) from q_prix)+(select count(*) from q_ruptures)+(select count(*) from q_fermetures) as noeuds_xml,
            count(*) filter (where prix_id is not null) as lignes_avec_prix, count(distinct (id,prix_id)) filter (where prix_id is not null) as prix_distincts,
            max(prix_maj)::varchar as dernier_maj_etiquete_utc from {pq}"""),
        "quotidien_heure_murale_identique": un(f"""with v as (select distinct id, prix_id, prix_maj::timestamp as maj, prix_valeur as valeur from {pq} where prix_id is not null)
            select count(*) as prix, count(*) filter (where x.maj=v.maj and x.valeur=v.valeur) as identiques from v join (select distinct * from q_prix) x on x.id=v.id and x.carburant_id=v.prix_id"""),
        "departement_incoherent": un(f"""select count(*) as stations, count(*) filter (where left(cp,2) <> replace(replace(code_departement,'2A','20'),'2B','20')) as cp_different
            from {pi} where code_departement is not null"""),
    }
    R["nuances"] = {n: {"requete": q.strip(), **un(q)} for n, q in (("autres_voisines_gazole", NUANCE_1.format(ref=ref, distance=DISTANCE)), ("autoroute_face_aux_stations_proches", NUANCE_2.format(ref=ref, distance=DISTANCE)))}
    scen = [(40, 0.20), (40, 0.10), (60, 0.20)]
    q1 = lambda l, k: CONSTAT_1.format(ref=ref, distance=DISTANCE, litres=l, cout=f"{k:.2f}")
    R["constats"] = [
        {"titre": "La station la moins chère à 10 km fait souvent perdre de l'argent",
         "denominateur": "stations hors autoroute, prix de 7 jours au plus, ayant au moins une voisine moins chère à 10 km ou moins",
         "requete": q1(*scen[0]).strip(), "resultat": [x for s in scen for x in lignes(q1(*s))]},
        {"titre": "L'autoroute coûte plus cher : l'écart finance un long détour",
         "denominateur": "tous les prix du flux instantané, par carburant et type de voie", "requete": CONSTAT_2.strip(), "resultat": lignes(CONSTAT_2)},
        {"titre": "Beaucoup de prix affichés n'ont pas été redéclarés depuis plusieurs jours",
         "denominateur": "tous les prix du flux instantané, par carburant", "requete": CONSTAT_3.format(ref=ref).strip(), "resultat": lignes(CONSTAT_3.format(ref=ref))},
    ]
    return R


# ---------------------------------------------------------------- calcul métier et échantillon de référence
def detour(litres, ecart, km, cout):
    brut, trajet = litres * ecart, km * cout
    return {"litres": litres, "ecart_eur_litre": ecart, "km_supplementaires": km, "euros_par_km": cout, "economie_brute": round(brut, 2),
            "cout_detour": round(trajet, 2), "solde": round(brut - trajet, 2) or abs(round(brut - trajet, 2)), "seuil_km": round(max(brut, 0) / cout, 2) if cout else None,
            "verdict": "équilibre" if abs(brut - trajet) < 1e-9 else "gain" if brut > trajet else "perte"}


def ecrire_reference(xml, ref, publie_utc, tmp):
    REF.mkdir(parents=True, exist_ok=True)
    c = duckdb.connect()
    c.execute(f"set temp_directory='{TMP}'")
    for p, nom in (("i", "instantane"), ("q", "quotidien")):
        r = ET.Element("pdv_liste")
        for pdv in xml[p]:
            if pdv.get("cp", "").startswith(DEPARTEMENT_REFERENCE) or pdv.get("id") in CAS_PARTICULIERS:
                for e in pdv.findall("horaires") + pdv.findall("services"):
                    pdv.remove(e)
                r.append(pdv)
        ET.ElementTree(r).write(REF / f"{nom}.xml", encoding="utf-8", xml_declaration=True)
        charger(c, p, ET.parse(REF / f"{nom}.xml").getroot(), tmp)
    lignes, un = outils(c)
    V = f"with a as (select * from i_stations), b as (select * from i_stations) select a.id as id_a, b.id as id_b, round({DISTANCE}, 3) as km from a, b where a.id < b.id and a.cp='26000' and b.cp='26000' order by all limit 5"
    A = {
        "regles": {
            "contenu": f"noeuds pdv dont le code postal commence par {DEPARTEMENT_REFERENCE}, plus {sorted(CAS_PARTICULIERS)} ; horaires et services retirés, le reste est identique au producteur",
            "instant_reference_paris": ref[11:-1], "publication_du_fichier_utc": publie_utc,
            "horodatages": "les heures du XML sont des heures de Paris sans fuseau",
            "coordonnees": "latitude et longitude divisées par 100000 ; distance orthodromique, rayon 6371,0088 km",
            "doublons": "les noeuds prix strictement identiques d'une même station comptent une fois dans accord_flux",
            "rupture_ouverte": "rupture sans date de fin", "fermeture_active": "début absent ou antérieur ou égal à l'instant de référence, et fin absente ou postérieure ; une fermeture annoncée pour plus tard n'est pas active",
            "detour_perdant": "voisine la moins chère à 10 km ou moins (à prix égal la plus proche), hors autoroute, prix de 7 jours au plus ; perdant si litres x écart < 2 x km x coût",
            "seuil_km": "règles dans cet ordre : 1. coût kilométrique nul : null, quel que soit l'écart ; 2. écart nul ou négatif : 0 ; 3. sinon litres x écart / coût. null veut dire « pas de seuil », jamais « gagnant » : lire verdict",
            "verdict": "signe du solde non arrondi : gain, équilibre ou perte. Avec un coût nul, il dépend du seul écart : gain s'il est positif, équilibre s'il est nul, perte s'il est négatif",
        },
        "comptes": {nom: un(f"""select (select count(*) from {p}_stations) as stations, (select count(*) from {p}_prix) as noeuds_prix, (select count(*) from {p}_ruptures) as noeuds_rupture,
            (select count(*) from {p}_ruptures where type='temporaire' and fin is null) as ruptures_temporaires_ouvertes,
            (select count(distinct id) from {p}_fermetures where {ACTIVE.format(ref=ref)}) as stations_fermeture_active""") for p, nom in (("i", "instantane"), ("q", "quotidien"))},
        "prix_instantane": lignes(f"""select carburant, count(*) as prix, min(valeur) as min, round(median(valeur),4) as mediane, max(valeur) as max,
            count(*) filter (where maj < {ref} - interval 7 day) as plus_de_7_jours from i_prix group by carburant order by carburant"""),
        "accord_flux": un("""with q as (select distinct * from q_prix) select count(*) filter (where i.id is not null and q.id is not null) as communs, count(*) filter (where q.id is null) as instantane_seul,
            count(*) filter (where i.id is null) as quotidien_seul, count(*) filter (where i.maj=q.maj) as meme_horodatage, count(*) filter (where i.maj=q.maj and i.valeur=q.valeur) as meme_horodatage_meme_prix
            from i_prix i full join q using (id, carburant_id)"""),
        "constat_1_sur_echantillon": lignes(CONSTAT_1.format(ref=ref, distance=DISTANCE, litres=40, cout="0.20")),
        "distances": lignes(V),
        "calcul_detour": [detour(40, 0.05, 12, 0.20), detour(40, 0.05, 10, 0.20), detour(40, 0.05, 12, 0), detour(40, 0, 12, 0.20), detour(40, 0, 0, 0.20), detour(40, -0.03, 5, 0.20),
                          detour(40, 0, 12, 0), detour(40, -0.03, 5, 0),
                          detour(5, 0.06, 3, 0.10)],  # équilibre exact : en flottants, 3 x 0,10 dépasse 0,30
    }
    (REF / "attendus.json").write_text(json.dumps(A, ensure_ascii=False, indent=1, default=float) + "\n", encoding="utf-8")


R_FICHIERS = {}


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--hors-ligne", action="store_true")
    a.add_argument("--reference", action="store_true")
    o = a.parse_args()
    BRUT.mkdir(parents=True, exist_ok=True)
    manifeste = json.loads(MANIFESTE.read_text()) if MANIFESTE.exists() else {}
    if o.hors_ligne:
        retenus = json.loads(RESULTATS.read_text())["sources"]
    else:
        retenus = {}
        for nom in SOURCES:
            manifeste[nom], etat = acquerir(nom, manifeste.get(nom, []))
            MANIFESTE.write_text(json.dumps(manifeste, ensure_ascii=False, indent=1))
            retenus[nom] = manifeste[nom][-1]
            print(nom, etat, retenus[nom]["octets"], retenus[nom]["sha256"][:12], flush=True)
    for nom, v in retenus.items():
        R_FICHIERS[nom] = BRUT / v["fichier"]
        if sha(R_FICHIERS[nom].read_bytes()) != v["sha256"]:
            raise SystemExit(f"{nom} : empreinte différente")
    publie = email.utils.parsedate_to_datetime(retenus["xml_instantane"]["publie_le"])
    ref = f"timestamp '{publie.astimezone(ZoneInfo('Europe/Paris')):%Y-%m-%d %H:%M:%S}'"
    publie_utc = f"{publie.astimezone(dt.UTC):%Y-%m-%d %H:%M:%S}"
    c = duckdb.connect()
    TMP.mkdir(parents=True, exist_ok=True)
    c.execute(f"set threads=4; set memory_limit='1GB'; set TimeZone='UTC'; set temp_directory='{TMP}'")
    xml = {"i": lire_xml(R_FICHIERS["xml_instantane"].read_bytes()), "q": lire_xml(R_FICHIERS["xml_quotidien"].read_bytes())}
    with tempfile.TemporaryDirectory(dir=TMP) as tmp:
        for p, r in xml.items():
            charger(c, p, r, tmp)
        R = {"sources": retenus, **analyser(c, ref, publie_utc)}
        if o.reference:
            ecrire_reference(xml, ref, publie_utc, tmp)
    RESULTATS.write_text(json.dumps(R, ensure_ascii=False, indent=1, default=float) + "\n", encoding="utf-8")
    print("analyse/resultats.json écrit")


if __name__ == "__main__":
    main()
