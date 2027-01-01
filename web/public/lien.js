/* Lu avant le premier affichage ; app.ts retire ces marques. */
const root = document.documentElement;
/* La page ouverte par un lien garde d'emblée la place de sa réponse. */
if (/^#f=/.test(location.hash)) root.dataset.link = /&p=/.test(location.hash) ? "seen" : "current";
/* Ce qui suit la liste attend qu'elle soit là. Si app.js n'a pas pu démarrer, rien ne viendra : le montrer. */
root.dataset.wait = "";
addEventListener("load", () => { if (!document.querySelector("[data-phase]")) delete root.dataset.wait; });
