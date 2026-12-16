import React, { useMemo, useState } from 'react';
import Modal from '../common/Modal';
import { useProducts, useSales, useStores } from '../../hooks';
import { getPendingPreorders } from '../../utils/preorderRules';
import { CheckCircleOutlined, ClockCircleOutlined, ShopOutlined } from '@ant-design/icons';
import { Button, Select, Tag, message } from 'antd';

/**
 * Liste des précommandes clients (articles facturés en rupture de stock en attente de réapprovisionnement).
 * Permet d'affecter chaque ligne en 1 clic au magasin qui vient de recevoir la marchandise :
 *  - le Stock Théorique y est immédiatement réservé pour ce client ;
 *  - la ligne bascule aussitôt dans le circuit normal de livraison / déplacement interne.
 */
const PreordersModal = ({ open, onClose, highlightNames = null }) => {
  const { allSales = [], assignPreorderToStore } = useSales();
  const { allProducts = [] } = useProducts();
  const { stores = [], activeStoreId } = useStores();

  const [selectedProdByKey, setSelectedProdByKey] = useState({});
  const [busyKey, setBusyKey] = useState(null);

  const preorders = useMemo(() => {
    const all = getPendingPreorders(allSales);
    if (!Array.isArray(highlightNames) || highlightNames.length === 0) return all;
    const set = new Set(highlightNames.map((n) => String(n || '').trim().toLowerCase()));
    return [...all].sort((a, b) => {
      const aMatch = set.has(String(a.item.name || '').trim().toLowerCase()) ? 0 : 1;
      const bMatch = set.has(String(b.item.name || '').trim().toLowerCase()) ? 0 : 1;
      return aMatch - bMatch;
    });
  }, [allSales, highlightNames]);

  if (!open) return null;

  const storeName = (id) => stores.find((s) => String(s.id) === String(id))?.name || 'Magasin';

  const getStoreOptionsForItem = (itemName, requiredQty) => {
    const key = String(itemName || '').trim().toLowerCase();
    return (allProducts || [])
      .filter((p) => String(p.name || '').trim().toLowerCase() === key && !p.isNonInventory)
      .map((p) => {
        const avail = Number(p.stock || 0);
        return {
          productId: p.id,
          storeId: p.storeId,
          storeName: storeName(p.storeId),
          avail,
          enough: avail >= requiredQty,
        };
      })
      .sort((a, b) => {
        if (a.enough !== b.enough) return a.enough ? -1 : 1;
        if (String(a.storeId) === String(activeStoreId)) return -1;
        if (String(b.storeId) === String(activeStoreId)) return 1;
        return b.avail - a.avail;
      });
  };

  const handleAssign = async (row, chosenOption) => {
    if (!chosenOption) {
      message.warning('Choisissez un magasin disposant du stock nécessaire.');
      return;
    }
    if (!chosenOption.enough) {
      message.warning(
        `Stock insuffisant à ${chosenOption.storeName} (${chosenOption.avail} disponible pour ${row.remaining} commandé(s)).`
      );
      return;
    }
    setBusyKey(row.key);
    try {
      await assignPreorderToStore(row.sale.id, row.item.id, {
        storeId: chosenOption.storeId,
        productId: chosenOption.productId,
      });
      message.success(
        `${row.remaining}x ${row.item.name} affecté au stock de ${chosenOption.storeName} (Facture #${row.sale.invoiceNumber}) ! Prêt pour livraison ou déplacement interne.`
      );
    } catch (err) {
      message.error(err.message || "Erreur lors de l'affectation.");
    } finally {
      setBusyKey(null);
    }
  };

  const highlightSet = new Set((highlightNames || []).map((n) => String(n || '').trim().toLowerCase()));

  return (
    <Modal
      title={`Précommandes en attente de réapprovisionnement (${preorders.length})`}
      width={940}
      onClose={onClose}
      footer={
        <div className="flex justify-end w-full">
          <Button onClick={onClose}>Fermer</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl bg-purple-500/10 border border-purple-500/25 p-3 text-xs text-text-secondary leading-relaxed">
          Ces articles ont été facturés en <strong>Précommande (rupture)</strong> sans créer de stock négatif.
          Dès qu'un magasin reçoit le réapprovisionnement (via un Bon d'entrée), cliquez sur <strong>Affecter au stock</strong> :
          le stock théorique y est réservé pour ce client et la livraison suit son circuit habituel.
        </div>

        {preorders.length === 0 ? (
          <div className="py-12 text-center text-sm text-text-muted">
            Aucune précommande en attente de réapprovisionnement.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[58vh] overflow-y-auto custom-scrollbar">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-black/5 dark:bg-white/5 text-[0.65rem] uppercase tracking-wider text-text-muted">
                  <th className="px-3 py-2">Facture / Client</th>
                  <th className="px-3 py-2">Article commandé</th>
                  <th className="px-3 py-2 text-center">Qté</th>
                  <th className="px-3 py-2">Magasin à affecter (stock disponible)</th>
                  <th className="px-3 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {preorders.map((row) => {
                  const opts = getStoreOptionsForItem(row.item.name, row.remaining);
                  const defaultOpt = opts.find((o) => o.enough) || opts[0] || null;
                  const chosenPid = selectedProdByKey[row.key] || defaultOpt?.productId || null;
                  const chosenOpt = opts.find((o) => String(o.productId) === String(chosenPid)) || defaultOpt;
                  const isHighlighted = highlightSet.has(String(row.item.name || '').trim().toLowerCase());

                  return (
                    <tr
                      key={row.key}
                      className={`border-b border-black/5 dark:border-white/5 ${
                        isHighlighted ? 'bg-purple-500/[0.07]' : ''
                      }`}
                    >
                      <td className="px-3 py-2.5">
                        <div className="font-bold text-primary">#{row.sale.invoiceNumber || row.sale.id}</div>
                        <div className="font-semibold text-text-heading">{row.sale.customerName || 'Passager'}</div>
                        {row.sale.customerPhone && <div className="text-[0.65rem] text-text-muted">{row.sale.customerPhone}</div>}
                        <div className="text-[0.62rem] text-text-muted">
                          {new Date(row.sale.date).toLocaleDateString('fr-FR')}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-bold text-text-heading">{row.item.name}</div>
                        {isHighlighted && (
                          <Tag color="purple" className="m-0 mt-1 border-none text-[0.6rem] font-bold">
                            Reçu dans ce bon d'entrée
                          </Tag>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <Tag color="purple" className="m-0 font-black text-xs">
                          {row.remaining}
                        </Tag>
                      </td>
                      <td className="px-3 py-2.5">
                        {opts.length === 0 ? (
                          <span className="text-text-muted italic">Article non trouvé en stock</span>
                        ) : (
                          <Select
                            size="small"
                            className="w-60"
                            value={chosenOpt ? String(chosenOpt.productId) : undefined}
                            onChange={(val) => setSelectedProdByKey((p) => ({ ...p, [row.key]: val }))}
                            options={opts.map((o) => ({
                              value: String(o.productId),
                              label: `${o.enough ? '✅' : '⏳'} ${o.storeName} — Dispo : ${o.avail}`,
                            }))}
                          />
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <Button
                          size="small"
                          type="primary"
                          icon={chosenOpt?.enough ? <CheckCircleOutlined /> : <ClockCircleOutlined />}
                          loading={busyKey === row.key}
                          disabled={!chosenOpt?.enough}
                          onClick={() => handleAssign(row, chosenOpt)}
                          className={chosenOpt?.enough ? 'bg-purple-600 hover:bg-purple-700 border-none font-bold' : ''}
                        >
                          {chosenOpt?.enough ? 'Affecter au stock' : 'Stock insuffisant'}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
};

export default PreordersModal;
