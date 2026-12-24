import React, { createContext, useContext, useState, useCallback, useMemo, useRef } from 'react';
import AuthContext from './AuthContext';
import { fetchProducts, fetchCategories, importProducts as apiImportProducts, syncProductImagesAcrossStores as apiSyncProductImages } from '../services/productService';
import { fetchSales } from '../services/saleService';
import { fetchUsers } from '../services/userService';
import { fetchStores, fetchTransfers, fetchStockEntries, cancelStockEntry as apiCancelStockEntry } from '../services/storeService';
import { assertCancellable } from '../utils/cancellationPolicy';
import { fetchCustomers, fetchCustomerTransactions, cancelCustomerDeposit as apiCancelCustomerDeposit } from '../services/customerService';
import { isDepositCancelled, isExchangeCreditDeposit, getSaleDepositUsed, computeCustomerDepositLedger, getNextSequentialRefundNumber, getSaleReturnedQuantitiesMap, getItemDeliveryMetrics } from '../utils/businessRules';
import { fetchBreakages } from '../services/breakageService';
import { fetchRepackagings } from '../services/breakageService';
import { fetchCompanySettings, updateCompanySettings as apiUpdateCompanySettings } from '../services/settingsService';
import { putCache, getCache } from '../offline/cache';
import { subscribeToChanges } from '../services/realtime';
import { hasSupabaseSession, reconcileCustomerBalancesInDb } from '../services/supabaseData';
import { fetchExpenses, fetchVersements, fetchCashReports } from '../services/saleService';

const StoreContext = createContext();

export const formatPrice = (amount) => {
  if (amount === undefined || amount === null || isNaN(amount)) return '0 FCFA';
  return new Intl.NumberFormat('fr-FR').format(amount) + ' FCFA';
};

