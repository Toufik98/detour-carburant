# Le détour vaut-il le plein ?

[English](README.en.md)

Cette station est moins chère : jusqu'à combien de kilomètres de détour y gagnez-vous vraiment ?
Le site répond dès l'ouverture avec un cas réel, puis laisse changer de station, de carburant, de litres et de kilomètres.

## Démarrer

Prérequis : Docker avec Compose.

```sh
cp .env.example .env
docker compose up -d --build --wait
docker compose run --rm detour-carburant-job-import
```

Ouvrir http://localhost:18500/projects/detour-carburant/. Arrêter : `docker compose --profile jobs down`, avec `--volumes` pour effacer aussi les données.

## Tester

`./test.sh` construit l'image, lance ses tests, puis essaie deux imports et un retour en arrière sur l'extrait de référence, sans contacter le producteur. **Il remplace l'instance locale et efface ses données** : relancer ensuite les commandes de « Démarrer ».
Avec Node 24 ou plus, `cd web && npm ci && npx playwright install chromium`, puis `E2E=1 ./test.sh` ajoute le parcours complet dans un navigateur.
`./scan.sh` cherche ensuite des secrets et des failles connues.

## Fonctionnement

```mermaid
flowchart LR
  S[Producteur : deux archives XML] -->|chaque heure| J[detour-carburant-job-import]
  J -->|nouvel instantané| D[(data)]
  D -->|lecture seule| A[detour-carburant-api : FastAPI] --> P[Caddy partagé]
  W[detour-carburant-web : pages statiques] --> P
```

- **Import** (`api/app/importer.py`) : téléchargement conditionnel, contrôles, fichiers par département, puis bascule du lien `current`. Une erreur laisse l'instantané précédent en service. Les deux derniers sont gardés, avec les archives reçues.
- **Calcul** (`api/app/detour.py`) : entiers en millièmes, aucun arrondi avant l'affichage. `api/tests/detour_cases.json` fixe les résultats attendus de toute autre version de la formule.
- **API** (`api/app/features.py`) : schéma sous `/api/openapi.json`, points d'entrée sous `/api/v1/`.

- **Interface** (`web/`) : TypeScript compilé par `tsc`, HTML et SVG, aucune bibliothèque dans le navigateur. `src/detour.ts` calcule, `src/view.ts` écrit le HTML, `src/app.ts` réagit.
- **Première réponse** : `build.ts` appelle les mêmes fonctions que le navigateur pour écrire les pages. Le HTML contient donc un exemple daté, lisible sans JavaScript, que les prix actuels remplacent.
- **Liens partagés et moteurs** : `web/share.ts` écrit les balises, les données structurées et `sitemap.xml`. `cd web && npm run apercu`, après un build, redessine les deux images d'aperçu ; à relancer si l'exemple ou son dessin change.
- **Une seule formule, deux langages** : `web/reference/detour_cases.json` est une copie de `api/tests/detour_cases.json`, pour que `docker build web` marche sans option. `test.sh` refuse toute différence entre les deux. Après une modification : `cp api/tests/detour_cases.json web/reference/`.
- **Vie privée** : le navigateur demande `meta`, le fichier d'un département et, pendant une recherche, la liste `places` entière. Aucune de ces requêtes ne contient le texte cherché, la station, les litres ou les kilomètres : ils restent dans la page, et après « # » dans un lien partagé.
- **Lien partagé** : il porte les deux prix vus (`p`), l'heure du fichier (`d`, heure de Paris), la date de déclaration de chaque prix (`u`, UTC) et, s'il y a lieu, prix hors norme et fermeture (`s`). Le destinataire lit donc les mêmes dates et avertissements que l'expéditeur, même sans l'API.
- **Un seul instantané à l'écran** : l'heure affichée est celle du fichier de département lui-même (`file_time`). Si `meta` annonce un fichier plus récent, le navigateur redemande le département sans passer par son cache.

| Accès | Contenu | Cache |
| --- | --- | --- |
| `/health` | état, version, instantané, retard | aucun en-tête |
| `/api/v1/meta` | heure du fichier, dernière vérification, retard, date et état de chaque source, médianes, constats datés | `no-cache` |
| `/api/v1/places` | communes et codes postaux | 5 min, puis ETag |
| `/api/v1/departments/{dd}/stations` | heure du fichier, stations du département et voisines à 10 km | 5 min, puis ETag |
| `/api/v1/departments/{dd}/stations.csv` | les mêmes, une ligne par carburant | 5 min, puis ETag |
| `/api/v1/detour` | calcul de référence, sans lieu | 1 jour |

