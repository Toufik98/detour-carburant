# Changements

## Non publié
- Import des deux flux officiels, calcul du détour, classement par solde et API.
- Interface en français et en anglais : route du seuil, choix des stations, lien partageable, méthode, export CSV.
- Lien partagé : dates de déclaration, avertissements et fermetures conservés ; prix actuels signalés s'ils diffèrent.
- Aucun détour conseillé vers une station fermée ou en rupture. Heure et prix toujours tirés du même fichier.
- Recherche : compte affiché et suite. Saisie à la main offerte dans toutes les pannes. Feuille d'impression. Curseur plus rapide.
- Aucun verdict favorable vers une station absente du fichier ou sans prix actuel. Sur téléphone, la réponse revient à l'écran après le choix d'une commune.

### Limites connues, laissées pour plus tard
- Avec plus de 100 stations dépliées, chaque chiffre saisi dans « Litres » réécrit toute la liste : près d'une seconde sur un téléphone lent.
- Lien ouvert pendant une panne de l'API : une station hors de l'exemple s'affiche par son numéro, sans adresse ni distance. Le seuil est donc donné sans le minimum à vol d'oiseau.
