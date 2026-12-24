import React, { useEffect, useMemo, useState } from 'react';
import { formatPrice, useStore } from '../../context/StoreContext';
import { useProducts, useStores, useSales, useBreakages, useSettings, usePagination } from '../../hooks';
import { compareProductsByTileOrder } from '../../utils/businessRules';
import { supabase } from '../../lib/supabase';
import { Toolbar, Panel } from '../ui';
import Pagination from '../common/Pagination';
import { printHeaderHtml } from '../common/PrintHeader';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  AuditOutlined,
  ClearOutlined,
  DropboxOutlined,
  FileSearchOutlined,
  InboxOutlined,
  PlusCircleOutlined,
  PrinterOutlined,
  ReloadOutlined,
  SearchOutlined,
  ShopOutlined,
  ShoppingCartOutlined,
  SwapOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { Button, ConfigProvider, DatePicker, Select, Segmented, Tag } from 'antd';
import frFR from 'antd/locale/fr_FR';
import dayjs from 'dayjs';
import 'dayjs/locale/fr';

dayjs.locale('fr');
const { RangePicker } = DatePicker;

const normStr = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

const escapeHtml = (str) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const ProductTrackingPanel = () => {
  const { allProducts = [] } = useProducts();
  const { stores = [], transfers = [] } = useStores();
  const { allSales = [] } = useSales();
  const { stockEntries = [] } = useStore();
  const { breakages = [], repackagings = [] } = useBreakages();
  const { companySettings } = useSettings();

  const [selectedKey, setSelectedKey] = useState(null);
  const [storeFilter, setStoreFilter] = useState('all');
  const [directionFilter, setDirectionFilter] = useState('all'); // 'all' | 'in' | 'out'
  const [dateRange, setDateRange] = useState(null);
  const [inventoryAdjustments, setInventoryAdjustments] = useState([]);

  const storeMap = useMemo(() => {
    const m = new Map();
    stores.forEach(s => m.set(String(s.id), s.name));
    return m;
  }, [stores]);

  // Regrouper le catalogue par référence / nom normalisé afin de suivre l'article sur tous les magasins
  const catalogGroups = useMemo(() => {
    const map = new Map();
    for (const p of allProducts) {
      const key = normStr(p.name);
      if (!key) continue;
      if (!map.has(key)) {
        map.set(key, {
          key,
          name: p.name,
          designation: p.designation || p.name,
          category: p.category || '',
          price: Number(p.price || 0),
          cost: Number(p.cost || 0),
          image: p.image || p.image_path || null,
          instances: [],
        });
      }
      const grp = map.get(key);
      grp.instances.push(p);
      if (!grp.image && (p.image || p.image_path)) grp.image = p.image || p.image_path;
      if (!grp.designation && p.designation) grp.designation = p.designation;
      if (!grp.category && p.category) grp.category = p.category;
    }
    return Array.from(map.values()).sort(compareProductsByTileOrder);
  }, [allProducts]);

  const selectedGroup = useMemo(
    () => catalogGroups.find(g => g.key === selectedKey) || null,
    [catalogGroups, selectedKey]
  );

  // Charger les ajustements d'inventaire depuis Supabase pour cet article (tous magasins)
  useEffect(() => {
    let cancelled = false;
    if (!selectedGroup || !supabase) {
      setInventoryAdjustments([]);
      return undefined;
    }
    const ids = selectedGroup.instances
      .map(p => p.id)
      .filter(id => id && !String(id).startsWith('local-') && !String(id).startsWith('repl-'));

    if (ids.length === 0) {
      setInventoryAdjustments([]);
      return undefined;
    }

    supabase
      .from('inventory_adjustments')
      .select('*')
      .in('product_id', ids)
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        if (!cancelled) setInventoryAdjustments(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!cancelled) setInventoryAdjustments([]);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedGroup]);

  // Construire l'historique complet des Entrées et Sorties de l'article sélectionné
  const allMovements = useMemo(() => {
    if (!selectedGroup) return [];

    const targetNorm = selectedGroup.key;
    const idSet = new Set(selectedGroup.instances.map(p => String(p.id)));
    const idToStore = new Map(selectedGroup.instances.map(p => [String(p.id), String(p.storeId)]));

    const matchesItem = (item) => {
      const pid = String(item?.productId || item?.product_id || '');
      if (pid && idSet.has(pid)) return true;
      const nm = normStr(item?.name || item?.productName || '');
      return nm === targetNorm;
    };

    const events = [];

    // 1. Bons d'entrée fournisseurs (non annulés)
    for (const entry of stockEntries || []) {
      if (entry.status === 'cancelled') continue;
      for (const it of entry.items || []) {
        if (!matchesItem(it)) continue;
        const qty = Math.abs(Number(it.quantity || 0));
        if (qty <= 0) continue;
        const pid = String(it.productId || it.product_id || '');
        const sId = String(entry.storeId || idToStore.get(pid) || '');
        events.push({
          id: `ent-${entry.id}-${pid || normStr(it.name)}`,
          date: entry.date || entry.createdAt,
          storeId: sId,
          storeName: storeMap.get(sId) || 'Magasin',
          direction: 'in',
          categoryType: 'reception',
          typeLabel: 'Entrée fournisseur',
          reference: entry.reference || entry.noteNumber || 'BON ENTRÉE',
          quantity: qty,
          unitAmount: Number(it.cost || selectedGroup.cost || 0),
          actor: entry.createdBy || '—',
          details: `Fournisseur : ${entry.supplier || 'Non spécifié'}${entry.noteNumber ? ` • BL : ${entry.noteNumber}` : ''}`,
        });
      }
    }

    // 2. Transferts inter-magasins (sorties magasin source + entrées magasin destination)
    for (const trf of transfers || []) {
      if (trf.status === 'cancelled') continue;
      for (const it of trf.items || []) {
        if (!matchesItem(it)) continue;
        const qty = Math.abs(Number(it.quantity || 0));
        if (qty <= 0) continue;

        const fromId = String(trf.fromStoreId || '');
        const toId = String(trf.toStoreId || '');
        const fromName = storeMap.get(fromId) || 'Origine';
        const toName = storeMap.get(toId) || 'Destination';
        const unitCost = Number(it.unitCost || it.cost || selectedGroup.cost || 0);

        // Sortie du magasin expéditeur
        if (fromId) {
          const isRetTrf = /\[retour client\]/i.test(String(trf.notes || ''));
          events.push({
            id: `trf-out-${trf.id}-${fromId}`,
            date: trf.date || trf.createdAt,
            storeId: fromId,
            storeName: fromName,
            direction: 'out',
            categoryType: 'transfer_out',
            typeLabel: isRetTrf ? 'Transfert auto (Retour)' : 'Transfert envoyé',
            reference: trf.reference || 'TRF',
            quantity: -qty,
            unitAmount: unitCost,
            actor: trf.initiatedBy || '—',
            details: `Vers ${toName} (${trf.status === 'completed' ? 'Réceptionné' : 'En transit'})${trf.notes ? ` • ${trf.notes}` : ''}`,
          });
        }

        // Entrée dans le magasin destinataire (dès réception validée)
        if (toId && trf.status === 'completed') {
          const isRetTrf = /\[retour client\]/i.test(String(trf.notes || ''));
          events.push({
            id: `trf-in-${trf.id}-${toId}`,
            date: trf.receivedDate || trf.updatedAt || trf.date,
            storeId: toId,
            storeName: toName,
            direction: 'in',
            categoryType: 'transfer_in',
            typeLabel: isRetTrf ? 'Transfert reçu (Retour)' : 'Transfert reçu',
            reference: trf.reference || 'TRF',
            quantity: qty,
            unitAmount: unitCost,
            actor: trf.receivedBy || trf.initiatedBy || '—',
            details: `Reçu depuis ${fromName}${trf.notes ? ` • ${trf.notes}` : ''}`,
          });
        }
      }
    }

    // 3. Ventes clients & Retours/Échanges (hors factures annulées)
    for (const sale of allSales || []) {
      if (sale.status === 'cancelled') continue;
      const isReturn = sale.type === 'return';

      for (let idx = 0; idx < (sale.items || []).length; idx += 1) {
        const it = sale.items[idx];
        if (!matchesItem(it)) continue;
        const qty = Math.abs(Number(it.quantity || 0));
        if (qty <= 0) continue;

        const pid = String(it.productId || it.product_id || '');
        const sId = String(it.storeId || it.store_id || idToStore.get(pid) || sale.storeId || '');

        if (isReturn) {
          events.push({
            id: `ret-${sale.id}-${idx}`,
            date: sale.date,
            storeId: sId,
            storeName: storeMap.get(sId) || 'Magasin',
            direction: 'in',
            categoryType: 'return',
            typeLabel: 'Retour / Échange client',
            reference: sale.invoiceNumber || 'RET',
            quantity: qty,
            unitAmount: Number(it.price || selectedGroup.price || 0),
            actor: sale.cashier || '—',
            details: `Facture d'origine #${sale.originalInvoiceNumber || '—'} • Client : ${sale.customerName || 'Passager'}`,
          });
        } else {
          const deliveredQty = it.isDelivered ? qty : Math.max(0, Number(it.quantityDelivered || 0));
          const delLabel = deliveredQty >= qty
            ? `Livré (${deliveredQty}/${qty})`
            : deliveredQty > 0
              ? `Livré partiel (${deliveredQty}/${qty})`
              : `En attente de livraison (0/${qty})`;

          events.push({
            id: `sale-${sale.id}-${idx}`,
            date: sale.date,
            storeId: sId,
            storeName: storeMap.get(sId) || 'Magasin',
            direction: 'out',
            categoryType: 'sale',
            typeLabel: 'Vente facturée',
            reference: `#${sale.invoiceNumber || sale.id}`,
            quantity: -qty,
            deliveredQty,
            pendingQty: Math.max(0, qty - deliveredQty),
            unitAmount: Number(it.price || selectedGroup.price || 0),
            actor: sale.cashier || '—',
            details: `Client : ${sale.customerName || 'Passager'} • ${delLabel}`,
          });
        }
      }
    }

    // 4. Casses déclarées
    for (const brk of breakages || []) {
      const pid = String(brk.productId || '');
      const brkNameNorm = normStr(brk.productName);
      const casseVariantNorm = normStr(`[Casse] ${brk.productName || ''}`);
      const qty = Math.abs(Number(brk.quantity || 0));
      if (qty <= 0) continue;
      const sId = String(brk.storeId || idToStore.get(pid) || '');

      if ((pid && idSet.has(pid)) || brkNameNorm === targetNorm) {
        events.push({
          id: `brk-out-${brk.id}`,
          date: brk.date,
          storeId: sId,
          storeName: storeMap.get(sId) || 'Magasin',
          direction: 'out',
          categoryType: 'breakage',
          typeLabel: 'Déclaration de casse',
          reference: 'CASSE',
          quantity: -qty,
          unitAmount: Number(selectedGroup.cost || 0),
          actor: brk.createdBy || '—',
          details: `Motif : ${brk.reason || 'Manutention'} (basculé en [Casse])`,
        });
      } else if (casseVariantNorm === targetNorm) {
        events.push({
          id: `brk-in-${brk.id}`,
          date: brk.date,
          storeId: sId,
          storeName: storeMap.get(sId) || 'Magasin',
          direction: 'in',
          categoryType: 'breakage_in',
          typeLabel: 'Entrée cartons cassés',
          reference: 'CASSE',
          quantity: qty,
          unitAmount: Number(selectedGroup.cost || 0),
          actor: brk.createdBy || '—',
          details: `Issu de la casse de "${brk.productName || ''}" (${brk.reason || 'Manutention'})`,
        });
      }
    }

    // 5. Reconditionnements (sources déduites / cible créditée)
    for (const rpk of repackagings || []) {
      const sId = String(rpk.storeId || '');
      const targetRpkNorm = normStr(rpk.targetProductName || rpk.newProductName || '');
      const sourceLabel = String(rpk.sourceProductName || rpk.brokenProductName || '');
      const sourceId = String(rpk.sourceProductId || rpk.brokenProductId || '');

      // Entrée sur l'article cible (ex: sac de casse carreaux)
      if (targetRpkNorm === targetNorm) {
        const addedQty = Math.abs(Number(rpk.targetQuantity ?? rpk.newProductQty ?? 0));
        if (addedQty > 0) {
          events.push({
            id: `rpk-in-${rpk.id}`,
            date: rpk.date,
            storeId: sId,
            storeName: storeMap.get(sId) || 'Magasin',
            direction: 'in',
            categoryType: 'repack_in',
            typeLabel: 'Entrée reconditionnement',
            reference: 'RECOND.',
            quantity: addedQty,
            unitAmount: Number(selectedGroup.price || 0),
            actor: rpk.createdBy || '—',
            details: `Produit à partir de : ${sourceLabel || 'cartons cassés'}`,
          });
        }
      }

      // Sortie sur un article source (simple ou groupé "2× ProdA + 3× ProdB")
      let matchedSrcQty = 0;
      if (Array.isArray(rpk.sources) && rpk.sources.length > 0) {
        const hit = rpk.sources.find(
          x => idSet.has(String(x.productId)) || normStr(x.name) === targetNorm
        );
        if (hit) matchedSrcQty = Math.abs(Number(hit.quantity || 0));
      } else if ((sourceId && idSet.has(sourceId)) || normStr(sourceLabel) === targetNorm) {
        matchedSrcQty = Math.abs(Number(rpk.sourceQuantity ?? rpk.brokenQty ?? 0));
      } else if (sourceLabel.includes('×')) {
        const parts = sourceLabel.split('+').map(p => p.trim());
        for (const part of parts) {
          const m = part.match(/^(\d+)\s*×\s*(.+)$/);
          if (m && normStr(m[2]) === targetNorm) {
            matchedSrcQty += parseInt(m[1], 10) || 0;
          }
        }
      }

      if (matchedSrcQty > 0) {
        events.push({
          id: `rpk-out-${rpk.id}`,
          date: rpk.date,
          storeId: sId,
          storeName: storeMap.get(sId) || 'Magasin',
          direction: 'out',
          categoryType: 'repack_out',
          typeLabel: 'Sortie reconditionnement',
          reference: 'RECOND.',
          quantity: -matchedSrcQty,
          unitAmount: Number(selectedGroup.cost || 0),
          actor: rpk.createdBy || '—',
          details: `Transformé en "${rpk.targetProductName || rpk.newProductName || 'sac de casse carreaux'}"`,
        });
      }
    }

    // 6. Ajustements d'inventaire physique
    for (const adj of inventoryAdjustments) {
      const diff = Number(adj.discrepancy || 0);
      if (diff === 0) continue;
      const sId = String(adj.store_id || idToStore.get(String(adj.product_id)) || '');
      events.push({
        id: `inv-${adj.id}`,
        date: adj.created_at,
        storeId: sId,
        storeName: storeMap.get(sId) || 'Magasin',
        direction: diff > 0 ? 'in' : 'out',
        categoryType: 'inventory',
        typeLabel: 'Ajustement inventaire',
        reference: 'INVENTAIRE',
        quantity: diff,
        unitAmount: Number(selectedGroup.cost || 0),
        actor: adj.user_name || '—',
        details: `Comptage physique : ${adj.old_stock ?? 0} → ${adj.new_stock ?? 0} (écart ${diff > 0 ? `+${diff}` : diff})`,
      });
    }

    return events.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
  }, [selectedGroup, stockEntries, transfers, allSales, breakages, repackagings, inventoryAdjustments, storeMap]);

  // Mouvements filtrés par date, magasin et sens (Entrées / Sorties)
  const filteredMovements = useMemo(() => {
    return allMovements.filter(ev => {
      if (storeFilter !== 'all' && String(ev.storeId) !== String(storeFilter)) return false;
      if (directionFilter !== 'all' && ev.direction !== directionFilter) return false;
      if (dateRange && dateRange[0] && dateRange[1]) {
        const start = dateRange[0].startOf('day').toDate();
        const end = dateRange[1].endOf('day').toDate();
        const d = new Date(ev.date);
        if (d < start || d > end) return false;
      }
      return true;
    });
  }, [allMovements, storeFilter, directionFilter, dateRange]);

  // Synthèse détaillée magasin par magasin (stock actuel + total entrées + total sorties)
  const perStoreStats = useMemo(() => {
    if (!selectedGroup) return [];

    return stores.map(store => {
      const sId = String(store.id);
      const prodRow = selectedGroup.instances.find(p => String(p.storeId) === sId);
      const storeEvents = allMovements.filter(ev => {
        if (String(ev.storeId) !== sId) return false;
        if (dateRange && dateRange[0] && dateRange[1]) {
          const start = dateRange[0].startOf('day').toDate();
          const end = dateRange[1].endOf('day').toDate();
          const d = new Date(ev.date);
          if (d < start || d > end) return false;
        }
        return true;
      });

      let totalIn = 0;
      let totalOut = 0;
      let pendingDeliveryQty = 0;

      for (const ev of storeEvents) {
        if (ev.quantity > 0) totalIn += ev.quantity;
        else totalOut += Math.abs(ev.quantity);
        if (ev.categoryType === 'sale' && ev.pendingQty > 0) {
          pendingDeliveryQty += ev.pendingQty;
        }
      }

      return {
        storeId: sId,
        storeName: store.name,
        existsInStore: !!prodRow,
        theoreticalStock: Number(prodRow?.stock ?? 0),
        physicalStock: Number(prodRow?.physicalStock ?? prodRow?.stock ?? 0),
        totalIn,
        totalOut,
        pendingDeliveryQty,
        movementsCount: storeEvents.length,
      };
    });
  }, [selectedGroup, stores, allMovements, dateRange]);

  const globalTotals = useMemo(() => {
    return perStoreStats.reduce(
      (acc, st) => ({
        theoreticalStock: acc.theoreticalStock + st.theoreticalStock,
        physicalStock: acc.physicalStock + st.physicalStock,
        totalIn: acc.totalIn + st.totalIn,
        totalOut: acc.totalOut + st.totalOut,
        pendingDeliveryQty: acc.pendingDeliveryQty + st.pendingDeliveryQty,
      }),
      { theoreticalStock: 0, physicalStock: 0, totalIn: 0, totalOut: 0, pendingDeliveryQty: 0 }
    );
  }, [perStoreStats]);

  const { page, setPage, pageCount, total, pageSize, pageItems } = usePagination(filteredMovements, 25);

  const handlePrint = () => {
    if (!selectedGroup) return;
    const printWin = window.open('', '_blank', 'width=1050,height=800');
    if (!printWin) return;

    const storeRowsHtml = perStoreStats
      .map(
        st => `
          <tr>
            <td style="font-weight:800;">${escapeHtml(st.storeName)}</td>
            <td style="text-align:center;color:#059669;font-weight:800;">+${st.totalIn}</td>
            <td style="text-align:center;color:#dc2626;font-weight:800;">-${st.totalOut}</td>
            <td style="text-align:center;font-weight:800;color:#1d4ed8;">${st.theoreticalStock}</td>
            <td style="text-align:center;font-weight:900;color:#047857;">${st.physicalStock}</td>
          </tr>
        `
      )
      .join('');

    const mvRowsHtml = filteredMovements
      .map(
        ev => `
          <tr>
            <td style="white-space:nowrap;">${ev.date ? new Date(ev.date).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—'}</td>
            <td style="font-weight:700;">${escapeHtml(ev.storeName)}</td>
            <td>${escapeHtml(ev.typeLabel)}</td>
            <td style="font-weight:700;">${escapeHtml(ev.reference)}</td>
            <td style="text-align:center;font-weight:900;color:${ev.quantity > 0 ? '#059669' : '#dc2626'};">
              ${ev.quantity > 0 ? `+${ev.quantity}` : ev.quantity}
            </td>
            <td>${escapeHtml(ev.details)}</td>
            <td>${escapeHtml(ev.actor)}</td>
          </tr>
        `
      )
      .join('');

    printWin.document.write(`
      <!DOCTYPE html>
      <html lang="fr">
        <head>
          <meta charset="utf-8" />
          <title>Suivi Article - ${escapeHtml(selectedGroup.name)}</title>
          <style>
            @page { size: A4 portrait; margin: 0; }
            body { font-family: Arial, sans-serif; color: #0f172a; font-size: 9pt; margin: 0; padding: 10mm; }
            h3 { font-size: 10pt; text-transform: uppercase; margin: 14px 0 6px; color: #1e293b; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
            th, td { border: 1px solid #cbd5e1; padding: 5px 7px; font-size: 8.3pt; }
            th { background: #0f172a; color: #fff; text-transform: uppercase; font-size: 7.5pt; text-align: left; }
            tfoot td { background: #f1f5f9; font-weight: 900; border-top: 2px solid #0f172a; }
          </style>
        </head>
        <body>
          ${printHeaderHtml(companySettings, { title: `FICHE DE SUIVI D'ARTICLE — ${escapeHtml(selectedGroup.name)}` })}
          <div style="margin-bottom:10px;padding:7px 10px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;display:flex;justify-content:space-between;">
            <span>
              <strong>Référence :</strong> ${escapeHtml(selectedGroup.name)}
              &nbsp;|&nbsp; <strong>Désignation :</strong> ${escapeHtml(selectedGroup.designation)}
              &nbsp;|&nbsp; <strong>Catégorie :</strong> ${escapeHtml(selectedGroup.category || '—')}
            </span>
            <span>Édité le ${new Date().toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</span>
          </div>

          <h3>1. État récapitulatif par magasin</h3>
          <table>
            <thead>
              <tr>
                <th>Magasin</th>
                <th style="text-align:center;">Total Entrées (+)</th>
                <th style="text-align:center;">Total Sorties (−)</th>
                <th style="text-align:center;">Stock Théorique</th>
                <th style="text-align:center;">Stock Physique</th>
              </tr>
            </thead>
            <tbody>${storeRowsHtml}</tbody>
            <tfoot>
              <tr>
                <td>TOTAL TOUS MAGASINS</td>
                <td style="text-align:center;color:#059669;">+${globalTotals.totalIn}</td>
                <td style="text-align:center;color:#dc2626;">-${globalTotals.totalOut}</td>
                <td style="text-align:center;color:#1d4ed8;">${globalTotals.theoreticalStock}</td>
                <td style="text-align:center;color:#047857;">${globalTotals.physicalStock}</td>
              </tr>
            </tfoot>
          </table>

          <h3>2. Historique détaillé des entrées et sorties (${filteredMovements.length} mouvement(s))</h3>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Magasin</th>
                <th>Opération</th>
                <th>Réf. / Facture</th>
                <th style="text-align:center;">Qté</th>
                <th>Détails</th>
                <th>Opérateur</th>
              </tr>
            </thead>
            <tbody>${mvRowsHtml || '<tr><td colspan="7" style="text-align:center;">Aucun mouvement sur cette période.</td></tr>'}</tbody>
          </table>
          <script>window.onload = function() { setTimeout(function() { window.print(); }, 200); };</script>
        </body>
      </html>
    `);
    printWin.document.close();
  };

  const renderBadgeForType = (ev) => {
    switch (ev.categoryType) {
      case 'reception':
        return <Tag color="success" icon={<PlusCircleOutlined />} className="m-0 font-bold text-[0.68rem]">{ev.typeLabel}</Tag>;
      case 'transfer_in':
        return <Tag color="cyan" icon={<SwapOutlined />} className="m-0 font-bold text-[0.68rem]">{ev.typeLabel}</Tag>;
      case 'transfer_out':
        return <Tag color="geekblue" icon={<SwapOutlined />} className="m-0 font-bold text-[0.68rem]">{ev.typeLabel}</Tag>;
      case 'sale':
        return <Tag color="volcano" icon={<ShoppingCartOutlined />} className="m-0 font-bold text-[0.68rem]">{ev.typeLabel}</Tag>;
      case 'return':
        return <Tag color="green" icon={<ReloadOutlined />} className="m-0 font-bold text-[0.68rem]">{ev.typeLabel}</Tag>;
      case 'breakage':
      case 'breakage_in':
        return <Tag color="red" icon={<WarningOutlined />} className="m-0 font-bold text-[0.68rem]">{ev.typeLabel}</Tag>;
      case 'repack_in':
      case 'repack_out':
        return <Tag color="purple" icon={<DropboxOutlined />} className="m-0 font-bold text-[0.68rem]">{ev.typeLabel}</Tag>;
      case 'inventory':
        return <Tag color="gold" icon={<AuditOutlined />} className="m-0 font-bold text-[0.68rem]">{ev.typeLabel}</Tag>;
      default:
        return <Tag className="m-0 font-bold text-[0.68rem]">{ev.typeLabel}</Tag>;
    }
  };

  return (
    <ConfigProvider locale={frFR}>
      <div className="animate-fade-in space-y-5">
        {/* Barre de sélection de l'article */}
        <div className="glass-panel rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="flex-1 space-y-1.5">
              <label className="text-[0.7rem] font-bold text-text-muted uppercase tracking-widest flex items-center gap-1.5">
                <SearchOutlined className="text-primary" />
                Entrer la référence ou le nom de l'article à suivre
              </label>
              <Select
                showSearch
                allowClear
                size="large"
                value={selectedKey}
                onChange={(val) => {
                  setSelectedKey(val || null);
                  setPage(1);
                }}
                placeholder="Ex : FGP22003C, CIMENT MULTIFLEX, sac de casse carreaux..."
                optionFilterProp="searchText"
                className="w-full"
                options={catalogGroups.map(g => ({
                  value: g.key,
                  searchText: `${g.name} ${g.designation} ${g.category}`,
                  label: `${g.name}${g.designation && g.designation !== g.name ? ` — ${g.designation}` : ''} (${g.category || 'Sans cat.'})`,
                }))}
              />
            </div>

            {selectedGroup && (
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="primary"
                  icon={<PrinterOutlined />}
                  onClick={handlePrint}
                  className="font-bold"
                >
                  Imprimer / PDF la fiche de suivi
                </Button>
              </div>
            )}
          </div>

          {selectedGroup && (
            <div className="pt-3 border-t border-black/5 dark:border-white/5 flex items-center justify-between gap-4 flex-wrap">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-xl overflow-hidden bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 flex items-center justify-center shrink-0">
                  {selectedGroup.image ? (
                    <img src={selectedGroup.image} alt={selectedGroup.name} className="w-full h-full object-cover" />
                  ) : (
                    <InboxOutlined className="text-text-muted opacity-50" style={{ fontSize: 20 }} />
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-base font-black text-text-heading">{selectedGroup.name}</span>
                    {selectedGroup.category && (
                      <Tag color="blue" className="m-0 font-bold text-xs">{selectedGroup.category}</Tag>
                    )}
                  </div>
                  <div className="text-xs text-text-muted font-medium mt-0.5">
                    {selectedGroup.designation !== selectedGroup.name && (
                      <span className="mr-3">Désignation : <strong>{selectedGroup.designation}</strong></span>
                    )}
                    <span>Prix vente : <strong className="text-text-heading">{formatPrice(selectedGroup.price)}</strong></span>
                    <span className="mx-2">•</span>
                    <span>Prix achat : <strong className="text-text-heading">{formatPrice(selectedGroup.cost)}</strong></span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-4 text-xs">
                <div className="px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                  <span className="text-text-muted block text-[0.62rem] uppercase font-bold">Total Entrées</span>
                  <span className="text-sm font-black text-emerald-600 dark:text-emerald-400">+{globalTotals.totalIn}</span>
                </div>
                <div className="px-3 py-1.5 rounded-lg bg-red-500/10 border border-red-500/20">
                  <span className="text-text-muted block text-[0.62rem] uppercase font-bold">Total Sorties</span>
                  <span className="text-sm font-black text-red-500">−{globalTotals.totalOut}</span>
                </div>
                <div className="px-3 py-1.5 rounded-lg bg-primary/10 border border-primary/20">
                  <span className="text-text-muted block text-[0.62rem] uppercase font-bold">Stock Global (Théo / Phys)</span>
                  <span className="text-sm font-black text-primary">
                    {globalTotals.theoreticalStock} / <span className="text-emerald-600 dark:text-emerald-400">{globalTotals.physicalStock}</span>
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {!selectedGroup ? (
          <Panel>
            <div className="py-16 text-center space-y-3">
              <div className="w-16 h-16 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mx-auto">
                <FileSearchOutlined style={{ fontSize: 30 }} />
              </div>
              <h3 className="text-base font-black text-text-heading">
                Recherchez un article pour consulter sa traçabilité complète
              </h3>
              <p className="text-xs text-text-muted max-w-md mx-auto leading-relaxed">
                Saisissez la référence ou le nom d'un article ci-dessus pour afficher ses stocks théoriques et physiques
                ainsi que tout le détail de ses entrées (réceptions, transferts reçus, retours, reconditionnements)
                et sorties (ventes, livraisons, transferts envoyés, casses, inventaires) dans chaque magasin.
              </p>
            </div>
          </Panel>
        ) : (
          <>
            {/* 1. Détail synthétique dans chaque magasin */}
            <Panel title="État et cumul des flux dans chaque magasin" icon={ShopOutlined} noPadding>
              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full text-left text-xs">
                  <thead className="bg-black/5 dark:bg-white/5 border-b border-black/5 dark:border-white/5">
                    <tr>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-text-muted text-[0.65rem]">Magasin</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-text-muted text-[0.65rem] text-center">Entrées (+)</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-text-muted text-[0.65rem] text-center">Sorties (−)</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-text-muted text-[0.65rem] text-center">Non livré (Client)</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-text-muted text-[0.65rem] text-center">Stock Théorique</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-text-muted text-[0.65rem] text-center">Stock Physique</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-text-muted text-[0.65rem] text-right">Filtrer</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/5 dark:divide-white/5">
                    {perStoreStats.map(st => {
                      const isSelected = String(storeFilter) === String(st.storeId);
                      return (
                        <tr
                          key={st.storeId}
                          className={`hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors ${isSelected ? 'bg-primary/5' : ''}`}
                        >
                          <td className="px-4 py-3 font-black text-text-heading flex items-center gap-2">
                            <ShopOutlined className="text-primary" />
                            <span>{st.storeName}</span>
                            <span className="text-[0.65rem] font-normal text-text-muted">
                              ({st.movementsCount} mouv.)
                            </span>
                          </td>
                          <td className="px-4 py-3 text-center font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                            +{st.totalIn}
                          </td>
                          <td className="px-4 py-3 text-center font-black text-red-500 tabular-nums">
                            −{st.totalOut}
                          </td>
                          <td className="px-4 py-3 text-center font-bold text-amber-500 tabular-nums">
                            {st.pendingDeliveryQty > 0 ? `${st.pendingDeliveryQty} en attente` : '0'}
                          </td>
                          <td className="px-4 py-3 text-center font-black text-primary tabular-nums text-sm">
                            {st.theoreticalStock}
                          </td>
                          <td className="px-4 py-3 text-center font-black text-emerald-600 dark:text-emerald-400 tabular-nums text-sm">
                            {st.physicalStock}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <Button
                              size="small"
                              type={isSelected ? 'primary' : 'default'}
                              onClick={() => {
                                setStoreFilter(isSelected ? 'all' : st.storeId);
                                setPage(1);
                              }}
                            >
                              {isSelected ? 'Tous les magasins' : 'Voir ce magasin'}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="bg-black/[0.04] dark:bg-white/[0.04] font-black border-t border-black/10 dark:border-white/10">
                    <tr>
                      <td className="px-4 py-3 uppercase text-[0.7rem] text-text-heading">Total tous magasins</td>
                      <td className="px-4 py-3 text-center text-emerald-600 dark:text-emerald-400 tabular-nums">+{globalTotals.totalIn}</td>
                      <td className="px-4 py-3 text-center text-red-500 tabular-nums">−{globalTotals.totalOut}</td>
                      <td className="px-4 py-3 text-center text-amber-500 tabular-nums">{globalTotals.pendingDeliveryQty}</td>
                      <td className="px-4 py-3 text-center text-primary tabular-nums text-sm">{globalTotals.theoreticalStock}</td>
                      <td className="px-4 py-3 text-center text-emerald-600 dark:text-emerald-400 tabular-nums text-sm">{globalTotals.physicalStock}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </Panel>

            {/* 2. Filtres du journal détaillé */}
            <Toolbar
              right={
                (storeFilter !== 'all' || directionFilter !== 'all' || dateRange) ? (
                  <Button
                    size="small"
                    icon={<ClearOutlined />}
                    onClick={() => {
                      setStoreFilter('all');
                      setDirectionFilter('all');
                      setDateRange(null);
                      setPage(1);
                    }}
                  >
                    Réinitialiser les filtres
                  </Button>
                ) : (
                  <span className="text-xs font-bold text-text-muted">
                    {filteredMovements.length} mouvement(s) affiché(s)
                  </span>
                )
              }
            >
              <Select
                value={storeFilter}
                onChange={(val) => {
                  setStoreFilter(val);
                  setPage(1);
                }}
                className="min-w-[190px]"
                options={[
                  { value: 'all', label: '🏪 Tous les magasins' },
                  ...stores.map(s => ({ value: String(s.id), label: `🏪 ${s.name}` })),
                ]}
              />

              <Segmented
                value={directionFilter}
                onChange={(val) => {
                  setDirectionFilter(val);
                  setPage(1);
                }}
                options={[
                  { value: 'all', label: 'Tous les flux' },
                  { value: 'in', label: <span className="text-emerald-600 font-bold">Entrées (+)</span> },
                  { value: 'out', label: <span className="text-red-500 font-bold">Sorties (−)</span> },
                ]}
              />

              <RangePicker
                value={dateRange}
                onChange={(dates) => {
                  setDateRange(dates);
                  setPage(1);
                }}
                format="DD/MM/YYYY"
                placeholder={['Date début', 'Date fin']}
                allowClear
              />
            </Toolbar>

            {/* 3. Journal chronologique complet des Entrées et Sorties */}
            <Panel title="Journal détaillé des Entrées et Sorties" icon={FileSearchOutlined} noPadding>
              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full min-w-[780px] text-left text-xs">
                  <thead className="bg-black/5 dark:bg-white/5 border-b border-black/5 dark:border-white/5">
                    <tr>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-text-muted text-[0.65rem]">Date & Heure</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-text-muted text-[0.65rem]">Magasin</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-text-muted text-[0.65rem]">Type de flux</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-text-muted text-[0.65rem]">Réf. / N° Pièce</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-text-muted text-[0.65rem] text-center">Quantité</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-text-muted text-[0.65rem]">Détails de l'opération</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-text-muted text-[0.65rem]">Opérateur</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/5 dark:divide-white/5">
                    {pageItems.length === 0 ? (
                      <tr>
                        <td colSpan="7" className="px-6 py-12 text-center text-sm text-text-muted italic">
                          Aucune entrée ni sortie enregistrée pour cet article selon les filtres sélectionnés.
                        </td>
                      </tr>
                    ) : (
                      pageItems.map(ev => (
                        <tr key={ev.id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors">
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="font-bold text-text-heading">
                              {ev.date ? new Date(ev.date).toLocaleDateString('fr-FR') : '—'}
                            </div>
                            <div className="text-[0.65rem] text-text-muted">
                              {ev.date ? new Date(ev.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : ''}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-bold text-text-heading whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-primary/10 text-primary text-[0.7rem]">
                              <ShopOutlined style={{ fontSize: 11 }} />
                              {ev.storeName}
                            </span>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            {renderBadgeForType(ev)}
                          </td>
                          <td className="px-4 py-3 font-black text-text-heading whitespace-nowrap">
                            {ev.reference}
                          </td>
                          <td className="px-4 py-3 text-center whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 font-black text-sm tabular-nums px-2.5 py-0.5 rounded-full ${ev.quantity > 0
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : 'bg-red-500/15 text-red-500'
                                }`}
                            >
                              {ev.quantity > 0 ? <ArrowUpOutlined style={{ fontSize: 11 }} /> : <ArrowDownOutlined style={{ fontSize: 11 }} />}
                              {ev.quantity > 0 ? `+${ev.quantity}` : ev.quantity}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-text-secondary font-medium">
                            {ev.details}
                          </td>
                          <td className="px-4 py-3 text-text-muted font-semibold whitespace-nowrap">
                            {ev.actor}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={page}
                pageCount={pageCount}
                total={total}
                pageSize={pageSize}
                onChange={setPage}
                label="mouvements"
              />
            </Panel>
          </>
        )}
      </div>
    </ConfigProvider>
  );
};

export default ProductTrackingPanel;

