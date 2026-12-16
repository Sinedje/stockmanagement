import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import {
  PRINT_SETTINGS_EVENT,
  loadInvoicePrintSettings,
  resetInvoicePrintSettings,
  saveInvoicePrintSettings,
} from '../utils/printSettings';

/**
 * Réglages d'impression des factures de l'utilisateur connecté.
 * Se met à jour partout dès qu'un réglage est enregistré (aperçu, bouton d'impression…).
 */
const useInvoicePrintSettings = () => {
  const { currentUser } = useAuth();
  const userId = currentUser?.id || currentUser?._id || 'default';
  const [settings, setSettings] = useState(() => loadInvoicePrintSettings(userId));

  useEffect(() => {
    setSettings(loadInvoicePrintSettings(userId));
    const refresh = () => setSettings(loadInvoicePrintSettings(userId));
    window.addEventListener(PRINT_SETTINGS_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(PRINT_SETTINGS_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [userId]);

  const save = useCallback((next) => {
    const clean = saveInvoicePrintSettings(userId, next);
    setSettings(clean);
    return clean;
  }, [userId]);

  const reset = useCallback(() => {
    const defaults = resetInvoicePrintSettings(userId);
    setSettings(defaults);
    return defaults;
  }, [userId]);

  return { settings, save, reset, userId };
};

export default useInvoicePrintSettings;
