# Données de « Le détour vaut-il le plein ? »

Instantané du 31 décembre 2026, 11:40:36 heure de Paris. Tous les chiffres viennent de `analyse/resultats.json`, produit par :

```sh
uv run analyse/explorer.py               # télécharge les nouvelles versions, puis analyse
uv run analyse/explorer.py --hors-ligne  # rejoue sur les fichiers cités dans resultats.json
uv run analyse/explorer.py --reference   # régénère aussi l'échantillon de contrôle
```

Une exécution en ligne change les chiffres : le flux bouge toutes les 10 minutes. Chaque version est gardée dans `data/raw/`, soit jusqu'à 8 Mo par exécution, sans purge automatique. Ce document décrit les empreintes ci-dessous.

## Sources

| Fichier | Producteur | URL | Ressource data.gouv.fr | Licence | Extrait le (UTC) | Octets | SHA-256 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `xml_instantane` | DGCCRF, ministères économiques et financiers | [export](https://donnees.roulez-eco.fr/opendata/instantane_ruptures) | hors fiche | Licence Ouverte v2.0 (Etalab) | 2026-12-31T10:47:28+00:00 | 1229757 | `3a73983bb70f5d05eb35be11dadb3b735d4ff169a89099eddeda27095ead553d` |
| `xml_quotidien` | DGCCRF, ministères économiques et financiers | [export](https://donnees.roulez-eco.fr/opendata/jour) | hors fiche | Licence Ouverte v2.0 (Etalab) | 2026-12-31T10:47:29+00:00 | 1146746 | `68ed094b865edb14e81479ff055b91f5dff946406c3488b17f1bee274cb6454b` |
| `portail_instantane` | DGCCRF, ministères économiques et financiers | [export](https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/exports/parquet) | edd67f5b-46d0-4663-9de9-e5db1c880160 | Licence Ouverte v2.0 (Etalab) | 2026-12-31T10:47:29+00:00 | 2787736 | `490d89f871b5332ed9bebb937dac8d4c7b9cadce8cc578259e3a64d9d688f82f` |
| `portail_quotidien` | DGCCRF, ministères économiques et financiers | [export](https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-carburants-quotidien/exports/parquet) | 336c34b5-a527-4c35-b84d-18462daa7c51 | Licence Ouverte (Etalab) | 2026-12-31T10:47:44+00:00 | 2451330 | `dca99a6b76d4d2c91d9ae984a762c6f4f824a395c8554f9557319943ee2a7915` |

- Fiches : [flux instantané v2](https://www.data.gouv.fr/datasets/prix-des-carburants-en-france-flux-instantane-v2-amelioree), [flux quotidien](https://www.data.gouv.fr/datasets/prix-des-carburants-en-france-flux-quotidien-1).
- Les deux XML sont la source amont citée par ces fiches. La licence est confirmée par la [page open data du producteur](https://www.prix-carburants.gouv.fr/rubrique/opendata/).
- Le portail affiche « Licence Ouverte » sans version pour le quotidien, et v2.0 pour l'instantané.
- Attribution à afficher : « Prix des carburants, DGCCRF, Licence Ouverte v2.0 », avec l'heure du fichier.
- Le producteur exclut noms et enseignes : une station s'identifie par son adresse et sa commune.

## Contenu

- **Grain** : un noeud par station, puis une ligne par station et carburant. Clé `(id station, id carburant)`. Les deux identifiants sont distincts : `id` de `pdv` et `id` de `prix` (1 Gazole, 2 SP95, 3 E85, 4 GPLc, 5 E10, 6 SP98).
- **Unités** : prix en euros par litre ; coordonnées à diviser par 100 000.
- **Volumes** : 9 846 stations et 33 526 prix dans l'instantané ; 9 965 stations et 33 322 prix dans le quotidien.
- **Vides** : aucun prix ni horodatage vide. 143 stations de l'instantané n'ont aucun prix, 1 267 n'ont pas d'horaires. 7 stations du quotidien n'ont pas de coordonnées.
- **Doublons** : aucun dans l'instantané ; une station du quotidien (95470008) répète 3 prix à l'identique.

| Carburant | Prix | Min | P1 | Médiane | P99 | Max | Plus ancien |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Gazole | 9656 | 1,808 | 1,834 | 1,919 | 2,258 | 2,9 | 2026-03-31 11:41:09 |
| SP95 | 2835 | 1,795 | 1,869 | 1,964 | 2,199 | 2,71 | 2026-03-04 10:09:08 |
| E85 | 4017 | 0,699 | 0,749 | 0,858 | 1,089 | 2,249 | 2026-03-31 10:12:12 |
| GPLc | 1330 | 0,909 | 0,949 | 1,079 | 1,347 | 1,42 | 2026-01-29 12:08:45 |
| E10 | 7732 | 1,765 | 1,809 | 1,897 | 2,129 | 2,59 | 2025-08-04 10:22:45 |
| SP98 | 7956 | 1,83 | 1,918 | 1,99 | 2,299 | 2,88 | 2026-03-06 17:09:45 |

## Points tranchés par la mesure

### Horodatages : le portail se trompe de fuseau

Les heures sont des heures de Paris sans fuseau. Preuve : le dernier prix de l'instantané est daté 11:39:52, dans un fichier publié à 10:40:36 UTC. Le portail data.economie.gouv.fr étiquette ces mêmes heures `+00:00` : les 33 319 prix distincts du quotidien ont la même heure murale dans les deux versions. Lues comme UTC, elles sont décalées d'une heure en hiver, deux en été. **Prendre le XML, ou retirer le fuseau du portail.**

### Le quotidien du portail multiplie les lignes

Il croise prix et ruptures : 76 062 lignes pour 57 593 noeuds dans le XML. Compter ses lignes donnerait 74 668 prix au lieu de 33 319.

### Prix aberrants

Dans l'instantané, 10 prix s'écartent de plus d'un tiers sous la médiane ou de plus de moitié au-dessus : 9 E85 entre 1,885 et 2,249 € (médiane 0,858 €), et un Gazole à 2,90 €. Les E85 ressemblent à des prix d'un autre carburant, ce que les données ne prouvent pas. Signaler, exclure des classements, ne pas corriger.

### Prix anciens

L'instantané ne contient qu'un prix de plus d'un an, le quotidien 9, dont deux de 2009. Un prix ancien n'est pas forcément faux : `maj` est la date de déclaration, et une partie des stations redéclarent le même prix (896 Gazole entre les deux flux). Afficher l'âge, avertir au-delà de 7 jours, exclure du classement au-delà de 30.

### Ruptures et fermetures

| Type (instantané) | Noeuds | Stations | Ouvertes depuis plus de 30 jours | Avec prix en même temps |
| --- | --- | --- | --- | --- |
| definitive | 19483 | 8196 | 19273 | 0 |
| non précisé | 1010 | 728 | 1010 | 0 |
| temporaire | 2686 | 1638 | 1849 | 2 |

- « Définitive » signifie carburant non vendu, pas panne : ne pas l'afficher comme une pénurie.
- 1 849 ruptures « temporaires » sur 2 686 durent depuis plus de 30 jours, la plus ancienne depuis 2017. Ne présenter comme rupture en cours que les récentes.
- Le quotidien garde des ruptures terminées (520 temporaires avec une date de fin) : tester `fin`.
- Une date de rupture vaut `0216-03-02` : toute date doit être validée.
- **Les fermetures n'existent que dans le quotidien** : 3 stations fermées définitivement, 59 temporairement. Trois sont fermées à l'heure de l'instantané mais y figurent encore, dont deux avec un prix (11100017 et 18350003). Croiser les deux flux.
- **Fermeture active** : début passé et fin absente ou à venir. Aucune fermeture ne commence dans le futur aujourd'hui, mais une fermeture annoncée d'avance ne doit pas fermer la station trop tôt.
- La station 99999001 du quotidien porte le code postal 99999 et des prix de 2013 à 2015 : une station de test, à exclure.

### Accord entre les deux flux

9 844 stations sont communes, 2 seulement dans l'instantané, 121 seulement dans le quotidien (dont 58 avec une fermeture). Quand l'horodatage est le même, le prix est le même dans **22 670 cas sur 22 670**. Aucun prix instantané n'est plus ancien que celui de la veille.

| Carburant | Communs | Même horodatage | ... et même prix | Mis à jour depuis | ... sans changement | Instantané seul | Quotidien seul |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Gazole | 9620 | 6373 | 6373 | 3247 | 896 | 36 | 6 |
| SP98 | 7849 | 5391 | 5391 | 2458 | 1264 | 107 | 30 |
| E10 | 7641 | 4882 | 4882 | 2759 | 1047 | 91 | 30 |
| E85 | 3999 | 2700 | 2700 | 1299 | 1209 | 18 | 10 |
| SP95 | 2826 | 2361 | 2361 | 465 | 177 | 9 | 8 |
| GPLc | 1294 | 963 | 963 | 331 | 305 | 36 | 6 |

## Trois constats

### 1. Quand une voisine est moins chère, y aller exprès fait perdre une fois sur deux

Gazole, 40 L, 0,20 €/km : pour **2 489 stations sur 5 001 (49,8 %)**, l'aller-retour vers la voisine la moins chère coûte plus que l'économie, même compté en ligne droite. La route étant au moins aussi longue, c'est un minimum. L'économie brute médiane n'est que de 1,72 €. Dénominateur : stations hors autoroute, prix de 7 jours au plus, avec une voisine moins chère à 10 km ou moins.

Trois précisions à garder avec le chiffre :

- Il ne porte pas sur toutes les stations : 6 775 ont un prix de Gazole récent hors autoroute, 6352 ont une voisine à 10 km, 5001 en ont une moins chère.
- Il dépend du coût au kilomètre : à 0,10 €, la part tombe à 29,3 %.
- Il vise la moins chère, pas toutes : dans 372 des 2489 cas, une autre voisine reste rentable. 2117 stations n'en ont aucune.

| Carburant | Litres | €/km | Stations | Détour perdant | % | Économie brute médiane € |
| --- | --- | --- | --- | --- | --- | --- |
| E10 | 40 | 0,2 | 4122 | 2368 | 57,4 | 1,4 |
| Gazole | 40 | 0,2 | 5001 | 2489 | 49,8 | 1,72 |
| E10 | 40 | 0,1 | 4122 | 1402 | 34,0 | 1,4 |
| Gazole | 40 | 0,1 | 5001 | 1467 | 29,3 | 1,72 |
| E10 | 60 | 0,2 | 4122 | 1827 | 44,3 | 2,1 |
| Gazole | 60 | 0,2 | 5001 | 1889 | 37,8 | 2,58 |

```sql
with recents as (
  select p.id, p.carburant, p.valeur, s.lat, s.lon
  from i_prix p join i_stations s using (id)
  where s.pop = 'R' and p.carburant in ('Gazole', 'E10') and p.maj >= timestamp '2026-12-31 11:40:36' - interval 7 day
), voisins as (
  select a.id, a.carburant, a.valeur as prix, b.valeur as prix_voisin, 2*6371.0088*asin(sqrt(pow(sin(radians(b.lat-a.lat)/2),2)
         + cos(radians(a.lat))*cos(radians(b.lat))*pow(sin(radians(b.lon-a.lon)/2),2))) as km
  from recents a join recents b on a.carburant = b.carburant and a.id <> b.id
   and abs(a.lat - b.lat) <= 0.0905 and abs(a.lon - b.lon) <= 0.15
), moins_cher as (  -- la voisine la moins chère à 10 km ou moins ; à prix égal, la plus proche
  select id, carburant, any_value(prix) as prix, min(prix_voisin) as prix_voisin, arg_min(km, (prix_voisin, km)) as km
  from voisins where km <= 10 group by id, carburant
)
select carburant, 40 as litres, 0.20 as euros_par_km, count(*) as stations_avec_voisine,
       count(*) filter (where prix > prix_voisin) as avec_voisine_moins_chere,
       count(*) filter (where prix > prix_voisin and 40*(prix - prix_voisin) < 2*km*0.20) as detour_perdant_meme_en_ligne_droite,
       round(100.0 * detour_perdant_meme_en_ligne_droite / avec_voisine_moins_chere, 1) as pct_perdant,
       round(median(40*(prix - prix_voisin)) filter (where prix > prix_voisin), 2) as gain_brut_median_eur
from moins_cher group by carburant order by carburant
```

**Question utilisateur** : la station la moins chère autour de moi vaut-elle vraiment le déplacement ?

Le calcul suppose un départ depuis la station de comparaison et un trajet fait exprès. Il ne dit rien d'une station déjà sur la route.

### 2. Sur autoroute, l'écart de prix peut financer un long détour

La médiane du Gazole est de 2,118 €/L sur autoroute (432 stations) et 1,918 €/L ailleurs (9 224). Sur 40 L, cela fait **8 €**, soit 40 km de détour à 0,20 €/km. Péage et temps ne sont pas comptés.

**Ne pas afficher ces 8 € comme un gain** : ils comparent deux médianes nationales. Face aux stations situées à 10 km ou moins, l'écart médian est de **7,16 €** pour 40 L, soit 35,8 km aller-retour compris (372 stations d'autoroute, prix de 7 jours au plus). C'est ce chiffre qu'il faut utiliser.

| Carburant | Autoroute | Route | Médiane autoroute | Médiane route | Écart 40 L € | Seuil km |
| --- | --- | --- | --- | --- | --- | --- |
| E10 | 426 | 7306 | 2,014 | 1,89 | 4,96 | 24,8 |
| E85 | 216 | 3801 | 1,019 | 0,849 | 6,8 | 34,0 |
| GPLc | 268 | 1062 | 1,159 | 1,062 | 3,88 | 19,4 |
| Gazole | 432 | 9224 | 2,118 | 1,918 | 8,0 | 40,0 |
| SP98 | 422 | 7534 | 2,126 | 1,99 | 5,44 | 27,2 |

```sql
select carburant, count(*) filter (where pop = 'A') as stations_autoroute, count(*) filter (where pop = 'R') as stations_route,
       round(median(valeur) filter (where pop = 'A'), 3) as mediane_autoroute, round(median(valeur) filter (where pop = 'R'), 3) as mediane_route,
       round(mediane_autoroute - mediane_route, 3) as ecart_eur_litre, round(40 * ecart_eur_litre, 2) as ecart_40_litres_eur,
       round(40 * ecart_eur_litre / 0.20, 1) as seuil_km_a_020
from i_prix join i_stations using (id) group by carburant having stations_autoroute >= 30 order by carburant
```

**Question utilisateur** : jusqu'à combien de kilomètres ai-je intérêt à sortir de l'autoroute pour faire le plein ?

### 3. Un prix de Gazole sur quatre date de plus de 7 jours

C'est **25,8 % des 9 656 prix** de Gazole, et 47,4 % des 4 017 prix d'E85.

| Carburant | Prix | Âge médian (h) | > 1 jour % | > 7 jours % | > 30 jours % |
| --- | --- | --- | --- | --- | --- |
| Gazole | 9656 | 30,8 | 60,3 | 25,8 | 1,3 |
| SP98 | 7956 | 48,0 | 62,4 | 30,3 | 3,6 |
| E10 | 7732 | 27,4 | 57,2 | 22,1 | 1,7 |
| E85 | 4017 | 77,4 | 63,3 | 47,4 | 10,1 |
| SP95 | 2835 | 167,6 | 80,1 | 49,8 | 7,8 |
| GPLc | 1330 | 157,8 | 66,6 | 49,6 | 27,0 |

```sql
select carburant, count(*) as prix, round(median(epoch(timestamp '2026-12-31 11:40:36' - maj)) / 3600, 1) as age_median_h,
       round(100.0 * avg((maj < timestamp '2026-12-31 11:40:36' - interval 1 day)::int), 1) as pct_plus_1_jour,
       round(100.0 * avg((maj < timestamp '2026-12-31 11:40:36' - interval 7 day)::int), 1) as pct_plus_7_jours,
       round(100.0 * avg((maj < timestamp '2026-12-31 11:40:36' - interval 30 day)::int), 1) as pct_plus_30_jours
from i_prix group by carburant order by prix desc
```

**Question utilisateur** : le prix que je compare est-il encore celui de la pompe ?

## Règles de calcul à respecter

- Solde = litres x écart de prix - kilomètres x coût au kilomètre, sur les valeurs non arrondies.
- Seuil, dans cet ordre : coût nul, pas de seuil (`null`), quel que soit l'écart ; écart nul ou négatif, 0 km ; sinon litres x écart / coût.
- `null` ne veut pas dire « gagnant ». Avec un coût nul et une station plus chère, l'utilisateur perd de l'argent : le verdict vient du solde.
- Les neuf cas de `calcul_detour`, dans `analyse/reference/attendus.json`, couvrent ces situations. Le dernier est un équilibre exact (5 litres, 0,06 € d'écart, 3 km, 0,10 €/km) : en flottants, 3 x 0,10 vaut 0,30000000000000004, et une comparaison stricte répondrait « perte ».

## Biais et limites

- Une seule matinée, le 31 décembre : les fêtes peuvent allonger l'âge des prix. À remesurer un jour ordinaire.
- Prix déclarés par les stations, non vérifiés. Les distances sont à vol d'oiseau et ne servent qu'à ce constat : le produit doit demander les kilomètres réels.
- Le code postal et le département calculé par le portail divergent pour 11 stations sur 9 842.

## Recommandation

- **Périmètre** : toutes les stations de l'instantané et les six carburants, fermetures ajoutées depuis le quotidien. Exclure la station 99999001.
- **Source** : le XML du producteur. Il a les bonnes heures, pèse 1,2 Mo par flux et répond 304 si rien n'a changé (vérifié sur les deux flux).
- **Stockage** : un fichier analytique remplacé d'un bloc à chaque passage, avec l'heure du fichier source. Pas d'historique au lancement. Le producteur sert les jours passés via `jour/AAAAMMJJ` (testé pour le 15 décembre 2026 ; 30 jours annoncés) si le besoin apparaît.
- **Rythme** : instantané toutes les 30 minutes en requête conditionnelle ; quotidien une fois par jour, le matin. Au-delà de 2 heures sans succès, l'interface doit l'indiquer.
- **Quotas** : le producteur n'en publie pas pour les XML. Le portail annonce 50 000 appels ; remise à zéro au 1er janvier 2027, ce qui ne permet pas de savoir s'il est journalier ou mensuel.
