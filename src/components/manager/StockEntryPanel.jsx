import { useT } from '../../i18n/I18nContext';
import { isCancellationExpired } from '../../utils/cancellationPolicy';
import { Toolbar, Panel, SearchInput } from '../ui';
import React, { useState, useMemo, useEffect } from 'react';
import Pagination from '../common/Pagination';
import { usePagination } from '../../hooks';
import { formatPrice, useStore } from '../../context/StoreContext';
import { useProducts, useSales, useStores, useSettings } from '../../hooks';
import { getStockEntryItemMinPrice, computeStockEntrySummary, compareCategoriesByTileOrder } from '../../utils/businessRules';
import { findMatchingPreordersForNames, getPendingPreorders } from '../../utils/preorderRules';
import PreordersModal from './PreordersModal';
import Modal from '../common/Modal';
import Input from '../common/Input';
import MySelect from '../common/Select';
import { CheckCircleOutlined, CloseCircleOutlined, DeleteOutlined, EyeOutlined, FileTextOutlined, HistoryOutlined, InboxOutlined, PlusCircleOutlined, PlusOutlined, PrinterOutlined, SaveOutlined, SearchOutlined, ShopOutlined, TagsOutlined, UnorderedListOutlined, UserOutlined } from '@ant-design/icons';
import { Button, Popconfirm, Segmented, message, Select } from 'antd';
import CatalogManagement from './CatalogManagement';
import CategoryManagerModal from '../catalog/CategoryManagerModal';

