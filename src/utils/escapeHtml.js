/**
 * Échappe une valeur avant de l'insérer dans du HTML écrit à la main
 * (fenêtres d'impression ouvertes par `window.open('')` + `document.write`).
 *
 * Ces fenêtres partagent l'origine de l'application : un nom de client ou
 * d'article contenant `<img onerror=…>` y exécuterait du script avec la
 * session de la personne qui imprime (souvent le gérant ou le CEO). Toute
 * donnée saisie par un utilisateur doit donc passer par ici.
 */
export const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export default escapeHtml;
