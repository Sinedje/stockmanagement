import { useT } from '../../i18n/I18nContext';
import { Toolbar, Panel, Table, Button } from '../ui';
import { useOnlineStatus } from '../../offline/useOnlineStatus';
import React, { useState, useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useProducts, useStores, useSettings } from '../../hooks';
import { compareCategoriesByTileOrder, compareProductsByTileOrder } from '../../utils/businessRules';
import { supabase } from '../../lib/supabase';
import {
  AuditOutlined,
  CalculatorOutlined,
  CheckCircleOutlined,
  DownloadOutlined,
  HistoryOutlined,
  InboxOutlined,
  PictureOutlined,
  PrinterOutlined,
  ReloadOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { message, Popconfirm, Switch, Tag, InputNumber } from 'antd';
import Modal from '../common/Modal';
import StockValuationExportModal from './StockValuationExportModal';
import { buildCompressedImageMap } from '../../utils/exportImages';

const escapeHtml = (str) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const PhysicalInventory = () => {
  // La validation réécrit les stocks du serveur à partir d'un état qui ne peut
  // pas être vérifié hors connexion : on la neutralise plutôt que de produire
  // un ajustement fondé sur des chiffres périmés.
  const { online } = useOnlineStatus();
  const t = useT();
  const { currentUser } = useAuth();
  const { products, refreshProducts } = useProducts();
  const { stores, activeStoreId } = useStores();
  const { companySettings } = useSettings();
  const [counts, setCounts] = useState({}); // { productId: physicalCount }
  const [isValidating, setIsValidating] = useState(false);
  const [isExportingHistory, setIsExportingHistory] = useState(false);
  const [includeZeroStock, setIncludeZeroStock] = useState(false);
  const [valuationModalOpen, setValuationModalOpen] = useState(false);
  const [pendingExportFormat, setPendingExportFormat] = useState(null); // null | 'excel' | 'pdf'
  const [isExportingSheet, setIsExportingSheet] = useState(false);

  const currentStore = stores.find(s => String(s.id) === String(activeStoreId));

  // Produits triés selon l'ordre métier des catégories (1, 15/15, ..., 120/120, 2) + alphabétique
  const sortedProducts = useMemo(
    () => [...(products || [])].sort(compareProductsByTileOrder),
    [products]
  );

  // Le comptage réel en magasin mesure le Stock Physique présent au sol.
  // L'écart physique est répercuté à l'identique sur le Stock Théorique (en préservant
  // d'éventuelles quantités déjà facturées mais non encore livrées aux clients).
  const auditData = useMemo(() => {
    return sortedProducts.map(p => {
      const currentPhysical = Number(p.physicalStock ?? p.stock ?? 0);
      const currentTheoretical = Number(p.stock ?? 0);
      const reservedUndelivered = Math.max(0, currentPhysical - currentTheoretical);
      const count = counts[p.id] !== undefined && counts[p.id] !== null ? Number(counts[p.id]) : currentPhysical;
      const discrepancy = count - currentPhysical;
      const nextTheoretical = Math.max(0, count - reservedUndelivered);
      return {
        ...p,
        currentPhysical,
        currentTheoretical,
        reservedUndelivered,
        count,
        discrepancy,
        nextTheoretical,
      };
    });
  }, [sortedProducts, counts]);

  // Données filtrées pour l'impression PDF et l'export Excel de la fiche d'inventaire :
  // par défaut, les articles à stock 0 (physique et théorique) sont exclus pour éviter les pages inutiles.
  const exportAuditData = useMemo(() => {
    if (includeZeroStock) return auditData;
    return auditData.filter(item =>
      item.currentPhysical > 0 ||
      item.currentTheoretical > 0 ||
      (counts[item.id] !== undefined && counts[item.id] !== null && Number(counts[item.id]) > 0)
    );
  }, [auditData, includeZeroStock, counts]);

  const handleCountChange = (productId, val) => {
    setCounts(prev => ({ ...prev, [productId]: val }));
  };

  const handleValidateAudit = async () => {
    setIsValidating(true);
    try {
      const adjustmentsToLog = [];

      for (const item of auditData) {
        if (item.discrepancy !== 0) {
          adjustmentsToLog.push({
            companyId: item.companyId || currentUser?.companyId || currentStore?.companyId,
            productId: item.id,
            storeId: currentStore?.id,
            userId: currentUser?.id,
            userName: currentUser?.name || 'Inconnu',
            oldStock: item.currentPhysical,
            newPhysicalStock: item.count,
            newTheoreticalStock: item.nextTheoretical,
            discrepancy: item.discrepancy,
          });
        }
      }

      if (adjustmentsToLog.length > 0) {
        for (const adj of adjustmentsToLog) {
          await supabase
            .from('products')
            .update({
              physical_stock: adj.newPhysicalStock,
              stock: adj.newTheoreticalStock,
              updated_at: new Date().toISOString(),
            })
            .eq('id', adj.productId);

          await supabase.from('inventory_adjustments').insert({
            ...(adj.companyId ? { company_id: adj.companyId } : {}),
            product_id: adj.productId,
            store_id: adj.storeId,
            user_id: adj.userId,
            user_name: adj.userName,
            old_stock: adj.oldStock,
            new_stock: adj.newPhysicalStock,
            discrepancy: adj.discrepancy,
          }).then(() => {}).catch(() => {});
        }
        if (refreshProducts) {
          await refreshProducts();
        }
      }

      message.success('Inventaire validé ! Les stocks physique et théorique ont été ajustés.');
      setCounts({});
    } catch (error) {
      console.error(error);
      message.error("Erreur lors de la validation de l'inventaire");
    } finally {
      setIsValidating(false);
    }
  };

  const handleExportExcel = async (withImages = false) => {
    if (exportAuditData.length === 0) {
      message.warning('Aucun article à exporter avec le filtre actuel.');
      return;
    }

    setIsExportingSheet(true);
    try {
      const ExcelJS = (await import('exceljs')).default || (await import('exceljs'));
      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet('Inventaire');

      const imgMap = withImages
        ? await buildCompressedImageMap(
            exportAuditData.map(item => item.image || item.image_path || ''),
            { size: 110, quality: 0.72 }
          )
        : new Map();
      const excelImageIds = new Map();
      if (withImages) {
        imgMap.forEach((imgData, url) => {
          excelImageIds.set(url, workbook.addImage({ base64: imgData.base64, extension: 'jpeg' }));
        });
      }

      worksheet.columns = withImages
        ? [
            { header: 'PHOTO', key: 'photo', width: 11 },
            { header: 'CATEGOR', key: 'category', width: 15 },
            { header: 'DESCRIPTION', key: 'name', width: 40 },
            { header: 'STOCK THEORIQUE', key: 'theoretical', width: 18 },
            { header: 'STOCK PHYSIQUE', key: 'stock', width: 18 },
            { header: t('s.vente'), key: 'vente', width: 15 },
            { header: 'INVENTAIRE', key: 'inventaire', width: 15 },
          ]
        : [
            { header: 'CATEGOR', key: 'category', width: 15 },
            { header: 'DESCRIPTION', key: 'name', width: 40 },
            { header: 'STOCK THEORIQUE', key: 'theoretical', width: 18 },
            { header: 'STOCK PHYSIQUE', key: 'stock', width: 18 },
            { header: t('s.vente'), key: 'vente', width: 15 },
            { header: 'INVENTAIRE', key: 'inventaire', width: 15 },
          ];

      const offset = withImages ? 1 : 0;

      const headerRow = worksheet.getRow(1);
      headerRow.eachCell((cell, colNumber) => {
        cell.font = { bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
        cell.border = {
          top: { style: 'thin' },
          left: { style: 'thin' },
          bottom: { style: 'thin' },
          right: { style: 'thin' },
        };

        if (colNumber > 1 + offset) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFFFFF00' },
          };
        }
      });

      worksheet.autoFilter = {
        from: 'A1',
        to: withImages ? 'G1' : 'F1',
      };

      exportAuditData.forEach((item, idx) => {
        const rowData = {
          ...(withImages ? { photo: '' } : {}),
          category: item.category,
          name: item.name,
          theoretical: item.currentTheoretical,
          stock: item.currentPhysical,
          vente: '',
          inventaire: counts[item.id] !== undefined ? item.count : '',
        };
        const row = worksheet.addRow(rowData);
        if (withImages) {
          row.height = 44;
          const url = item.image || item.image_path || '';
          const imgId = url ? excelImageIds.get(url) : undefined;
          if (imgId !== undefined) {
            worksheet.addImage(imgId, {
              tl: { col: 0.14, row: idx + 1 + 0.08 },
              ext: { width: 48, height: 48 },
            });
          }
        }

        row.eachCell((cell, colNumber) => {
          cell.border = {
            top: { style: 'thin' },
            left: { style: 'thin' },
            bottom: { style: 'thin' },
            right: { style: 'thin' },
          };
          cell.alignment = { ...(cell.alignment || {}), vertical: 'middle' };

          if (colNumber === 2 + offset) {
            cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: withImages };
          }
          if (colNumber === 3 + offset || colNumber === 4 + offset) {
            cell.alignment = { horizontal: 'center', vertical: 'middle' };
            cell.font = { bold: true };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
          }
          if (colNumber === 5 + offset || colNumber === 6 + offset) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
          }
        });
      });

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);

      const link = document.createElement('a');
      link.href = url;
      link.download = `Inventaire_${currentStore?.name || 'Magasin'}${withImages ? '_AvecImages' : ''}_${new Date().toLocaleDateString('fr-FR').replace(/\//g, '-')}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      message.success('Fiche Excel téléchargée avec succès.');
    } catch (err) {
      message.error(`Erreur lors de l'export Excel : ${err.message}`);
    } finally {
      setIsExportingSheet(false);
    }
  };

  const handleExportGlobalHistory = async () => {
    setIsExportingHistory(true);
    try {
      const [
        { data: adjData },
        { data: entriesData },
        { data: salesData },
        { data: transfersData },
        { data: breakagesData },
      ] = await Promise.all([
        supabase.from('inventory_adjustments').select('*, products(name)').order('created_at', { ascending: false }),
        supabase.from('stock_entries').select('*, stock_entry_items(*, products(name))').order('created_at', { ascending: false }),
        supabase.from('sales').select('*, sale_items(*, products(name))').neq('status', 'cancelled').order('created_at', { ascending: false }),
        supabase.from('transfers').select('*, transfer_items(*, products(name))').order('created_at', { ascending: false }),
        supabase.from('breakages').select('*, products(name)').order('created_at', { ascending: false }),
      ]);

      const history = [];

      (adjData || []).forEach(a => history.push({
        date: a.created_at, type: 'Ajustement Inventaire',
        reference: a.user_name || 'Admin',
        productName: a.products?.name || 'Inconnu',
        quantity: a.discrepancy > 0 ? `+${a.discrepancy}` : `${a.discrepancy}`,
        storeId: a.store_id, details: `Ancien: ${a.old_stock}, Nouveau: ${a.new_stock}`,
      }));

      (entriesData || []).forEach(e => (e.stock_entry_items || []).forEach(item => history.push({
        date: e.created_at, type: 'Entrée Fournisseur',
        reference: e.supplier || e.note_number || 'N/A',
        productName: item.products?.name || 'Inconnu',
        quantity: `+${item.quantity}`, storeId: e.store_id,
        details: `Coût unitaire: ${item.unit_cost || item.cost || 0}`,
      })));

      (salesData || []).forEach(s => (s.sale_items || []).forEach(item => history.push({
        date: s.created_at, type: s.type === 'return' ? 'Retour Vente' : 'Vente',
        reference: s.invoice_number || s.id || 'N/A',
        productName: item.products?.name || 'Inconnu',
        quantity: s.type === 'return' ? `+${Math.abs(item.quantity)}` : `-${item.quantity}`,
        storeId: s.store_id, details: `Caissier: ${s.cashier || ''}`,
      })));

      (transfersData || []).forEach(tr => (tr.transfer_items || []).forEach(item => {
        history.push({ date: tr.created_at, type: 'Transfert (Sortie)', reference: tr.reference || 'N/A',
          productName: item.products?.name || item.name || 'Inconnu', quantity: `-${item.quantity}`,
          storeId: tr.from_store_id, details: `Vers magasin ${tr.to_store_id}` });
        if (tr.status === 'completed') history.push({ date: tr.received_date || tr.created_at, type: 'Transfert (Entrée)',
          reference: tr.reference || 'N/A', productName: item.products?.name || item.name || 'Inconnu',
          quantity: `+${item.quantity}`, storeId: tr.to_store_id, details: `Depuis magasin ${tr.from_store_id}` });
      }));

      (breakagesData || []).forEach(b => history.push({
        date: b.created_at, type: 'Casse', reference: b.reported_by || 'N/A',
        productName: b.products?.name || b.product_name || 'Inconnu', quantity: `-${b.quantity}`,
        storeId: b.store_id, details: b.reason || '',
      }));

      history.sort((a, b) => new Date(b.date) - new Date(a.date));

      const ExcelJS = (await import('exceljs')).default || (await import('exceljs'));
      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet('Historique Global');

      worksheet.columns = [
        { header: t('s.date_3'), key: 'date', width: 20 },
        { header: 'TYPE OPERATION', key: 'type', width: 25 },
        { header: t('s.reference_nom'), key: 'reference', width: 30 },
        { header: 'ARTICLE', key: 'productName', width: 35 },
        { header: 'QTE', key: 'quantity', width: 15 },
        { header: t('s.magasin_3'), key: 'store', width: 20 },
        { header: 'DETAILS', key: 'details', width: 40 },
      ];

      const headerRow = worksheet.getRow(1);
      headerRow.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } };
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      });

      worksheet.autoFilter = { from: 'A1', to: 'G1' };

      history.forEach(row => {
        const storeName = stores.find(s => String(s.id) === String(row.storeId))?.name || row.storeId;
        const newRow = worksheet.addRow({
          date: new Date(row.date).toLocaleString('fr-FR'),
          type: row.type,
          reference: row.reference,
          productName: row.productName,
          quantity: row.quantity,
          store: storeName,
          details: row.details,
        });

        const qtyCell = newRow.getCell('quantity');
        qtyCell.alignment = { horizontal: 'center' };
        qtyCell.font = { bold: true };
        if (String(row.quantity).startsWith('+')) {
          qtyCell.font = { ...qtyCell.font, color: { argb: 'FF10B981' } };
        } else if (String(row.quantity).startsWith('-')) {
          qtyCell.font = { ...qtyCell.font, color: { argb: 'FFEF4444' } };
        }
      });

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Historique_Transactions_${new Date().toLocaleDateString('fr-FR').replace(/\//g, '-')}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Erreur export:', error);
      message.error("Erreur lors de la génération de l'historique");
    } finally {
      setIsExportingHistory(false);
    }
  };

  // Impression PDF aérée : 42 lignes maximum par page A4 portrait (22 lignes si photos incluses),
  // avec une hauteur de ligne confortable pour écrire facilement le comptage et des notes à la main.
  const handlePrint = async (withImages = false) => {
    if (exportAuditData.length === 0) {
      message.warning(
        includeZeroStock
          ? 'Aucun article à imprimer pour ce magasin.'
          : 'Aucun article en stock (> 0) à imprimer. Activez « Inclure stock 0 » pour afficher tous les articles.'
      );
      return;
    }

    // Ouvre la fenêtre immédiatement dans le geste utilisateur pour éviter le bloqueur de popups
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      message.error("Impossible d'ouvrir la fenêtre PDF (vérifiez le bloqueur de popups).");
      return;
    }

    setIsExportingSheet(true);
    try {
      let imgMap = new Map();
      if (withImages) {
        printWindow.document.write(
          '<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;padding:24px;">Compression des images en cours...</body></html>'
        );
        imgMap = await buildCompressedImageMap(
          exportAuditData.map(item => item.image || item.image_path || ''),
          { size: 110, quality: 0.72 }
        );
      }

      const storeLabel = currentStore?.name || 'Magasin';
      const cleanStore = storeLabel.replace(/[^a-zA-Z0-9_-]/g, '_');
      const dateSlug = new Date().toISOString().slice(0, 10);
      const dateFr = new Date().toLocaleDateString('fr-FR');

      const MAX_ROWS_PER_PAGE = withImages ? 22 : 42;
      const chunks = [];
      for (let i = 0; i < exportAuditData.length; i += MAX_ROWS_PER_PAGE) {
        chunks.push(exportAuditData.slice(i, i + MAX_ROWS_PER_PAGE));
      }

      const pagesHtml = chunks.map((chunk, pageIdx) => {
        const baseOffset = pageIdx * MAX_ROWS_PER_PAGE;
        const rowsHtml = chunk.map((item, rIdx) => {
          const touched = counts[item.id] !== undefined && counts[item.id] !== null;
          const rawImg = item.image || item.image_path || '';
          const imgSrc = withImages ? (imgMap.get(rawImg)?.dataUrl || rawImg) : '';
          const photoCell = withImages
            ? `<td class="photo">${imgSrc ? `<img src="${escapeHtml(imgSrc)}" alt="" />` : '—'}</td>`
            : '';
          return `
            <tr>
              <td class="idx">${baseOffset + rIdx + 1}</td>
              ${photoCell}
              <td class="cat">${escapeHtml(item.category || '—')}</td>
              <td class="art">${escapeHtml(item.name || '')}</td>
              <td class="num">${item.currentTheoretical}</td>
              <td class="num phys">${item.currentPhysical}</td>
              <td class="manual">${touched ? item.count : ''}</td>
              <td class="notes">${touched && item.discrepancy !== 0 ? (item.discrepancy > 0 ? `+${item.discrepancy}` : item.discrepancy) : ''}</td>
            </tr>
          `;
        }).join('');

        return `
          <section class="inv-page${pageIdx < chunks.length - 1 ? ' page-break' : ''}">
            <div class="top-bar">
              <div>
                <span class="top-title">${escapeHtml(companySettings?.name || 'INVENTAIRE PHYSIQUE')} — FICHE D'INVENTAIRE</span>
                <span class="store-badge">Magasin : ${escapeHtml(storeLabel)}</span>
              </div>
              <div class="top-sub">
                Date : ${dateFr} &nbsp;|&nbsp; ${includeZeroStock ? 'Tous les articles' : 'Hors stocks à 0'} &nbsp;|&nbsp; Page ${pageIdx + 1} / ${chunks.length} (${exportAuditData.length} art.)
              </div>
            </div>
            <table>
              <thead>
                <tr>
                  <th class="idx">#</th>
                  ${withImages ? '<th class="photo">Photo</th>' : ''}
                  <th style="text-align:left;">Catégorie</th>
                  <th style="text-align:left;">Article / Référence</th>
                  <th class="num">Théo.</th>
                  <th class="num">Phys.</th>
                  <th class="manual">Comptage Réel</th>
                  <th class="notes">Écart / Notes</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </section>
        `;
      }).join('');

      printWindow.document.open();
      printWindow.document.write(`
        <!DOCTYPE html>
        <html>
          <head>
            <title>Inventaire_${escapeHtml(cleanStore)}_${dateSlug}</title>
            <style>
              @page { size: A4 portrait; margin: 7mm 8mm; }
              * { box-sizing: border-box; }
              body {
                font-family: Arial, Helvetica, sans-serif;
                color: #000;
                background: #fff;
                margin: 0;
                padding: 0;
                font-size: 8.4pt;
                line-height: 1.2;
                -webkit-print-color-adjust: exact;
                print-color-adjust: exact;
              }
              .inv-page { width: 100%; }
              .page-break { page-break-after: always; break-after: page; }
              .top-bar {
                display: flex;
                justify-content: space-between;
                align-items: center;
                border-bottom: 1.5px solid #000;
                padding-bottom: 4px;
                margin-bottom: 5px;
              }
              .top-title { font-size: 10pt; font-weight: 900; text-transform: uppercase; letter-spacing: 0.3px; }
              .store-badge { margin-left: 10px; font-size: 8.8pt; font-weight: 800; }
              .top-sub { font-size: 8pt; font-weight: 700; color: #1e293b; }
              table { width: 100%; border-collapse: collapse; table-layout: fixed; }
              tr { height: ${withImages ? '11.2mm' : '5.9mm'}; page-break-inside: avoid; break-inside: avoid; }
              th, td {
                border: 0.7px solid #334155;
                padding: ${withImages ? '2px 4px' : '3px 5px'};
                vertical-align: middle;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
              }
              th {
                background: #e2e8f0;
                font-size: 7.5pt;
                font-weight: 900;
                text-transform: uppercase;
                height: 6.5mm;
              }
              .idx { width: 28px; text-align: center; color: #475569; font-size: 7.4pt; }
              .photo { width: 42px; text-align: center; padding: 2px; }
              .photo img { width: 32px; height: 32px; object-fit: cover; display: block; margin: 0 auto; border-radius: 2px; }
              .cat { width: 72px; font-weight: 800; font-size: 7.8pt; }
              .art { font-weight: 700; font-size: 8.4pt; }
              .num { width: 46px; text-align: center; font-weight: 700; }
              .phys { font-weight: 900; background: #f8fafc; }
            .manual { width: 112px; text-align: center; font-weight: 900; background: #fff; }
            .notes { width: 92px; text-align: center; font-weight: 700; background: #fff; }
          </style>
        </head>
        <body>
          ${pagesHtml}
          <script>
            window.onload = function() { setTimeout(function() { window.focus(); window.print(); }, 120); };
          </script>
        </body>
      </html>
    `);
      printWindow.document.close();
    } finally {
      setIsExportingSheet(false);
    }
  };

  const confirmSheetExport = (withImages) => {
    const fmt = pendingExportFormat;
    setPendingExportFormat(null);
    if (fmt === 'excel') handleExportExcel(withImages);
    else if (fmt === 'pdf') handlePrint(withImages);
  };

  const columns = [
    {
      key: 'category',
      title: t('s.categorie'),
      render: (val) => <Tag color="blue">{val || '—'}</Tag>,
      sorter: (a, b) => compareCategoriesByTileOrder(a.category, b.category),
    },
    {
      key: 'name',
      title: t('s.article'),
      render: (val) => <span className="font-bold text-text-heading">{val}</span>,
      sorter: (a, b) => (a.name || '').localeCompare(b.name || '', 'fr', { numeric: true }),
    },
    {
      key: 'currentTheoretical',
      title: 'Stock Théorique',
      render: (val, row) => (
        <div className="flex flex-col">
          <span className="font-black text-text-muted">{val}</span>
          {row.reservedUndelivered > 0 && (
            <span className="text-[0.6rem] text-orange-500 font-bold">
              +{row.reservedUndelivered} non livré(s)
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'currentPhysical',
      title: 'Stock Physique (Système)',
      render: (val) => (
        <div className="flex flex-col">
          <span className="font-black text-emerald-600 dark:text-emerald-400">{val}</span>
          <span className="text-[0.6rem] uppercase font-bold opacity-50">En magasin</span>
        </div>
      ),
    },
    {
      key: 'count',
      title: t('s.comptage_reel'),
      render: (_, row) => (
        <InputNumber
          min={0}
          value={row.count}
          onChange={(val) => handleCountChange(row.id, val)}
          className="w-24 font-black text-primary border-primary/30"
        />
      ),
    },
    {
      key: 'discrepancy',
      title: t('s.ecart'),
      render: (val) => {
        if (val === 0) return <Tag color="success">{t('s.ok_0')}</Tag>;
        if (val < 0) return <Tag color="error">Perte ({val})</Tag>;
        return <Tag color="warning">Surplus (+{val})</Tag>;
      },
    },
  ];

  const totalDiscrepancies = auditData.filter(d => d.discrepancy !== 0).length;

  return (
    <div className="animate-fade-in space-y-4">
      <Toolbar
        className="no-print"
        right={
          <Popconfirm
            title={t('s.valider_l_inventaire')}
            description={t('s.cela_mettra_a_jour_les_stocks_du_systeme_pou')}
            onConfirm={handleValidateAudit}
          >
            <Button type="primary" loading={isValidating} icon={!isValidating && <CheckCircleOutlined />} disabled={totalDiscrepancies === 0 || !online}>
              {t('s.valider_le_comptage')}
            </Button>
          </Popconfirm>
        }
      >
        <span className="flex items-center gap-1.5 text-[0.76rem] text-text-secondary pr-1 font-bold">
          <AuditOutlined className="text-primary" />
          {currentStore?.name}
        </span>
        <Button icon={<HistoryOutlined />} onClick={handleExportGlobalHistory} loading={isExportingHistory}>
          Historique (Excel)
        </Button>
        <Button icon={<CalculatorOutlined />} onClick={() => setValuationModalOpen(true)}>
          Valorisation Stock (Excel / PDF)
        </Button>
        <Button icon={<DownloadOutlined />} loading={isExportingSheet} onClick={() => setPendingExportFormat('excel')}>
          {t('s.inventaire_excel')}
        </Button>
        <Button icon={<PrinterOutlined />} loading={isExportingSheet} onClick={() => setPendingExportFormat('pdf')}>
          Imprimer / PDF (42 lignes/page)
        </Button>
        <label className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-black/10 dark:border-white/10 text-[0.72rem] font-semibold text-text-secondary cursor-pointer select-none">
          <Switch size="small" checked={includeZeroStock} onChange={setIncludeZeroStock} />
          <span>Inclure stock 0 (PDF/Excel)</span>
        </label>
        <Button icon={<ReloadOutlined />} onClick={() => setCounts({})}>{t('s.reinitialiser')}</Button>
      </Toolbar>

      {totalDiscrepancies > 0 && (
        <div className="no-print px-4 py-2.5 bg-orange-500/10 border border-orange-500/20 rounded-xl flex items-center gap-2.5">
          <WarningOutlined className="text-orange-500 shrink-0" />
          <p className="text-[0.78rem] text-orange-700 dark:text-orange-400">
            <strong>{totalDiscrepancies} écart{totalDiscrepancies > 1 ? 's' : ''}</strong> détecté{totalDiscrepancies > 1 ? 's' : ''} — la validation corrigera le <strong>Stock Physique</strong> à la valeur comptée et ajustera le <strong>Stock Théorique</strong> du même écart.
          </p>
        </div>
      )}

      <Panel noPadding className="no-print">
        <Table
          columns={columns}
          data={auditData}
          emptyIcon={InboxOutlined}
          emptyTitle={t('s.aucun_produit')}
          emptyDescription={t('s.ajoutez_des_produits_au_catalogue_pour_comme')}
        />
      </Panel>

      <StockValuationExportModal
        open={valuationModalOpen}
        onClose={() => setValuationModalOpen(false)}
      />

      {pendingExportFormat && (
        <Modal
          title={`Fiche d'inventaire — ${pendingExportFormat === 'excel' ? 'Excel (.xlsx)' : 'PDF / Impression'}`}
          width={520}
          onClose={() => setPendingExportFormat(null)}
          footer={
            <div className="flex items-center justify-between gap-2 flex-wrap w-full">
              <Button onClick={() => setPendingExportFormat(null)}>Annuler</Button>
              <div className="flex items-center gap-2">
                <Button icon={<PictureOutlined />} onClick={() => confirmSheetExport(true)}>
                  Avec images (compressées)
                </Button>
                <Button type="primary" onClick={() => confirmSheetExport(false)}>
                  Sans images (par défaut)
                </Button>
              </div>
            </div>
          }
        >
          <div className="space-y-2.5 text-sm text-text-secondary">
            <p className="font-semibold text-text-heading m-0">
              Voulez-vous inclure les photos des articles dans cette fiche d'inventaire ?
            </p>
            <p className="text-xs text-text-muted leading-relaxed m-0">
              Par défaut, la fiche est téléchargée <strong>sans images</strong> pour un fichier rapide et léger.
              Si vous choisissez <strong>Avec images</strong>, les photos sont automatiquement compressées en miniatures afin de garder un document léger.
            </p>
            <div className="text-xs rounded-lg bg-black/5 dark:bg-white/5 px-3 py-2 text-text-muted">
              Magasin : <strong>{currentStore?.name || '—'}</strong> &nbsp;•&nbsp;{' '}
              <strong>{exportAuditData.length}</strong> article{exportAuditData.length > 1 ? 's' : ''} ({includeZeroStock ? 'y compris stocks à 0' : 'hors stocks à 0'})
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

export default PhysicalInventory;
