import React, { useEffect, useMemo, useState } from 'react';
import Modal from '../common/Modal';
import { formatPrice } from '../../context/StoreContext';
import { useProducts, useStores } from '../../hooks';
import { useAuth } from '../../context/AuthContext';
import { Button, Input, Segmented, Tag, message } from 'antd';
import {
  SwapOutlined, RollbackOutlined, ClockCircleOutlined, WarningOutlined, UndoOutlined,
} from '@ant-design/icons';
import ReturnModal from '../cashier/ReturnModal';
import {
  computeShortages, loadShortageResolutions, saveShortageResolution,
  clearShortageResolution, SHORTAGE_EVENT,
} from '../../utils/shortageResolutions';

/**
 * Ruptures sur factures non livrées : liste les lignes dont le stock physique
 * ne couvre plus le reste à livrer et propose 3 issues :
 *  - Échanger (autre article)   → ReturnModal (échange)
 *  - Rembourser (avoir/dépôt)   → ReturnModal (retour)
 *  - Attendre le réapprovisionnement → mémorisé, repasse en « À résoudre » si besoin
 */
const StockShortageModal = ({ open, onClose, sales }) => {
  const { allProducts = [] } = useProducts();
  const { stores = [] } = useStores();
  const { currentUser } = useAuth() || {};
  const [tab, setTab] = useState('todo'); // todo | waiting
  const [resolutions, setResolutions] = useState(loadShortageResolutions());
  const [returnSale, setReturnSale] = useState(null);
  const [noteDraft, setNoteDraft] = useState({});

  useEffect(() => {
    const sync = () => setResolutions(loadShortageResolutions());
    window.addEventListener(SHORTAGE_EVENT, sync);
    return () => window.removeEventListener(SHORTAGE_EVENT, sync);
  }, []);

  const shortages = useMemo(() => computeShortages(sales, allProducts), [sales, allProducts]);
  const todo = shortages.filter(s => resolutions[s.key]?.status !== 'waiting');
  const waiting = shortages.filter(s => resolutions[s.key]?.status === 'waiting');
  const rows = tab === 'todo' ? todo : waiting;
  const storeName = (id) => stores.find(s => String(s.id) === String(id))?.name || '—';

  if (!open) return null;

  const markWaiting = (row) => {
    saveShortageResolution(row.sale.id, row.productId, {
      status: 'waiting',
      note: noteDraft[row.key] || '',
      by: currentUser?.name || '',
    });
    message.success('Mis en attente de réapprovisionnement.');
  };

  return (
    <>
      <Modal
        title="Ruptures sur factures non livrées"
        width={980}
        onClose={onClose}
      >
        <div className="space-y-4">
          <div className="text-xs text-text-muted leading-relaxed">
            Ces lignes sont facturées mais le <strong>stock physique</strong> du magasin d'origine ne permet plus de livrer.
            Choisissez pour chacune : <strong>échanger</strong> contre un autre article, <strong>rembourser</strong> (avoir / dépôt),
            ou <strong>attendre</strong> le réapprovisionnement (la ligne sort de la liste dès que le stock est suffisant).
          </div>

          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'todo', label: `À résoudre (${todo.length})` },
              { value: 'waiting', label: `En attente réappro (${waiting.length})` },
            ]}
          />

          {rows.length === 0 ? (
            <div className="py-12 text-center text-text-muted text-sm opacity-70">
              {tab === 'todo' ? 'Aucune rupture à résoudre 🎉' : 'Aucune ligne en attente de réapprovisionnement.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="bg-black/5 dark:bg-white/5 text-[0.65rem] uppercase tracking-widest text-text-muted">
                    <th className="px-3 py-2">Facture / Client</th>
                    <th className="px-3 py-2">Article</th>
                    <th className="px-3 py-2 text-center">Reste dû</th>
                    <th className="px-3 py-2 text-center">Stock physique</th>
                    <th className="px-3 py-2 text-center">Manque</th>
                    <th className="px-3 py-2">Décision</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(r => (
                    <tr key={r.key} className="border-b border-black/5 dark:border-white/5 align-top">
                      <td className="px-3 py-2">
                        <div className="font-bold text-primary">{r.sale.invoiceNumber || r.sale.id}</div>
                        <div className="text-xs text-text-muted">{r.sale.customerName || '—'}</div>
                        <div className="text-[0.65rem] text-text-muted">{new Date(r.sale.date).toLocaleDateString('fr-FR')}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-text-heading">{r.item.name}</div>
                        <div className="text-[0.65rem] text-text-muted">{storeName(r.storeId)} • {formatPrice(r.unitPrice)} / u.</div>
                      </td>
                      <td className="px-3 py-2 text-center font-bold">{r.remaining}</td>
                      <td className="px-3 py-2 text-center">{r.available}</td>
                      <td className="px-3 py-2 text-center">
                        <Tag color="error" className="border-none font-bold m-0">-{r.missing}</Tag>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1.5">
                          <Button size="small" icon={<SwapOutlined />} onClick={() => setReturnSale(r.sale)}>Échanger</Button>
                          <Button size="small" danger icon={<RollbackOutlined />} onClick={() => setReturnSale(r.sale)}>Rembourser</Button>
                          {tab === 'todo' ? (
                            <Button size="small" icon={<ClockCircleOutlined />} onClick={() => markWaiting(r)}>Attendre réappro</Button>
                          ) : (
                            <Button size="small" icon={<UndoOutlined />} onClick={() => clearShortageResolution(r.sale.id, r.productId)}>Remettre à résoudre</Button>
                          )}
                        </div>
                        {tab === 'todo' ? (
                          <Input
                            size="small"
                            className="mt-1.5"
                            placeholder="Note (ex : réappro prévue le …)"
                            value={noteDraft[r.key] || ''}
                            onChange={e => setNoteDraft(p => ({ ...p, [r.key]: e.target.value }))}
                          />
                        ) : (
                          resolutions[r.key]?.note && (
                            <div className="text-[0.7rem] text-text-muted mt-1.5 italic">
                              <WarningOutlined /> {resolutions[r.key].note}
                              {resolutions[r.key].by ? ` — ${resolutions[r.key].by}` : ''}
                            </div>
                          )
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Modal>
      {returnSale && <ReturnModal sale={returnSale} onClose={() => setReturnSale(null)} />}
    </>
  );
};

export default StockShortageModal;
