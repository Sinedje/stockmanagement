// Politique de sécurité : une facture, un bon d'entrée ou un dépôt client
// ne peut plus être annulé 24 h après sa création.
export const CANCEL_WINDOW_HOURS = 24;
const CANCEL_WINDOW_MS = CANCEL_WINDOW_HOURS * 60 * 60 * 1000;

export const getCreationTime = (doc) => {
  if (!doc) return null;
  const raw = doc.createdAt || doc.created_at || doc.date || doc.timestamp;
  if (!raw) return null;
  const t = new Date(raw).getTime();
  return Number.isNaN(t) ? null : t;
};

export const isCancellationExpired = (doc, now = Date.now()) => {
  const t = getCreationTime(doc);
  if (t === null) return false;
  return now - t > CANCEL_WINDOW_MS;
};

export const CANCEL_EXPIRED_MESSAGE =
  `Annulation impossible : le délai de ${CANCEL_WINDOW_HOURS} h après la création est dépassé. ` +
  `Pour corriger, utilisez un retour / avoir ou une écriture corrective.`;

export const assertCancellable = (doc) => {
  if (isCancellationExpired(doc)) throw new Error(CANCEL_EXPIRED_MESSAGE);
};