const StockEntryPanel = () => {
  const t = useT();
  const { products, allProducts, categories, bulkUpdateStock, receiveStock, addProduct, addCategory } = useProducts();
  const { stores, activeStoreId, stockEntries, currentUser, cancelStockEntry } = useStores();
  const { syncAllData } = useStore();
  const { allSales = [] } = useSales();
  const { companySettings } = useSettings();
  const [supplier, setSupplier] = useState('');
  const [noteNumber, setNoteNumber] = useState('');
  const [entryItems, setEntryItems] = useState([]); // { productId, name, quantity, cost }
  const [searchTerm, setSearchTerm] = useState('');
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [quickForm, setQuickForm] = useState({ name: '', designation: '', category: '', price: '', cost: '', image: '', isNonInventory: false });
  const [isAddingNewCategory, setIsAddingNewCategory] = useState(false);
  const [newCategory, setNewCategory] = useState('');
  const [isSaved, setIsSaved] = useState(false);
  const [activeMode, setActiveMode] = useState('reception'); // 'reception', 'catalog', 'history'
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [preordersModalOpen, setPreordersModalOpen] = useState(false);
  const [preorderHighlightNames, setPreorderHighlightNames] = useState([]);
  const canManageCategories = ['ceo', 'manager', 'admin'].includes(currentUser?.role);

  const pendingPreorders = useMemo(() => getPendingPreorders(allSales), [allSales]);
  const matchingPreorders = useMemo(
    () => findMatchingPreordersForNames(allSales, entryItems.map((it) => it.name)),
    [allSales, entryItems]
  );
  const sortedCategories = useMemo(
    () => [...new Set((categories || []).filter(Boolean))].sort(compareCategoriesByTileOrder),
    [categories]
  );

  // States for History
  const [historySearchTerm, setHistorySearchTerm] = useState('');
  const [selectedPastEntry, setSelectedPastEntry] = useState(null);
  const [historyStoreFilter, setHistoryStoreFilter] = useState('all');
  const [historyCreatorFilter, setHistoryCreatorFilter] = useState('all');

  // À l'ouverture de l'onglet Historique, resynchroniser en arrière-plan pour voir immédiatement les entrées initiées par d'autres utilisateurs
  useEffect(() => {
    if (activeMode === 'history' && typeof syncAllData === 'function') {
      syncAllData({ silent: true });
    }
  }, [activeMode, syncAllData]);

  const historyCreators = useMemo(() => {
    const set = new Set();
    (stockEntries || []).forEach(e => {
      if (e.createdBy && String(e.createdBy).trim()) set.add(String(e.createdBy).trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [stockEntries]);

  const currentStore = stores.find(s => String(s.id) === String(activeStoreId));

  const availableProducts = useMemo(() => {
    const uniqueMap = new Map();
    allProducts.forEach(p => {
      const nameKey = p.name.toLowerCase().trim();
      const existing = uniqueMap.get(nameKey);
      // Prefer the product from the current store if there are duplicates across stores
      if (!existing || p.storeId === activeStoreId) {
        uniqueMap.set(nameKey, p);
      }
    });
    return Array.from(uniqueMap.values());
  }, [allProducts, activeStoreId]);

  const filteredProducts = useMemo(() => {
    if (!searchTerm || isSaved) return [];
    return availableProducts.filter(p =>
      p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (p.designation && p.designation.toLowerCase().includes(searchTerm.toLowerCase()))
    ).slice(0, 5);
  }, [availableProducts, searchTerm, isSaved]);

  const productLookup = useMemo(() => {
    const map = new Map();
    (allProducts || []).forEach(p => {
      if (p.id) map.set(String(p.id), p);
      if (p._id) map.set(String(p._id), p);
      if (p.name) {
        const key = `name:${p.name.toLowerCase().trim()}`;
        if (!map.has(key) || String(p.storeId) === String(activeStoreId)) {
          map.set(key, p);
        }
      }
    });
    return map;
  }, [allProducts, activeStoreId]);

  const filteredHistory = useMemo(() => {
    return stockEntries
      .map(entry => {
        const items = entry.items || [];
        const summary = computeStockEntrySummary(items, productLookup);
        const totalCost = (entry.totalCost && Number(entry.totalCost) > 0)
          ? Number(entry.totalCost)
          : summary.totalCost;
        const totalProfit = Math.round((summary.totalMinSelling - totalCost) * 100) / 100;
        const marginPercent = totalCost > 0 ? Math.round(((totalProfit / totalCost) * 100) * 10) / 10 : 0;
        return {
          ...entry,
          reference: entry.reference || entry.noteNumber || entry.id,
          totalCost,
          totalMinSelling: summary.totalMinSelling,
          totalProfit,
          marginPercent,
        };
      })
      .filter(entry => {
        const term = historySearchTerm.toLowerCase();
        return (
          (entry.reference?.toLowerCase() || '').includes(term) ||
          (entry.supplier?.toLowerCase() || '').includes(term) ||
          (entry.noteNumber?.toLowerCase() || '').includes(term) ||
          (entry.createdBy?.toLowerCase() || '').includes(term)
        );
      })
      .filter(entry => {
        if (historyStoreFilter === 'all') return true;
        return String(entry.storeId) === String(historyStoreFilter);
      })
      .filter(entry => {
        if (historyCreatorFilter === 'all') return true;
        return String(entry.createdBy || '').trim() === String(historyCreatorFilter);
      })
      .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
  }, [stockEntries, historySearchTerm, historyStoreFilter, historyCreatorFilter, productLookup]);

  const addRow = (product) => {
    if (isSaved) return;

    // PROTECTION MULTI-MAGASIN : Si le produit vient d'un autre magasin (catalogue partagé),
    // on ne peut pas utiliser son ID. On ouvre la création pour le cloner dans ce magasin.
    if (String(product.storeId) !== String(activeStoreId)) {
      message.info("Cet article n'existe pas encore dans ce magasin. Validation des infos...");
      setQuickForm({
        name: product.name,
        designation: product.designation || '',
        category: product.category || '',
        price: product.price || '',
        cost: product.cost || '',
        image: product.image || ''
      });
      setShowQuickAdd(true);
      setSearchTerm('');
      return;
    }

    if (entryItems.find(item => item.productId === product.id)) {
      message.warning('Ce produit est déjà dans la liste');
      return;
    }
    setEntryItems([...entryItems, {
      productId: product.id,
      name: product.name,
      quantity: 1,
      cost: Number(product.cost || 0),
      minSellingPrice: Number(product.minPrice ?? product.price ?? 0),
    }]);
    setSearchTerm('');
  };

  const resetForm = () => {
    setEntryItems([]);
    setSupplier('');
    setNoteNumber('');
    setIsSaved(false);
    setSearchTerm('');
  };

  const handleQuickAdd = () => {
    let finalCategory = quickForm.category;

    if (isAddingNewCategory && newCategory.trim()) {
      addCategory(newCategory.trim());
      finalCategory = newCategory.trim();
    }

    if (!quickForm.name || !finalCategory || !quickForm.price) {
      message.error('Veuillez remplir tous les champs obligatoires.');
      return;
    }

    // Create product in global state
    const newProd = {
      ...quickForm,
      category: finalCategory,
      price: Number(quickForm.price),
      cost: Number(quickForm.cost || 0),
      isNonInventory: !!quickForm.isNonInventory,
      stock: quickForm.isNonInventory ? 0 : 0,
      minStock: quickForm.isNonInventory ? 0 : 5,
      image: quickForm.image
    };

    addProduct(newProd);

    setShowQuickAdd(false);
    setQuickForm({ name: '', designation: '', category: '', price: '', cost: '', image: '', isNonInventory: false });
    setNewCategory('');
    setIsAddingNewCategory(false);
    message.success('Produit créé avec succès !');
  };

  const removeRow = (productId) => {
    setEntryItems(entryItems.filter(item => item.productId !== productId));
  };

  const updateItem = (productId, field, value) => {
    setEntryItems(entryItems.map(item =>
      item.productId === productId ? { ...item, [field]: value } : item
    ));
  };

  const handleSave = async () => {
    if (!supplier || !noteNumber || entryItems.length === 0) {
      message.error('Veuillez remplir les informations du fournisseur et ajouter des articles.');
      return;
    }

    const invalidMinPrice = entryItems.find(item => !(Number(item.minSellingPrice) > 0));
    if (invalidMinPrice) {
      message.error(`Veuillez saisir un prix minimum de vente supérieur à 0 pour l'article "${invalidMinPrice.name}".`);
      return;
    }

    try {
      const creatorName = currentUser?.name
        ? `${currentUser.name} (${currentUser.role === 'ceo' ? 'Admin' : (currentUser.role === 'cashier' ? 'Caissier' : currentUser.role)})`
        : (currentStore?.name || 'Admin');

      await receiveStock(entryItems, {
        supplier,
        noteNumber,
        storeId: activeStoreId,
        reference: noteNumber || undefined,
        createdBy: creatorName,
      });
      setIsSaved(true);
      const matchedAfter = findMatchingPreordersForNames(allSales, entryItems.map((it) => it.name));
      if (matchedAfter.length > 0) {
        setPreorderHighlightNames(entryItems.map((it) => it.name));
        message.info(
          `Entrée enregistrée ! ⏳ ${matchedAfter.length} précommande(s) client attendent ces articles — vous pouvez les affecter au stock dès maintenant.`,
          6
        );
      } else {
        message.success('Entrée de stock enregistrée avec succès ! Vous pouvez maintenant imprimer le bon.');
      }
    } catch (err) {
      message.error(`Erreur lors de l'enregistrement : ${err.message}`);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const handlePrintPastEntry = (entry) => {
    setSelectedPastEntry(entry);
    // Short delay to allow modal rendering then trigger print
    setTimeout(() => {
      window.print();
    }, 300);
  };

  const userRole = currentUser?.role || 'cashier';
  // CEO, MANAGER, ADMIN, CAISSIERS sont tous autorisés à annuler un bon d'entrée (mais PAS à le supprimer)
  const canCancelEntry = ['ceo', 'admin', 'manager', 'cashier'].includes(userRole);

  const handleCancelEntry = async (entry) => {
    try {
      const cancellerName = currentUser?.name
        ? `${currentUser.name} (${currentUser.role === 'ceo' ? 'Admin/CEO' : (currentUser.role === 'cashier' ? 'Caissier' : currentUser.role)})`
        : 'Utilisateur';

      await cancelStockEntry(entry.id, { cancelledBy: cancellerName });
      message.success(`Le bon d'entrée ${entry.reference || entry.noteNumber || ''} a été annulé avec succès. Les quantités ont été déduites du stock.`);
      if (selectedPastEntry && (String(selectedPastEntry.id) === String(entry.id) || String(selectedPastEntry._id) === String(entry.id))) {
        setSelectedPastEntry(prev => ({
          ...prev,
          status: 'cancelled',
          cancelledAt: new Date().toISOString(),
          cancelledBy: cancellerName,
        }));
      }
    } catch (err) {
      message.error(`Erreur lors de l'annulation du bon : ${err.message}`);
    }
  };

  // Helper pour calculer les totaux à partir du prix minimum de vente saisi (sans marge forcée à 8%)
  const currentSummary = useMemo(() => computeStockEntrySummary(entryItems, productLookup), [entryItems, productLookup]);
  const pastEntrySummary = useMemo(() => computeStockEntrySummary(selectedPastEntry?.items, productLookup), [selectedPastEntry, productLookup]);
  const totalAmount = currentSummary.totalCost;

  // Pagination : le tableau n'affiche que 20 lignes à la fois.
  const { page, setPage, pageCount, total, pageSize, pageItems } = usePagination(filteredHistory);

  return (
    <div className="animate-fade-in space-y-4">
      {/* Bascule de mode — même Toolbar que les autres écrans */}
      <Toolbar
        right={
          canManageCategories ? (
            <Button
              icon={<TagsOutlined />}
              onClick={() => setCategoryModalOpen(true)}
              className="font-bold text-xs"
            >
              Gérer les catégories
            </Button>
          ) : null
        }
      >
        <Segmented
          value={activeMode}
          onChange={setActiveMode}
          options={[
            { value: 'reception', label: <span className="flex items-center gap-1.5"><PlusCircleOutlined /> {t('s.reception')}</span> },
            { value: 'catalog', label: <span className="flex items-center gap-1.5"><UnorderedListOutlined /> {t('s.catalogue')}</span> },
            { value: 'history', label: <span className="flex items-center gap-1.5"><HistoryOutlined /> {t('s.historique')}</span> },
          ]}
        />
      </Toolbar>

      {activeMode === 'catalog' ? (
        <CatalogManagement />
      ) : activeMode === 'history' ? (
        <div className="space-y-4 animate-fade-in">
          <Toolbar className="no-print flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3 flex-wrap">
              <SearchInput
                value={historySearchTerm}
                onChange={setHistorySearchTerm}
                placeholder="Rechercher fournisseur, BL ou créateur..."
                width={260}
              />
              <Select
                value={historyStoreFilter}
                onChange={setHistoryStoreFilter}
                className="h-10 min-w-[180px]"
                options={[
                  { value: 'all', label: 'Tous les magasins' },
                  ...(stores || []).map(s => ({ value: String(s.id), label: s.name }))
                ]}
              />
              <Select
                value={historyCreatorFilter}
                onChange={setHistoryCreatorFilter}
                className="h-10 min-w-[190px]"
                options={[
                  { value: 'all', label: 'Tous les initiateurs' },
                  ...historyCreators.map(c => ({ value: c, label: c }))
                ]}
              />
            </div>
            <div className="text-xs text-text-muted font-bold">
              {filteredHistory.length} bon(s) trouvé(s)
            </div>
          </Toolbar>

          <Panel title={t('s.historique_des_bons_d_entree')} icon={HistoryOutlined} noPadding className="no-print">
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full min-w-[640px] text-left text-[0.8rem]">
                <thead className="bg-black/5 dark:bg-white/5">
                  <tr>
                    <th className="px-6 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted">{t('s.date_n')}</th>
                    <th className="px-6 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted">{t('s.fournisseur_ref')}</th>
                    <th className="px-6 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted text-center">Statut</th>
                    <th className="px-6 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted text-right">{t('s.articles')}</th>
                    <th className="px-6 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted text-right">Total Achat / Bénéfice</th>
                    <th className="px-6 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted text-right">{t('s.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {pageItems.map(entry => (
                    <tr key={entry.id} className={`hover:bg-white/[0.02] ${entry.status === 'cancelled' ? 'opacity-70 bg-red-500/[0.03]' : ''}`}>
                      <td className="px-6 py-4">
                        <div className="font-bold text-text-heading">{new Date(entry.date).toLocaleDateString('fr-FR')}</div>
                        <div className="text-[0.65rem] font-bold text-text-muted uppercase mt-0.5">{entry.reference}</div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="font-bold text-text-heading">{entry.supplier}</div>
                        <div className="text-[0.65rem] text-text-muted font-medium mt-0.5 flex items-center gap-2 flex-wrap">
                          {entry.noteNumber && <span>BL: {entry.noteNumber}</span>}
                          <span className="text-primary font-semibold">📍 {stores.find(s => String(s.id) === String(entry.storeId))?.name || 'Magasin'}</span>
                          {entry.createdBy && (
                            <span className="bg-primary/10 text-primary px-1.5 py-0.5 rounded text-[0.6rem] font-bold">
                              👤 {entry.createdBy}
                            </span>
                          )}
                        </div>
                        {entry.status === 'cancelled' && (
                          <div className="text-[0.62rem] text-red-500 font-bold mt-1 flex items-center gap-1">
                            <CloseCircleOutlined style={{ fontSize: 10 }} />
                            <span>Annulé {entry.cancelledAt ? `le ${new Date(entry.cancelledAt).toLocaleDateString('fr-FR')}` : ''} {entry.cancelledBy ? `par ${entry.cancelledBy}` : ''}</span>
                          </div>
                        )}
                      </td>
                      <td className="px-6 py-4 text-center">
                        {entry.status === 'cancelled' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[0.65rem] font-bold bg-red-500/10 text-red-500 border border-red-500/20">
                            <CloseCircleOutlined style={{ fontSize: 10 }} /> Annulé
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[0.65rem] font-bold bg-green-500/10 text-green-600 border border-green-500/20">
                            <CheckCircleOutlined style={{ fontSize: 10 }} /> Validé
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-right font-bold text-text-heading">
                        {entry.items?.length || 0} article(s)
                      </td>
                      <td className="px-6 py-4 text-right">
                        <div className={`font-black text-sm ${entry.status === 'cancelled' ? 'line-through text-text-muted' : 'text-text-heading'}`}>
                          {formatPrice(entry.totalCost)}
                        </div>
                        <div className={`text-[0.65rem] font-bold mt-0.5 ${entry.status === 'cancelled' ? 'line-through text-text-muted' : entry.totalProfit >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                          {entry.totalProfit >= 0 ? '+' : ''}{formatPrice(entry.totalProfit)}
                          {entry.totalCost > 0 && ` (${entry.marginPercent >= 0 ? '+' : ''}${entry.marginPercent}%)`}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            icon={<EyeOutlined style={{ fontSize: 14 }} />}
                            onClick={() => setSelectedPastEntry(entry)}
                            className="bg-primary/10 text-primary border-none hover:bg-primary hover:text-white"
                            size="small"
                          >
                            Voir
                          </Button>
                          <Button
                            icon={<PrinterOutlined style={{ fontSize: 14 }} />}
                            onClick={() => handlePrintPastEntry(entry)}
                            className="bg-white/5 text-text-heading border-none hover:bg-white/10"
                            size="small"
                          />
                          {canCancelEntry && (
                            entry.status === 'cancelled' ? (
                              <span className="text-[0.65rem] font-bold text-red-500/70 italic px-2">Annulé</span>
                            ) : isCancellationExpired(entry) ? (
                              <span className="text-[0.65rem] font-bold text-text-muted italic px-2" title="Annulation impossible après 24 h">🔒 Verrouillé</span>
                            ) : (
                              <Popconfirm
                                title="Annuler ce bon d'entrée ?"
                                description="Les quantités seront déduites des stocks théorique et physique. Le bon restera archivé avec le statut 'Annulé'."
                                onConfirm={() => handleCancelEntry(entry)}
                                okText="Oui, annuler"
                                cancelText="Non"
                                okButtonProps={{ danger: true }}
                              >
                                <Button
                                  danger
                                  icon={<CloseCircleOutlined style={{ fontSize: 13 }} />}
                                  size="small"
                                  className="bg-red-500/10 border-red-500/20 hover:bg-red-500 hover:text-white"
                                >
                                  Annuler
                                </Button>
                              </Popconfirm>
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filteredHistory.length === 0 && (
                    <tr>
                      <td colSpan="6" className="px-6 py-12 text-center opacity-30 italic text-sm">
                        {t('s.aucun_bon_d_entree_trouve')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageCount={pageCount} total={total} pageSize={pageSize} onChange={setPage} label={t('s.entrees')} />
          </Panel>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Header Info */}
          {(matchingPreorders.length > 0 || pendingPreorders.length > 0) && (
            <div className="no-print rounded-xl bg-purple-500/10 border border-purple-500/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-purple-800 dark:text-purple-200 space-y-0.5">
                {matchingPreorders.length > 0 ? (
                  <>
                    <div className="font-bold">
                      ⏳ Alerte précommande : {matchingPreorders.length} ligne(s) client attendent un article de ce bon d'entrée !
                    </div>
                    <div className="text-[0.7rem] opacity-90">
                      {matchingPreorders.slice(0, 3).map((m) => `${m.remaining}× ${m.item.name} (${m.sale.customerName || 'Client'} — #${m.sale.invoiceNumber})`).join(' • ')}
                      {matchingPreorders.length > 3 ? ` … (+${matchingPreorders.length - 3})` : ''}
                    </div>
                  </>
                ) : (
                  <div className="font-semibold">
                    ⏳ {pendingPreorders.length} précommande(s) client en attente de réapprovisionnement dans l'entreprise.
                  </div>
                )}
              </div>
              <Button
                size="small"
                type="primary"
                className="bg-purple-600 hover:bg-purple-700 border-none font-bold text-xs"
                onClick={() => {
                  setPreorderHighlightNames(entryItems.map((it) => it.name));
                  setPreordersModalOpen(true);
                }}
              >
                Affecter aux précommandes ({matchingPreorders.length > 0 ? matchingPreorders.length : pendingPreorders.length})
              </Button>
            </div>
          )}

          <PreordersModal
            open={preordersModalOpen}
            highlightNames={preorderHighlightNames}
            onClose={() => setPreordersModalOpen(false)}
          />

          <div className="glass-panel rounded-xl p-4 sm:p-5 shadow-sm no-print">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-2">
                <label className="text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest px-1">{t('s.fournisseur_2')}</label>
                <div className="relative">
                  <UserOutlined style={{ fontSize: 16 }} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted" />
                  <input
                    className="w-full bg-black/5 dark:bg-white/5 border border-white/10 rounded-xl pl-11 pr-4 py-3 text-sm focus:outline-none focus:border-primary/50"
                    placeholder={t('s.nom_du_fournisseur_2')}
                    value={supplier}
                    onChange={e => setSupplier(e.target.value)}
                    disabled={isSaved}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <label className="text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest px-1">{t('s.n_bon_de_livraison')}</label>
                <div className="relative">
                  <FileTextOutlined style={{ fontSize: 16 }} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted" />
                  <input
                    className="w-full bg-black/5 dark:bg-white/5 border border-white/10 rounded-xl pl-11 pr-4 py-3 text-sm focus:outline-none focus:border-primary/50"
                    placeholder={t('s.ex_bl_2024_x')}
                    value={noteNumber}
                    onChange={e => setNoteNumber(e.target.value)}
                    disabled={isSaved}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <label className="text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest px-1">{t('s.magasin_de_reception')}</label>
                <div className="relative">
                  <ShopOutlined style={{ fontSize: 16 }} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted" />
                  <input
                    className="w-full bg-black/5 dark:bg-white/5 border border-white/10 rounded-xl pl-11 pr-4 py-3 text-sm opacity-50 cursor-not-allowed"
                    value={currentStore?.name || ''}
                    disabled
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Product Selection */}
          <div className="glass-panel rounded-xl p-4 sm:p-5 shadow-sm no-print">
            <div className="flex flex-col md:flex-row gap-4 md:gap-4 items-stretch md:items-end">
              <div className="w-full md:flex-1 space-y-2 relative">
                <label className="text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest px-1">{t('s.rechercher_un_article_a_ajouter')}</label>
                <div className="relative">
                  <SearchOutlined style={{ fontSize: 18 }} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted" />
                  <input
                    className="w-full bg-black/5 dark:bg-white/5 border border-white/10 rounded-xl pl-11 pr-4 py-3 text-sm focus:outline-none focus:border-primary/50"
                    placeholder={t('s.taper_le_nom_du_produit')}
                    value={searchTerm}
                    onChange={e => setSearchTerm(e.target.value)}
                  />
                </div>

                {filteredProducts.length > 0 && (
                  <div className="absolute z-50 left-0 right-0 top-full mt-2 bg-bg-card border border-white/10 rounded-2xl shadow-2xl overflow-hidden animate-fade-in">
                    {filteredProducts.map(p => (
                      <button
                        key={p.id}
                        onClick={() => addRow(p)}
                        className="w-full px-6 py-4 flex items-center justify-between hover:bg-primary/10 transition-colors border-b border-white/5 last:border-0"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded bg-primary/10 flex items-center justify-center text-primary"><InboxOutlined style={{ fontSize: 14 }} /></div>
                          <span className="font-bold text-text-heading">{p.name}</span>
                        </div>
                        <span className="text-[0.7rem] font-semibold text-primary uppercase">{formatPrice(p.cost)}</span>
                      </button>
                    ))}
                  </div>
                )}

                {searchTerm && filteredProducts.length === 0 && (
                  <div className="absolute z-50 left-0 right-0 top-full mt-2 bg-bg-card border border-white/10 rounded-2xl p-4 shadow-2xl text-center">
                    <p className="text-sm text-text-muted mb-3">Aucun produit ne correspond à "{searchTerm}"</p>
                    <Button type="primary" icon={<PlusCircleOutlined style={{ fontSize: 14 }} />} onClick={() => { setQuickForm({ ...quickForm, name: searchTerm }); setShowQuickAdd(true); }} className="bg-primary text-white border-none" >
                      Créer "{searchTerm}"
                    </Button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-3 w-full md:w-auto">
                {!isSaved ? (
                  <>
                    <Button icon={<PlusOutlined style={{ fontSize: 18 }} />} onClick={() => setShowQuickAdd(true)} className="bg-white/5 border-white/10 text-text-heading hover:bg-white/10" >
                      {t('s.nouveau_produit_2')}
                    </Button>
                    <Popconfirm
                      title={t('s.voulez_vous_vraiment_enregistrer_cette_entre')}
                      onConfirm={handleSave}
                      disabled={entryItems.length === 0}
                    >
                      <Button type="primary" icon={<SaveOutlined style={{ fontSize: 18 }} />} className="bg-green-600 border-none" disabled={entryItems.length === 0} >
                        {t('s.valider_l_entree')}
                      </Button>
                    </Popconfirm>
                  </>
                ) : (
                  <Button icon={<PlusCircleOutlined style={{ fontSize: 18 }} />} onClick={resetForm} className="bg-primary text-white border-none" >
                    {t('s.nouveau_bon_de_reception')}
                  </Button>
                )}

                <Button icon={<PrinterOutlined style={{ fontSize: 18 }} />} onClick={handlePrint} disabled={entryItems.length === 0} className={isSaved ? 'bg-blue-600 border-none text-white' : ''} >
                  {t('s.imprimer_bon')}
                </Button>
              </div>
            </div>

            {isSaved && (
              <div className="mt-4 p-4 bg-green-500/10 border border-green-500/20 rounded-xl flex items-center gap-3 animate-bounce-subtle">
                <CheckCircleOutlined style={{ fontSize: 20 }} className="text-green-500" />
                <span className="text-green-500 font-bold text-sm uppercase tracking-widest">{t('s.entree_enregistree_avec_succes_pret_pour_l_i')}</span>
              </div>
            )}

            {/* Entry Table */}
            <div className="mt-8 overflow-x-auto custom-scrollbar rounded-2xl border border-white/5">
              <table className="w-full min-w-[750px] text-left">
                <thead className="bg-black/5 dark:bg-white/5">
                  <tr>
                    <th className="px-6 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted">{t('s.article')}</th>
                    <th className="px-4 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted w-28 text-center">{t('s.quantite')}</th>
                    <th className="px-4 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted w-36">{t('s.prix_d_achat_unitaire')}</th>
                    <th className="px-4 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted w-36">Total Achat</th>
                    <th className="px-4 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-blue-500 w-44">Prix Minimum de Vente</th>
                    <th className="px-4 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-green-500 w-36">Bénéfice</th>
                    <th className="px-4 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted w-14"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {entryItems.map(item => {
                    const qty = Number(item.quantity || 0);
                    const cost = Number(item.cost || 0);
                    const minSelling = Number(item.minSellingPrice ?? 0);
                    const totalCostLine = Math.round(qty * cost * 100) / 100;
                    const totalSellLine = Math.round(qty * minSelling * 100) / 100;
                    const lineProfit = Math.round((totalSellLine - totalCostLine) * 100) / 100;
                    const lineMarginPct = cost > 0 ? Math.round(((minSelling - cost) / cost) * 1000) / 10 : 0;

                    return (
                      <tr key={item.productId} className="hover:bg-white/[0.02]">
                        <td className="px-6 py-4 font-bold text-text-heading">{item.name}</td>
                        <td className="px-4 py-4 text-center">
                          <input
                            type="number"
                            min="1"
                            className="w-20 bg-black/20 border border-white/10 rounded-lg px-3 py-1.5 text-sm font-bold text-primary text-center focus:outline-none focus:border-primary/50 disabled:opacity-50"
                            value={item.quantity}
                            onChange={e => updateItem(item.productId, 'quantity', parseInt(e.target.value) || 0)}
                            disabled={isSaved}
                          />
                        </td>
                        <td className="px-4 py-4">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              step="any"
                              min="0"
                              className="w-28 bg-black/20 border border-white/10 rounded-lg px-2.5 py-1.5 text-sm font-bold text-text-heading focus:outline-none focus:border-primary/50 disabled:opacity-50"
                              value={item.cost}
                              onChange={e => updateItem(item.productId, 'cost', e.target.value === '' ? '' : parseFloat(e.target.value))}
                              disabled={isSaved}
                            />
                            <span className="text-[0.6rem] opacity-30 font-bold uppercase">{t('s.fcfa')}</span>
                          </div>
                        </td>
                        <td className="px-4 py-4 font-bold text-text-heading">
                          {formatPrice(totalCostLine)}
                        </td>
                        <td className="px-4 py-4">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              step="any"
                              min="0"
                              placeholder="Prix min..."
                              className="w-32 bg-blue-500/10 border border-blue-500/30 rounded-lg px-2.5 py-1.5 text-sm font-bold text-blue-600 dark:text-blue-400 focus:outline-none focus:border-blue-500 disabled:opacity-50"
                              value={item.minSellingPrice ?? ''}
                              onChange={e => updateItem(item.productId, 'minSellingPrice', e.target.value === '' ? '' : parseFloat(e.target.value))}
                              disabled={isSaved}
                            />
                            <span className="text-[0.6rem] text-blue-500/70 font-bold uppercase">{t('s.fcfa')}</span>
                          </div>
                        </td>
                        <td className="px-4 py-4">
                          <div className={`font-black ${lineProfit >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                            {lineProfit >= 0 ? '+' : ''}{formatPrice(lineProfit)}
                          </div>
                          {cost > 0 && minSelling > 0 && (
                            <div className={`text-[0.62rem] font-bold ${lineMarginPct >= 0 ? 'text-green-500/80' : 'text-red-500/80'}`}>
                              ({lineMarginPct >= 0 ? '+' : ''}{lineMarginPct}%)
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-4 text-right">
                          {!isSaved && (
                            <button
                              onClick={() => removeRow(item.productId)}
                              className="p-2 text-red-500/50 hover:text-red-500 hover:bg-red-500/10 rounded-lg transition-all"
                            >
                              <DeleteOutlined style={{ fontSize: 16 }} />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {entryItems.length === 0 && (
                    <tr>
                      <td colSpan="7" className="px-6 py-12 text-center opacity-30 italic text-sm">
                        {t('s.aucun_article_ajoute_recherchez_un_produit_c')}
                      </td>
                    </tr>
                  )}
                </tbody>
                {entryItems.length > 0 && (
                  <tfoot className="divide-y divide-white/5 border-t border-white/10">
                    <tr className="bg-primary/5">
                      <td colSpan="3" className="px-6 py-3 text-right font-semibold text-text-muted uppercase tracking-widest text-[0.7rem]">
                        Total Prix d'Achat (Entrée) :
                      </td>
                      <td colSpan="4" className="px-4 py-3 text-lg font-bold text-text-heading">
                        {formatPrice(currentSummary.totalCost)}
                      </td>
                    </tr>
                    <tr className="bg-blue-500/5">
                      <td colSpan="3" className="px-6 py-3 text-right font-semibold text-blue-400 uppercase tracking-widest text-[0.7rem]">
                        Total Prix Minimum de Vente :
                      </td>
                      <td colSpan="4" className="px-4 py-3 text-lg font-bold text-blue-500">
                        {formatPrice(currentSummary.totalMinSelling)}
                      </td>
                    </tr>
                    <tr className="bg-green-500/10">
                      <td colSpan="3" className="px-6 py-4 text-right font-black text-green-500 uppercase tracking-widest text-[0.75rem]">
                        Bénéfice Estimé sur ce bon (Vente Min. − Achat) :
                      </td>
                      <td colSpan="4" className="px-4 py-4 text-xl font-black text-green-500">
                        {currentSummary.totalProfit >= 0 ? '+' : ''}{formatPrice(currentSummary.totalProfit)}
                        {currentSummary.totalCost > 0 && (
                          <span className="text-xs ml-2 font-bold opacity-80">
                            ({currentSummary.marginPercent >= 0 ? '+' : ''}{currentSummary.marginPercent}%)
                          </span>
                        )}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>

          {/* END Reception Mode Content */}
        </div>
      )}

      {showQuickAdd && (
        <Modal
          title={t('s.creation_rapide_de_produit')}
          onClose={() => setShowQuickAdd(false)}
          footer={<div className="flex justify-end gap-3">
            <Button onClick={() => setShowQuickAdd(false)}>{t('s.annuler')}</Button>
            <Button type="primary" onClick={handleQuickAdd} className="bg-primary text-white border-none">{t('s.creer_le_produit')}</Button>
          </div>}
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <Input
                label={t('s.reference_du_produit')}
                value={quickForm.name}
                onChange={e => setQuickForm({ ...quickForm, name: e.target.value })}
                placeholder={t('s.ex_ref001')}
              />
              <Input
                label={t('s.designation')}
                value={quickForm.designation}
                onChange={e => setQuickForm({ ...quickForm, designation: e.target.value })}
                placeholder={t('s.ex_riz_50kg')}
              />
            </div>
            {!isAddingNewCategory ? (
              <MySelect
                label={t('s.categorie')}
                value={quickForm.category}
                onChange={val => {
                  if (val === 'ADD_NEW') {
                    setIsAddingNewCategory(true);
                  } else {
                    setQuickForm({ ...quickForm, category: val });
                  }
                }}
                options={[...categories, { label: t('s.nouveau'), value: 'ADD_NEW' }]}
                placeholder={t('s.selectionner')}
              />
            ) : (
              <div className="space-y-2">
                <Input
                  label={t('s.nouvelle_categorie')}
                  value={newCategory}
                  onChange={e => setNewCategory(e.target.value)}
                  placeholder={t('s.ex_surgeles_electronique')}
                  autoFocus
                />
                <button
                  className="text-primary text-[0.7rem] font-bold uppercase tracking-wider hover:underline"
                  onClick={() => setIsAddingNewCategory(false)}
                >
                  {t('s.choisir_une_categorie_existante')}
                </button>
              </div>
            )}

            <div className="flex items-center gap-2 px-1 py-2 bg-black/5 dark:bg-white/5 px-3 rounded-xl border border-black/5 dark:border-white/5">
              <input
                type="checkbox"
                id="quickIsNonInventory"
                checked={quickForm.isNonInventory || false}
                onChange={e => setQuickForm({ ...quickForm, isNonInventory: e.target.checked })}
                className="w-4 h-4 rounded text-primary focus:ring-primary cursor-pointer"
              />
              <label htmlFor="quickIsNonInventory" className="text-xs text-text-heading font-semibold cursor-pointer select-none">
                {t('s.article_hors_stock_echantillon_quantite_illi')}
              </label>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <Input
                label={t('s.prix_de_vente_pv')}
                type="number"
                value={quickForm.price}
                onChange={e => setQuickForm({ ...quickForm, price: e.target.value })}
                placeholder="0"
              />
              <Input
                label={t('s.prix_d_achat_pa')}
                type="number"
                value={quickForm.cost}
                onChange={e => setQuickForm({ ...quickForm, cost: e.target.value })}
                placeholder="0"
              />
            </div>

            <div className="space-y-2 pt-2 border-t border-black/5 dark:border-white/5">
              <label className="text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest px-1">{t('s.image_du_produit')}</label>
              <div className="flex items-center gap-4 p-4 bg-black/5 dark:bg-white/5 border border-dashed border-black/20 dark:border-white/20 rounded-2xl">
                <div className="w-16 h-16 rounded-xl overflow-hidden bg-black/5 dark:bg-white/5 border border-black/5 dark:border-white/5 flex items-center justify-center flex-shrink-0">
                  {quickForm.image ? (
                    <img src={quickForm.image} alt="Preview" className="w-full h-full object-cover" />
                  ) : (
                    <InboxOutlined style={{ fontSize: 20 }} className="opacity-20" />
                  )}
                </div>
                <div className="flex-1 space-y-1">
                  <input
                    type="file"
                    accept="image/*"
                    id="quick-product-image"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files[0];
                      if (file) {
                        const reader = new FileReader();
                        reader.onloadend = () => {
                          setQuickForm({ ...quickForm, image: reader.result });
                        };
                        reader.readAsDataURL(file);
                      }
                    }}
                  />
                  <label
                    htmlFor="quick-product-image"
                    className="inline-flex items-center gap-2 px-3 py-1.5 bg-primary text-white text-[0.6rem] font-semibold rounded-lg cursor-pointer hover:bg-primary/90 transition-all uppercase tracking-tighter"
                  >
                    {t('s.selectionner_image')}
                  </label>
                </div>
                {quickForm.image && (
                  <button
                    onClick={() => setQuickForm({ ...quickForm, image: '' })}
                    className="p-2 text-red-500 hover:bg-red-500/10 rounded-lg transition-colors"
                  >
                    <DeleteOutlined style={{ fontSize: 14 }} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </Modal>
      )}

      {selectedPastEntry && activeMode === 'history' && (
        <Modal
          title={`Détails du Bon d'Entrée - ${selectedPastEntry.reference}`}
          onClose={() => setSelectedPastEntry(null)}
          width={820}
          footer={
            <div className="flex justify-between items-center w-full">
              <div>
                {canCancelEntry && selectedPastEntry.status !== 'cancelled' && !isCancellationExpired(selectedPastEntry) && (
                  <Popconfirm
                    title="Annuler ce bon d'entrée ?"
                    description="Les quantités seront automatiquement déduites des stocks théorique et physique. Le bon restera archivé avec le statut 'Annulé'."
                    onConfirm={() => handleCancelEntry(selectedPastEntry)}
                    okText="Oui, annuler"
                    cancelText="Non"
                    okButtonProps={{ danger: true }}
                  >
                    <Button danger icon={<CloseCircleOutlined style={{ fontSize: 14 }} />}>
                      Annuler ce bon d'entrée
                    </Button>
                  </Popconfirm>
                )}
                {selectedPastEntry.status === 'cancelled' && (
                  <span className="text-xs font-bold text-red-500 flex items-center gap-1.5 bg-red-500/10 px-3 py-1 rounded-lg border border-red-500/20">
                    <CloseCircleOutlined /> Bon d'entrée annulé
                  </span>
                )}
              </div>
              <div className="flex justify-end gap-3">
                <Button onClick={() => setSelectedPastEntry(null)}>{t('s.fermer')}</Button>
                <Button type="primary" icon={<PrinterOutlined style={{ fontSize: 16 }} />} onClick={() => window.print()} className="bg-primary text-white border-none" >
                  {t('s.imprimer_ce_bon')}
                </Button>
              </div>
            </div>
          }
        >
          <div className="space-y-6">
            {selectedPastEntry.status === 'cancelled' && (
              <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 flex items-center justify-between">
                <div className="flex items-center gap-2 text-red-500 font-bold text-sm">
                  <CloseCircleOutlined style={{ fontSize: 18 }} />
                  <span>BON D'ENTRÉE ANNULÉ</span>
                </div>
                <div className="text-xs text-red-400 font-medium">
                  {selectedPastEntry.cancelledAt && `Annulé le ${new Date(selectedPastEntry.cancelledAt).toLocaleString('fr-FR')}`}
                  {selectedPastEntry.cancelledBy && ` par ${selectedPastEntry.cancelledBy}`}
                </div>
              </div>
            )}
            {/* Nom de l'entreprise visible */}
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <div>
                <h3 className="font-black text-base text-text-heading uppercase tracking-wider">
                  {companySettings?.name || 'GROUPE T. GRAND ZANGUE'}
                </h3>
                {companySettings?.activity && (
                  <p className="text-[0.7rem] text-text-muted uppercase tracking-tight">{companySettings.activity}</p>
                )}
              </div>
              <div className="text-right text-[0.7rem] text-text-muted space-y-0.5">
                {companySettings?.phones && <div>Tél : <span className="font-semibold text-text-heading">{companySettings.phones}</span></div>}
                {companySettings?.ncc && <div>NIU : <span className="font-semibold text-text-heading">{companySettings.ncc}</span></div>}
                {companySettings?.rccm && <div>RCCM : <span className="font-semibold text-text-heading">{companySettings.rccm}</span></div>}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-5 p-6 bg-gradient-to-br from-primary/10 to-primary/5 rounded-2xl border border-primary/20 shadow-inner">
              <div>
                <p className="text-[0.7rem] font-semibold text-primary/80 uppercase tracking-widest mb-1">{t('s.fournisseur_2')}</p>
                <p className="font-black text-lg text-text-heading drop-shadow-sm">{selectedPastEntry.supplier}</p>
              </div>
              <div>
                <p className="text-[0.7rem] font-semibold text-primary/80 uppercase tracking-widest mb-1">{t('s.date')}</p>
                <p className="font-bold text-text-heading">{new Date(selectedPastEntry.date).toLocaleDateString('fr-FR')}</p>
              </div>
              <div>
                <p className="text-[0.7rem] font-semibold text-primary/80 uppercase tracking-widest mb-1">{t('s.n_bl_reference')}</p>
                <p className="font-bold text-text-heading">{selectedPastEntry.noteNumber || selectedPastEntry.reference}</p>
              </div>
              <div>
                <p className="text-[0.7rem] font-semibold text-primary/80 uppercase tracking-widest mb-1">{t('s.magasin')}</p>
                <p className="font-bold text-text-heading">{stores.find(s => String(s.id) === String(selectedPastEntry.storeId))?.name || 'Magasin'}</p>
              </div>
              {selectedPastEntry.createdBy && (
                <div>
                  <p className="text-[0.7rem] font-semibold text-primary/80 uppercase tracking-widest mb-1">Enregistré par</p>
                  <p className="font-bold text-text-heading">{selectedPastEntry.createdBy}</p>
                </div>
              )}
            </div>

            <div className="overflow-x-auto custom-scrollbar rounded-xl border border-primary/20 bg-white/5 shadow-sm">
              <table className="w-full min-w-[650px] text-left">
                <thead className="bg-primary/10 border-b border-primary/20">
                  <tr>
                    <th className="px-4 py-3 text-[0.7rem] font-semibold uppercase tracking-widest text-primary">{t('s.article')}</th>
                    <th className="px-3 py-3 text-[0.7rem] font-semibold uppercase tracking-widest text-primary text-center">{t('s.qte')}</th>
                    <th className="px-3 py-3 text-[0.7rem] font-semibold uppercase tracking-widest text-primary text-right">{t('s.prix_achat')}</th>
                    <th className="px-3 py-3 text-[0.7rem] font-semibold uppercase tracking-widest text-primary text-right">Total Achat</th>
                    <th className="px-3 py-3 text-[0.7rem] font-semibold uppercase tracking-widest text-blue-400 text-right">Prix Minimum de Vente</th>
                    <th className="px-3 py-3 text-[0.7rem] font-semibold uppercase tracking-widest text-green-400 text-right">Bénéfice</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-primary/10">
                  {(selectedPastEntry.items || []).map(item => {
                    const qty = Number(item.quantity || 0);
                    const cost = Number(item.cost || 0);
                    const minSelling = getStockEntryItemMinPrice(item, productLookup);
                    const totalCostLine = Math.round(qty * cost * 100) / 100;
                    const totalSellLine = Math.round((qty * minSelling) * 100) / 100;
                    const lineProfit = Math.round((totalSellLine - totalCostLine) * 100) / 100;
                    const lineMarginPct = cost > 0 ? Math.round(((minSelling - cost) / cost) * 1000) / 10 : 0;

                    return (
                      <tr key={item.productId || item.id} className="hover:bg-primary/5 transition-colors">
                        <td className="px-4 py-3 font-bold text-sm text-text-heading">{item.name}</td>
                        <td className="px-3 py-3 text-center font-bold text-sm bg-primary/5">{qty}</td>
                        <td className="px-3 py-3 text-right font-medium text-sm text-text-heading">{formatPrice(cost)}</td>
                        <td className="px-3 py-3 text-right font-semibold text-sm text-text-heading">{formatPrice(totalCostLine)}</td>
                        <td className="px-3 py-3 text-right font-semibold text-sm text-blue-400">{formatPrice(minSelling)}</td>
                        <td className={`px-3 py-3 text-right font-black text-sm ${lineProfit >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                          {lineProfit >= 0 ? '+' : ''}{formatPrice(lineProfit)}
                          {cost > 0 && <span className="text-[0.65rem] ml-1 opacity-80">({lineMarginPct >= 0 ? '+' : ''}{lineMarginPct}%)</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="divide-y divide-primary/20 border-t border-primary/20 bg-primary/5">
                  <tr>
                    <td colSpan="3" className="px-4 py-2.5 text-right font-semibold text-text-muted uppercase tracking-widest text-[0.7rem]">Total Prix d'Achat :</td>
                    <td colSpan="3" className="px-3 py-2.5 text-right font-bold text-base text-text-heading">{formatPrice(pastEntrySummary.totalCost)}</td>
                  </tr>
                  <tr>
                    <td colSpan="3" className="px-4 py-2.5 text-right font-semibold text-blue-400 uppercase tracking-widest text-[0.7rem]">Total Prix Minimum de Vente :</td>
                    <td colSpan="3" className="px-3 py-2.5 text-right font-bold text-base text-blue-400">{formatPrice(pastEntrySummary.totalMinSelling)}</td>
                  </tr>
                  <tr className="bg-green-500/10">
                    <td colSpan="3" className="px-4 py-3 text-right font-black text-green-500 uppercase tracking-widest text-[0.75rem]">Bénéfice Estimé (Vente Min. − Achat) :</td>
                    <td colSpan="3" className="px-3 py-3 text-right font-black text-green-500 text-lg">
                      {pastEntrySummary.totalProfit >= 0 ? '+' : ''}{formatPrice(pastEntrySummary.totalProfit)}
                      {pastEntrySummary.totalCost > 0 && (
                        <span className="text-xs ml-2 opacity-80">
                          ({pastEntrySummary.marginPercent >= 0 ? '+' : ''}{pastEntrySummary.marginPercent}%)
                        </span>
                      )}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </Modal>
      )}

      {/* Hidden Reception Note for Printing - Always rendered in the DOM but hidden */}
      <style>
        {`
          .print-only { display: none; }
          @media print {
            body * { visibility: hidden; }
            #reception-note, #reception-note * { visibility: visible; }
            #reception-note {
              display: block !important;
              position: absolute; left: 0; top: 0; width: 100%;
              color: black !important; background: white !important;
              padding: 20px 30px;
              box-sizing: border-box;
            }
            .no-print { display: none !important; }
            #reception-note table { width: 100%; border-collapse: collapse; margin-top: 15px; color: black !important; }
            #reception-note th, #reception-note td {
              border: 1px solid #444;
              padding: 6px 10px;
              font-size: 9.5pt;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            #reception-note th {
              background-color: #f2f2f2 !important;
              font-weight: bold;
            }
            #reception-note tr {
              page-break-inside: avoid !important;
              break-inside: avoid !important;
            }
            #reception-note tfoot {
              display: table-row-group !important;
            }
          }
        `}
      </style>
      <div id="reception-note" className="print-only">
        {/* En-tête Entreprise */}
        <div style={{ textAlign: 'center', marginBottom: '22px', borderBottom: '2px solid #222', paddingBottom: '14px' }}>
          <h1 style={{ margin: 0, fontSize: '22pt', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '1px', color: '#111' }}>
            {companySettings?.name || 'GROUPE T. GRAND ZANGUE'}
          </h1>
          {companySettings?.activity && (
            <p style={{ margin: '4px 0 6px 0', fontSize: '9pt', fontWeight: '600', color: '#444', textTransform: 'uppercase' }}>
              {companySettings.activity}
            </p>
          )}
          <div style={{ margin: '4px 0 10px 0', fontSize: '9pt', color: '#555' }}>
            {companySettings?.phones && <span style={{ marginRight: '20px' }}>Tél : <strong>{companySettings.phones}</strong></span>}
            {companySettings?.ncc && <span style={{ marginRight: '20px' }}>NIU : <strong>{companySettings.ncc}</strong></span>}
            {companySettings?.rccm && <span>RCCM : <strong>{companySettings.rccm}</strong></span>}
          </div>

          <div style={{ backgroundColor: '#f5f5f5', border: '1px solid #ddd', borderRadius: '6px', padding: '7px 16px', display: 'inline-block', marginTop: '4px' }}>
            <h2 style={{ margin: 0, fontSize: '15pt', fontWeight: 'bold', textTransform: 'uppercase', letterSpacing: '1.5px' }}>
              {t('s.bon_d_entree_de_marchandise')}
            </h2>
            <p style={{ margin: '2px 0 0 0', fontSize: '9pt', color: '#555' }}>
              {t('s.document_de_reception_de_stock')} — Magasin : <strong>{((activeMode === 'history' && selectedPastEntry) ? stores.find(s => s.id === selectedPastEntry.storeId)?.name : currentStore?.name) || 'STOCK EXPERT'}</strong>
            </p>
          </div>
        </div>

        {((activeMode === 'history' && selectedPastEntry?.status === 'cancelled')) && (
          <div style={{
            border: '2px dashed #dc2626',
            backgroundColor: '#fef2f2',
            color: '#dc2626',
            padding: '10px 14px',
            borderRadius: '6px',
            marginBottom: '15px',
            textAlign: 'center',
            fontWeight: '900',
            fontSize: '13pt',
            textTransform: 'uppercase',
            letterSpacing: '1px'
          }}>
            ⚠️ CE BON D'ENTRÉE A ÉTÉ ANNULÉ {selectedPastEntry.cancelledAt ? `LE ${new Date(selectedPastEntry.cancelledAt).toLocaleDateString('fr-FR')}` : ''} {selectedPastEntry.cancelledBy ? `PAR ${selectedPastEntry.cancelledBy.toUpperCase()}` : ''}
          </div>
        )}

        {/* Informations du bon sur une seule ligne espacée (sans cadres) */}
        <div style={{ textAlign: 'center', margin: '0 0 12px 0', fontSize: '9.5pt', color: '#111' }}>
          <span style={{ marginRight: '20px' }}>
            {t('s.fournisseur')} : <strong>{(activeMode === 'history' && selectedPastEntry) ? selectedPastEntry.supplier : (supplier || 'Non spécifié')}</strong>
          </span>
          <span style={{ marginRight: '20px' }}>
            {String(t('s.n_bon_livraison')).replace(/\s*:\s*$/, '')} : <strong>{(activeMode === 'history' && selectedPastEntry) ? (selectedPastEntry.noteNumber || selectedPastEntry.reference) : (noteNumber || 'N/A')}</strong>
          </span>
          <span style={{ marginRight: '20px' }}>
            {String(t('s.date_2')).replace(/\s*:\s*$/, '')} : <strong>{(activeMode === 'history' && selectedPastEntry) ? new Date(selectedPastEntry.date).toLocaleDateString('fr-FR') : new Date().toLocaleDateString('fr-FR')}</strong>
          </span>
          <span>
            {String(t('s.magasin_2')).replace(/\s*:\s*$/, '')} : <strong>{(activeMode === 'history' && selectedPastEntry) ? stores.find(s => s.id === selectedPastEntry.storeId)?.name : currentStore?.name}</strong>
          </span>
        </div>

        {/* Tableau Réception & Calcul Prix Minimum de Vente */}
        <table>
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>{t('s.designation_de_l_article')}</th>
              <th style={{ textAlign: 'center', width: '60px' }}>{t('s.quantite')}</th>
              <th style={{ textAlign: 'right', width: '110px' }}>{t('s.prix_d_achat_unit')}</th>
              <th style={{ textAlign: 'right', width: '125px' }}>Total Achat</th>
              <th style={{ textAlign: 'right', width: '135px', color: '#1d4ed8' }}>Prix Minimum de Vente</th>
              <th style={{ textAlign: 'right', width: '125px', color: '#15803d' }}>Bénéfice</th>
            </tr>
          </thead>
          <tbody>
            {((activeMode === 'history' && selectedPastEntry) ? (selectedPastEntry.items || []) : entryItems).map(item => {
              const qty = Number(item.quantity || 0);
              const cost = Number(item.cost || 0);
              const minSelling = getStockEntryItemMinPrice(item, productLookup);
              const totalCostLine = Math.round(qty * cost * 100) / 100;
              const totalSellLine = Math.round((qty * minSelling) * 100) / 100;
              const lineProfit = Math.round((totalSellLine - totalCostLine) * 100) / 100;

              return (
                <tr key={item.productId || item.id} style={{ pageBreakInside: 'avoid', breakInside: 'avoid' }}>
                  <td style={{ fontWeight: 'bold' }}>{item.name}</td>
                  <td style={{ textAlign: 'center' }}>{qty}</td>
                  <td style={{ textAlign: 'right' }}>{formatPrice(cost)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 'bold' }}>{formatPrice(totalCostLine)}</td>
                  <td style={{ textAlign: 'right', color: '#1d4ed8' }}>{formatPrice(minSelling)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 'bold', color: lineProfit >= 0 ? '#15803d' : '#dc2626' }}>
                    {lineProfit >= 0 ? '+' : ''}{formatPrice(lineProfit)}
                  </td>
                </tr>
              );
            })}

            {/* TOTAUX EN FIN DE TABLEAU UNIQUEMENT (SUR LA DERNIÈRE PAGE) */}
            <tr style={{ backgroundColor: '#f8fafc', borderTop: '2px solid #222', pageBreakInside: 'avoid', breakInside: 'avoid' }}>
              <td colSpan="4" style={{ textAlign: 'right', fontWeight: 'bold', fontSize: '10pt', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.5px', padding: '9px 12px' }}>
                TOTAL PRIX D'ACHAT :
              </td>
              <td colSpan="2" style={{ textAlign: 'right', fontWeight: '900', fontSize: '11.5pt', color: '#0f172a', whiteSpace: 'nowrap', padding: '9px 12px' }}>
                {formatPrice(((activeMode === 'history' && selectedPastEntry) ? pastEntrySummary : currentSummary).totalCost)}
              </td>
            </tr>

            <tr style={{ backgroundColor: '#eff6ff', pageBreakInside: 'avoid', breakInside: 'avoid' }}>
              <td colSpan="4" style={{ textAlign: 'right', fontWeight: 'bold', fontSize: '10pt', color: '#2563eb', textTransform: 'uppercase', letterSpacing: '0.5px', padding: '9px 12px' }}>
                TOTAL PRIX MINIMUM DE VENTE :
              </td>
              <td colSpan="2" style={{ textAlign: 'right', fontWeight: '900', fontSize: '11.5pt', color: '#1d4ed8', whiteSpace: 'nowrap', padding: '9px 12px' }}>
                {formatPrice(((activeMode === 'history' && selectedPastEntry) ? pastEntrySummary : currentSummary).totalMinSelling)}
              </td>
            </tr>

            <tr style={{ backgroundColor: '#dcfce7', pageBreakInside: 'avoid', breakInside: 'avoid' }}>
              <td colSpan="4" style={{ textAlign: 'right', fontWeight: '900', fontSize: '10.5pt', color: '#15803d', textTransform: 'uppercase', letterSpacing: '0.5px', padding: '10px 12px' }}>
                BÉNÉFICE ESTIMÉ (VENTE MIN. − ACHAT) :
              </td>
              <td colSpan="2" style={{ textAlign: 'right', fontWeight: '900', fontSize: '13pt', color: '#15803d', whiteSpace: 'nowrap', padding: '10px 12px' }}>
                {(() => {
                  const s = (activeMode === 'history' && selectedPastEntry) ? pastEntrySummary : currentSummary;
                  return `${s.totalProfit >= 0 ? '+' : ''}${formatPrice(s.totalProfit)}`;
                })()}
              </td>
            </tr>
          </tbody>
        </table>

        {/* Signatures */}
        <div style={{ marginTop: '40px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '80px', textAlign: 'center', pageBreakInside: 'avoid', breakInside: 'avoid' }}>
          <div>
            <p style={{ fontWeight: 'bold', textDecoration: 'underline', fontSize: '10pt', margin: 0 }}>{t('s.le_chef_d_agence')}</p>
            <p style={{ fontSize: '8pt', color: '#888', marginTop: '45px' }}>(Signature et Cachet)</p>
          </div>
          <div>
            <p style={{ fontWeight: 'bold', textDecoration: 'underline', fontSize: '10pt', margin: 0 }}>{t('s.le_chef_magasinier')}</p>
            <p style={{ fontSize: '8pt', color: '#888', marginTop: '45px' }}>(Signature et Cachet)</p>
          </div>
        </div>
      </div>

      <CategoryManagerModal
        open={categoryModalOpen}
        onClose={() => setCategoryModalOpen(false)}
      />

    </div>
  );
};

export default StockEntryPanel;
