/* Lu avant le premier affichage : la page ouverte par un lien garde d'emblée la place de sa réponse. app.ts retire cette marque. */
if (/^#f=/.test(location.hash)) document.documentElement.dataset.link = /&p=/.test(location.hash) ? "seen" : "current";