## Données

[Prix des carburants en France](https://www.prix-carburants.gouv.fr/rubrique/opendata/), DGCCRF, [Licence Ouverte v2.0](https://www.etalab.gouv.fr/wp-content/uploads/2017/04/ETALAB-Licence-Ouverte-v2.0.pdf). Sources, mesures et biais : [docs/donnees.md](docs/donnees.md).

- Les prix et ruptures viennent du flux instantané, les fermetures du flux quotidien. Les heures sans fuseau de la source sont lues comme des heures de Paris.
- Prix de plus d'un tiers sous la médiane nationale, ou de plus de moitié au-dessus : signalé, non classé, non corrigé. Prix de plus de 30 jours : non classé.
- Fermeture : active si elle a commencé et si sa fin est postérieure à l'import. La source ne dit pas si une fin à 00:00 inclut ce jour.
- Rupture : en cours si elle date de 30 jours au plus. « Définitive » signifie carburant non vendu.
- Le flux ne contient aucune station d'outre-mer.
- Le département est formé des deux premiers chiffres du code postal, donc `20` pour la Corse.
- Distances à vol d'oiseau : la route est au moins aussi longue.

Police : [Overpass](https://github.com/RedHatOfficial/Overpass) 4.000, SIL Open Font License 1.1, servie depuis `web/public/fonts` avec sa licence.

## Restaurer

Les données se reconstruisent : le plus simple est de relancer l'import. Pour revenir à l'instantané précédent :

```sh
curl -s http://localhost:18500/projects/detour-carburant/health      # noter data.snapshot
docker compose run --rm detour-carburant-job-import python -m app.importer --restore
curl -s http://localhost:18500/projects/detour-carburant/health      # data.snapshot a changé
```

La commande vérifie d'abord l'empreinte des archives gardées. L'import suivant publie de nouveau les données du producteur.

## Diagnostiquer

`docker compose ps`, puis `docker compose logs`. `stale` passe à vrai deux heures après la dernière vérification réussie. L'import affiche une ligne de bilan, ou l'erreur qui l'a arrêté.

Si le fichier quotidien est en panne, l'import garde celui en service et publie les prix neufs. Le journal le dit : « quotidien du producteur inutilisable », et `"quotidien": "repris"` dans le bilan. `stale` reste faux : c'est `closures_file_time`, dans `/api/v1/meta`, qui donne l'âge des fermetures. Sans bon quotidien en service, ou si l'instantané est mauvais, l'import échoue.

### Un fichier refusé

Un fichier lisible peut être vidé : plus de fermetures, de ruptures, de positions, de communes ou de dates de prix, ou d'autres identifiants. Il peut aussi annoncer d'un coup bien plus de fermetures ou de ruptures. L'import compare chaque fichier à celui en service, avec les seuils `KEPT` et `MAX_RISE` de `importer.py`. S'il s'en écarte trop, celui en service est gardé et l'autre fichier avance. Cela se voit :

- dans le journal : « quotidien refusé (fermetures : 0 pour 60 en service, au moins 50 % attendus) » ;
- dans le bilan et dans `/api/v1/meta` : `refused` au lieu de `ok`, avec la date du dernier fichier accepté ;
- sur la page : prix refusés, l'avertissement de retard paraît après deux heures ; fermetures refusées, leur date paraît après 48 heures.

Le fichier est redemandé à chaque import, et le refus tombe de lui-même dès que le producteur se corrige. **S'il a vraiment changé, le refus dure jusqu'à cette commande**, à lancer après avoir lu le journal et regardé le fichier :

```sh
docker compose run --rm detour-carburant-job-import python -m app.importer --accept quotidien   # ou instantane
```

Elle ne vaut que pour ce fichier et cet import ; le fichier accepté sert ensuite de référence. Les contrôles de format et de nombre restent. Un seul import à la fois : pendant un autre, la commande s'arrête aussitôt sans rien changer, et il faut la relancer.
