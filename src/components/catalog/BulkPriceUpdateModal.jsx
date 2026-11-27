import React, { useState, useMemo, useEffect } from 'react';
import {
  Modal,
  Button,
  Checkbox,
  InputNumber,
  Radio,
  Select,
  Tag,
  Tooltip,
  Popconfirm,
  message,
  Divider,
} from 'antd';
import {
  DollarCircleOutlined,
  ShopOutlined,
  AppstoreOutlined,
  CalculatorOutlined,
  EyeOutlined,
  CheckCircleOutlined,
  SearchOutlined,
  ArrowRightOutlined,
  PercentageOutlined,
  SlidersOutlined,
  InboxOutlined,
} from '@ant-design/icons';
import { useProducts, useStores } from '../../hooks';
import { formatPrice } from '../../context/StoreContext';
import { useT } from '../../i18n/I18nContext';

const EMPTY_ARRAY = [];

/**
 * Modal de modification groupée / massive des prix (Prix d'entrée et/ou Prix de vente)
 * Permet au Manager, Admin et CEO de mettre à jour en un clic les prix :
 * - D'un article, d'une sélection d'articles, d'une gamme ou d'une catégorie
 * - Sur un, plusieurs ou tous les magasins de l'entreprise
 */
const BulkPriceUpdateModal = ({
  open,
  onClose,
  initialSelectedNames = EMPTY_ARRAY,
  initialCategory = 'Tous',
}) => {
  const t = useT();
  const { allProducts = [], categories = [], bulkUpdatePrices } = useProducts();
  const { stores = [] } = useStores();

  const [submitting, setSubmitting] = useState(false);

  // ── 1. Magasins cibles ───────────────────────────────────────────────────
  const [selectedStoreIds, setSelectedStoreIds] = useState([]);

  // ── 2. Périmètre des articles ────────────────────────────────────────────
  const [scopeMode, setScopeMode] = useState('category'); // 'category' | 'custom'
  const [selectedCategories, setSelectedCategories] = useState(['Tous']);
  const [selectedProductNames, setSelectedProductNames] = useState(new Set());
  const [articleSearch, setArticleSearch] = useState('');
  const [articleCatFilter, setArticleCatFilter] = useState('Tous');

  // ── 3. Configuration des Nouveaux Prix ──────────────────────────────────
  // Prix d'entrée / Coût
  const [updateCost, setUpdateCost] = useState(false);
  const [costMode, setCostMode] = useState('percent'); // 'fixed' | 'percent' | 'offset'
  const [costValue, setCostValue] = useState(null);

  // Prix de vente / Prix min
  const [updatePrice, setUpdatePrice] = useState(false);
  const [priceMode, setPriceMode] = useState('percent'); // 'fixed' | 'percent' | 'margin_percent' | 'margin_fixed'
  const [priceValue, setPriceValue] = useState(null);

  // Initialisation à l'ouverture : s'exécute uniquement lors de l'ouverture du modal
  useEffect(() => {
    if (open) {
      // Par défaut, tous les magasins sélectionnés
      setSelectedStoreIds((stores || []).map(s => String(s.id || s._id)));

      if (initialSelectedNames && initialSelectedNames.length > 0) {
        setScopeMode('custom');
        setSelectedProductNames(new Set(initialSelectedNames));
      } else if (initialCategory && initialCategory !== 'Tous') {
        setScopeMode('category');
        setSelectedCategories([initialCategory]);
        setSelectedProductNames(new Set());
      } else {
        setScopeMode('category');
        setSelectedCategories(['Tous']);
        setSelectedProductNames(new Set());
      }

      setUpdateCost(false);
      setCostMode('percent');
      setCostValue(null);
      setUpdatePrice(false);
      setPriceMode('percent');
      setPriceValue(null);
      setArticleSearch('');
      setArticleCatFilter('Tous');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Liste des articles uniques (dé-dupliqués par nom/référence)
  const uniqueProducts = useMemo(() => {
    const map = new Map();
    for (const p of allProducts) {
      if (!p.name) continue;
      if (!map.has(p.name)) {
        map.set(p.name, p);
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      (a.designation || a.name || '').localeCompare(b.designation || b.name || '')
    );
  }, [allProducts]);

  // Nombre d'articles uniques par catégorie
  const categoryCounts = useMemo(() => {
    const counts = {};
    for (const p of uniqueProducts) {
      const cat = p.category || 'Sans catégorie';
      counts[cat] = (counts[cat] || 0) + 1;
    }
    return counts;
  }, [uniqueProducts]);

  // Options mémoïsées pour le sélecteur de catégories
  const categorySelectOptions = useMemo(() => {
    const list = Array.isArray(categories) ? categories : [];
    const uniqueCats = Array.from(new Set(list.filter(Boolean)));
    return [
      { label: `🌟 Toutes les catégories (${uniqueProducts.length} articles)`, value: 'Tous' },
      ...uniqueCats.map(c => ({
        label: `${c} (${categoryCounts[c] || 0} article(s))`,
        value: c,
      })),
    ];
  }, [categories, uniqueProducts.length, categoryCounts]);

  const articleCatFilterOptions = useMemo(() => {
    const list = Array.isArray(categories) ? categories : [];
    const uniqueCats = Array.from(new Set(list.filter(Boolean)));
    return [
      { label: 'Toutes cat.', value: 'Tous' },
      ...uniqueCats.map(c => ({ label: c, value: c })),
    ];
  }, [categories]);

  // Gestion des magasins
  const allStoresSelected = stores.length > 0 && selectedStoreIds.length === stores.length;

  const toggleAllStores = () => {
    if (allStoresSelected) {
      setSelectedStoreIds([]);
    } else {
      setSelectedStoreIds(stores.map(s => String(s.id || s._id)));
    }
  };

  const toggleStore = (storeId) => {
    const sId = String(storeId);
    setSelectedStoreIds(prev =>
      prev.includes(sId) ? prev.filter(id => id !== sId) : [...prev, sId]
    );
  };

  // Liste des articles filtrés dans le tableau de sélection manuelle
  const filteredUniqueProducts = useMemo(() => {
    return uniqueProducts.filter(p => {
      const q = articleSearch.trim().toLowerCase();
      const matchSearch = !q ||
        (p.name || '').toLowerCase().includes(q) ||
        (p.designation || '').toLowerCase().includes(q);
      const matchCat = articleCatFilter === 'Tous' || p.category === articleCatFilter;
      return matchSearch && matchCat;
    });
  }, [uniqueProducts, articleSearch, articleCatFilter]);

  // Articles résolus selon le mode
  const resolvedTargetProducts = useMemo(() => {
    if (scopeMode === 'category') {
      if (selectedCategories.includes('Tous') || selectedCategories.length === 0) {
        return uniqueProducts;
      }
      return uniqueProducts.filter(p => selectedCategories.includes(p.category));
    } else {
      return uniqueProducts.filter(p => selectedProductNames.has(p.name));
    }
  }, [scopeMode, selectedCategories, selectedProductNames, uniqueProducts]);

  const targetNames = useMemo(() => {
    return resolvedTargetProducts.map(p => p.name);
  }, [resolvedTargetProducts]);

  // Calcul du nouveau prix pour un article donné
  const calculateNewPrices = (item) => {
    let newCost = Number(item.cost) || 0;
    let newPrice = Number(item.price) || 0;

    if (updateCost && costValue !== null && !isNaN(costValue)) {
      const val = Number(costValue);
      if (costMode === 'fixed') {
        newCost = Math.max(0, val);
      } else if (costMode === 'percent') {
        newCost = Math.max(0, Math.round(newCost * (1 + val / 100)));
      } else if (costMode === 'offset') {
        newCost = Math.max(0, newCost + val);
      }
    }

    if (updatePrice && priceValue !== null && !isNaN(priceValue)) {
      const val = Number(priceValue);
      if (priceMode === 'fixed') {
        newPrice = Math.max(0, val);
      } else if (priceMode === 'percent') {
        newPrice = Math.max(0, Math.round(newPrice * (1 + val / 100)));
      } else if (priceMode === 'margin_percent') {
        newPrice = Math.max(0, Math.round(newCost * (1 + val / 100)));
      } else if (priceMode === 'margin_fixed') {
        newPrice = Math.max(0, newCost + val);
      }
    }

    return { newCost, newPrice };
  };

  // Échantillon d'aperçu (5 premiers articles ciblés)
  const previewSample = useMemo(() => {
    return resolvedTargetProducts.slice(0, 6).map(item => {
      const { newCost, newPrice } = calculateNewPrices(item);
      const oldCost = Number(item.cost) || 0;
      const oldPrice = Number(item.price) || 0;
      const oldMargin = oldPrice - oldCost;
      const newMargin = newPrice - newCost;
      return {
        ...item,
        oldCost,
        newCost,
        oldPrice,
        newPrice,
        oldMargin,
        newMargin,
      };
    });
  }, [resolvedTargetProducts, updateCost, costMode, costValue, updatePrice, priceMode, priceValue]);

  // Validation et application
  const handleApply = async () => {
    if (selectedStoreIds.length === 0) {
      message.error('Veuillez sélectionner au moins un magasin cible.');
      return;
    }
    if (resolvedTargetProducts.length === 0) {
      message.error('Aucun article n\'est sélectionné.');
      return;
    }
    if (!updateCost && !updatePrice) {
      message.warning('Veuillez cocher au moins une modification : Prix d\'entrée ou Prix de vente.');
      return;
    }
    if (updateCost && (costValue === null || isNaN(costValue))) {
      message.warning('Veuillez renseigner une valeur valide pour le prix d\'entrée.');
      return;
    }
    if (updatePrice && (priceValue === null || isNaN(priceValue))) {
      message.warning('Veuillez renseigner une valeur valide pour le prix de vente.');
      return;
    }

    setSubmitting(true);
    const hideLoading = message.loading('Mise à jour groupée des prix en cours...', 0);

    try {
      const priceUpdates = {
        updateCost,
        costMode,
        costValue: Number(costValue),
        updatePrice,
        priceMode,
        priceValue: Number(priceValue),
      };

      const result = await bulkUpdatePrices({
        productNames: targetNames,
        storeIds: selectedStoreIds,
        categories: scopeMode === 'category' ? selectedCategories : [],
        priceUpdates,
      });

      hideLoading();
      message.success(
        `Prix mis à jour avec succès ! (${targetNames.length} article(s) × ${selectedStoreIds.length} magasin(s) = ${result?.count || (targetNames.length * selectedStoreIds.length)} fiches modifiées)`
      );
      onClose();
    } catch (err) {
      hideLoading();
      message.error(`Erreur lors de la mise à jour : ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const totalImpactedFiches = targetNames.length * selectedStoreIds.length;

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={980}
      title={
        <div className="flex items-center gap-2.5 py-1">
          <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center shrink-0">
            <DollarCircleOutlined style={{ fontSize: 20 }} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-black text-base text-text-heading">Modification groupée des prix</span>
              <Tag color="gold" className="border-none font-bold text-[0.65rem] m-0">Direction & Gestion</Tag>
            </div>
            <p className="text-[0.7rem] text-text-muted font-normal mt-0.5">
              Ajustez les prix d'entrée (coût) et les prix de vente en lot par article, par gamme et pour les magasins de votre choix.
            </p>
          </div>
        </div>
      }
      footer={
        <div className="flex items-center justify-between gap-3 pt-2 border-t border-black/5 dark:border-white/5">
          <div className="text-xs text-text-muted text-left">
            Total : <strong className="text-text-heading">{targetNames.length}</strong> article(s) × <strong className="text-text-heading">{selectedStoreIds.length}</strong> magasin(s) = <strong className="text-primary">{totalImpactedFiches}</strong> fiches impactées
          </div>
          <div className="flex items-center gap-2">
            <Button onClick={onClose} disabled={submitting}>
              {t('s.annuler')}
            </Button>
            <Popconfirm
              title="Confirmer la modification groupée"
              description={`Êtes-vous sûr de vouloir appliquer ces nouveaux prix sur ${targetNames.length} article(s) dans ${selectedStoreIds.length} magasin(s) ?`}
              okText="Oui, appliquer"
              cancelText="Annuler"
              okButtonProps={{ className: 'bg-emerald-600 hover:bg-emerald-700' }}
              onConfirm={handleApply}
              disabled={submitting || totalImpactedFiches === 0 || (!updateCost && !updatePrice)}
            >
              <Button
                type="primary"
                loading={submitting}
                disabled={totalImpactedFiches === 0 || (!updateCost && !updatePrice)}
                icon={<CheckCircleOutlined />}
                className="bg-emerald-600 hover:bg-emerald-700 border-none font-bold text-white px-5 shadow-sm"
              >
                Appliquer les prix ({totalImpactedFiches} fiches)
              </Button>
            </Popconfirm>
          </div>
        </div>
      }
      destroyOnHidden
    >
      <div className="space-y-5 max-h-[72vh] overflow-y-auto pr-1 text-[0.82rem] custom-scrollbar">

        {/* ── 1. CHOIX DES MAGASINS CIBLES ───────────────────────────────── */}
        <div className="glass-panel p-3.5 rounded-xl border border-black/5 dark:border-white/5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-text-heading text-sm">
              <ShopOutlined className="text-primary" />
              <span>1. Magasins où appliquer les modifications</span>
            </div>
            <Button
              size="small"
              type="link"
              onClick={toggleAllStores}
              className="text-xs font-semibold p-0"
            >
              {allStoresSelected ? 'Désélectionner tout' : 'Sélectionner tous les magasins'}
            </Button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
            {stores.map(store => {
              const isChecked = selectedStoreIds.includes(String(store.id || store._id));
              return (
                <div
                  key={store.id || store._id}
                  onClick={() => toggleStore(store.id || store._id)}
                  className={`p-2.5 rounded-lg border cursor-pointer transition-all flex items-center gap-2 ${
                    isChecked
                      ? 'bg-primary/10 border-primary text-text-heading shadow-xs'
                      : 'bg-black/5 dark:bg-white/5 border-transparent text-text-muted hover:border-black/10 dark:hover:border-white/10'
                  }`}
                >
                  <Checkbox checked={isChecked} />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-xs truncate">{store.name}</div>
                    <div className="text-[0.62rem] text-text-muted truncate">{store.city || 'Point de vente'}</div>
                  </div>
                </div>
              );
            })}
          </div>

          {selectedStoreIds.length === 0 && (
            <div className="text-xs text-red-500 font-semibold">
              ⚠️ Veuillez sélectionner au moins un magasin.
            </div>
          )}
        </div>

        {/* ── 2. PÉRIMÈTRE DES ARTICLES (GAMME OU SÉLECTION) ─────────────── */}
        <div className="glass-panel p-3.5 rounded-xl border border-black/5 dark:border-white/5 space-y-3">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-text-heading text-sm">
              <AppstoreOutlined className="text-primary" />
              <span>2. Périmètre des articles concernés</span>
            </div>

            <Radio.Group
              size="small"
              value={scopeMode}
              onChange={e => setScopeMode(e.target.value)}
              buttonStyle="solid"
            >
              <Radio.Button value="category">Par Gamme / Catégorie</Radio.Button>
              <Radio.Button value="custom">Sélection personnalisée ({selectedProductNames.size})</Radio.Button>
            </Radio.Group>
          </div>

          {/* Mode A : Catégorie / Gamme */}
          {scopeMode === 'category' ? (
            <div className="space-y-2">
              <div className="text-xs text-text-muted">
                Sélectionnez une ou plusieurs gammes de produits pour appliquer le changement à tous leurs articles :
              </div>
              <Select
                mode="multiple"
                className="w-full"
                value={selectedCategories}
                placeholder="Choisir des catégories..."
                onChange={vals => {
                  if (vals.includes('Tous') && !selectedCategories.includes('Tous')) {
                    setSelectedCategories(['Tous']);
                  } else if (vals.length > 1 && vals.includes('Tous')) {
                    setSelectedCategories(vals.filter(v => v !== 'Tous'));
                  } else if (vals.length === 0) {
                    setSelectedCategories(['Tous']);
                  } else {
                    setSelectedCategories(vals);
                  }
                }}
                options={categorySelectOptions}
              />

              <div className="flex items-center gap-2 text-xs text-primary font-semibold pt-1">
                <CheckCircleOutlined />
                <span>
                  {selectedCategories.includes('Tous')
                    ? `Tous les articles du catalogue seront impactés (${uniqueProducts.length} articles uniques)`
                    : `${resolvedTargetProducts.length} article(s) trouvé(s) dans ${selectedCategories.length} catégorie(s)`}
                </span>
              </div>
            </div>
          ) : (
            /* Mode B : Sélection manuelle avec recherche */
            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-2">
                <div className="flex items-center gap-2 w-full sm:w-auto flex-1">
                  <div className="relative flex-1 max-w-xs">
                    <SearchOutlined className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted text-xs" />
                    <input
                      type="text"
                      className="w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-lg pl-8 pr-3 py-1 text-xs text-text-heading placeholder-text-muted focus:outline-hidden focus:border-primary"
                      placeholder="Rechercher un article..."
                      value={articleSearch}
                      onChange={e => setArticleSearch(e.target.value)}
                    />
                  </div>

                  <Select
                    size="small"
                    value={articleCatFilter}
                    onChange={setArticleCatFilter}
                    className="w-36"
                    options={articleCatFilterOptions}
                  />
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto">
                  <Button
                    size="small"
                    type="link"
                    className="text-xs p-0"
                    onClick={() => {
                      const allVisible = new Set(selectedProductNames);
                      filteredUniqueProducts.forEach(p => allVisible.add(p.name));
                      setSelectedProductNames(allVisible);
                    }}
                  >
                    Tout cocher ({filteredUniqueProducts.length})
                  </Button>
                  <span className="text-text-muted">|</span>
                  <Button
                    size="small"
                    type="link"
                    className="text-xs p-0 text-text-muted"
                    onClick={() => setSelectedProductNames(new Set())}
                  >
                    Tout décocher
                  </Button>
                </div>
              </div>

              {/* Liste d'articles à cocher */}
              <div className="border border-black/10 dark:border-white/10 rounded-lg max-h-48 overflow-y-auto divide-y divide-black/5 dark:divide-white/5">
                {filteredUniqueProducts.length === 0 ? (
                  <div className="p-4 text-center text-xs text-text-muted italic">
                    Aucun article ne correspond à votre recherche.
                  </div>
                ) : (
                  filteredUniqueProducts.map(prod => {
                    const isSelected = selectedProductNames.has(prod.name);
                    return (
                      <div
                        key={prod.name}
                        onClick={() => {
                          const next = new Set(selectedProductNames);
                          if (isSelected) next.delete(prod.name);
                          else next.add(prod.name);
                          setSelectedProductNames(next);
                        }}
                        className={`p-2 flex items-center justify-between gap-3 text-xs cursor-pointer transition-colors ${
                          isSelected ? 'bg-primary/5 font-semibold' : 'hover:bg-black/5 dark:hover:bg-white/5'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Checkbox checked={isSelected} />
                          <div className="w-7 h-7 rounded bg-black/5 dark:bg-white/5 flex items-center justify-center overflow-hidden shrink-0">
                            {prod.image ? (
                              <img src={prod.image} alt="" className="w-full h-full object-cover" />
                            ) : (
                              <InboxOutlined className="opacity-20 text-xs" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <span className="text-text-heading font-bold">{prod.name}</span>
                            <span className="text-text-muted ml-1.5 truncate">({prod.designation || prod.name})</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <Tag className="border-none text-[0.62rem] py-0 px-1.5 m-0 font-normal">{prod.category || 'Sans cat.'}</Tag>
                          <span className="text-text-muted text-[0.7rem]">Coût: {formatPrice(prod.cost || 0)}</span>
                          <span className="text-primary font-bold">{formatPrice(prod.price || 0)}</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="text-xs text-text-muted">
                <strong>{selectedProductNames.size}</strong> article(s) actuellement sélectionné(s).
              </div>
            </div>
          )}
        </div>

        {/* ── 3. CONFIGURATION DES NOUVEAUX PRIX ─────────────────────────── */}
        <div className="glass-panel p-3.5 rounded-xl border border-black/5 dark:border-white/5 space-y-3">
          <div className="flex items-center gap-2 font-bold text-text-heading text-sm">
            <CalculatorOutlined className="text-primary" />
            <span>3. Définir les nouveaux prix</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

            {/* BLOC PRIX D'ENTRÉE (COÛT D'ACHAT) */}
            <div className={`p-3 rounded-xl border transition-all ${
              updateCost
                ? 'bg-amber-500/5 border-amber-500/40 shadow-xs'
                : 'bg-black/5 dark:bg-white/5 border-transparent opacity-80'
            }`}>
              <div className="flex items-center justify-between pb-2 border-b border-black/5 dark:border-white/5">
                <div className="flex items-center gap-2">
                  <Checkbox
                    checked={updateCost}
                    onChange={e => setUpdateCost(e.target.checked)}
                    id="chkUpdateCost"
                  />
                  <label htmlFor="chkUpdateCost" className="font-bold text-xs text-text-heading cursor-pointer">
                    Modifier le Prix d'Entrée (Coût)
                  </label>
                </div>
                {updateCost && <Tag color="warning" className="border-none text-[0.62rem] font-bold m-0">Actif</Tag>}
              </div>

              {updateCost ? (
                <div className="space-y-3 pt-3">
                  <div>
                    <label className="text-[0.68rem] text-text-muted font-semibold block mb-1">Méthode de calcul :</label>
                    <Radio.Group
                      size="small"
                      value={costMode}
                      onChange={e => setCostMode(e.target.value)}
                      className="w-full flex flex-col gap-1.5"
                    >
                      <Radio value="percent">
                        <span className="text-xs">Variation en pourcentage (ex: +5%, -10%)</span>
                      </Radio>
                      <Radio value="fixed">
                        <span className="text-xs">Valeur fixe uniforme (ex: 12 500 FCFA)</span>
                      </Radio>
                      <Radio value="offset">
                        <span className="text-xs">Ajustement montant fixe (ex: +500 FCFA)</span>
                      </Radio>
                    </Radio.Group>
                  </div>

                  <div>
                    <label className="text-[0.68rem] text-text-muted font-semibold block mb-1">
                      {costMode === 'percent'
                        ? 'Pourcentage de variation (%) :'
                        : costMode === 'fixed'
                        ? 'Nouveau prix d\'entrée (FCFA) :'
                        : 'Montant à ajouter ou soustraire (FCFA) :'}
                    </label>
                    <InputNumber
                      className="w-full"
                      value={costValue}
                      onChange={setCostValue}
                      placeholder={costMode === 'percent' ? '+5 ou -10' : '0'}
                      addonAfter={costMode === 'percent' ? '%' : 'FCFA'}
                    />
                  </div>
                </div>
              ) : (
                <p className="text-xs text-text-muted italic pt-3">
                  Le prix d'entrée actuel restera inchangé. Cochez la case pour le modifier.
                </p>
              )}
            </div>

            {/* BLOC PRIX DE VENTE (CATALOGUE / MINIMUM) */}
            <div className={`p-3 rounded-xl border transition-all ${
              updatePrice
                ? 'bg-emerald-500/5 border-emerald-500/40 shadow-xs'
                : 'bg-black/5 dark:bg-white/5 border-transparent opacity-80'
            }`}>
              <div className="flex items-center justify-between pb-2 border-b border-black/5 dark:border-white/5">
                <div className="flex items-center gap-2">
                  <Checkbox
                    checked={updatePrice}
                    onChange={e => setUpdatePrice(e.target.checked)}
                    id="chkUpdatePrice"
                  />
                  <label htmlFor="chkUpdatePrice" className="font-bold text-xs text-text-heading cursor-pointer">
                    Modifier le Prix de Vente (Catalogue / Min.)
                  </label>
                </div>
                {updatePrice && <Tag color="success" className="border-none text-[0.62rem] font-bold m-0">Actif</Tag>}
              </div>

              {updatePrice ? (
                <div className="space-y-3 pt-3">
                  <div>
                    <label className="text-[0.68rem] text-text-muted font-semibold block mb-1">Méthode de calcul :</label>
                    <Radio.Group
                      size="small"
                      value={priceMode}
                      onChange={e => setPriceMode(e.target.value)}
                      className="w-full flex flex-col gap-1.5"
                    >
                      <Radio value="percent">
                        <span className="text-xs">Variation en pourcentage du prix de vente (ex: +10%)</span>
                      </Radio>
                      <Radio value="fixed">
                        <span className="text-xs">Valeur fixe uniforme (ex: 15 000 FCFA)</span>
                      </Radio>
                      <Radio value="margin_percent">
                        <span className="text-xs">Marge en % sur le prix d'entrée (ex: Coût + 25%)</span>
                      </Radio>
                      <Radio value="margin_fixed">
                        <span className="text-xs">Marge fixe sur le prix d'entrée (ex: Coût + 2 000 FCFA)</span>
                      </Radio>
                    </Radio.Group>
                  </div>

                  <div>
                    <label className="text-[0.68rem] text-text-muted font-semibold block mb-1">
                      {priceMode === 'percent'
                        ? 'Pourcentage de variation du prix (%) :'
                        : priceMode === 'fixed'
                        ? 'Nouveau prix de vente (FCFA) :'
                        : priceMode === 'margin_percent'
                        ? 'Marge bénéficiaire sur le coût (%) :'
                        : 'Marge fixe en FCFA :'}
                    </label>
                    <InputNumber
                      className="w-full"
                      value={priceValue}
                      onChange={setPriceValue}
                      placeholder={priceMode.includes('percent') ? '+10 ou 25' : '0'}
                      addonAfter={priceMode.includes('percent') ? '%' : 'FCFA'}
                    />
                  </div>
                </div>
              ) : (
                <p className="text-xs text-text-muted italic pt-3">
                  Le prix de vente actuel restera inchangé. Cochez la case pour le modifier.
                </p>
              )}
            </div>

          </div>
        </div>

        {/* ── 4. APERÇU EN DIRECT DU RÉSULTAT (LIVE PREVIEW) ─────────────── */}
        <div className="glass-panel p-3.5 rounded-xl border border-black/5 dark:border-white/5 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-text-heading text-sm">
              <EyeOutlined className="text-primary" />
              <span>4. Aperçu du résultat (Échantillon des articles ciblés)</span>
            </div>
            <span className="text-[0.68rem] text-text-muted">
              {resolvedTargetProducts.length} article(s) concerné(s)
            </span>
          </div>

          {previewSample.length === 0 ? (
            <div className="p-4 text-center text-xs text-text-muted italic">
              Sélectionnez des articles pour visualiser la prévisualisation des prix.
            </div>
          ) : (
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-black/10 dark:border-white/10 text-[0.68rem] text-text-muted uppercase">
                    <th className="py-2 px-2">Article / Réf.</th>
                    <th className="py-2 px-2">Gamme</th>
                    <th className="py-2 px-2">Coût d'entrée</th>
                    <th className="py-2 px-2">Prix de vente</th>
                    <th className="py-2 px-2 text-right">Marge calculée</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5 dark:divide-white/5">
                  {previewSample.map(item => {
                    const costChanged = updateCost && item.oldCost !== item.newCost;
                    const priceChanged = updatePrice && item.oldPrice !== item.newPrice;

                    return (
                      <tr key={item.name} className="hover:bg-black/5 dark:hover:bg-white/5">
                        <td className="py-2 px-2 font-semibold">
                          <div className="text-text-heading font-bold">{item.name}</div>
                          <div className="text-[0.65rem] text-text-muted truncate max-w-[180px]">{item.designation}</div>
                        </td>
                        <td className="py-2 px-2">
                          <Tag className="border-none text-[0.62rem] py-0 px-1.5 m-0 font-normal">{item.category}</Tag>
                        </td>
                        <td className="py-2 px-2">
                          {costChanged ? (
                            <div className="flex items-center gap-1.5 font-bold">
                              <span className="text-text-muted line-through text-[0.7rem]">{formatPrice(item.oldCost)}</span>
                              <ArrowRightOutlined style={{ fontSize: 9 }} className="text-amber-500" />
                              <span className="text-amber-600 dark:text-amber-400">{formatPrice(item.newCost)}</span>
                            </div>
                          ) : (
                            <span className="text-text-muted">{formatPrice(item.oldCost)}</span>
                          )}
                        </td>
                        <td className="py-2 px-2">
                          {priceChanged ? (
                            <div className="flex items-center gap-1.5 font-bold">
                              <span className="text-text-muted line-through text-[0.7rem]">{formatPrice(item.oldPrice)}</span>
                              <ArrowRightOutlined style={{ fontSize: 9 }} className="text-emerald-500" />
                              <span className="text-emerald-600 dark:text-emerald-400">{formatPrice(item.newPrice)}</span>
                            </div>
                          ) : (
                            <span className="text-text-heading font-bold">{formatPrice(item.oldPrice)}</span>
                          )}
                        </td>
                        <td className="py-2 px-2 text-right">
                          <span className={`font-bold ${item.newMargin >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                            {formatPrice(item.newMargin)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

      </div>
    </Modal>
  );
};

export default BulkPriceUpdateModal;
