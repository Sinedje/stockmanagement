import { useT } from '../../i18n/I18nContext';
import { Panel, Table, Button } from '../ui';
import React, { useMemo, useState } from 'react';
import OnlineOnly from '../../offline/OnlineOnly';
import { formatPrice } from '../../context/StoreContext';
import { useProducts, useBreakages, useStores } from '../../hooks';
import { useAuth } from '../../context/AuthContext';
import Select from '../common/Select';
import Input from '../common/Input';
import { message, Tabs, Alert, Select as AntSelect, InputNumber } from 'antd';
import { ArrowRightOutlined, DeleteOutlined, DropboxOutlined, HistoryOutlined, InboxOutlined, PlusOutlined, ShopOutlined, WarningOutlined } from '@ant-design/icons';

const BreakagePanel = ({ scopedToUserStore = false }) => {
  const t = useT();
  const { currentUser } = useAuth();
  const { stores, activeStoreId } = useStores();
  const { allProducts = [] } = useProducts();
  const {
    breakages,
    repackagings,
    declareBreakage,
    createRepackaging
  } = useBreakages();

  const isStoreScoped = scopedToUserStore || ['cashier', 'storekeeper'].includes(currentUser?.role);
  const effectiveStoreId = (isStoreScoped && currentUser?.storeId) ? currentUser.storeId : activeStoreId;
  const currentStore = stores.find(s => String(s.id) === String(effectiveStoreId));

  const [activeTab, setActiveTab] = useState('declare');
  const [isSubmittingBreakage, setIsSubmittingBreakage] = useState(false);
  const [isSubmittingRepack, setIsSubmittingRepack] = useState(false);

  // État Déclaration de casse
  const [breakageProductId, setBreakageProductId] = useState('');
  const [breakageQuantity, setBreakageQuantity] = useState('');
  const [breakageReason, setBreakageReason] = useState('Manutention');

  // État Reconditionnement groupé (multi-produits -> 1 entrée groupée "sac de casse carreaux")
  const [repackPickerId, setRepackPickerId] = useState(undefined);
  const [repackSources, setRepackSources] = useState([]); // [{ productId, quantity }]
  const [repackNewQty, setRepackNewQty] = useState('');
  const [repackNewPrice, setRepackNewPrice] = useState('');

  // Stock strictement filtré sur le magasin effectif
  const storeProducts = useMemo(
    () => (allProducts || []).filter(p => String(p.storeId) === String(effectiveStoreId)),
    [allProducts, effectiveStoreId]
  );

  // Résoudre l'article unique "sac de casse carreaux" déjà enregistré en base
  const targetSacProduct = useMemo(() => {
    const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const findExact = (list) =>
      list.find(
        p => norm(p.name) === 'sac de casse carreaux' || norm(p.designation) === 'sac de casse carreaux'
      );
    const findSimilar = (list) =>
      list.find(p => norm(p.name).includes('sac de casse') && norm(p.name).includes('carreau'));

    return (
      findExact(storeProducts) ||
      findExact(allProducts || []) ||
      findSimilar(storeProducts) ||
      findSimilar(allProducts || []) ||
      null
    );
  }, [storeProducts, allProducts]);

  const localSacProduct = useMemo(() => {
    if (!targetSacProduct) return null;
    const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const targetNorm = norm(targetSacProduct.name);
    return storeProducts.find(p => norm(p.name) === targetNorm) || null;
  }, [storeProducts, targetSacProduct]);

  const canonicalSacName = targetSacProduct?.name || 'sac de casse carreaux';

  React.useEffect(() => {
    if (repackNewPrice === '' && targetSacProduct?.price && Number(targetSacProduct.price) > 0) {
      setRepackNewPrice(String(targetSacProduct.price));
    }
  }, [targetSacProduct, repackNewPrice]);

  // Options pour sélection (exclure l'article cible sac de casse des cartons normaux à casser)
  const regularProducts = storeProducts.filter(p => {
    const n = String(p.name || '').trim().toLowerCase();
    return (
      !p.isNonInventory &&
      !p.isBreakage &&
      !n.startsWith('[casse]') &&
      !n.includes('sac de casse') &&
      !p.isRepackaged &&
      p.stock > 0
    );
  });
  const brokenProducts = storeProducts.filter(
    p => (p.isBreakage || String(p.name || '').startsWith('[Casse]') || p.category === 'Cartons Cassés') && p.stock > 0
  );

  // Liste combinée pour le reconditionnement : Cartons cassés + Nouveaux cartons du magasin (hors sac de casse)
  const repackCandidateOptions = useMemo(() => {
    const selectedIds = new Set(repackSources.map(s => String(s.productId)));
    const brokenOpts = brokenProducts
      .filter(p => !selectedIds.has(String(p.id)))
      .map(p => ({
        value: p.id,
        label: `${p.name} (Stock casse : ${p.stock})`,
      }));
    const regularOpts = regularProducts
      .filter(p => !selectedIds.has(String(p.id)))
      .map(p => ({
        value: p.id,
        label: `${p.name} (Cartons neufs dispo : ${p.stock})`,
      }));

    const groups = [];
    if (brokenOpts.length > 0) {
      groups.push({ label: 'Cartons déjà déclarés en casse', options: brokenOpts });
    }
    if (regularOpts.length > 0) {
      groups.push({ label: 'Cartons en stock magasin (reconditionnement direct)', options: regularOpts });
    }
    return groups;
  }, [brokenProducts, regularProducts, repackSources]);

  const enrichedRepackSources = useMemo(() => {
    return repackSources
      .map(s => {
        const prod = storeProducts.find(p => String(p.id) === String(s.productId));
        if (!prod) return null;
        return {
          productId: prod.id,
          name: prod.name,
          stock: Number(prod.stock || 0),
          cost: Number(prod.cost || 0),
          isBreakage: !!(prod.isBreakage || String(prod.name || '').startsWith('[Casse]')),
          quantity: Math.max(1, parseInt(s.quantity, 10) || 1),
        };
      })
      .filter(Boolean);
  }, [repackSources, storeProducts]);

  const totalSelectedCartons = useMemo(
    () => enrichedRepackSources.reduce((sum, s) => sum + s.quantity, 0),
    [enrichedRepackSources]
  );

  const handleAddRepackSource = (productId) => {
    if (!productId) return;
    const prod = storeProducts.find(p => String(p.id) === String(productId));
    if (!prod || Number(prod.stock || 0) <= 0) {
      message.warning('Cet article ne dispose plus de stock disponible.');
      setRepackPickerId(undefined);
      return;
    }
    setRepackSources(prev => {
      if (prev.some(x => String(x.productId) === String(productId))) return prev;
      return [...prev, { productId: prod.id, quantity: 1 }];
    });
    setRepackPickerId(undefined);
  };

  const handleUpdateRepackSourceQty = (productId, val) => {
    const qty = Math.max(1, parseInt(val, 10) || 1);
    setRepackSources(prev =>
      prev.map(s => (String(s.productId) === String(productId) ? { ...s, quantity: qty } : s))
    );
  };

  const handleRemoveRepackSource = (productId) => {
    setRepackSources(prev => prev.filter(s => String(s.productId) !== String(productId)));
  };

  const scopedBreakages = useMemo(
    () =>
      (breakages || [])
        .filter(b => !effectiveStoreId || String(b.storeId) === String(effectiveStoreId))
        .map(b => {
          const prod = storeProducts.find(p => String(p.id) === String(b.productId)) ||
            (allProducts || []).find(p => String(p.id) === String(b.productId));
          return {
            ...b,
            costValue: Number(b.costValue || 0) > 0
              ? Number(b.costValue)
              : Number(b.quantity || 0) * Number(prod?.cost || prod?.price || 0),
            createdBy: b.createdBy || '—',
          };
        }),
    [breakages, effectiveStoreId, storeProducts, allProducts]
  );

  const scopedRepackagings = useMemo(
    () =>
      (repackagings || [])
        .filter(r => !effectiveStoreId || String(r.storeId) === String(effectiveStoreId))
        .map(r => ({
          ...r,
          sourceProductName: r.sourceProductName || r.brokenProductName || '—',
          sourceQuantity: r.sourceQuantity ?? r.brokenQty ?? 0,
          targetProductName: r.targetProductName || r.newProductName || '—',
          targetQuantity: r.targetQuantity ?? r.newProductQty ?? 0,
          createdBy: r.createdBy || '—',
        })),
    [repackagings, effectiveStoreId]
  );

  const handleDeclareBreakage = async () => {
    if (!breakageProductId || !breakageQuantity) {
      message.error('Veuillez sélectionner un produit et indiquer une quantité.');
      return;
    }
    const qty = parseInt(breakageQuantity, 10);
    const prod = storeProducts.find(p => String(p.id) === String(breakageProductId));
    if (!prod) {
      message.error('Produit introuvable dans le stock de votre magasin.');
      return;
    }
    if (qty > prod.stock) {
      message.error(`Quantité supérieure au stock disponible (${prod.stock}).`);
      return;
    }

    setIsSubmittingBreakage(true);
    try {
      await declareBreakage(prod.id, qty, breakageReason, effectiveStoreId);
      message.success(`${qty} carton(s) déclaré(s) en casse. Les cartons cassés sont désormais vendables ou reconditionnables.`);
      setBreakageProductId('');
      setBreakageQuantity('');
      setBreakageReason('Manutention');
    } catch (err) {
      message.error(`Erreur lors de la déclaration de casse : ${err?.message || 'Opération échouée'}`);
    } finally {
      setIsSubmittingBreakage(false);
    }
  };

  const handleCreateRepackaging = async () => {
    const effectivePrice = repackNewPrice !== '' ? parseFloat(repackNewPrice) : Number(targetSacProduct?.price || 0);
    const createdSacsQty = parseInt(repackNewQty, 10);

    if (enrichedRepackSources.length === 0) {
      message.error('Veuillez sélectionner au moins un produit source à reconditionner.');
      return;
    }
    if (!createdSacsQty || createdSacsQty <= 0 || Number.isNaN(effectivePrice)) {
      message.error('Veuillez indiquer le nombre de sacs obtenus et le prix unitaire.');
      return;
    }

    for (const src of enrichedRepackSources) {
      if (src.quantity > src.stock) {
        message.error(`Quantité trop élevée pour "${src.name}" (disponible : ${src.stock}).`);
        return;
      }
    }

    setIsSubmittingRepack(true);
    try {
      await createRepackaging({
        sources: enrichedRepackSources.map(s => ({
          productId: s.productId,
          name: s.name,
          quantity: s.quantity,
        })),
        newProductName: canonicalSacName,
        newProductQty: createdSacsQty,
        defaultPrice: effectivePrice,
        storeId: effectiveStoreId,
      });
      message.success(
        `Reconditionnement groupé réussi (${enrichedRepackSources.length} référence(s), ${totalSelectedCartons} carton(s)) : +${createdSacsQty} ajouté(s) au stock de "${canonicalSacName}".`
      );
      setRepackSources([]);
      setRepackPickerId(undefined);
      setRepackNewQty('');
      setRepackNewPrice(targetSacProduct?.price ? String(targetSacProduct.price) : '');
    } catch (err) {
      message.error(`Erreur lors du reconditionnement : ${err?.message || 'Opération échouée'}`);
    } finally {
      setIsSubmittingRepack(false);
    }
  };

  const breakageColumns = [
    { key: 'date', title: t('s.date'), render: (val) => new Date(val).toLocaleDateString('fr-FR') },
    { key: 'productName', title: t('s.produit'), render: (val) => <span className="font-semibold">{val}</span> },
    { key: 'quantity', title: t('s.quantite_cassee'), render: (val) => <span className="text-red-500 font-bold">{val}</span> },
    { key: 'reason', title: t('s.motif'), render: (val) => <span className="text-sm">{val}</span> },
    { key: 'costValue', title: t('s.perte_estimee_cout'), render: (val) => <span className="text-text-muted">{formatPrice(val)}</span> },
    { key: 'createdBy', title: t('s.declare_par') },
  ];

  const repackagingColumns = [
    { key: 'date', title: t('s.date'), render: (val) => new Date(val).toLocaleDateString('fr-FR') },
    { key: 'sourceProductName', title: t('s.casses_utilisees'), render: (val) => <span className="font-semibold text-orange-500">{val}</span> },
    { key: 'sourceQuantity', title: t('s.qte_utilisee'), render: (val) => <span className="font-bold">{val}</span> },
    { key: 'arrow', title: '', render: () => <ArrowRightOutlined style={{ fontSize: 14 }} className="text-text-muted mx-auto" /> },
    { key: 'targetProductName', title: t('s.nouveau_produit_sacs'), render: (val) => <span className="font-semibold text-emerald-500">{val}</span> },
    { key: 'targetQuantity', title: t('s.qte_creee'), render: (val) => <span className="font-bold text-emerald-500">{val}</span> },
    { key: 'createdBy', title: t('s.operateur') },
  ];

  const items = [
    {
      key: 'declare',
      label: <span className="flex items-center gap-1.5"><WarningOutlined /> {t('s.declarer_une_casse')}</span>,
      children: (
        <div className="space-y-4">
          <Alert 
            title={t('s.comment_ca_marche')} 
            description={t('s.la_declaration_de_casse_retire_les_cartons_d')}
            type="info" 
            showIcon 
          />
          
          <Panel title={t('s.nouvelle_declaration_de_casse')} icon={WarningOutlined}>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
              <div className="md:col-span-2">
                <Select
                  label={t('s.produit_endommage')}
                  value={breakageProductId}
                  onChange={setBreakageProductId}
                  options={regularProducts.map(p => ({ label: `${p.name} (Stock: ${p.stock})`, value: p.id }))}
                />
              </div>
              <Input
                label={t('s.quantite')}
                type="number"
                min="1"
                value={breakageQuantity}
                onChange={e => setBreakageQuantity(e.target.value)}
              />
              <Select
                label={t('s.motif')}
                value={breakageReason}
                onChange={setBreakageReason}
                options={[
                  { label: 'Manutention', value: 'Manutention' },
                  { label: 'Transport', value: 'Transport' },
                  { label: 'Stockage', value: 'Stockage' },
                  { label: 'Autre', value: 'Autre' },
                ]}
              />
            </div>
            <div className="mt-4 flex justify-end">
              <OnlineOnly reason="Indisponible hors connexion : déclarer une casse retire des cartons du stock partagé.">
              <Button type="primary" danger loading={isSubmittingBreakage} icon={<WarningOutlined />} onClick={handleDeclareBreakage}>
                {t('s.declarer_la_casse')}
              </Button>
              </OnlineOnly>
            </div>
          </Panel>

          <Panel title={t('s.historique_des_casses')} icon={HistoryOutlined} noPadding>
            <Table columns={breakageColumns} data={scopedBreakages}
              emptyIcon={InboxOutlined} emptyTitle={t('s.aucune_casse')}
              emptyDescription={t('s.aucune_casse_declaree_pour_le_moment')} />
          </Panel>
        </div>
      )
    },
    {
      key: 'repack',
      label: <span className="flex items-center gap-1.5"><DropboxOutlined /> {t('s.reconditionnement')}</span>,
      children: (
        <div className="space-y-4">
          <Alert 
            title={t('s.reconditionnement_en_sacs')} 
            description={t('s.utilisez_les_cartons_precedemment_declares_e')}
            type="info" 
            showIcon 
          />

          <Panel title={t('s.nouveau_reconditionnement')} icon={DropboxOutlined}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              
              {/* SOURCE MULTI-PRODUITS */}
              <div className="space-y-3 p-4 bg-orange-500/5 border border-orange-500/20 rounded-lg">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-[0.8rem] font-semibold text-orange-600 flex items-center gap-2">
                    <WarningOutlined style={{ fontSize: 16 }} /> Articles sources à reconditionner (sélection multiple)
                  </h4>
                  {enrichedRepackSources.length > 0 && (
                    <span className="text-[0.7rem] font-black text-orange-600 bg-orange-500/15 px-2 py-0.5 rounded-full">
                      {enrichedRepackSources.length} réf. • {totalSelectedCartons} carton(s)
                    </span>
                  )}
                </div>

                <div>
                  <label className="text-[0.72rem] font-semibold text-text-secondary block mb-1.5">
                    Ajouter un ou plusieurs produits (cartons cassés ou cartons neufs)
                  </label>
                  <AntSelect
                    showSearch
                    value={repackPickerId}
                    onChange={handleAddRepackSource}
                    placeholder="Rechercher par référence ou nom pour ajouter à la liste..."
                    optionFilterProp="label"
                    options={repackCandidateOptions}
                    className="w-full"
                    suffixIcon={<PlusOutlined />}
                  />
                </div>

                {enrichedRepackSources.length === 0 ? (
                  <div className="text-center py-6 px-3 rounded-lg border border-dashed border-orange-500/25 text-xs text-text-muted">
                    Sélectionnez un ou plusieurs produits ci-dessus pour faire une entrée groupée en sacs de casse.
                  </div>
                ) : (
                  <div className="border border-black/10 dark:border-white/10 rounded-lg overflow-hidden bg-white/60 dark:bg-black/20 divide-y divide-black/5 dark:divide-white/5 max-h-[240px] overflow-y-auto custom-scrollbar">
                    {enrichedRepackSources.map(src => (
                      <div key={src.productId} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-text-heading truncate" title={src.name}>
                            {src.name}
                          </div>
                          <div className="text-[0.66rem] text-text-muted">
                            Dispo : <strong>{src.stock}</strong> {src.isBreakage ? '(casse déclarée)' : '(stock magasin)'}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[0.65rem] text-text-muted font-semibold">Qté :</span>
                          <InputNumber
                            size="small"
                            min={1}
                            max={src.stock}
                            value={src.quantity}
                            onChange={val => handleUpdateRepackSourceQty(src.productId, val)}
                            className="w-16"
                          />
                          <button
                            type="button"
                            onClick={() => handleRemoveRepackSource(src.productId)}
                            className="p-1 rounded text-red-500 hover:bg-red-500/15 transition-colors cursor-pointer"
                            title="Retirer de la liste"
                          >
                            <DeleteOutlined style={{ fontSize: 13 }} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* DESTINATION */}
              <div className="space-y-3 p-4 bg-emerald-500/5 border border-emerald-500/20 rounded-lg">
                <h4 className="text-[0.8rem] font-semibold text-emerald-600 flex items-center gap-2"><DropboxOutlined style={{ fontSize: 16 }}/> {t('s.resultat_sacs')}</h4>
                <div>
                  <label className="text-[0.72rem] font-semibold text-text-secondary block mb-1.5">
                    Article cible du catalogue (unique)
                  </label>
                  <div className="w-full bg-black/[0.04] dark:bg-white/5 border border-emerald-500/30 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <span className="font-black text-sm text-text-heading">{canonicalSacName}</span>
                    <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                      Stock actuel : {localSacProduct ? localSacProduct.stock : 0}
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <Input
                    label={t('s.nb_de_sacs_crees')}
                    type="number"
                    min="1"
                    value={repackNewQty}
                    onChange={e => setRepackNewQty(e.target.value)}
                  />
                  <Input
                    label={t('s.prix_unitaire_propose')}
                    type="number"
                    min="0"
                    value={repackNewPrice}
                    onChange={e => setRepackNewPrice(e.target.value)}
                  />
                </div>
              </div>

            </div>
            
            <div className="mt-4 flex justify-end">
              <OnlineOnly reason="Indisponible hors connexion : le reconditionnement déduit puis crée du stock.">
              <Button type="primary" loading={isSubmittingRepack} icon={<DropboxOutlined />} onClick={handleCreateRepackaging}>
                {t('s.effectuer_le_reconditionnement')}
              </Button>
              </OnlineOnly>
            </div>
          </Panel>

          <Panel title={t('s.historique_des_reconditionnements')} icon={HistoryOutlined} noPadding>
            <Table columns={repackagingColumns} data={scopedRepackagings}
              emptyIcon={InboxOutlined} emptyTitle={t('s.aucun_reconditionnement')}
              emptyDescription={t('s.aucun_reconditionnement_enregistre')} />
          </Panel>
        </div>
      )
    }
  ];

  return (
    <div className="animate-fade-in space-y-4">
      {isStoreScoped && (
        <div className="glass-panel rounded-xl px-4 py-3 border-primary/25 bg-primary/5 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 text-xs font-bold text-text-heading">
            <ShopOutlined className="text-primary" />
            <span>
              Stock concerné : <strong className="text-primary uppercase">{currentStore?.name || 'Votre magasin'}</strong>
            </span>
          </div>
          <span className="text-[0.7rem] text-text-muted font-medium">
            Les casses et reconditionnements s'appliquent uniquement au stock de votre magasin.
          </span>
        </div>
      )}
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={items}
        className="custom-tabs"
      />
    </div>
  );
};

export default BreakagePanel;
