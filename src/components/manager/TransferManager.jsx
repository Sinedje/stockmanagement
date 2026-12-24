import { useT } from '../../i18n/I18nContext';
import { Toolbar, Panel, Table, Button } from '../ui';
import Modal from '../common/Modal';
import React, { useState, useMemo } from 'react';
import { printHeaderHtml } from '../common/PrintHeader';
import OnlineOnly from '../../offline/OnlineOnly';
import { formatPrice } from '../../context/StoreContext';
import { useStores, useProducts, useSettings } from '../../hooks';
import { useAuth } from '../../context/AuthContext';
import {
  EyeOutlined,
  FileTextOutlined,
  PlusOutlined,
  PrinterOutlined,
  ShopOutlined,
  SwapOutlined,
  VerticalAlignBottomOutlined,
  VerticalAlignTopOutlined,
} from '@ant-design/icons';
import { InputNumber, Popconfirm, Segmented, Select, Tag, message } from 'antd';
import { escapeHtml } from '../../utils/escapeHtml';

const TransferManager = ({ scopedToUserStore = false }) => {
  const t = useT();
  const { currentUser } = useAuth();
  const {
    transfers,
    activeStoreId,
    stores,
    createTransfer,
    receiveTransfer,
  } = useStores();
  const { companySettings } = useSettings();
  const { allProducts = [] } = useProducts();

  const isStoreScoped = scopedToUserStore || ['cashier', 'storekeeper'].includes(currentUser?.role);
  const effectiveStoreId = (isStoreScoped && currentUser?.storeId) ? currentUser.storeId : activeStoreId;

  const [activeTab, setActiveTab] = useState('outgoing');
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [selectedToStore, setSelectedToStore] = useState(null);
  const [transferItems, setTransferItems] = useState([]);
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [quantity, setQuantity] = useState(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [receivingId, setReceivingId] = useState(null);
  const [previewTransfer, setPreviewTransfer] = useState(null);

  const currentStore = stores.find(s => String(s.id) === String(effectiveStoreId));
  const otherStores = stores.filter(s => String(s.id) !== String(effectiveStoreId));

  // Produits disponibles uniquement dans le magasin d'origine effectif
  const storeProducts = useMemo(
    () => (allProducts || []).filter(p => String(p.storeId) === String(effectiveStoreId)),
    [allProducts, effectiveStoreId]
  );

  // Résout strictement le Prix d'Achat (PA) unitaire d'une ligne de transfert/réception
  const resolveItemCost = (item, fromStoreId) => {
    const prodById = item.productId
      ? (allProducts || []).find(p => String(p.id) === String(item.productId))
      : null;
    const prodByStoreName = !prodById && item.name
      ? (allProducts || []).find(
          p =>
            String(p.storeId) === String(fromStoreId) &&
            (p.name || '').trim().toLowerCase() === (item.name || '').trim().toLowerCase()
        )
      : null;
    const prodAny = !prodById && !prodByStoreName && item.name
      ? (allProducts || []).find(
          p => (p.name || '').trim().toLowerCase() === (item.name || '').trim().toLowerCase()
        )
      : null;
    const refProd = prodById || prodByStoreName || prodAny;

    return Number(item.unitCost ?? item.unit_cost ?? refProd?.cost ?? 0) || 0;
  };

  const computeTransferAmounts = (transfer) => {
    const itemsWithAmounts = (transfer?.items || []).map((item) => {
      const qty = Number(item.quantity || 0);
      const unitCost = resolveItemCost(item, transfer?.fromStoreId);
      const lineTotal = Math.round(qty * unitCost * 100) / 100;
      return {
        ...item,
        unitCost,
        lineTotal,
      };
    });
    const totalCostValue = itemsWithAmounts.reduce((s, it) => s + it.lineTotal, 0);
    return { itemsWithAmounts, totalCostValue };
  };

  // Transferts sortants et entrants strictement filtrés pour effectiveStoreId
  const outgoingTransfers = useMemo(() =>
    (transfers || [])
      .filter(tr => String(tr.fromStoreId) === String(effectiveStoreId))
      .sort((a, b) => new Date(b.date) - new Date(a.date)),
  [transfers, effectiveStoreId]);

  const incomingTransfers = useMemo(() =>
    (transfers || [])
      .filter(tr => String(tr.toStoreId) === String(effectiveStoreId))
      .sort((a, b) => new Date(b.date) - new Date(a.date)),
  [transfers, effectiveStoreId]);

  const displayedTransfers = activeTab === 'outgoing' ? outgoingTransfers : incomingTransfers;

  const modalTotalAmount = useMemo(
    () => transferItems.reduce((sum, it) => sum + Number(it.quantity || 0) * Number(it.unitCost || 0), 0),
    [transferItems]
  );

  // Handlers
  const handleAddItem = () => {
    if (!selectedProduct) {
      message.warning('Sélectionnez un produit');
      return;
    }
    const product = storeProducts.find(p => String(p.id) === String(selectedProduct));
    if (!product) return;

    if (quantity > product.stock) {
      message.error(`Stock insuffisant. Maximum disponible : ${product.stock}`);
      return;
    }

    const unitCost = Number(product.cost || 0);
    const unitPrice = Number(product.price || 0);

    const existingItem = transferItems.find(i => String(i.productId) === String(selectedProduct));
    if (existingItem) {
      const newQty = existingItem.quantity + quantity;
      if (newQty > product.stock) {
        message.error(`Stock insuffisant. Maximum disponible : ${product.stock}`);
        return;
      }
      setTransferItems(prev =>
        prev.map(i =>
          String(i.productId) === String(selectedProduct)
            ? { ...i, quantity: newQty, unitCost, unitPrice }
            : i
        )
      );
    } else {
      setTransferItems(prev => [
        ...prev,
        { productId: product.id, name: product.name, quantity, unitCost, unitPrice },
      ]);
    }

    setSelectedProduct(null);
    setQuantity(1);
  };

  const handleRemoveItem = (productId) => {
    setTransferItems(prev => prev.filter(i => String(i.productId) !== String(productId)));
  };

  const handleSubmitTransfer = async () => {
    if (!selectedToStore) {
      message.warning('Veuillez sélectionner un magasin de destination.');
      return;
    }
    if (transferItems.length === 0) {
      message.warning('Ajoutez au moins un produit à transférer.');
      return;
    }

    setIsSubmitting(true);
    try {
      await createTransfer(selectedToStore, transferItems, 'Transfert interne', effectiveStoreId);
      message.success('Transfert créé avec succès ! Stock mis à jour.');
      setIsModalVisible(false);
      setTransferItems([]);
      setSelectedToStore(null);
      setActiveTab('outgoing');
    } catch (err) {
      message.error(`Erreur lors du transfert : ${err?.message || 'Opération échouée'}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmReceive = async (record) => {
    if (isStoreScoped && String(record.toStoreId) !== String(effectiveStoreId)) {
      message.error('Vous ne pouvez réceptionner que les transferts destinés à votre magasin.');
      return;
    }
    setReceivingId(record.id);
    try {
      await receiveTransfer(record.id);
      message.success('Réception validée ! Le stock de votre magasin a été mis à jour.');
    } catch (err) {
      message.error(`Erreur lors de la réception : ${err?.message || 'Opération échouée'}`);
    } finally {
      setReceivingId(null);
    }
  };

  const handlePrintTransfer = (transfer) => {
    const printWindow = window.open('', '_blank');
    const fromStore = stores.find(s => String(s.id) === String(transfer.fromStoreId))?.name || 'Inconnu';
    const toStore = stores.find(s => String(s.id) === String(transfer.toStoreId))?.name || 'Inconnu';
    const { itemsWithAmounts, totalCostValue } = computeTransferAmounts(transfer);
    const isReceptionVoucher = activeTab === 'incoming' || transfer.status === 'completed';
    const voucherTitle = isReceptionVoucher
      ? 'BON DE RÉCEPTION & TRANSFERT INTERNE'
      : t('s.bon_de_transfert_interne');

    printWindow.document.write(`
      <html>
        <head>
          <title>${isReceptionVoucher ? 'Bon de Réception' : 'Bon de Transfert'} ${escapeHtml(transfer.reference)}</title>
          <style>
            @page { margin: 0; }
            body { font-family: system-ui, sans-serif; padding: 12mm; color: #000; margin: 0; }
            .meta { display: flex; justify-content: space-between; margin-bottom: 24px; margin-top: 16px; gap: 16px; }
            .meta-box { border: 1px solid #cbd5e1; padding: 14px; border-radius: 8px; width: 48%; font-size: 13px; line-height: 1.6; }
            table { width: 100%; border-collapse: collapse; margin-top: 14px; font-size: 13px; }
            th, td { border: 1px solid #334155; padding: 9px 12px; text-align: left; }
            th { background-color: #f1f5f9; font-weight: 800; text-transform: uppercase; font-size: 11px; }
            .num { text-align: right; white-space: nowrap; }
            .center { text-align: center; }
            .total-row td { background-color: #f8fafc; font-weight: 900; font-size: 14px; border-top: 2px solid #0f172a; }
            .footer { margin-top: 56px; display: flex; justify-content: space-between; }
            .signature { border-top: 1px solid #000; width: 220px; text-align: center; padding-top: 8px; font-size: 12px; font-weight: 600; }
            @media print { button { display: none; } }
          </style>
        </head>
        <body>
          ${printHeaderHtml(companySettings, { title: voucherTitle })}
          <div class="meta">
            <div class="meta-box">
              <strong>${t('s.ref')}</strong> ${escapeHtml(transfer.reference)}<br/>
              <strong>${t('s.date_2')}</strong> ${new Date(transfer.date).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}<br/>
              <strong>${t('s.statut_2')}</strong> ${transfer.status === 'completed' ? 'Réceptionné' : 'En transit'}
              ${transfer.receivedBy ? `<br/><strong>Réceptionné par :</strong> ${escapeHtml(transfer.receivedBy)}` : ''}
            </div>
            <div class="meta-box">
              <strong>${t('s.de')}</strong> ${escapeHtml(fromStore)}<br/>
              <strong>${t('s.vers')}</strong> ${escapeHtml(toStore)}<br/>
              <strong>${t('s.initie_par')}</strong> ${escapeHtml(transfer.initiatedBy || '—')}
              ${transfer.receivedDate ? `<br/><strong>Date réception :</strong> ${new Date(transfer.receivedDate).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}
            </div>
          </div>
          <table>
            <thead>
              <tr>
                <th>${t('s.article')}</th>
                <th class="center">${t('s.quantite')}</th>
                <th class="num">Prix d'Achat Unit.</th>
                <th class="num">Montant (PA)</th>
              </tr>
            </thead>
            <tbody>
              ${itemsWithAmounts.map(item => `
                <tr>
                  <td><strong>${escapeHtml(item.name)}</strong></td>
                  <td class="center">${escapeHtml(item.quantity)}</td>
                  <td class="num">${formatPrice(item.unitCost)}</td>
                  <td class="num"><strong>${formatPrice(item.lineTotal)}</strong></td>
                </tr>
              `).join('')}
              <tr class="total-row">
                <td colspan="3" class="num">MONTANT TOTAL DU BON (PRIX D'ACHAT) :</td>
                <td class="num">${formatPrice(totalCostValue)}</td>
              </tr>
            </tbody>
          </table>
          <div class="footer">
            <div class="signature">${t('s.signature_expediteur')}</div>
            <div class="signature">${t('s.signature_receptionnaire')}</div>
          </div>
          <script>window.onload = () => window.print();</script>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  const columns = [
    {
      key: 'reference',
      title: t('s.reference'),
      render: (val, record) => {
        const isClientReturn = /\[retour client\]/i.test(String(record?.notes || ''));
        return (
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-bold text-text-heading">{val}</span>
              {isClientReturn && (
                <Tag color="orange" className="m-0 text-[0.6rem] font-bold px-1.5 py-0 leading-tight">
                  Retour Client
                </Tag>
              )}
            </div>
            {record?.notes && (
              <span className="text-[0.65rem] text-text-muted truncate max-w-[220px]" title={record.notes}>
                {record.notes}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: 'date',
      title: t('s.date'),
      render: (val) => <span className="text-sm">{new Date(val).toLocaleDateString('fr-FR')}</span>,
    },
    {
      key: activeTab === 'outgoing' ? 'toStoreId' : 'fromStoreId',
      title: activeTab === 'outgoing' ? 'Destinataire' : 'Expéditeur',
      render: (storeId) => (
        <span className="font-semibold text-primary">
          {stores.find(s => String(s.id) === String(storeId))?.name || 'Inconnu'}
        </span>
      ),
    },
    {
      key: 'items',
      title: t('s.articles'),
      render: (items, record) => {
        const { itemsWithAmounts } = computeTransferAmounts(record);
        return (
          <div className="flex flex-col gap-1">
            {itemsWithAmounts.map((i, idx) => (
              <span key={idx} className="text-xs bg-bg-secondary px-2 py-1 rounded flex items-center justify-between gap-2">
                <span><strong>{i.quantity}×</strong> {i.name}</span>
                <span className="text-primary font-bold tabular-nums">{formatPrice(i.lineTotal)}</span>
              </span>
            ))}
          </div>
        );
      },
    },
    {
      key: 'amount',
      title: 'Montant (PA)',
      align: 'right',
      render: (_, record) => {
        const { totalCostValue } = computeTransferAmounts(record);
        return (
          <div className="text-right whitespace-nowrap">
            <div className="font-black text-text-heading text-sm">{formatPrice(totalCostValue)}</div>
            <div className="text-[0.65rem] text-text-muted font-semibold">Prix d'achat</div>
          </div>
        );
      },
    },
    {
      key: 'status',
      title: t('s.statut'),
      render: (val) => {
        if (val === 'completed') return <Tag color="success">{t('s.receptionne')}</Tag>;
        return <Tag color="processing">{t('s.en_transit')}</Tag>;
      },
    },
    {
      key: 'actions',
      title: t('s.actions'),
      render: (_, record) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="small"
            icon={<EyeOutlined style={{ fontSize: 13 }} />}
            onClick={() => setPreviewTransfer(record)}
            className="bg-primary/10 text-primary border-none hover:bg-primary hover:text-white"
            title="Voir le bon et son montant (prix d'achat)"
          >
            Voir
          </Button>
          <Button
            size="small"
            icon={<PrinterOutlined style={{ fontSize: 14 }} />}
            onClick={() => handlePrintTransfer(record)}
            title={t('s.imprimer_le_bon')}
          />
          {activeTab === 'incoming' &&
            record.status === 'in_transit' &&
            String(record.toStoreId) === String(effectiveStoreId) && (
            <Popconfirm
              title={t('s.confirmer_la_reception')}
              description={t('s.les_articles_seront_ajoutes_a_votre_stock')}
              onConfirm={() => handleConfirmReceive(record)}
              okText={t('s.oui_recevoir')}
              cancelText={t('s.annuler')}
            >
              <Button
                size="small"
                type="primary"
                loading={receivingId === record.id}
                className="bg-emerald-500 hover:bg-emerald-600 border-none"
              >
                Recevoir
              </Button>
            </Popconfirm>
          )}
        </div>
      ),
    },
  ];

  const previewData = previewTransfer ? computeTransferAmounts(previewTransfer) : null;

  return (
    <div className="animate-fade-in space-y-4">
      {isStoreScoped && (
        <div className="glass-panel rounded-xl px-4 py-3 border-primary/25 bg-primary/5 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 text-xs font-bold text-text-heading">
            <ShopOutlined className="text-primary" />
            <span>
              Magasin actif : <strong className="text-primary uppercase">{currentStore?.name || 'Votre magasin'}</strong>
            </span>
          </div>
          <span className="text-[0.7rem] text-text-muted font-medium">
            Vous pouvez uniquement expédier depuis et réceptionner vers ce magasin (valorisation au prix d'achat).
          </span>
        </div>
      )}

      {/* Commandes : onglets de sens + création */}
      <Toolbar right={
        <OnlineOnly reason="Indisponible hors connexion : un transfert engage deux magasins et doit être visible des deux côtés au même moment.">
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setIsModalVisible(true)}>
            {t('s.nouveau_transfert')}
          </Button>
        </OnlineOnly>
      }>
        <Segmented
          value={activeTab}
          onChange={setActiveTab}
          options={[
            {
              value: 'outgoing',
              label: (
                <span className="flex items-center gap-1.5">
                  <VerticalAlignTopOutlined /> Sortants (Transferts)
                  {outgoingTransfers.filter(tr => tr.status === 'in_transit').length > 0 && (
                    <span className="bg-primary/20 text-primary px-1.5 rounded text-[0.65rem]">
                      {outgoingTransfers.filter(tr => tr.status === 'in_transit').length}
                    </span>
                  )}
                </span>
              ),
            },
            {
              value: 'incoming',
              label: (
                <span className="flex items-center gap-1.5">
                  <VerticalAlignBottomOutlined /> Entrants (Réceptions)
                  {incomingTransfers.filter(tr => tr.status === 'in_transit').length > 0 && (
                    <span className="bg-red-500 text-white px-1.5 rounded text-[0.65rem]">
                      {incomingTransfers.filter(tr => tr.status === 'in_transit').length}
                    </span>
                  )}
                </span>
              ),
            },
          ]}
        />
      </Toolbar>

      {/* Données */}
      <Panel noPadding>
        <Table
          columns={columns}
          data={displayedTransfers}
          emptyIcon={FileTextOutlined}
          emptyTitle={t('s.aucun_transfert')}
          emptyDescription={`Vous n'avez aucun transfert ${activeTab === 'outgoing' ? 'sortant' : 'entrant'} pour le moment.`}
        />
      </Panel>

      {/* Modal Nouveau Transfert */}
      <Modal
        title={
          <div className="flex items-center gap-2 text-text-heading font-black text-xl mb-2">
            <SwapOutlined className="text-primary" />
            {t('s.nouveau_transfert_2')}
          </div>
        }
        open={isModalVisible}
        onClose={() => {
          if (isSubmitting) return;
          setIsModalVisible(false);
          setTransferItems([]);
          setSelectedToStore(null);
        }}
        footer={null}
        width={820}
      >
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-black/[0.03] dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl p-4">
              <div className="text-[0.65rem] font-bold text-text-muted uppercase tracking-widest mb-1">
                Magasin d'origine
              </div>
              <div className="font-black text-base text-text-heading flex items-center gap-2">
                <ShopOutlined className="text-primary" />
                {currentStore?.name || 'Magasin actif'}
              </div>
            </div>

            <div className="bg-primary/5 border border-primary/20 rounded-xl p-4">
              <h3 className="text-[0.65rem] font-bold text-primary uppercase tracking-widest mb-2">1. Destination</h3>
              <Select
                className="w-full"
                size="large"
                placeholder={t('s.selectionnez_le_magasin_de_destination')}
                value={selectedToStore}
                onChange={setSelectedToStore}
                options={otherStores.map(s => ({ value: s.id, label: s.name }))}
              />
            </div>
          </div>

          <div className="bg-bg-secondary border border-black/5 dark:border-white/5 rounded-xl p-5">
            <h3 className="text-sm font-bold text-text-heading uppercase tracking-widest mb-4">{t('s.2_articles_a_transferer')}</h3>
            <div className="flex flex-wrap sm:flex-nowrap gap-3 mb-4">
              <Select
                className="flex-1 min-w-[220px]"
                showSearch
                placeholder={t('s.rechercher_un_produit')}
                value={selectedProduct}
                onChange={setSelectedProduct}
                options={storeProducts.map(p => ({
                  value: p.id,
                  label: `${p.name} (Stock: ${p.stock} — PA: ${formatPrice(p.cost || 0)})`,
                  disabled: p.stock <= 0,
                }))}
                filterOption={(input, option) =>
                  (option?.label ?? '').toLowerCase().includes(input.toLowerCase())
                }
              />
              <InputNumber
                min={1}
                value={quantity}
                onChange={setQuantity}
                className="w-24"
              />
              <Button type="primary" onClick={handleAddItem}>
                {t('s.ajouter')}
              </Button>
            </div>

            {transferItems.length > 0 && (
              <div className="mt-4 border border-black/10 dark:border-white/10 rounded-lg overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead className="bg-black/5 dark:bg-white/5 font-bold uppercase tracking-wider text-[0.7rem] text-text-muted">
                    <tr>
                      <th className="px-4 py-3">{t('s.article')}</th>
                      <th className="px-4 py-3 text-center">{t('s.quantite')}</th>
                      <th className="px-4 py-3 text-right">Prix d'Achat Unit.</th>
                      <th className="px-4 py-3 text-right">Montant (PA)</th>
                      <th className="px-4 py-3 text-right">{t('s.action')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/5 dark:divide-white/5">
                    {transferItems.map((item, idx) => (
                      <tr key={idx} className="bg-bg-primary">
                        <td className="px-4 py-3 font-semibold text-text-primary">{item.name}</td>
                        <td className="px-4 py-3 text-center text-primary font-bold">{item.quantity}</td>
                        <td className="px-4 py-3 text-right text-text-muted">{formatPrice(item.unitCost)}</td>
                        <td className="px-4 py-3 text-right font-black text-text-heading">
                          {formatPrice(Number(item.quantity || 0) * Number(item.unitCost || 0))}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button danger type="text" onClick={() => handleRemoveItem(item.productId)}>
                            Retirer
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-primary/5 border-t border-primary/20">
                    <tr>
                      <td colSpan="3" className="px-4 py-3 text-right text-xs font-bold uppercase tracking-wider text-text-muted">
                        Montant Total du Transfert (PA) :
                      </td>
                      <td className="px-4 py-3 text-right font-black text-primary text-base">
                        {formatPrice(modalTotalAmount)}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-black/5 dark:border-white/5">
            <Button onClick={() => setIsModalVisible(false)} disabled={isSubmitting}>{t('s.annuler')}</Button>
            <Button
              type="primary"
              loading={isSubmitting}
              onClick={handleSubmitTransfer}
              className="bg-primary hover:bg-primary-dark border-none"
              disabled={!selectedToStore || transferItems.length === 0}
            >
              {t('s.creer_le_transfert')}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modale Détail / Aperçu du Bon de Transfert ou de Réception */}
      {previewTransfer && previewData && (
        <Modal
          open
          width={760}
          onClose={() => setPreviewTransfer(null)}
          title={
            <div className="flex items-center gap-2">
              <FileTextOutlined className="text-primary" />
              <span className="font-bold text-text-heading">
                {previewTransfer.status === 'completed' ? 'Bon de Réception / Transfert' : 'Bon de Transfert'} — {previewTransfer.reference}
              </span>
            </div>
          }
          footer={
            <div className="flex items-center justify-end gap-2 w-full">
              <Button onClick={() => setPreviewTransfer(null)}>Fermer</Button>
              <Button
                type="primary"
                icon={<PrinterOutlined />}
                onClick={() => handlePrintTransfer(previewTransfer)}
              >
                Imprimer le bon
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-black/[0.03] dark:bg-white/5 rounded-xl p-3.5 text-xs">
              <div>
                <div className="text-[0.62rem] font-bold text-text-muted uppercase">Expéditeur</div>
                <div className="font-bold text-text-heading mt-0.5">
                  {stores.find(s => String(s.id) === String(previewTransfer.fromStoreId))?.name || 'Inconnu'}
                </div>
              </div>
              <div>
                <div className="text-[0.62rem] font-bold text-text-muted uppercase">Destinataire</div>
                <div className="font-bold text-primary mt-0.5">
                  {stores.find(s => String(s.id) === String(previewTransfer.toStoreId))?.name || 'Inconnu'}
                </div>
              </div>
              <div>
                <div className="text-[0.62rem] font-bold text-text-muted uppercase">Date & Initié par</div>
                <div className="font-semibold text-text-heading mt-0.5">
                  {new Date(previewTransfer.date).toLocaleDateString('fr-FR')} · {previewTransfer.initiatedBy || '—'}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[0.62rem] font-bold text-text-muted uppercase">Montant Total (PA)</div>
                <div className="font-black text-primary text-sm mt-0.5">
                  {formatPrice(previewData.totalCostValue)}
                </div>
              </div>
            </div>

            <div className="border border-black/10 dark:border-white/10 rounded-xl overflow-hidden">
              <table className="w-full text-xs text-left">
                <thead className="bg-black/5 dark:bg-white/5 font-bold uppercase tracking-wider text-text-muted">
                  <tr>
                    <th className="px-4 py-2.5">Article</th>
                    <th className="px-4 py-2.5 text-center">Quantité</th>
                    <th className="px-4 py-2.5 text-right">Prix d'Achat Unit.</th>
                    <th className="px-4 py-2.5 text-right">Montant (PA)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5 dark:divide-white/5">
                  {previewData.itemsWithAmounts.map((item, idx) => (
                    <tr key={idx}>
                      <td className="px-4 py-2.5 font-bold text-text-heading">{item.name}</td>
                      <td className="px-4 py-2.5 text-center font-bold text-primary">{item.quantity}</td>
                      <td className="px-4 py-2.5 text-right text-text-secondary">{formatPrice(item.unitCost)}</td>
                      <td className="px-4 py-2.5 text-right font-black text-text-heading">{formatPrice(item.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-primary/5 border-t border-primary/20">
                  <tr>
                    <td colSpan="3" className="px-4 py-3 text-right font-bold uppercase tracking-wider text-text-muted">
                      Montant Total du Bon (Prix d'Achat) :
                    </td>
                    <td className="px-4 py-3 text-right font-black text-primary text-base">
                      {formatPrice(previewData.totalCostValue)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

export default TransferManager;
