# Changements

## 1.0.5
- Fichier des fermetures en panne chez le producteur : les prix continuent d'avancer, avec les dernières fermetures reçues. Passé 48 heures, le résultat donne leur date, même si l'API tombe ensuite, tant que le calcul reste affiché.
- API en panne : la page ne se déplace presque plus. « Deux prix à la main » est sous les réglages, et un bouton y mène depuis le haut de la page. Le résultat est rappelé à côté des deux prix pendant la saisie.
- API en panne, changement de langue ou lien sans prix : la page ne dit plus « Aucune station moins chère à 10 km » sans le savoir. Elle demande deux prix.
- Ouverture de l'accueil ou d'un lien sans prix : la page ne se déplace presque plus, même avec des prix en retard ou des fermetures anciennes.
- D'un lien à l'autre : la page ne dit plus que des kilomètres saisis sont effacés quand ils venaient du lien.
- Retour à l'accueil après un lien : la page dit que litres, coût et carburant sont revenus à leurs valeurs de départ.
- Fichier du producteur lisible mais vidé (fermetures, ruptures, positions, communes, dates de prix absentes ou dans le futur, ou identifiants), ou qui annonce d'un coup plus de 150 % des fermetures ou des ruptures connues : il est refusé et le dernier bon reste en service. L'autre fichier continue d'avancer.
- API : `sources`, dans `/api/v1/meta`, donne la date et l'état des prix et des fermetures.
- Import : `--accept` prend un fichier refusé, si le producteur a vraiment changé.
- Import : un seul à la fois, retour en arrière compris. Le second s'arrête aussitôt et le dit.

## 1.0.4
- Liens partagés : image d'aperçu en français et en anglais, avec l'exemple daté de la page d'accueil.
- Moteurs de recherche : plan de site et données structurées, avec la source et sa licence.
- Page introuvable : elle ne se présente plus comme la page de méthode aux moteurs de recherche.
- Pied de page : l'auteur du projet.

## 1.0.3
- Distance encore inconnue : plus de montant positif ni de flèche sur la route. La page donne le seuil et dit que la distance manque pour conclure. Une perte reste affichée.
- Impression avec les arrière-plans : le verdict se lit, noir sur blanc.
- Ouverture d'un lien : la page ne se déplace presque plus quand les prix arrivent.
- Retour du navigateur après un lien ouvert dans la page : le trajet revient avec l'adresse.
- Prix négatif en anglais : le signe moins est devant le symbole, « −€0.100 ».

## 1.0.2
- Vol d'oiseau encore inconnu, lien ouvert ou API en panne : plus aucun « Vous gagnez ». La page dit qu'elle vérifie la distance, puis donne le verdict ; en panne, elle donne le seuil et dit que la distance n'est pas vérifiée.
- « Rentable seulement si la station est sur votre trajet » n'est dit que si un aller-retour exprès ne rapporte pas. Sinon le seuil reste affiché.
- Changement de carburant : le départ proposé ne dépend plus des carburants vus avant. Si l'arrivée est choisie et le trajet valable, le départ est gardé, et la page le dit.
- Recherche pendant une coupure : une seule requête et un seul nouvel essai, quel que soit le nombre de lettres tapées.

## 1.0.1
- Arrivée choisie alors que le départ n'est pas valable : gardée quand le départ change, si elle est à 10 km au plus du nouveau. Sinon la mieux classée la remplace, et la page le dit.
- Lien ancien : la page met en cause ses prix dès l'ouverture et pendant une panne, sans accuser la station.
- Départ proposé à côté : distance à vol d'oiseau donnée. Textes plus justes sans arrivée choisie ou sans départ possible.
- Changement de carburant : l'arrivée choisie, ou venue d'un lien, reste si elle a un prix valable pour ce carburant. Sinon la page le dit.
- Kilomètres saisis : ils ne valent que pour un départ et une arrivée. Dès que l'un des deux change, ils sont effacés, et la page le dit. Avant, ils restaient et pouvaient faire annoncer un gain à la place d'une perte.
- Kilomètres plus courts que le vol d'oiseau : plus de « Vous gagnez », mais « Rentable seulement si la station est sur votre trajet ». Ils ne comptent plus dans le classement.
- L'arrivée choisie devient le départ proposé : la page le dit.
- Requête coupée sans réponse, comme au passage du wifi à la 4G : un seul nouvel essai après une seconde, puis « Réessayer ».

## 1.0.0
- Import des deux flux officiels, calcul du détour, classement par solde et API.
- Interface en français et en anglais : route du seuil, choix des stations, lien partageable, méthode, export CSV.
- Lien partagé : dates de déclaration, avertissements et fermetures conservés ; prix actuels signalés s'ils diffèrent.
- Aucun détour conseillé vers une station fermée ou en rupture. Heure et prix toujours tirés du même fichier.
- Recherche : compte affiché et suite. Saisie à la main offerte dans toutes les pannes. Feuille d'impression. Curseur plus rapide.
- Aucun verdict favorable avec une station absente du fichier, sans prix actuel ou dont le prix a plus de 30 jours. Sur téléphone, la réponse revient à l'écran après le choix d'une commune.
- Lien ouvert pendant une panne de l'API : le calcul est donné comme fait avec les prix du lien, à vérifier. L'âge de ces prix se compte du jour de l'ouverture.
- Départ proposé par le site : toujours une station au prix valable, dans la commune ou au plus près à 10 km ; sinon la page dit qu'il n'y en a pas.
- Départ fermé, sans prix ou au prix de plus de 30 jours : aucun solde ; les stations proches sont données par prix puis distance, à prendre comme départ ou comme arrivée.
- Lien de plus de 30 jours : la page met en cause ses prix, pas la station, et propose les prix actuels.

### Limites connues, laissées pour plus tard
- Avec plus de 100 stations dépliées, chaque chiffre saisi dans « Litres » réécrit toute la liste : près d'une seconde sur un téléphone lent.
- Lien ouvert pendant une panne de l'API : une station hors de l'exemple s'affiche par son numéro, sans adresse ni distance. La page dit que la distance est inconnue et donne le seuil sans rien promettre.