export const StoreProvider = ({ children }) => {
  // Auth state lives in AuthContext — StoreContext reads it from there.
  // This keeps full backward-compat with components that use useStore().currentUser
  const authCtx = useContext(AuthContext);
  const currentUser = authCtx?.currentUser ?? null;
  // Mongo renvoie `_id` et parfois un `storeId` peuplé ; Supabase renvoie des
  // uuid plats. L'application ne connaît que `id` et un `storeId` en chaîne.
  const norm = React.useCallback((arr) => {
    if (!Array.isArray(arr)) return arr;
    return arr.map((item) => ({
      ...item,
      id: item._id ? String(item._id) : item.id,
      storeId: item.storeId ? String(item.storeId._id || item.storeId.id || item.storeId) : item.storeId,
    }));
  }, []);

  const [stores, setStores] = useState([]);
  const [activeStoreId, setActiveStoreId] = useState(null);
  const [categories, setCategories] = useState([]);

  // Initialize products and sales
  const [allProducts, setAllProducts] = useState([]);
  const [allSales, setAllSales] = useState([]);

  const [cart, setCart] = useState([]);
  const [users, setUsers] = useState([]);
  const [invoiceCounters, setInvoiceCounters] = useState({});
  const [transfers, setTransfers] = useState([]);
  const [stockEntries, setStockEntries] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [customerTransactions, setCustomerTransactions] = useState([]);

  // Nouveau: Gestion des casses et reconditionnements
  const [breakages, setBreakages] = useState([]);
  const [repackagings, setRepackagings] = useState([]);

  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'light');

  // Paramètres globaux de l'entreprise
  // Vrai lorsque l'écran s'appuie sur le cache local plutôt que sur le serveur.
  const [usingCachedData, setUsingCachedData] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);

  const [companySettings, setCompanySettings] = useState({
    name: 'FEU FLAMENCO',
    activity: 'VENTE DE MATERIELS SECURITE INCENDIE ET ACCESSOIRES',
    phones: '+237 6 00 00 00 00',
    ncc: '1947852 B',
    rccm: 'CI-ABJ-03-2019-B13-17654',
    language: 'fr'
  });

  // Mise à jour optimiste puis persistance : la langue et les informations de
  // société sont des réglages partagés, ils doivent survivre au rechargement.
  const updateCompanySettings = useCallback(async (newSettings) => {
    setCompanySettings(prev => ({ ...prev, ...newSettings }));
    try {
      await apiUpdateCompanySettings(newSettings);
    } catch (err) {
      console.warn('Enregistrement des paramètres échoué :', err?.message);
    }
  }, []);

  const [expenses, setExpenses] = useState([]);
  const [versements, setVersements] = useState([]);
  const [initialCashFund, setInitialCashFund] = useState(0);
  const [isCashFundInitialized, setIsCashFundInitialized] = useState(false);
  const [cashInitializationDate, setCashInitializationDate] = useState(null);
  const [lastClosingBalance, setLastClosingBalance] = useState(0);
  const [cashReports, setCashReports] = useState([]);

  // Empêche un second chargement complet pour le même utilisateur : en
  // développement, StrictMode monte les effets deux fois et déclenchait donc
  // les 14 requêtes en double. La référence est aussi remise à zéro à la
  // déconnexion, pour qu'un nouvel utilisateur recharge bien ses données.
  const loadedForUserRef = React.useRef(null);

  // Fetch initial data from server if currentUser is set (authenticated)
  React.useEffect(() => {
    if (!currentUser) { loadedForUserRef.current = null; return; }

    // Le superadmin administre le parc d'entreprises : il n'a ni magasin, ni
    // produit, ni caisse. Ses données vivent dans Supabase, pas dans l'API
    // historique — dont les appels échoueraient de toute façon, son jeton
    // n'étant pas reconnu par celle-ci.
    if (currentUser.role === 'superadmin') { loadedForUserRef.current = currentUser.id; return; }

    if (loadedForUserRef.current === currentUser.id) return;
    loadedForUserRef.current = currentUser.id;

    // Chaque entrée : [clé, requête, rôles autorisés (undefined = tous)].
    // Les rôles qui n'exploitent pas une ressource ne la demandent pas : cela
    // évite des appels inutiles (et lents) au chargement.
    const ALL = undefined;
    const BACK_OFFICE = ['ceo', 'manager', 'accountant'];
    const sources = [
      ['stores', fetchStores, ALL],
      ['products', fetchProducts, ALL],
      ['sales', fetchSales, ALL],
      // Les caissiers ont besoin de la liste users pour calculer leur indicatif
      // (code lettre A, B, C…). Sans elle, leur code est toujours 'X'.
      ['users', fetchUsers, ALL],
      ['transfers', fetchTransfers, ALL],
      ['stockEntries', fetchStockEntries, ALL],
      ['customers', fetchCustomers, ALL],
      ['customerTransactions', fetchCustomerTransactions, ALL],
      ['breakages', fetchBreakages, ALL],
      ['repackagings', fetchRepackagings, ALL],
      ['companySettings', fetchCompanySettings, ALL],
      ['expenses', fetchExpenses, ALL],
      ['versements', fetchVersements, ALL],
      ['cashReports', fetchCashReports, ALL],
      ['categories', fetchCategories, ALL],
    ];

    const loadData = async () => {
      const needed = sources.map(([, , roles]) => !roles || roles.includes(currentUser.role));
      const results = await Promise.allSettled(
        sources.map(([, run], i) => (needed[i] ? run() : Promise.resolve(null)))
      );

      // Ce que le serveur a réellement renvoyé.
      const fresh = (i) => (needed[i] && results[i].status === 'fulfilled' ? results[i].value : null);

      // Le catalogue et les magasins sont conservés localement : une caisse qui
      // démarre sans réseau doit pouvoir afficher ce qu'elle vend. On n'écrit
      // que des réponses effectivement reçues, jamais un repli.
      sources.forEach(([key], i) => {
        const value = fresh(i);
        if (value) putCache(key, value);
      });

      // Repli : pour les données de référence uniquement. Les ventes, dépenses
      // et bilans ne sont pas mis en cache — mieux vaut une liste vide qu'un
      // historique périmé présenté comme à jour.
      const cached = Object.fromEntries(await Promise.all(
        sources.map(async ([key], i) => {
          if (fresh(i) || !needed[i]) return [key, null];
          const hit = await getCache(key);
          return [key, hit?.value ?? null];
        })
      ));

      const get = (i) => fresh(i) ?? cached[sources[i][0]] ?? null;

      const servedFromCache = sources.some(([key], i) => needed[i] && !fresh(i) && cached[key]);
      if (servedFromCache) {
        console.warn('Serveur injoignable : catalogue et magasins restitués depuis le cache local.');
        setUsingCachedData(true);
        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          hasSupabaseSession().then((live) => {
            if (!live) setSessionExpired(true);
          }).catch(() => {});
        }
      } else {
        setUsingCachedData(false);
        setSessionExpired(false);
      }
      const storesData = get(0);
      if (storesData) {
        const stores = norm(storesData);
        setStores(stores);
        if (stores.length > 0) {
          const userStoreId = currentUser.storeId;
          const match = stores.find(s => s._id === userStoreId || s.id === userStoreId);
          setActiveStoreId(match ? (match._id || match.id) : (stores[0]._id || stores[0].id));
        }
      }
      if (get(1)) {
        setAllProducts(norm(get(1)));
        const prodCats = get(1).map(p => p.category).filter(Boolean);
        const dbCats = Array.isArray(get(14))
          ? get(14).map(c => (typeof c === 'string' ? c : c?.name)).filter(Boolean)
          : [];
        setCategories([...new Set([...dbCats, ...prodCats])]);
      } else if (Array.isArray(get(14))) {
        const dbCats = get(14).map(c => (typeof c === 'string' ? c : c?.name)).filter(Boolean);
        setCategories([...new Set(dbCats)]);
      }
      if (get(2)) setAllSales(norm(get(2)));
      if (get(3)) setUsers(norm(get(3)));
      if (get(4)) setTransfers(norm(get(4)));
      if (get(5)) setStockEntries(norm(get(5)));
      if (get(6)) setCustomers(norm(get(6)));
      if (get(7)) setCustomerTransactions(norm(get(7)));
      if (get(8)) setBreakages(norm(get(8)));
      if (get(9)) setRepackagings(norm(get(9)));
      if (get(10)) setCompanySettings(get(10));
      if (get(11)) setExpenses(norm(get(11)));
      if (get(12)) setVersements(norm(get(12)));
      if (get(13)) setCashReports(norm(get(13)));

      results.forEach((r, i) => {
        if (r.status === 'rejected') console.warn(`loadData[${sources[i][0]}] a échoué :`, r.reason?.message);
      });
    };

    loadData();
  }, [currentUser]);


  /* ── Mise à jour en direct ────────────────────────────────────────────────
   *
   * Sans cela, l'écran restait figé sur l'état du moment de la connexion :
   * une vente encaissée au comptoir n'apparaissait pas chez le gérant, et deux
   * caissières pouvaient vendre le même dernier article. Les changements
   * arrivent par WebSocket, déjà filtrés par la RLS.
   */
  const [liveStatus, setLiveStatus] = useState('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const syncInFlightRef = useRef(false);

  // Synchronisation silencieuse de toutes les données métier (anti-chevauchement)
  const syncAllData = useCallback(async ({ silent = true } = {}) => {
    if (!currentUser || syncInFlightRef.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    syncInFlightRef.current = true;
    if (!silent) setIsSyncing(true);
    try {
      const live = await hasSupabaseSession();
      if (!live) {
        setSessionExpired(true);
        return;
      }
      setSessionExpired(false);
      const results = await Promise.allSettled([
        fetchStores(),
        fetchProducts(),
        fetchSales(),
        fetchTransfers(),
        fetchStockEntries(),
        fetchCustomers(),
        fetchCustomerTransactions(),
        fetchExpenses(),
        fetchVersements(),
        fetchCashReports(),
        fetchBreakages(),
        fetchRepackagings(),
      ]);
      const ok = (i) => (results[i].status === 'fulfilled' && results[i].value ? results[i].value : null);

      if (ok(0)) setStores(norm(ok(0)));
      if (ok(1)) {
        const prods = norm(ok(1));
        setAllProducts(prods);
        putCache('products', ok(1)).catch(() => {});
      }
      if (ok(2)) setAllSales(norm(ok(2)));
      if (ok(3)) setTransfers(norm(ok(3)));
      if (ok(4)) setStockEntries(norm(ok(4)));
      if (ok(5)) setCustomers(norm(ok(5)));
      if (ok(6)) setCustomerTransactions(norm(ok(6)));
      if (ok(7)) setExpenses(norm(ok(7)));
      if (ok(8)) setVersements(norm(ok(8)));
      if (ok(9)) setCashReports(norm(ok(9)));
      if (ok(10)) setBreakages(norm(ok(10)));
      if (ok(11)) setRepackagings(norm(ok(11)));

      if (results.some((r) => r.status === 'fulfilled' && r.value)) {
        setUsingCachedData(false);
        setLastSyncedAt(new Date());
      }
    } catch (err) {
      console.warn('Synchronisation automatique :', err?.message);
    } finally {
      syncInFlightRef.current = false;
      if (!silent) setIsSyncing(false);
    }
  }, [currentUser]);

  // Synchro automatique toutes les 15 s (onglet visible) + au retour d'onglet / retour internet
  React.useEffect(() => {
    if (!currentUser) return undefined;
    setLastSyncedAt(new Date());

    const INTERVAL_MS = 15000;
    const intervalId = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      syncAllData({ silent: true });
    }, INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncAllData({ silent: true });
      }
    };
    const onOnline = () => {
      syncAllData({ silent: true });
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    };
  }, [currentUser, syncAllData]);

  React.useEffect(() => {
    if (!currentUser) return undefined;
    let stop = () => { };
    let cancelled = false;

    // Une ressource composée est rechargée entière : reconstruire une vente à
    // partir d'événements séparés sur trois tables donnerait un état faux au
    // premier message manqué.
    const pending = new Set();
    let timer = null;
    const reloadComposed = (key) => {
      pending.add(key);
      clearTimeout(timer);
      // Une vente émet plusieurs événements d'affilée (en-tête, lignes,
      // règlements) : on attend qu'ils soient tous passés.
      timer = setTimeout(async () => {
        const todo = [...pending];
        pending.clear();
        for (const k of todo) {
          try {
            if (k === 'sales') setAllSales(norm(await fetchSales()));
            else if (k === 'transfers') setTransfers(norm(await fetchTransfers()));
            else if (k === 'stockEntries') setStockEntries(norm(await fetchStockEntries()));
          } catch (err) { console.warn(`temps réel [${k}] :`, err?.message); }
        }
      }, 400);
    };

    const applyRow = ({ table, event, row, old }) => {
      const id = row?.id ?? old?.id;
      if (!id) return;
      const upsert = (setter) => setter((prev) => {
        if (event === 'DELETE') return prev.filter((x) => x.id !== id);
        const next = { ...row, id };
        return prev.some((x) => x.id === id)
          ? prev.map((x) => (x.id === id ? { ...x, ...next } : x))
          : [...prev, next];
      });
      switch (table) {
        case 'stores': return upsert(setStores);
        case 'products': return upsert(setAllProducts);
        case 'customers': return upsert(setCustomers);
        case 'customer_transactions':
          return setCustomerTransactions((prev) => {
            if (event === 'DELETE') return prev.filter((x) => String(x.id) !== String(id));
            const next = { ...row, id };
            const cleaned = prev.filter((x) => {
              if (String(x.id) === String(id)) return true;
              if (
                String(x.id).startsWith('local-dep-') &&
                x.reference &&
                next.reference &&
                String(x.reference) === String(next.reference)
              ) {
                return false;
              }
              return true;
            });
            return cleaned.some((x) => String(x.id) === String(id))
              ? cleaned.map((x) => (String(x.id) === String(id) ? { ...x, ...next } : x))
              : [next, ...cleaned];
          });
        case 'expenses': return upsert(setExpenses);
        case 'versements': return upsert(setVersements);
        case 'cash_reports': return upsert(setCashReports);
        case 'breakages': return upsert(setBreakages);
        case 'repackagings': return upsert(setRepackagings);
        case 'profiles': return upsert(setUsers);
        // Les catégories sont déduites du catalogue côté écran : c'est le
        // changement des produits qui les met à jour, pas cette table.
        default: return undefined;
      }
    };

    hasSupabaseSession().then((live) => {
      if (!live || cancelled) return;
      stop = subscribeToChanges({
        onRow: applyRow,
        onComposed: reloadComposed,
        onStatus: setLiveStatus,
      });
    });

    return () => { cancelled = true; clearTimeout(timer); stop(); };
  }, [currentUser]);

  // Hydrate per-cashier cash fund state whenever the logged-in user changes
  React.useEffect(() => {
    if (currentUser) {
      const keyPrefix = `cashFund_${activeStoreId}_${currentUser.id}_`;
      setInitialCashFund(parseFloat(localStorage.getItem(keyPrefix + 'initialCashFund')) || 0);
      setIsCashFundInitialized(localStorage.getItem(keyPrefix + 'isCashFundInitialized') === 'true');
      setCashInitializationDate(localStorage.getItem(keyPrefix + 'cashInitializationDate') || null);
      setLastClosingBalance(parseFloat(localStorage.getItem(keyPrefix + 'lastClosingBalance')) || 0);
    } else {
      setInitialCashFund(0);
      setIsCashFundInitialized(false);
      setCashInitializationDate(null);
      setLastClosingBalance(0);
    }
  }, [currentUser, activeStoreId]);

  // Auto-repair script: if the user's current session is initialized with an old date (due to the previous bug),
  // snap it to their actual most recent closure date so they don't see historical expenses.
  React.useEffect(() => {
    if (currentUser && cashReports.length > 0 && isCashFundInitialized && cashInitializationDate) {
      const sortedReports = [...cashReports].sort((a, b) => new Date(b.date) - new Date(a.date));
      const myLastReport = sortedReports.find(r => r.cashier === (currentUser?.name || 'Inconnu') && String(r.storeId) === String(activeStoreId));

      if (myLastReport) {
        const initTime = new Date(cashInitializationDate).getTime();
        const lastReportTime = new Date(myLastReport.date).getTime();
        // If the session claims to have started BEFORE the last closure, it's the bug.
        if (initTime < lastReportTime) {
          console.warn("Auto-repairing cashInitializationDate from", cashInitializationDate, "to", myLastReport.date);
          setCashInitializationDate(myLastReport.date);
          localStorage.setItem(`cashFund_${activeStoreId}_${currentUser.id}_cashInitializationDate`, myLastReport.date);
        }
      }
    }
  }, [currentUser, activeStoreId, cashReports, isCashFundInitialized, cashInitializationDate]);

  const toggleTheme = useCallback(() => {
    setTheme(prev => {
      const next = prev === 'light' ? 'dark' : 'light';
      localStorage.setItem('theme', next);
      return next;
    });
  }, []);

  // Apply theme to document element
  React.useEffect(() => {
    const root = window.document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(theme);
  }, [theme]);

  const refreshProducts = useCallback(async () => {
    try {
      const data = await fetchProducts();
      if (data) {
        const normalized = norm(data);
        setAllProducts(normalized);
        putCache('products', normalized);
      }
    } catch (e) {
      console.warn('Erreur lors du rafraîchissement des produits:', e);
    }
  }, [norm]);

  const refreshSales = useCallback(async () => {
    try {
      const data = await fetchSales();
      if (data) {
        const norm = (arr) => arr.map(i => ({ ...i, id: i._id || i.id }));
        setAllSales(norm(data));
      }
    } catch (e) {
      console.warn('Erreur lors du rafraîchissement des ventes:', e);
    }
  }, []);

  const refreshTransfers = useCallback(async () => {
    try {
      const data = await fetchTransfers();
      if (data) {
        setTransfers(norm(data));
      }
    } catch (e) {
      console.warn('Erreur lors du rafraîchissement des transferts:', e);
    }
  }, [norm]);

  const refreshCustomers = useCallback(async () => {
    try {
      const [custData, txData] = await Promise.all([
        fetchCustomers(),
        fetchCustomerTransactions(),
      ]);
      if (custData) setCustomers(norm(custData));
      if (txData) setCustomerTransactions(norm(txData));
    } catch (e) {
      console.warn('Erreur lors du rafraîchissement des clients:', e);
    }
  }, [norm]);

  // Filter products and sales for the active store with robust store ID comparison
  const isSameStore = useCallback((itemStoreId, activeId) => {
    if (!itemStoreId || !activeId) return true;
    const sId = String(itemStoreId._id || itemStoreId.id || itemStoreId);
    const aId = String(activeId._id || activeId.id || activeId);
    if (sId === aId) return true;
    if (sId === '1' || sId === '2') {
      const idx = parseInt(sId, 10) - 1;
      if (stores[idx] && String(stores[idx]._id || stores[idx].id) === aId) return true;
    }
    return false;
  }, [stores]);

  const products = allProducts.filter(p => isSameStore(p.storeId, activeStoreId));
  const sales = allSales.filter(s => isSameStore(s.storeId, activeStoreId));

  // Sync activeStoreId whenever the logged-in user changes
  React.useEffect(() => {
    if (currentUser?.storeId) {
      setActiveStoreId(currentUser.storeId);
      setCart([]);
    }
  }, [currentUser]);
  const addUser = useCallback((user) => {
    // When server returns user, it has _id. Map it to id for legacy component compat.
    const normalized = { ...user, id: user._id || user.id, isActive: user.isActive ?? true };
    setUsers(prev => [...prev, normalized]);
  }, []);

  const updateUser = useCallback((id, updates) => {
    // id can be _id string or numeric id
    setUsers(prev => prev.map(u =>
      (String(u._id) === String(id) || String(u.id) === String(id)) ? { ...u, ...updates } : u
    ));
  }, []);

  const toggleUserStatus = useCallback((id) => {
    setUsers(prev => prev.map(u =>
      (String(u._id) === String(id) || String(u.id) === String(id)) ? { ...u, isActive: !(u.isActive !== false) } : u
    ));
  }, []);

  const addStore = useCallback((store) => {
    // Server returns store with _id. Map to id for legacy compat.
    const normalized = { ...store, id: store._id || store.id };
    setStores(prev => [...prev, normalized]);
  }, []);

  const switchStore = useCallback((id) => {
    setActiveStoreId(id);
    setCart([]); // Clear cart when switching stores
  }, []);

  const updateStore = useCallback((id, updates) => {
    setStores(prev => prev.map(s => s.id === id ? { ...s, ...updates } : s));
  }, []);

  const deleteStore = useCallback((id) => {
    if (stores.length <= 1) return; // Don't delete the last store
    setStores(prev => prev.filter(s => s.id !== id));
    setAllProducts(prev => prev.filter(p => p.storeId !== id));
    setAllSales(prev => prev.filter(s => s.storeId !== id));
    setUsers(prev => prev.filter(u => u.storeId !== id));
    if (activeStoreId === id) setActiveStoreId(stores.find(s => s.id !== id).id);
  }, [activeStoreId, stores]);

  const addCategory = useCallback((category) => {
    const trimmed = String(category || '').trim();
    if (!trimmed) return;
    setCategories(prev => prev.includes(trimmed) ? prev : [...prev, trimmed]);
  }, []);

  const renameCategory = useCallback((oldName, newName) => {
    const oldTrimmed = String(oldName || '').trim();
    const newTrimmed = String(newName || '').trim();
    if (!oldTrimmed || !newTrimmed || oldTrimmed === newTrimmed) return;

    setCategories(prev => {
      const mapped = prev.map(c => c === oldTrimmed ? newTrimmed : c);
      return [...new Set(mapped)];
    });

    setAllProducts(prev => {
      const updated = prev.map(p =>
        String(p.category || '').trim() === oldTrimmed
          ? { ...p, category: newTrimmed }
          : p
      );
      putCache('products', updated);
      return updated;
    });
  }, []);

  const removeCategory = useCallback((catName, reassignTo = '') => {
    const catTrimmed = String(catName || '').trim();
    const nextCat = String(reassignTo || '').trim();
    if (!catTrimmed) return;

    setCategories(prev => {
      const filtered = prev.filter(c => c !== catTrimmed);
      if (nextCat && !filtered.includes(nextCat)) {
        return [...filtered, nextCat];
      }
      return filtered;
    });

    setAllProducts(prev => {
      const updated = prev.map(p =>
        String(p.category || '').trim() === catTrimmed
          ? { ...p, category: nextCat }
          : p
      );
      putCache('products', updated);
      return updated;
    });
  }, []);

  const addProduct = useCallback((product) => {
    const hasServerId = product.id || product._id;
    const targetStoreId = product.storeId || activeStoreId;
    const minP = product.minPrice !== undefined ? product.minPrice : product.price;

    const mainProduct = {
      ...product,
      id: product._id || product.id || (Date.now()),
      minPrice: minP,
      storeId: targetStoreId,
      physicalStock: product.physicalStock ?? product.stock
    };

    // Créer également la référence avec un stock de 0 dans tous les autres magasins s'ils n'en disposent pas
    const otherStoreProducts = (stores || [])
      .filter(s => String(s.id) !== String(targetStoreId))
      .map((s, idx) => ({
        ...product,
        id: `clone-${Date.now()}-${idx}-${s.id}`,
        minPrice: minP,
        storeId: s.id,
        stock: product.isNonInventory ? 0 : 0,
        physicalStock: product.isNonInventory ? 0 : 0
      }));

    setAllProducts(prev => {
      // Filtrer pour éviter les doublons si déjà existant dans un autre magasin
      const existingKeySet = new Set(prev.map(p => `${p.name.toLowerCase().trim()}_${String(p.storeId)}`));
      const toAdd = [mainProduct];

      otherStoreProducts.forEach(op => {
        const key = `${op.name.toLowerCase().trim()}_${String(op.storeId)}`;
        if (!existingKeySet.has(key)) {
          toAdd.push(op);
        }
      });

      return [...prev, ...toAdd];
    });
  }, [activeStoreId, stores]);

  // Réplication en masse des articles d'un magasin source vers tous les autres magasins (stock à 0, sans écraser l'existant)
  const replicateStoreProducts = useCallback((sourceStoreIdentifier) => {
    // Identifier peut être un nom ("Mokolo") ou un ID
    const sourceStore = (stores || []).find(s =>
      String(s.id) === String(sourceStoreIdentifier) ||
      (s.name && s.name.toLowerCase().trim() === String(sourceStoreIdentifier).toLowerCase().trim()) ||
      (s.name && s.name.toLowerCase().includes(String(sourceStoreIdentifier).toLowerCase().trim()))
    );

    if (!sourceStore) {
      console.warn(`Magasin source "${sourceStoreIdentifier}" non trouvé.`);
      return { success: false, message: `Magasin "${sourceStoreIdentifier}" introuvable.` };
    }

    const otherStores = (stores || []).filter(s => String(s.id) !== String(sourceStore.id));
    if (otherStores.length === 0) {
      return { success: false, message: 'Aucun autre magasin vers lequel répliquer.' };
    }

    let addedCount = 0;

    setAllProducts(prev => {
      // Articles du magasin source
      const sourceProducts = prev.filter(p => isSameStore(p.storeId, sourceStore.id));
      if (sourceProducts.length === 0) return prev;

      // Map des images source par nom pour synchroniser les articles existants
      const sourceImageMap = new Map();
      sourceProducts.forEach(sp => {
        if (sp.image || sp.image_path) {
          sourceImageMap.set((sp.name || '').toLowerCase().trim(), {
            image: sp.image || sp.image_path,
            image_path: sp.image_path || sp.imagePath || null,
          });
        }
      });

      // Synchroniser les images sur les articles existants dans les autres magasins qui n'en ont pas
      const updatedPrev = prev.map(p => {
        const norm = (p.name || '').toLowerCase().trim();
        if ((!p.image && !p.image_path) && sourceImageMap.has(norm)) {
          const imgInfo = sourceImageMap.get(norm);
          return { ...p, image: imgInfo.image, image_path: imgInfo.image_path, imagePath: imgInfo.image_path };
        }
        return p;
      });

      // Clés existantes dans toute la base (name + storeId)
      const existingMap = new Set(prev.map(p => `${(p.name || '').toLowerCase().trim()}_${String(p.storeId)}`));
      const newItems = [];

      otherStores.forEach(targetStore => {
        sourceProducts.forEach(sp => {
          const key = `${(sp.name || '').toLowerCase().trim()}_${String(targetStore.id)}`;
          if (!existingMap.has(key)) {
            existingMap.add(key);
            addedCount++;
            newItems.push({
              ...sp,
              id: `repl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              storeId: targetStore.id,
              stock: sp.isNonInventory ? 0 : 0,
              physicalStock: sp.isNonInventory ? 0 : 0,
            });
          }
        });
      });

      const updated = [...updatedPrev, ...newItems];
      // Mettre à jour le cache local pour persister immédiatement
      putCache('products', updated);

      // Si Supabase / API est connecté, insérer également en base distante
      if (newItems.length > 0) {
        apiImportProducts(newItems).catch(err => {
          console.warn('Persistance distante des articles répliqués différée :', err.message);
        });
      }

      // Synchroniser également les images distantes dans Supabase
      apiSyncProductImages().catch(err => {
        console.warn('Synchronisation distante des images différée :', err.message);
      });

      return updated;
    });

    return {
      success: true,
      count: addedCount,
      sourceName: sourceStore.name,
      targetCount: otherStores.length
    };
  }, [stores, isSameStore]);


  const updateProduct = useCallback((id, updates, options = {}) => {
    setAllProducts(prev => {
      const target = prev.find(p => p._id === id || p.id === id);
      const productName = updates.name || target?.name;

      return prev.map(p => {
        if (p._id === id || p.id === id) {
          return { ...p, ...updates };
        }
        // Si c'est le même article dans un autre magasin :
        if (productName && p.name === productName) {
          const propagated = {};
          // L'image d'un article s'applique AUTOMATIQUEMENT à tous les magasins
          if (updates.image !== undefined) propagated.image = updates.image;
          if (updates.imagePath !== undefined) propagated.imagePath = updates.imagePath;
          if (updates.image_path !== undefined) propagated.image_path = updates.image_path;

          // Les prix et métadonnées ne se propagent que si applyToAllStores est coché
          if (options.applyToAllStores) {
            if (updates.price !== undefined) propagated.price = updates.price;
            if (updates.cost !== undefined) propagated.cost = updates.cost;
            if (updates.minPrice !== undefined) propagated.minPrice = updates.minPrice;
            if (updates.category !== undefined) propagated.category = updates.category;
            if (updates.designation !== undefined) propagated.designation = updates.designation;
          }
          if (Object.keys(propagated).length > 0) {
            return { ...p, ...propagated };
          }
        }
        return p;
      });
    });
  }, []);

  const bulkUpdateProductPrices = useCallback((updatedProducts = []) => {
    if (!updatedProducts || updatedProducts.length === 0) return;
    const map = new Map();
    for (const p of updatedProducts) {
      if (p.id) map.set(String(p.id), p);
      if (p._id) map.set(String(p._id), p);
      if (p.storeId && p.name) map.set(`${p.storeId}_${p.name}`, p);
    }

    setAllProducts(prev => prev.map(p => {
      const hit = map.get(String(p.id)) || map.get(String(p._id)) || map.get(`${p.storeId}_${p.name}`);
      if (hit) {
        return {
          ...p,
          price: hit.price !== undefined ? hit.price : p.price,
          cost: hit.cost !== undefined ? hit.cost : p.cost,
          minPrice: hit.minPrice !== undefined ? hit.minPrice : (p.minPrice ?? hit.price),
        };
      }
      return p;
    }));
  }, []);

  const deleteProduct = useCallback((id) => {
    setAllProducts(prev => prev.filter(p => p._id !== id && p.id !== id));
  }, []);

  const bulkUpdateStock = useCallback((items, entryMeta = {}) => {
    setAllProducts(prev => prev.map(p => {
      // Match by either MongoDB string id or legacy numeric id
      const entry = items.find(item => String(item.productId) === String(p._id) || String(item.productId) === String(p.id));
      if (entry) {
        // Les prix du catalogue (achat/vente) sont volontairement préservés lors d'une entrée de marchandise
        return {
          ...p,
          stock: p.stock + Number(entry.quantity || 0),
          physicalStock: (p.physicalStock ?? p.stock) + Number(entry.quantity || 0),
        };
      }
      return p;
    }));
    // Only record a local stock entry when not told to skip (e.g. server already created it)
    if (!entryMeta.skipEntry) {
      setStockEntries(prev => [{
        id: Date.now(),
        reference: entryMeta.reference || `ENT-${String(prev.length + 1).padStart(4, '0')}`,
        date: new Date().toISOString(),
        supplier: entryMeta.supplier || 'Non spécifié',
        noteNumber: entryMeta.noteNumber || '',
        storeId: entryMeta.storeId || activeStoreId,
        items: items.map(item => ({ ...item })),
        totalCost: items.reduce((sum, i) => sum + (Number(i.quantity || 0) * Number(i.cost || 0)), 0),
        createdBy: entryMeta.createdBy || currentUser?.name || 'Manager',
      }, ...prev]);
    }
  }, [activeStoreId, currentUser]);

  const addStockEntry = useCallback((entry) => {
    const items = entry.items || [];
    const computedTotalCost = items.reduce(
      (sum, item) => sum + (Number(item.quantity || 0) * Number(item.cost || 0)),
      0
    );
    const normalized = {
      ...entry,
      id: entry._id || entry.id,
      date: entry.date || new Date().toISOString(),
      totalCost: entry.totalCost && Number(entry.totalCost) > 0 ? Number(entry.totalCost) : computedTotalCost,
    };
    setStockEntries(prev => [normalized, ...prev.filter(e => e.id !== normalized.id)]);
    // Ne pas écraser les prix d'achat/vente du catalogue lors d'une entrée (ex. achat promotionnel fournisseur)
  }, []);

  const cancelStockEntry = useCallback(async (entryId, options = {}) => {
    // 1. Trouver le bon d'entrée immédiatement
    const entryToCancel = stockEntries.find(e => String(e.id) === String(entryId) || String(e._id) === String(entryId));
    if (!entryToCancel || entryToCancel.status === 'cancelled') {
      return;
    }
    assertCancellable(entryToCancel); // Sécurité : interdit après 24 h

    const cancellingUser = options.cancelledBy || currentUser?.name || 'Inconnu';
    const nowIso = new Date().toISOString();

    // 2. Persister d'abord côté Supabase / API pour garantir la cohérence et éviter toute double déduction
    await apiCancelStockEntry(entryToCancel.id || entryId, { cancelledBy: cancellingUser });

    // 3. Mettre à jour l'état local des bons d'entrée
    setStockEntries(prev => prev.map(e => (String(e.id) === String(entryId) || String(e._id) === String(entryId))
      ? { ...e, status: 'cancelled', cancelledAt: nowIso, cancelledBy: cancellingUser }
      : e
    ));

    // 4. Déduire immédiatement les quantités des articles du stock théorique et physique localement
    const items = entryToCancel.items || [];
    setAllProducts(pPrev => pPrev.map(p => {
      const item = items.find(i =>
        String(i.productId || i.product_id) === String(p.id) ||
        String(i.productId || i.product_id) === String(p._id) ||
        ((i.name || '').toLowerCase().trim() === (p.name || '').toLowerCase().trim() && String(p.storeId) === String(entryToCancel.storeId))
      );
      if (item && !p.isNonInventory) {
        const qty = Number(item.quantity) || 0;
        return {
          ...p,
          stock: Math.max(0, (Number(p.stock) || 0) - qty),
          physicalStock: Math.max(0, (Number(p.physicalStock ?? p.stock) || 0) - qty),
        };
      }
      return p;
    }));

    // 5. Resynchroniser les produits depuis le serveur
    try {
      await refreshProducts();
    } catch (err) {
      console.warn('Erreur lors du rafraîchissement des produits après annulation:', err.message);
    }
  }, [stockEntries, currentUser, refreshProducts]);

  // NOUVEAU: Déclaration de casse
  const declareBreakage = useCallback((productId, quantity, reason, storeIdOverride = null) => {
    const targetStoreId = storeIdOverride || activeStoreId;
    let sourceProduct = null;
    let breakageRecord = null;
    let newProductName = "";

    setAllProducts(prev => {
      const newProducts = [...prev];
      const productIndex = newProducts.findIndex(p => String(p._id || p.id) === String(productId));

      if (productIndex !== -1) {
        sourceProduct = { ...newProducts[productIndex] };
        const effectiveStoreId = targetStoreId || sourceProduct.storeId;
        // Déduire le stock du produit d'origine
        newProducts[productIndex] = {
          ...sourceProduct,
          stock: Math.max(0, Number(sourceProduct.stock || 0) - quantity),
          physicalStock: Math.max(0, Number(sourceProduct.physicalStock ?? sourceProduct.stock ?? 0) - quantity)
        };

        newProductName = `[Casse] ${sourceProduct.name}`;

        // Chercher si le produit dérivé "Casse" existe déjà dans ce magasin
        const breakageProductIndex = newProducts.findIndex(
          p => p.name === newProductName && String(p.storeId) === String(effectiveStoreId)
        );

        if (breakageProductIndex !== -1) {
          newProducts[breakageProductIndex] = {
            ...newProducts[breakageProductIndex],
            stock: Number(newProducts[breakageProductIndex].stock || 0) + quantity,
            physicalStock: Number(newProducts[breakageProductIndex].physicalStock ?? newProducts[breakageProductIndex].stock ?? 0) + quantity
          };
        } else {
          // Créer le produit dérivé "Casse" avec un id temporaire (sera rafraîchi depuis le serveur)
          newProducts.push({
            id: `local-${Date.now()}`,
            name: newProductName,
            category: 'Cartons Cassés',
            price: sourceProduct.price,
            cost: sourceProduct.cost,
            stock: quantity,
            physicalStock: quantity,
            minStock: 0,
            storeId: effectiveStoreId,
            isBreakage: true,
            sourceProductId: productId
          });
        }
      }
      return newProducts;
    });

    if (sourceProduct) {
      breakageRecord = {
        id: `brk-${Date.now()}`,
        date: new Date().toISOString(),
        productId,
        productName: sourceProduct.name,
        quantity,
        reason,
        storeId: targetStoreId || sourceProduct.storeId,
        createdBy: currentUser?.name || 'Manager',
        costValue: Number(sourceProduct.cost || 0) * quantity
      };
      setBreakages(prev => [breakageRecord, ...prev]);

      // S'assurer que la catégorie "Cartons Cassés" existe
      setCategories(prev => prev.includes('Cartons Cassés') ? prev : [...prev, 'Cartons Cassés']);
    }
    return breakageRecord;
  }, [activeStoreId, currentUser]);

  // NOUVEAU: Création d'un reconditionnement en sacs (1 produit ou plusieurs produits groupés)
  const createRepackaging = useCallback((arg1, brokenQty, newProductName, newProductQty, defaultPrice, storeIdOverride = null) => {
    const isBatchObj = arg1 && typeof arg1 === 'object' && !Array.isArray(arg1);
    const effectiveNewName = isBatchObj ? arg1.newProductName : newProductName;
    const effectiveNewQty = Math.max(1, parseInt(isBatchObj ? arg1.newProductQty : newProductQty, 10) || 1);
    const effectiveDefaultPrice = Number((isBatchObj ? arg1.defaultPrice : defaultPrice) || 0);
    const targetStoreId = (isBatchObj ? arg1.storeId : storeIdOverride) || activeStoreId;

    const rawSources = isBatchObj && Array.isArray(arg1.sources) && arg1.sources.length > 0
      ? arg1.sources
      : [{ productId: arg1, quantity: Math.max(1, parseInt(brokenQty, 10) || 1) }];

    let repackingRecord = null;

    setAllProducts(prev => {
      const newProducts = [...prev];
      let effectiveStoreId = targetStoreId;
      let totalCostValue = 0;
      let totalBrokenQty = 0;
      const deductedSources = [];

      for (const src of rawSources) {
        const pid = src.productId || src.id;
        const qty = Math.max(1, parseInt(src.quantity, 10) || 1);
        const idx = newProducts.findIndex(p => String(p._id || p.id) === String(pid));
        if (idx !== -1) {
          const srcProd = newProducts[idx];
          if (!effectiveStoreId) effectiveStoreId = srcProd.storeId;
          newProducts[idx] = {
            ...srcProd,
            stock: Math.max(0, Number(srcProd.stock || 0) - qty),
            physicalStock: Math.max(0, Number(srcProd.physicalStock ?? srcProd.stock ?? 0) - qty),
          };
          totalCostValue += Number(srcProd.cost || 0) * qty;
          totalBrokenQty += qty;
          deductedSources.push({
            productId: srcProd.id,
            name: srcProd.name,
            quantity: qty,
          });
        }
      }

      if (deductedSources.length > 0) {
        const costPerNewUnit = effectiveNewQty > 0 ? totalCostValue / effectiveNewQty : 0;
        const targetNorm = String(effectiveNewName || '').trim().toLowerCase();
        const newProductIndex = newProducts.findIndex(
          p => String(p.name || '').trim().toLowerCase() === targetNorm && String(p.storeId) === String(effectiveStoreId)
        );
        const templateOtherStore = newProducts.find(
          p => String(p.name || '').trim().toLowerCase() === targetNorm
        );

        if (newProductIndex !== -1) {
          newProducts[newProductIndex] = {
            ...newProducts[newProductIndex],
            stock: Number(newProducts[newProductIndex].stock || 0) + effectiveNewQty,
            physicalStock: Number(newProducts[newProductIndex].physicalStock ?? newProducts[newProductIndex].stock ?? 0) + effectiveNewQty,
          };
        } else {
          newProducts.push({
            id: `repack-${Date.now()}`,
            name: templateOtherStore?.name || effectiveNewName,
            designation: templateOtherStore?.designation || templateOtherStore?.name || effectiveNewName,
            category: templateOtherStore?.category || 'Sacs de casses',
            price: effectiveDefaultPrice || Number(templateOtherStore?.price || 0),
            cost: costPerNewUnit,
            stock: effectiveNewQty,
            physicalStock: effectiveNewQty,
            minStock: 0,
            storeId: effectiveStoreId,
            isRepackaged: true,
          });
        }

        const combinedLabel = deductedSources.length === 1
          ? deductedSources[0].name
          : deductedSources.map(s => `${s.quantity}× ${s.name}`).join(' + ');

        repackingRecord = {
          id: `rpk-${Date.now()}`,
          date: new Date().toISOString(),
          sources: deductedSources,
          sourceProductId: deductedSources[0].productId,
          sourceProductName: combinedLabel,
          brokenProductName: combinedLabel,
          sourceQuantity: totalBrokenQty,
          brokenQty: totalBrokenQty,
          targetProductName: effectiveNewName,
          newProductName: effectiveNewName,
          targetQuantity: effectiveNewQty,
          newProductQty: effectiveNewQty,
          storeId: effectiveStoreId,
          createdBy: currentUser?.name || 'Manager',
          totalCostValue,
        };
      }
      return newProducts;
    });

    if (repackingRecord) {
      setRepackagings(prev => [repackingRecord, ...prev]);
      setCategories(prev => prev.includes('Sacs de casses') ? prev : [...prev, 'Sacs de casses']);
    }
    return repackingRecord;
  }, [activeStoreId, currentUser]);

  const addToCart = useCallback((product) => {
    setCart(prev => {
      const existing = prev.find(item => item.productId === product.id);
      if (existing) {
        if (!product.isNonInventory && existing.quantity >= product.stock) return prev;
        return prev.map(item => item.productId === product.id ? { ...item, quantity: item.quantity + 1 } : item);
      }
      if (!product.isNonInventory && product.stock <= 0) return prev;
      return [...prev, {
        productId: product._id || product.id,
        name: product.name,
        designation: product.designation,
        price: product.price,
        quantity: 1,
        storeId: product.storeId,
        storeName: product.storeName || 'Principal',
        isNonInventory: product.isNonInventory,
        isBreakage: product.isBreakage,
        isRepackaged: product.isRepackaged
      }];
    });
  }, []);

  const removeFromCart = useCallback((productId) => {
    setCart(prev => prev.filter(item => item.productId !== productId));
  }, []);

  const updateCartQuantity = useCallback((productId, quantity) => {
    if (quantity <= 0) { setCart(prev => prev.filter(item => item.productId !== productId)); return; }
    setCart(prev => prev.map(item => item.productId === productId ? { ...item, quantity } : item));
  }, []);

  const clearCart = useCallback(() => setCart([]), []);

  const cartTotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);

  const completeSale = useCallback((paymentMethod) => {
    if (cart.length === 0) return null;
    // Compute cashier letter code based on creation order
    const cashierList = [...users].filter(u => u.role === 'cashier').sort((a, b) => a.id - b.id);
    const cashierIdx = cashierList.findIndex(u => u.id === currentUser?.id);
    const cashierCode = cashierIdx >= 0 ? String.fromCharCode(65 + cashierIdx) : '?';
    const newCounter = (invoiceCounters[currentUser?.id] || 0) + 1;
    const invoiceNumber = `${cashierCode}-${String(newCounter).padStart(4, '0')}`;
    const sale = {
      id: allSales.length + 1,
      date: new Date().toISOString(),
      total: cartTotal,
      paymentMethod,
      cashier: currentUser?.name || 'Inconnu',
      cashierCode,
      invoiceNumber,
      storeId: activeStoreId,
      deliveryStatus: 'pending',
      items: cart.map(item => ({ ...item, isDelivered: false, quantityDelivered: 0 })),
    };
    // Decrease stock for each product (except non-inventory)
    setAllProducts(prev => prev.map(p => {
      const cartItem = cart.find(item => item.productId === p._id || item.productId === p.id);
      if (cartItem && !p.isNonInventory) {
        return { ...p, stock: Math.max(0, p.stock - cartItem.quantity) };
      }
      return p;
    }));
    setAllSales(prev => [sale, ...prev]);
    setInvoiceCounters(prev => ({ ...prev, [currentUser?.id]: newCounter }));
    setCart([]);
    return sale;
  }, [cart, cartTotal, currentUser, allSales.length, activeStoreId, invoiceCounters, users]);

  const initializeCashFund = useCallback((amount) => {
    // Retrouver la dernière clôture de ce caissier pour ce magasin (trier par date décroissante pour avoir la plus récente)
    const sortedReports = [...cashReports].sort((a, b) => new Date(b.date) - new Date(a.date));
    const myLastReport = sortedReports.find(r => r.cashier === (currentUser?.name || 'Inconnu') && String(r.storeId) === String(activeStoreId));

    // Si une clôture précédente existe, la nouvelle session démarre exactement à l'heure de cette clôture.
    // Sinon (première ouverture), on démarre au début de la journée (00:00:00) pour inclure tous les dépôts et ventes du jour.
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const startDate = myLastReport ? myLastReport.date : todayStart.toISOString();

    setInitialCashFund(amount);
    setIsCashFundInitialized(true);
    setCashInitializationDate(startDate);
    if (currentUser) {
      const keyPrefix = `cashFund_${activeStoreId}_${currentUser.id}_`;
      localStorage.setItem(keyPrefix + 'initialCashFund', amount);
      localStorage.setItem(keyPrefix + 'isCashFundInitialized', 'true');
      localStorage.setItem(keyPrefix + 'cashInitializationDate', startDate);
    }
  }, [cashReports, currentUser, activeStoreId]);

  const closeCashSession = useCallback((finalBalance, sessionStats = {}) => {
    const reportDate = sessionStats.date || new Date().toISOString();
    const report = {
      id: sessionStats.id || Date.now(),
      date: reportDate,
      createdAt: sessionStats.createdAt || new Date().toISOString(),
      cashier: currentUser?.name || 'Inconnu',
      storeId: activeStoreId,
      ...sessionStats,
      finalBalance
    };

    const hasNewerClosure = cashReports.some(r =>
      r.cashier === (currentUser?.name || 'Inconnu') &&
      String(r.storeId) === String(activeStoreId) &&
      new Date(r.date).getTime() > new Date(reportDate).getTime()
    );

    setCashReports(prev => {
      const next = prev.some(r => String(r.id) === String(report.id))
        ? prev.map(r => String(r.id) === String(report.id) ? { ...r, ...report } : r)
        : [report, ...prev];
      localStorage.setItem('cashReports', JSON.stringify(next));
      return next;
    });

    if (!hasNewerClosure) {
      if (sessionStats.isBackdated) {
        // Clôture en différé d'une journée précédente :
        // On reporte automatiquement le solde final comme fond initial de la session suivante
        // (qui commence juste après la fin de la journée clôturée) sans bloquer la journée en cours.
        const nextInitDate = new Date(new Date(reportDate).getTime() + 1000).toISOString();
        setLastClosingBalance(finalBalance);
        setInitialCashFund(finalBalance);
        setIsCashFundInitialized(true);
        setCashInitializationDate(nextInitDate);
        if (currentUser) {
          const keyPrefix = `cashFund_${activeStoreId}_${currentUser.id}_`;
          localStorage.setItem(keyPrefix + 'lastClosingBalance', finalBalance);
          localStorage.setItem(keyPrefix + 'initialCashFund', finalBalance);
          localStorage.setItem(keyPrefix + 'isCashFundInitialized', 'true');
          localStorage.setItem(keyPrefix + 'cashInitializationDate', nextInitDate);
        }
      } else {
        setLastClosingBalance(finalBalance);
        setIsCashFundInitialized(false);
        setCashInitializationDate(null);
        if (currentUser) {
          const keyPrefix = `cashFund_${activeStoreId}_${currentUser.id}_`;
          localStorage.setItem(keyPrefix + 'lastClosingBalance', finalBalance);
          localStorage.setItem(keyPrefix + 'isCashFundInitialized', 'false');
          localStorage.removeItem(keyPrefix + 'cashInitializationDate');
        }
      }
    }
  }, [currentUser, activeStoreId, cashReports]);

  const addExpense = useCallback((expense) => {
    // If called with server-returned expense (has id from DB), use it directly
    const normalized = {
      date: new Date().toISOString(),
      cashier: currentUser?.name || 'Inconnu',
      storeId: activeStoreId,
      ...expense,
      id: expense._id || expense.id || Date.now(),
    };
    setExpenses(prev =>
      prev.some(e => String(e.id) === String(normalized.id))
        ? prev.map(e => String(e.id) === String(normalized.id) ? { ...e, ...normalized } : e)
        : [normalized, ...prev]
    );
  }, [currentUser, activeStoreId]);

  const addVersement = useCallback((amount) => {
    // amount may be a number (local) or a server-returned versement object
    const isObject = typeof amount === 'object' && amount !== null;
    const normalized = isObject ? {
      date: new Date().toISOString(),
      cashier: currentUser?.name || 'Inconnu',
      storeId: activeStoreId,
      ...amount,
      id: amount._id || amount.id || Date.now(),
    } : {
      id: Date.now(),
      amount,
      date: new Date().toISOString(),
      cashier: currentUser?.name || 'Inconnu',
      storeId: activeStoreId
    };
    setVersements(prev =>
      prev.some(v => String(v.id) === String(normalized.id))
        ? prev.map(v => String(v.id) === String(normalized.id) ? { ...v, ...normalized } : v)
        : [normalized, ...prev]
    );
  }, [currentUser, activeStoreId]);

  const removeExpense = useCallback((id) => {
    setExpenses(prev => prev.filter(e => e.id !== id));
  }, []);

  const removeVersement = useCallback((id) => {
    setVersements(prev => prev.filter(v => v.id !== id));
  }, []);

  // Customer account management
  const addCustomer = useCallback((customerData) => {
    // When called with server-returned customer, use real id/_id
    const newCustomer = {
      balance: 0,
      totalSpent: 0,
      createdAt: new Date().toISOString(),
      ...customerData,
      id: customerData._id || customerData.id || Date.now(),
    };
    setCustomers(prev => [...prev, newCustomer]);
    return newCustomer;
  }, []);

  const addCustomerDeposit = useCallback((customerId, amount, method = 'Espèces', reference, savedTxn = null) => {
    const txn = {
      id: savedTxn?.id || savedTxn?._id || Date.now(),
      customerId,
      type: 'deposit',
      amount: Number(amount),
      method: savedTxn?.method || method,
      date: savedTxn?.date || new Date().toISOString(),
      cashier: savedTxn?.cashier || currentUser?.name || 'Inconnu',
      storeId: savedTxn?.storeId || activeStoreId,
      reference: savedTxn?.reference || reference || `DEPOT-${Date.now()}`,
      status: savedTxn?.status || 'validated',
    };
    setCustomers(prev => prev.map(c =>
      (String(c._id) === String(customerId) || String(c.id) === String(customerId))
        ? { ...c, balance: (Number(c.balance) || 0) + Number(amount) }
        : c
    ));
    setCustomerTransactions(prev =>
      prev.some(x => String(x.id) === String(txn.id))
        ? prev.map(x => String(x.id) === String(txn.id) ? { ...x, ...txn } : x)
        : [txn, ...prev]
    );
    return txn;
  }, [currentUser, activeStoreId]);

  // Calcul unifié de l'état des dépôts clients (solde disponible + statut FIFO de chaque dépôt)
  const customerDepositLedger = useMemo(
    () => computeCustomerDepositLedger(customers, customerTransactions, allSales),
    [customers, customerTransactions, allSales]
  );

  // Réconciliation automatique en arrière-plan vers Supabase si un solde en base était désynchronisé
  const reconciledBalancesRef = React.useRef('');
  React.useEffect(() => {
    const mismatched = customerDepositLedger.enrichedCustomers.filter(
      c => c.id && !String(c.id).startsWith('local-') && Math.abs((Number(c.rawBalance) || 0) - (Number(c.balance) || 0)) > 0.01
    );
    if (mismatched.length === 0) return;
    const signature = mismatched.map(c => `${c.id}:${c.balance}`).join('|');
    if (reconciledBalancesRef.current === signature) return;
    reconciledBalancesRef.current = signature;

    hasSupabaseSession().then(live => {
      if (!live) return;
      reconcileCustomerBalancesInDb(
        mismatched.map(c => ({ id: c.id, balance: c.balance, totalSpent: c.totalSpent }))
      ).catch(err => console.warn('Réconciliation soldes clients différée :', err?.message));
    });
  }, [customerDepositLedger.enrichedCustomers]);

  // Prochain numéro séquentiel global de remboursement (partagé entre toutes les caisses)
  const nextRefundNumber = useMemo(
    () => getNextSequentialRefundNumber(customerTransactions),
    [customerTransactions]
  );

  const refundCustomer = useCallback((customerId, amount, savedTxn = null) => {
    const customer = customerDepositLedger.enrichedCustomers.find(c => String(c._id) === String(customerId) || String(c.id) === String(customerId));
    if (!customer || customer.balance < amount) return null;
    const txn = {
      id: savedTxn?.id || savedTxn?._id || Date.now(),
      customerId,
      type: 'refund',
      amount: -Number(amount),
      method: savedTxn?.method || 'Espèces',
      date: savedTxn?.date || new Date().toISOString(),
      cashier: savedTxn?.cashier || currentUser?.name || 'Inconnu',
      storeId: savedTxn?.storeId || activeStoreId,
      reference: savedTxn?.reference || nextRefundNumber,
    };
    setCustomers(prev => prev.map(c =>
      (String(c._id) === String(customerId) || String(c.id) === String(customerId))
        ? { ...c, balance: Math.max(0, (Number(customer.balance) || 0) - Number(amount)) }
        : c
    ));
    setCustomerTransactions(prev =>
      prev.some(x => String(x.id) === String(txn.id))
        ? prev.map(x => String(x.id) === String(txn.id) ? { ...x, ...txn } : x)
        : [txn, ...prev]
    );
    return txn;
  }, [customerDepositLedger.enrichedCustomers, currentUser, activeStoreId, nextRefundNumber]);

  const cancelCustomerDeposit = useCallback(async (txnId, options = {}) => {
    const targetTxn = customerDepositLedger.enrichedTransactions.find(t => String(t.id) === String(txnId) || String(t._id) === String(txnId));
    if (!targetTxn || targetTxn.type !== 'deposit' || isDepositCancelled(targetTxn)) {
      return;
    }

    assertCancellable(targetTxn); // Sécurité : interdit après 24 h
    const customer = customerDepositLedger.enrichedCustomers.find(c => String(c.id) === String(targetTxn.customerId) || String(c._id) === String(targetTxn.customerId));
    const depositAmount = Math.abs(Number(targetTxn.amount) || 0);
    if (customer && (Number(customer.balance) || 0) < depositAmount) {
      throw new Error(
        `Impossible d'annuler ce dépôt : une partie du montant a déjà été utilisée par le client (solde disponible : ${formatPrice(customer.balance)}).`
      );
    }

    const cancellingUser = options.cancelledBy || currentUser?.name || 'Utilisateur';
    const nowIso = new Date().toISOString();

    // Persister d'abord en base (sans jamais supprimer la facture de dépôt)
    await apiCancelCustomerDeposit(targetTxn.id || txnId, { cancelledBy: cancellingUser });

    // Mettre à jour l'état local (statut annulé, la ligne reste archivée)
    setCustomerTransactions(prev => prev.map(t =>
      (String(t.id) === String(txnId) || String(t._id) === String(txnId))
        ? { ...t, status: 'cancelled', cancelledAt: nowIso, cancelledBy: cancellingUser }
        : t
    ));

    // Déduire le montant du solde du client
    setCustomers(prev => prev.map(c =>
      (String(c.id) === String(targetTxn.customerId) || String(c._id) === String(targetTxn.customerId))
        ? { ...c, balance: Math.max(0, (Number(c.balance) || 0) - depositAmount) }
        : c
    ));
  }, [customerTransactions, customers, currentUser]);

  // Calcul du solde de caisse actuel (Fond Initial + Ventes Espèces + Factures Dépôt + Recouvrements Espèces - Remboursements - Dépenses - Versements)
  const currentCashBalance = useMemo(() => {
    if (!isCashFundInitialized || !cashInitializationDate) return 0;
    const initDate = new Date(cashInitializationDate);

    const cashierSales = allSales.filter(s =>
      s.cashier === currentUser?.name &&
      s.status !== 'cancelled' &&
      (s.paymentMethod === 'Espèces' || s.paymentMethod === 'Mixte') &&
      new Date(s.date) >= initDate
    );
    const cashierExpenses = expenses.filter(e =>
      e.cashier === currentUser?.name &&
      new Date(e.date) >= initDate
    );
    const cashierVersements = versements.filter(v =>
      v.cashier === currentUser?.name &&
      new Date(v.date) >= initDate
    );
    // Factures dépôt clients actives en espèces (hors avoirs d'échange sans entrée d'argent)
    const cashDeposits = customerTransactions.filter(t =>
      t.cashier === currentUser?.name &&
      t.type === 'deposit' &&
      !isDepositCancelled(t) &&
      !isExchangeCreditDeposit(t) &&
      new Date(t.date) >= initDate
    );
    // Paiements de factures impayées (recouvrements) en espèces
    const invoicePayments = customerTransactions.filter(t =>
      t.cashier === currentUser?.name &&
      t.type === 'invoice_payment' &&
      (t.method === 'Espèces' || t.method === 'Mixte' || !t.method) &&
      new Date(t.date) >= initDate
    );
    // Remboursements clients (toujours en espèces)
    const cashRefunds = customerTransactions.filter(t =>
      t.cashier === currentUser?.name &&
      t.type === 'refund' &&
      new Date(t.date) >= initDate
    );

    const totalSales = cashierSales.reduce((sum, s) => sum + (s.cashPaid || s.total), 0);
    const totalExpenses = cashierExpenses.reduce((sum, e) => sum + e.amount, 0);
    const totalVersements = cashierVersements.reduce((sum, v) => sum + v.amount, 0);
    const totalDeposits = cashDeposits.reduce((sum, t) => sum + t.amount, 0);
    const totalInvoicePayments = invoicePayments.reduce((sum, t) => sum + t.amount, 0);
    const totalRefunds = cashRefunds.reduce((sum, t) => sum + Math.abs(t.amount), 0);

    return initialCashFund + totalSales + totalDeposits + totalInvoicePayments - totalExpenses - totalVersements - totalRefunds;
  }, [initialCashFund, isCashFundInitialized, cashInitializationDate, allSales, expenses, versements, currentUser, customerTransactions]);

  // Invoice sale: custom items + customer info + discount + optional account payment + initial partial payment + immediate delivery flag
  const completeInvoiceSale = useCallback((paymentMethod, customItems, customerInfo = {}, discount = 0, accountPayment = 0, initialPayment = null, immediateDelivery = false, splitPayments = null) => {
    if (!customItems || customItems.length === 0) return null;
    const itemsTotal = customItems.reduce((s, i) => s + i.price * i.quantity, 0);
    const finalTotal = itemsTotal - discount;

    const validSplits = Array.isArray(splitPayments)
      ? splitPayments
          .map(p => ({ method: p.method, amount: Math.round((Number(p.amount) || 0) * 100) / 100 }))
          .filter(p => p.amount > 0 && p.method)
      : [];

    // Determine effective payment method label
    let effectiveMethod = paymentMethod;
    let cashPaid = finalTotal; // amount that physically enters the cash drawer / bank / electronic
    let accountUsed = accountPayment;
    if (accountPayment > 0) {
      const remaining = finalTotal - accountPayment;
      if (remaining <= 0) {
        effectiveMethod = 'Compte Client';
        cashPaid = 0;
        accountUsed = finalTotal;
      } else {
        effectiveMethod = 'Mixte';
        cashPaid = remaining;
      }
    }

    if (validSplits.length > 0) {
      cashPaid = Math.round(validSplits.reduce((sum, p) => sum + p.amount, 0) * 100) / 100;
      if (validSplits.length > 1 || accountUsed > 0) {
        effectiveMethod = 'Mixte';
      } else {
        effectiveMethod = validSplits[0].method;
      }
    } else if (initialPayment !== null) {
      cashPaid = initialPayment; // Override with the partial amount actually paid
      if (accountUsed === 0 && initialPayment < finalTotal) {
        effectiveMethod = paymentMethod; // e.g. Espèces, but partial
      }
    }

    const amountPaid = accountUsed + cashPaid;
    const amountDue = finalTotal - amountPaid;
    const paymentStatus = amountDue <= 0 ? 'fully_paid' : (amountPaid > 0 ? 'partial' : 'unpaid');

    // Sort cashiers consistently by creation date (or id as string) so the letter code is stable
    const cashierList = [...users].filter(u => u.role === 'cashier').sort((a, b) => {
      if (a.createdAt && b.createdAt) return new Date(a.createdAt) - new Date(b.createdAt);
      return String(a.id || a._id).localeCompare(String(b.id || b._id));
    });
    const currentUserId = currentUser?.id || currentUser?._id;
    const cashierIdx = cashierList.findIndex(u => String(u.id || u._id) === String(currentUserId));
    const cashierCode = cashierIdx >= 0 ? String.fromCharCode(65 + cashierIdx) : 'X';

    // Compute max counter for THIS cashier by scanning allSales
    let maxCounter = 0;
    const regex = new RegExp(`^${cashierCode}-?(\\d+)\\s*$`, 'i');
    for (const s of allSales) {
      if (s.invoiceNumber) {
        const match = s.invoiceNumber.match(regex);
        if (match) {
          const num = parseInt(match[1], 10);
          if (num > maxCounter) maxCounter = num;
        }
      }
    }
    const invoiceNumber = `${cashierCode}-${String(maxCounter + 1).padStart(4, '0')}`;

    const paymentHistory = [];
    if (accountUsed > 0) {
      paymentHistory.push({
        id: Date.now() + 1,
        date: new Date().toISOString(),
        amount: accountUsed,
        method: 'Compte Client',
        cashier: currentUser?.name || 'Inconnu',
        reference: `PMT-${invoiceNumber}-ACT`
      });
    }
    if (validSplits.length > 0) {
      validSplits.forEach((sp, idx) => {
        paymentHistory.push({
          id: Date.now() + 2 + idx,
          date: new Date().toISOString(),
          amount: sp.amount,
          method: sp.method,
          cashier: currentUser?.name || 'Inconnu',
          reference: `PMT-${invoiceNumber}-${idx + 1}`
        });
      });
    } else if (cashPaid > 0) {
      paymentHistory.push({
        id: Date.now() + 2,
        date: new Date().toISOString(),
        amount: cashPaid,
        method: paymentMethod,
        cashier: currentUser?.name || 'Inconnu',
        reference: `PMT-${invoiceNumber}-CASH`
      });
    }

    const sale = {
      id: allSales.length + 1,
      date: new Date().toISOString(),
      items: customItems.map(item => ({
        ...item,
        ...(item.isPreorder ? { productId: null, storeId: null, storeName: '', isPreorder: true } : {}),
        isDelivered: item.isDelivered ?? false,
        quantityDelivered: item.quantityDelivered ?? 0,
      })),
      itemsTotal,
      discount,
      total: finalTotal,
      paymentMethod: effectiveMethod,
      cashPaid,
      accountPayment,
      cashier: currentUser?.name || 'Inconnu',
      cashierCode,
      invoiceNumber,
      customerName: customerInfo.name || '',
      customerPhone: customerInfo.phone || '',
      customerId: customerInfo.id || null,
      storeId: activeStoreId,
      deliveryStatus: 'pending',
      deliveryUnlocked: immediateDelivery,
      amountPaid,
      amountDue,
      paymentStatus,
      paymentHistory,
    };

    // Deduct from customer balance if account was used (or update totalSpent for identified customer)
    if (customerInfo.id) {
      const usedAmount = accountPayment > 0 ? Math.min(accountPayment, finalTotal) : 0;
      if (usedAmount > 0) {
        const txn = {
          id: `local-dep-${Date.now()}`,
          customerId: customerInfo.id,
          type: 'sale',
          amount: -usedAmount,
          method: 'Compte Client',
          date: sale.date,
          cashier: currentUser?.name || 'Inconnu',
          storeId: activeStoreId,
          reference: invoiceNumber,
        };
        setCustomerTransactions(prev => [txn, ...prev]);
      }
      setCustomers(prev => prev.map(c =>
        String(c.id) === String(customerInfo.id)
          ? {
            ...c,
            balance: Math.max(0, (Number(c.balance) || 0) - usedAmount),
            totalSpent: (Number(c.totalSpent) || 0) + finalTotal,
          }
          : c
      ));
    }

    setAllProducts(prev => prev.map(p => {
      const item = customItems.find(i => !i.isPreorder && i.productId === p.id);
      if (item && !p.isNonInventory) {
        return { ...p, stock: Math.max(0, p.stock - item.quantity) };
      }
      return p;
    }));
    setAllSales(prev => [sale, ...prev]);
    // Note: invoiceCounters is deprecated, numbering is now dynamically computed from allSales
    return sale;
  }, [currentUser, allSales.length, activeStoreId, invoiceCounters, users]);

  const totalRevenue = sales.filter(s => s.status !== 'cancelled' && s.paymentMethod !== 'Reprise Antérieure').reduce((sum, s) => sum + s.total, 0);
  const todaySales = sales.filter(s => s.status !== 'cancelled' && s.paymentMethod !== 'Reprise Antérieure' && new Date(s.date).toDateString() === new Date().toDateString());
  const todayRevenue = todaySales.reduce((sum, s) => sum + s.total, 0);
  const lowStockProducts = products.filter(p => p.stock <= p.minStock);
  const totalStockValue = products.reduce((sum, p) => sum + p.cost * p.stock, 0);
  const activeStore = stores.find(s => s.id === activeStoreId);

  // All products from all stores enriched with storeName — for cashier multi-store POS
  const allCashierProducts = allProducts.map(p => ({
    ...p,
    storeName: stores.find(s => String(s.id) === String(p.storeId?._id || p.storeId?.id || p.storeId))?.name || 'Principal',
  }));

  // Next invoice number for the current cashier — uses same stable sort as completeInvoiceSale
  const _cashierList = users.filter(u => u.role === 'cashier').sort((a, b) => {
    if (a.createdAt && b.createdAt) return new Date(a.createdAt) - new Date(b.createdAt);
    return String(a.id || a._id).localeCompare(String(b.id || b._id));
  });
  const _currentUserId = currentUser?.id || currentUser?._id;
  const _cashierIdx = _cashierList.findIndex(u => String(u.id || u._id) === String(_currentUserId));
  const currentCashierCode = _cashierIdx >= 0 ? String.fromCharCode(65 + _cashierIdx) : 'X';

  // Compute max counter for THIS cashier by scanning allSales
  let _maxCounter = 0;
  const _regex = new RegExp(`^${currentCashierCode}-?(\\d+)\\s*$`, 'i');
  for (const s of allSales) {
    if (s.invoiceNumber) {
      const match = s.invoiceNumber.match(_regex);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > _maxCounter) _maxCounter = num;
      }
    }
  }
  const nextInvoiceNumber = `${currentCashierCode}-${String(_maxCounter + 1).padStart(4, '0')}`;

  // Compute next deposit number for THIS cashier
  let _maxDepCounter = 0;
  const _depRegex = new RegExp(`^DEPOT-${currentCashierCode}-?(\\d+)\\s*$`, 'i');
  for (const t of customerTransactions) {
    if (t.type === 'deposit' && t.reference) {
      const match = t.reference.match(_depRegex);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > _maxDepCounter) _maxDepCounter = num;
      }
    }
  }
  const nextDepositNumber = `DEPOT-${currentCashierCode}-${String(_maxDepCounter + 1).padStart(4, '0')}`;

  // Staff list with their letter codes (Cashiers & Storekeepers)
  // Le tri doit être identique à celui de _cashierList pour garantir
  // des codes stables et cohérents entre les deux calculs.
  const staffWithCodes = users
    .filter(u => u.role === 'cashier' || u.role === 'storekeeper')
    .sort((a, b) => {
      if (a.createdAt && b.createdAt) return new Date(a.createdAt) - new Date(b.createdAt);
      return String(a.id || a._id).localeCompare(String(b.id || b._id));
    })
    .map((u, i) => ({ ...u, staffCode: String.fromCharCode(65 + i) }));

  // Function to validate delivery for a SPECIFIC STORE
  const deliverSale = useCallback((saleId, storeId) => {
    let stockDeductions = {};

    setAllSales(prev => {
      return prev.map(sale => {
        if (String(sale.id) !== String(saleId)) return sale;

        // Marquer les articles de ce magasin comme livrés
        const updatedItems = sale.items.map(item => {
          const itemStoreId = item.storeId || sale.storeId;
          if (!storeId || String(itemStoreId) === String(storeId)) {
            // Déduire du stock physique si ce n'était pas déjà fait et si c'est pas un article hors-stock
            if (!item.isDelivered && !item.isNonInventory) {
              const remaining = Math.max(0, (Number(item.quantity) || 0) - (Number(item.quantityDelivered) || 0));
              if (remaining > 0) {
                stockDeductions[item.productId] = (stockDeductions[item.productId] || 0) + remaining;
              }
            }
            return { ...item, isDelivered: true, quantityDelivered: item.quantity };
          }
          return item;
        });

        // Vérifier si tous les articles de la facture (tous magasins confondus) sont livrés
        const allDelivered = updatedItems.every(i => i.isDelivered || (i.quantityDelivered ?? 0) >= i.quantity);
        const anyDelivered = updatedItems.some(i => i.isDelivered || (i.quantityDelivered ?? 0) > 0);

        return {
          ...sale,
          items: updatedItems,
          deliveryStatus: allDelivered ? 'delivered' : anyDelivered ? 'partially_delivered' : 'pending'
        };
      });
    });

    if (Object.keys(stockDeductions).length > 0) {
      setAllProducts(pPrev => pPrev.map(p => {
        if (stockDeductions[p.id]) {
          return { ...p, physicalStock: Math.max(0, p.physicalStock - stockDeductions[p.id]) };
        }
        return p;
      }));
    }
  }, []);

  // Function to deliver a PARTIAL quantity per article
  const deliverPartial = useCallback((saleId, storeId, deliveries) => {
    let stockUpdates = {};

    setAllSales(prev => prev.map(sale => {
      if (String(sale.id) !== String(saleId)) return sale;

      const updatedItems = (sale.items || []).map(item => {
        // Si un storeId est explicitement fourni et que l'article a un storeId différent, ne pas toucher
        if (storeId && item.storeId && String(item.storeId) !== String(storeId)) return item;

        const delivery = deliveries.find(d =>
          (d.itemId && item.id && String(d.itemId) === String(item.id)) ||
          (!d.itemId && String(d.productId) === String(item.productId || item.id))
        );
        if (!delivery || Number(delivery.qtyNow) <= 0) return item;

        const alreadyDelivered = item.quantityDelivered ?? (item.isDelivered ? item.quantity : 0);
        const qtyToDeliver = Number(delivery.qtyNow);
        const newDelivered = Math.min(item.quantity, alreadyDelivered + qtyToDeliver);
        const isNowDelivered = newDelivered >= item.quantity;

        const pId = item.productId || item.id;
        stockUpdates[pId] = (stockUpdates[pId] || 0) + qtyToDeliver;

        return { ...item, quantityDelivered: newDelivered, isDelivered: isNowDelivered };
      });

      // Recalculate global delivery status
      const allDelivered = updatedItems.length > 0 && updatedItems.every(i => i.isDelivered || (i.quantityDelivered ?? 0) >= i.quantity);
      const anyDelivered = updatedItems.some(i => (i.quantityDelivered ?? 0) > 0 || i.isDelivered);
      const newStatus = allDelivered ? 'delivered' : anyDelivered ? 'partially_delivered' : 'pending';

      return { ...sale, items: updatedItems, deliveryStatus: newStatus };
    }));

    if (Object.keys(stockUpdates).length > 0) {
      setAllProducts(pPrev => pPrev.map(p => {
        if (stockUpdates[p.id] && !p.isNonInventory) {
          return { ...p, physicalStock: Math.max(0, p.physicalStock - stockUpdates[p.id]) };
        }
        return p;
      }));
    }
  }, []);

  // Déplacement interne (rapatriement) vers la boutique de facturation sans marquer l'article comme livré
  const repatriateSaleItems = useCallback((saleId, { destStoreId, performedBy = '', items = [] } = {}) => {
    if (!saleId || !destStoreId || !Array.isArray(items) || items.length === 0) return;
    const nowIso = new Date().toISOString();
    const moves = []; // [{ fromProductId, fromStoreId, name, price, qty }]

    setAllSales((prev) =>
      prev.map((sale) => {
        if (String(sale.id) !== String(saleId)) return sale;
        const nextItems = [];

        (sale.items || []).forEach((item) => {
          const req = items.find(
            (r) =>
              (r.itemId && item.id && String(r.itemId) === String(item.id)) ||
              (!r.itemId &&
                String(r.productId) === String(item.productId || item.id) &&
                (!r.fromStoreId || String(item.storeId) === String(r.fromStoreId)))
          );
          const fromStoreId = item.storeId || sale.storeId;
          if (!req || !fromStoreId || String(fromStoreId) === String(destStoreId)) {
            nextItems.push(item);
            return;
          }

          const ordered = Number(item.quantity || 0);
          const alreadyDelivered = item.isDelivered ? ordered : Number(item.quantityDelivered || 0);
          const undeliveredAtOrigin = Math.max(0, ordered - alreadyDelivered);
          const qty = Math.min(Number(req.qtyNow) || 0, ordered);
          if (qty <= 0) {
            nextItems.push(item);
            return;
          }

          const deductFromOriginPhys = Math.min(qty, undeliveredAtOrigin);

          const destProdMatch = allProducts.find(
            (p) =>
              String(p.storeId) === String(destStoreId) &&
              String(p.name || '').trim().toLowerCase() === String(item.name || '').trim().toLowerCase()
          );

          moves.push({
            fromProductId: item.productId || item.id,
            fromStoreId,
            destProductId: destProdMatch?.id || null,
            name: item.name,
            price: item.price,
            qty,
            deductFromOriginPhys,
          });

          if (qty >= ordered) {
            nextItems.push({
              ...item,
              storeId: destStoreId,
              productId: destProdMatch?.id || item.productId,
              isDelivered: false,
              quantityDelivered: 0,
              originStoreId: item.originStoreId || fromStoreId,
              repatriatedAt: nowIso,
              repatriatedBy: performedBy,
              repatriatedQty: qty,
            });
          } else {
            const newSrcQty = Math.max(1, ordered - qty);
            const convertedFromDelivered = Math.max(0, qty - undeliveredAtOrigin);
            const newSrcDelivered = Math.max(0, alreadyDelivered - convertedFromDelivered);
            nextItems.push({
              ...item,
              quantity: newSrcQty,
              quantityDelivered: newSrcDelivered,
              isDelivered: newSrcDelivered >= newSrcQty && newSrcQty > 0,
            });
            nextItems.push({
              ...item,
              id: `${item.id || item.productId}-rap-${Date.now()}`,
              storeId: destStoreId,
              productId: destProdMatch?.id || item.productId,
              quantity: qty,
              quantityDelivered: 0,
              isDelivered: false,
              originStoreId: item.originStoreId || fromStoreId,
              repatriatedAt: nowIso,
              repatriatedBy: performedBy,
              repatriatedQty: qty,
            });
          }
        });

        const allDel = nextItems.length > 0 && nextItems.every((i) => i.isDelivered || (i.quantityDelivered ?? 0) >= i.quantity);
        const anyDel = nextItems.some((i) => i.isDelivered || (i.quantityDelivered ?? 0) > 0);
        const nextStatus = allDel ? 'delivered' : anyDel ? 'partially_delivered' : 'pending';

        return { ...sale, items: nextItems, deliveryStatus: nextStatus };
      })
    );

    if (moves.length > 0) {
      setAllProducts((pPrev) => {
        let updated = pPrev.map((p) => {
          if (p.isNonInventory) return p;
          let deltaPhys = 0;
          moves.forEach((m) => {
            if (String(p.id) === String(m.fromProductId)) deltaPhys -= m.deductFromOriginPhys;
            if (m.destProductId && String(p.id) === String(m.destProductId)) deltaPhys += m.qty;
          });
          if (deltaPhys === 0) return p;
          const curPhys = Number(p.physicalStock ?? p.stock ?? 0);
          return { ...p, physicalStock: Math.max(0, curPhys + deltaPhys) };
        });

        moves.forEach((m) => {
          if (!m.destProductId) {
            const src = pPrev.find((p) => String(p.id) === String(m.fromProductId));
            updated = [
              ...updated,
              {
                ...(src || {}),
                id: `local-dest-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                storeId: destStoreId,
                name: m.name,
                price: Number(m.price ?? src?.price ?? 0),
                cost: Number(src?.cost ?? 0),
                stock: 0,
                physicalStock: src?.isNonInventory ? 0 : m.qty,
              },
            ];
          }
        });
        return updated;
      });
    }
  }, [allProducts]);

  // Affecter une précommande au magasin qui a reçu le stock (réserve uniquement le stock théorique)
  const assignPreorderToStore = useCallback((saleId, itemId, { storeId, productId } = {}) => {
    if (!saleId || !itemId || !storeId || !productId) return;
    let reservedQty = 0;

    setAllSales((prev) =>
      prev.map((sale) => {
        if (String(sale.id) !== String(saleId)) return sale;
        return {
          ...sale,
          items: (sale.items || []).map((it) => {
            if (String(it.id) !== String(itemId)) return it;
            const ordered = Number(it.quantity || 0);
            const delivered = it.isDelivered ? ordered : Number(it.quantityDelivered || 0);
            reservedQty = Math.max(0, ordered - delivered);
            return {
              ...it,
              storeId,
              productId,
              isPreorder: false,
            };
          }),
        };
      })
    );

    if (reservedQty > 0) {
      setAllProducts((prev) =>
        prev.map((p) => {
          if (String(p.id) === String(productId) && !p.isNonInventory) {
            return { ...p, stock: Math.max(0, Number(p.stock || 0) - reservedQty) };
          }
          return p;
        })
      );
    }
  }, []);

  // Function to cancel a sale and restore stocks
  const cancelSale = useCallback((saleId) => {
    let saleToCancel = null;

    setAllSales(prev => {
      const sale = prev.find(s => s.id === saleId);
      if (!sale || sale.status === 'cancelled') return prev;
      saleToCancel = sale;
      return prev.map(s => s.id === saleId ? { ...s, status: 'cancelled' } : s);
    });

    if (saleToCancel) {
      setAllProducts(pPrev => pPrev.map(p => {
        const item = saleToCancel.items.find(i => i.productId === p.id);
        if (item && !p.isNonInventory) {
          // On restaure le stock théorique
          let newStock = p.stock + item.quantity;
          // On restaure le stock physique uniquement en fonction de ce qui a été réellement sorti
          const qtyAlreadyOut = item.quantityDelivered ?? (item.isDelivered ? item.quantity : 0);
          let newPhysicalStock = p.physicalStock + qtyAlreadyOut;

          return {
            ...p,
            stock: newStock,
            physicalStock: newPhysicalStock
          };
        }
        return p;
      }));

      // Si un dépôt client avait été utilisé sur cette facture, recréditer le solde localement
      const depositUsed = getSaleDepositUsed(saleToCancel);
      if (saleToCancel.customerId || depositUsed > 0) {
        if (saleToCancel.invoiceNumber) {
          setCustomerTransactions(prev =>
            prev.filter(
              t => !((t.type === 'sale' || t.type === 'purchase') && String(t.reference) === String(saleToCancel.invoiceNumber))
            )
          );
        }
        if (saleToCancel.customerId) {
          setCustomers(prev => prev.map(c =>
            String(c.id) === String(saleToCancel.customerId)
              ? {
                ...c,
                balance: (Number(c.balance) || 0) + depositUsed,
                totalSpent: Math.max(0, (Number(c.totalSpent) || 0) - Number(saleToCancel.total || 0)),
              }
              : c
          ));
        }
      }
    }
  }, []);

  const recordInvoicePayment = useCallback((saleId, amount, method) => {
    let newTxn = null;
    let invoicePaymentTxn = null;
    let depositUsageTarget = null;

    setAllSales(prev => prev.map(sale => {
      if (sale.id !== saleId || (sale.amountDue || 0) <= 0) return sale;
      const actualAmount = Math.min(amount, sale.amountDue || sale.total);

      const newAmountPaid = (sale.amountPaid || 0) + actualAmount;
      const newAmountDue = Math.max(0, sale.total - newAmountPaid);
      const newPaymentStatus = newAmountDue <= 0 ? 'fully_paid' : 'partial';

      newTxn = {
        id: Date.now(),
        date: new Date().toISOString(),
        amount: actualAmount,
        method,
        cashier: currentUser?.name || 'Inconnu',
        reference: `PMT-${sale.invoiceNumber}-${(sale.paymentHistory?.length || 0) + 1}`
      };

      if (method === 'Compte Client' && sale.customerId) {
        depositUsageTarget = { customerId: sale.customerId, amount: actualAmount };
        invoicePaymentTxn = {
          id: `local-dep-${Date.now() + 1}`,
          date: new Date().toISOString(),
          customerId: sale.customerId,
          type: 'sale',
          amount: -Math.abs(actualAmount),
          method: 'Compte Client',
          cashier: currentUser?.name || 'Inconnu',
          storeId: sale.storeId,
          reference: sale.invoiceNumber || `REG-${sale.id}`,
        };
      } else {
        // Create an invoice_payment transaction for the cash ledger
        // This will appear in the financial report as a recovery
        invoicePaymentTxn = {
          id: Date.now() + 1,
          date: new Date().toISOString(),
          type: 'invoice_payment',
          amount: actualAmount,
          method: method || 'Espèces',
          cashier: currentUser?.name || 'Inconnu',
          storeId: sale.storeId,
          reference: `REGLEMENT-${sale.invoiceNumber}`,
          // Extra info for the report
          invoiceNumber: sale.invoiceNumber,
          invoiceDate: sale.date,
          customerName: sale.customerName || 'Passager',
        };
      }

      const newHistory = [...(sale.paymentHistory || []), newTxn];
      const newPayments = [...(sale.payments || []), newTxn];

      return {
        ...sale,
        amountPaid: newAmountPaid,
        amountDue: newAmountDue,
        paymentStatus: newPaymentStatus,
        paymentHistory: newHistory,
        payments: newPayments,
      };
    }));

    // Add the transaction to the ledger
    if (invoicePaymentTxn) {
      setCustomerTransactions(prev => [invoicePaymentTxn, ...prev]);
    }
    if (depositUsageTarget) {
      setCustomers(prev => prev.map(c =>
        String(c.id) === String(depositUsageTarget.customerId)
          ? { ...c, balance: Math.max(0, (Number(c.balance) || 0) - depositUsageTarget.amount) }
          : c
      ));
    }

    return newTxn;
  }, [currentUser]);

  const unlockDelivery = useCallback((saleId) => {
    setAllSales(prev => prev.map(sale =>
      sale.id === saleId ? { ...sale, deliveryUnlocked: true } : sale
    ));
  }, []);

  const processReturn = useCallback((originalSale, itemsToReturn, options = {}) => {
    if (!itemsToReturn || itemsToReturn.length === 0) return null;

    const mode = options.mode || 'exchange_credit';
    const computedTotal = itemsToReturn.reduce(
      (s, i) => s + Number(i.returnUnitPrice ?? i.price ?? 0) * Math.abs(Number(i.quantity || 0)),
      0
    );
    const returnTotal = (options.overrideTotal !== undefined && options.overrideTotal !== null && Number.isFinite(Number(options.overrideTotal)))
      ? Math.max(0, Math.round(Number(options.overrideTotal) * 100) / 100)
      : computedTotal;
    const suffix = String(Date.now()).slice(-4);
    const nowIso = new Date().toISOString();
    const returnRef = `RET-${originalSale.invoiceNumber}-${suffix}`;

    const returnEntry = {
      id: `ret-${Date.now()}`,
      type: 'return',
      originalInvoiceNumber: originalSale.invoiceNumber,
      date: nowIso,
      items: itemsToReturn.map(i => ({
        ...i,
        storeId: i.originStoreId || i.storeId || originalSale?.storeId,
        price: Number(i.returnUnitPrice ?? i.price ?? 0),
        quantity: -Math.abs(Number(i.quantity || 0)),
      })),
      itemsTotal: -computedTotal,
      total: -returnTotal,
      paymentMethod: mode === 'exchange_credit' ? 'Avoir Échange' : 'Remboursement Espèces',
      cashier: currentUser?.name || 'Inconnu',
      invoiceNumber: returnRef,
      customerName: options.customerName || originalSale.customerName,
      storeId: activeStoreId,
      status: 'completed',
    };

    const returnedMap = getSaleReturnedQuantitiesMap(originalSale, allSales);
    const localAutoTrfGroups = new Map();

    setAllProducts(prev => {
      const next = [...prev];
      for (const returnedItem of itemsToReturn) {
        const idx = next.findIndex(p => String(p.id) === String(returnedItem.productId));
        if (idx === -1 || next[idx].isNonInventory) continue;
        const prod = next[idx];
        const qty = Math.abs(Number(returnedItem.quantity || 0));
        const origLine = (originalSale?.items || []).find(li => String(li.productId) === String(prod.id)) || returnedItem;
        const metrics = getItemDeliveryMetrics(origLine, originalSale, returnedMap);
        const fromUndelivered = Math.min(qty, metrics.undeliveredReturnable);
        const fromDelivered = Math.max(0, qty - fromUndelivered);

        const originStoreId = returnedItem.originStoreId || origLine.storeId || prod.storeId || originalSale?.storeId;
        const chosenReturnStoreId = returnedItem.returnStoreId || originStoreId;
        const isCrossStore = fromDelivered > 0 && originStoreId && chosenReturnStoreId && String(chosenReturnStoreId) !== String(originStoreId);

        if (!isCrossStore) {
          next[idx] = {
            ...prod,
            stock: Number(prod.stock || 0) + qty,
            physicalStock: Number(prod.physicalStock ?? prod.stock ?? 0) + fromDelivered,
          };
        } else {
          if (fromUndelivered > 0) {
            next[idx] = {
              ...prod,
              stock: Number(prod.stock || 0) + fromUndelivered,
            };
          }
          const destIdx = next.findIndex(
            p =>
              String(p.storeId) === String(chosenReturnStoreId) &&
              String(p.name || '').trim().toLowerCase() === String(prod.name || '').trim().toLowerCase()
          );
          if (destIdx !== -1) {
            next[destIdx] = {
              ...next[destIdx],
              stock: Number(next[destIdx].stock || 0) + fromDelivered,
              physicalStock: Number(next[destIdx].physicalStock ?? next[destIdx].stock ?? 0) + fromDelivered,
            };
          } else {
            next.push({
              ...prod,
              id: `ret-prod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              storeId: chosenReturnStoreId,
              stock: fromDelivered,
              physicalStock: fromDelivered,
            });
          }

          const pairKey = `${originStoreId}:::${chosenReturnStoreId}`;
          if (!localAutoTrfGroups.has(pairKey)) {
            localAutoTrfGroups.set(pairKey, { fromStoreId: originStoreId, toStoreId: chosenReturnStoreId, items: [] });
          }
          localAutoTrfGroups.get(pairKey).items.push({
            productId: prod.id,
            name: prod.name,
            quantity: fromDelivered,
            unitCost: Number(prod.cost || 0),
            unitPrice: Number(prod.price || 0),
          });
        }
      }
      return next;
    });

    if (localAutoTrfGroups.size > 0) {
      setTransfers(prev => {
        let count = prev.length;
        const added = [];
        for (const grp of localAutoTrfGroups.values()) {
          count += 1;
          added.push({
            id: `trf-ret-${Date.now()}-${count}`,
            reference: `TRF-${String(count).padStart(4, '0')}`,
            date: nowIso,
            fromStoreId: grp.fromStoreId,
            toStoreId: grp.toStoreId,
            status: 'completed',
            items: grp.items,
            initiatedBy: currentUser?.name || 'Inconnu',
            receivedBy: currentUser?.name || 'Inconnu',
            receivedDate: nowIso,
            notes: `[Retour Client] Retour ${returnRef} sur facture #${originalSale?.invoiceNumber || ''}`,
          });
        }
        return [...added, ...prev];
      });
    }

    setAllSales(prev => [returnEntry, ...prev]);
    return returnEntry;
  }, [currentUser, activeStoreId, allSales]);

  const createTransfer = useCallback((toStoreId, items, notes = '', fromStoreIdOverride = null) => {
    if (!items || items.length === 0) return null;
    const fromId = fromStoreIdOverride || activeStoreId;

    const newTransfer = {
      id: `trf-${Date.now()}`,
      reference: `TRF-${String(transfers.length + 1).padStart(4, '0')}`,
      date: new Date().toISOString(),
      fromStoreId: fromId,
      toStoreId,
      status: 'in_transit',
      items,
      initiatedBy: currentUser?.name || 'Inconnu',
      receivedBy: null,
      receivedDate: null,
      notes
    };

    // Deduct stock immediately from origin store
    setAllProducts(prev => prev.map(p => {
      const transferItem = items.find(i => String(i.productId) === String(p.id));
      if (transferItem && String(p.storeId) === String(fromId)) {
        return {
          ...p,
          stock: Math.max(0, Number(p.stock || 0) - Number(transferItem.quantity || 0)),
          physicalStock: Math.max(0, Number(p.physicalStock ?? p.stock ?? 0) - Number(transferItem.quantity || 0))
        };
      }
      return p;
    }));

    setTransfers(prev => [newTransfer, ...prev]);
    return newTransfer;
  }, [transfers.length, activeStoreId, currentUser]);

  const receiveTransfer = useCallback((transferId) => {
    const transfer = transfers.find(t => String(t.id) === String(transferId));
    if (!transfer || transfer.status !== 'in_transit') return;

    setTransfers(prev => prev.map(t =>
      String(t.id) === String(transferId)
        ? { ...t, status: 'completed', receivedBy: currentUser?.name || 'Inconnu', receivedDate: new Date().toISOString() }
        : t
    ));

    // Add stock to destination store immutably
    setAllProducts(prev => {
      const newProducts = [...prev];

      transfer.items.forEach((item, idx) => {
        const targetIdx = newProducts.findIndex(
          p => String(p.storeId) === String(transfer.toStoreId) &&
            (p.name || '').trim().toLowerCase() === (item.name || '').trim().toLowerCase()
        );

        if (targetIdx !== -1) {
          const existing = newProducts[targetIdx];
          newProducts[targetIdx] = {
            ...existing,
            stock: Number(existing.stock || 0) + Number(item.quantity || 0),
            physicalStock: Number(existing.physicalStock ?? existing.stock ?? 0) + Number(item.quantity || 0),
          };
        } else {
          const originalProduct = prev.find(p => String(p.id) === String(item.productId));
          if (originalProduct) {
            newProducts.push({
              ...originalProduct,
              id: `trf-prod-${Date.now()}-${idx}`,
              storeId: transfer.toStoreId,
              stock: Number(item.quantity || 0),
              physicalStock: Number(item.quantity || 0)
            });
          }
        }
      });
      return newProducts;
    });
  }, [transfers, currentUser]);

  const value = {
    currentUser,
    stores, activeStoreId, activeStore, addStore, switchStore, updateStore, deleteStore,
    products, allProducts, refreshProducts, refreshSales, refreshCustomers, addProduct, updateProduct, bulkUpdateProductPrices, deleteProduct, bulkUpdateStock, categories, addCategory, renameCategory, removeCategory, replicateStoreProducts,
    cart, addToCart, removeFromCart, updateCartQuantity, clearCart, cartTotal, completeSale,
    sales, totalRevenue, todaySales, todayRevenue, lowStockProducts, totalStockValue,
    users, addUser, updateUser, toggleUserStatus,
    // Cashier multi-store & invoice features
    allCashierProducts, nextInvoiceNumber, nextDepositNumber, nextRefundNumber, currentCashierCode, staffWithCodes, invoiceCounters,
    completeInvoiceSale, expenses, addExpense, removeExpense,
    initialCashFund, isCashFundInitialized, initializeCashFund, cashInitializationDate,
    versements, addVersement, removeVersement, currentCashBalance,
    allSales, deliverSale, deliverPartial, repatriateSaleItems, assignPreorderToStore, cancelSale, processReturn, recordInvoicePayment, unlockDelivery,
    lastClosingBalance, closeCashSession, cashReports,
    transfers, createTransfer, receiveTransfer, refreshTransfers,
    stockEntries, addStockEntry, cancelStockEntry,
    customers: customerDepositLedger.enrichedCustomers,
    customerTransactions: customerDepositLedger.enrichedTransactions,
    globalDepositStats: customerDepositLedger.globalDepositStats,
    addCustomer, addCustomerDeposit, refundCustomer, cancelCustomerDeposit,
    // Nouvelles fonctionnalités Casses & Reconditionnements
    breakages, declareBreakage,
    repackagings, createRepackaging,
    // Company Settings
    companySettings, updateCompanySettings,
    liveStatus,
    usingCachedData,
    sessionExpired,
    lastSyncedAt,
    isSyncing,
    syncAllData,
    // Theme Settings
    theme, toggleTheme
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
};



export const useStore = () => {
  const context = useContext(StoreContext);
  if (!context) throw new Error('useStore must be used within a StoreProvider');
  return context;
};
