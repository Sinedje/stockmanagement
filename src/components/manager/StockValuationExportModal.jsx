import React, { useEffect, useMemo, useState } from 'react';
import Modal from '../common/Modal';
import { formatPrice } from '../../context/StoreContext';
import { useProducts, useSettings, useStores } from '../../hooks';
import { compareProductsByTileOrder } from '../../utils/businessRules';
import { buildCompressedImageMap } from '../../utils/exportImages';
import {
  FileExcelOutlined,
  PrinterOutlined,
  ShopOutlined,
} from '@ant-design/icons';
import { Button, Segmented, Select, Switch, message } from 'antd';

const escapeHtml = (str) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const sanitizeSheetName = (raw, usedNames) => {
  const base = String(raw || 'MAGASIN')
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, 28) || 'MAGASIN';
  let candidate = base;
  let n = 2;
  while (usedNames.has(candidate)) {
    candidate = `${base.slice(0, 25)} ${n++}`;
  }
  usedNames.add(candidate);
  return candidate;
};

const fmtNum = (n) => Number(n || 0).toLocaleString('fr-FR');

const buildImageMap = (storeReports) =>
  buildCompressedImageMap(
    storeReports.flatMap(r => r.rows.map(item => item.image)),
    { size: 110, quality: 0.72 }
  );

/**
 * Fenêtre d'export de valorisation de stock (Excel multi-onglets par magasin & PDF).
 * Permet de choisir :
 *  - le ou les magasins (un seul, sélection multiple ou tous) ;
 *  - le stock utilisé : Physique ou Théorique ;
 *  - la base de calcul : Prix d'achat ou Prix de vente ;
 *  - l'inclusion ou l'exclusion des articles à stock zéro (désactivé par défaut) ;
 *  - l'inclusion ou l'exclusion des images des articles (désactivé par défaut).
 */
const StockValuationExportModal = ({ open, onClose }) => {
  const { stores = [], activeStoreId } = useStores();
  const { allProducts = [] } = useProducts();
  const { companySettings } = useSettings();

  const [selectedStoreIds, setSelectedStoreIds] = useState([]);
  const [stockType, setStockType] = useState('physical'); // 'physical' | 'theoretical'
  const [priceBasis, setPriceBasis] = useState('cost'); // 'cost' | 'price'
  const [includeZeroStock, setIncludeZeroStock] = useState(false);
  const [includeImages, setIncludeImages] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  // Initialise avec le magasin actif à l'ouverture
  useEffect(() => {
    if (!open) return;
    if (activeStoreId && stores.some(s => String(s.id) === String(activeStoreId))) {
      setSelectedStoreIds([String(activeStoreId)]);
    } else if (stores.length > 0) {
      setSelectedStoreIds(stores.map(s => String(s.id)));
    }
  }, [open, activeStoreId, stores]);

  const stockLabel = stockType === 'physical' ? 'STOCK PHYSIQUE' : 'STOCK THÉORIQUE';
  const priceLabel = priceBasis === 'cost' ? "PRIX D'ACHAT" : 'PRIX DE VENTE';

  // Prépare les données par magasin sélectionné
  const storeReports = useMemo(() => {
    const idSet = new Set(selectedStoreIds.map(String));
    const chosenStores = stores.filter(s => idSet.has(String(s.id)));

    return chosenStores.map(store => {
      const rows = (allProducts || [])
        .filter(p => String(p.storeId) === String(store.id) && !p.isNonInventory)
        .sort(compareProductsByTileOrder)
        .map(p => {
          const qty = stockType === 'physical'
            ? Number(p.physicalStock ?? p.stock ?? 0)
            : Number(p.stock ?? 0);
          const unitPrice = priceBasis === 'cost'
            ? Number(p.cost ?? 0)
            : Number(p.price ?? 0);
          return {
            id: p.id,
            name: p.name || '',
            category: p.category || '',
            image: p.image || p.image_path || '',
            qty,
            unitPrice,
            total: qty * unitPrice,
          };
        })
        .filter(r => includeZeroStock || r.qty > 0);

      const totalQty = rows.reduce((s, r) => s + r.qty, 0);
      const totalValue = rows.reduce((s, r) => s + r.total, 0);
      return { store, rows, totalQty, totalValue };
    });
  }, [selectedStoreIds, stores, allProducts, stockType, priceBasis, includeZeroStock]);

  const grandTotals = useMemo(() => ({
    articles: storeReports.reduce((s, r) => s + r.rows.length, 0),
    qty: storeReports.reduce((s, r) => s + r.totalQty, 0),
    value: storeReports.reduce((s, r) => s + r.totalValue, 0),
  }), [storeReports]);

  if (!open) return null;

  const handleExportExcel = async () => {
    if (storeReports.length === 0) {
      message.warning('Veuillez sélectionner au moins un magasin.');
      return;
    }
    setExportingExcel(true);
    try {
      const ExcelJS = (await import('exceljs')).default || (await import('exceljs'));
      const workbook = new ExcelJS.Workbook();
      const dateFr = new Date().toLocaleDateString('fr-FR');
      const dateSlug = new Date().toISOString().slice(0, 10);
      const usedNames = new Set();

      const imgMap = includeImages ? await buildImageMap(storeReports) : new Map();
      const excelImageIds = new Map();
      if (includeImages) {
        imgMap.forEach((imgData, url) => {
          const imgId = workbook.addImage({
            base64: imgData.base64,
            extension: 'jpeg',
          });
          excelImageIds.set(url, imgId);
        });
      }

      const thinBorder = {
        top: { style: 'thin', color: { argb: 'FF000000' } },
        left: { style: 'thin', color: { argb: 'FF000000' } },
        bottom: { style: 'thin', color: { argb: 'FF000000' } },
        right: { style: 'thin', color: { argb: 'FF000000' } },
      };
      const mediumBorder = {
        top: { style: 'medium', color: { argb: 'FF000000' } },
        left: { style: 'medium', color: { argb: 'FF000000' } },
        bottom: { style: 'medium', color: { argb: 'FF000000' } },
        right: { style: 'medium', color: { argb: 'FF000000' } },
      };
      const fcfaFormat = '#,##0 "FCFA"';

      const colCount = includeImages ? 5 : 4;
      const lastColLetter = includeImages ? 'E' : 'D';
      const mergeTotalEnd = includeImages ? 'D' : 'C';
      const qtyColLetter = includeImages ? 'C' : 'B';
      const priceColLetter = includeImages ? 'D' : 'C';

      storeReports.forEach(({ store, rows, totalValue }) => {
        const sheetName = sanitizeSheetName(store.name, usedNames);
        const ws = workbook.addWorksheet(sheetName);

        ws.columns = includeImages
          ? [
              { key: 'image', width: 12 },
              { key: 'name', width: 40 },
              { key: 'qty', width: 18 },
              { key: 'unitPrice', width: 20 },
              { key: 'total', width: 24 },
            ]
          : [
              { key: 'name', width: 42 },
              { key: 'qty', width: 18 },
              { key: 'unitPrice', width: 20 },
              { key: 'total', width: 24 },
            ];

        // Ligne 1 : Titre fusionné « INVENTAIRE <MAGASIN> LE <DATE> »
        ws.mergeCells(`A1:${lastColLetter}1`);
        const titleCell = ws.getCell('A1');
        titleCell.value = `INVENTAIRE  ${(store.name || 'MAGASIN').toUpperCase()}  LE ${dateFr}`;
        titleCell.font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FF000000' } };
        titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
        ws.getRow(1).height = 24;
        for (let c = 1; c <= colCount; c++) {
          ws.getCell(1, c).border = mediumBorder;
        }

        // Ligne 2 : En-têtes de colonnes
        const headers = includeImages
          ? ['IMAGE', 'DESCRIPTION', stockLabel, priceLabel, 'TOTAL']
          : ['DESCRIPTION', stockLabel, priceLabel, 'TOTAL'];
        const headerRow = ws.addRow(headers);
        headerRow.height = 30;
        headerRow.eachCell((cell) => {
          cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF000000' } };
          cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
          cell.border = mediumBorder;
        });

        // Lignes d'articles
        rows.forEach((item, idx) => {
          const excelRowNum = idx + 3;
          const formulaObj = {
            formula: `${qtyColLetter}${excelRowNum}*${priceColLetter}${excelRowNum}`,
            result: item.total,
          };
          const rowValues = includeImages
            ? ['', item.name, item.qty, item.unitPrice, formulaObj]
            : [item.name, item.qty, item.unitPrice, formulaObj];

          const row = ws.addRow(rowValues);
          row.height = includeImages ? 48 : 20;

          const offset = includeImages ? 1 : 0;

          if (includeImages) {
            const cImg = row.getCell(1);
            cImg.alignment = { horizontal: 'center', vertical: 'middle' };
            cImg.border = thinBorder;
            const imgId = item.image ? excelImageIds.get(item.image) : undefined;
            if (imgId !== undefined) {
              ws.addImage(imgId, {
                tl: { col: 0.15, row: excelRowNum - 1 + 0.08 },
                ext: { width: 54, height: 54 },
              });
            }
          }

          const cDesc = row.getCell(1 + offset);
          cDesc.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF000000' } };
          cDesc.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
          cDesc.border = thinBorder;

          const cQty = row.getCell(2 + offset);
          cQty.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF000000' } };
          cQty.alignment = { horizontal: 'center', vertical: 'middle' };
          cQty.border = thinBorder;

          const cPrice = row.getCell(3 + offset);
          cPrice.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF000000' } };
          cPrice.alignment = { horizontal: 'right', vertical: 'middle' };
          cPrice.numFmt = fcfaFormat;
          cPrice.border = thinBorder;

          const cTotal = row.getCell(4 + offset);
          cTotal.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF000000' } };
          cTotal.alignment = { horizontal: 'right', vertical: 'middle' };
          cTotal.numFmt = fcfaFormat;
          cTotal.border = thinBorder;
        });

        // Ligne TOTAL
        const totalRowNum = rows.length + 3;
        ws.mergeCells(`A${totalRowNum}:${mergeTotalEnd}${totalRowNum}`);
        const totalLabelCell = ws.getCell(`A${totalRowNum}`);
        totalLabelCell.value = 'TOTAL';
        totalLabelCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF000000' } };
        totalLabelCell.alignment = { horizontal: 'center', vertical: 'middle' };

        const totalValCell = ws.getCell(`${lastColLetter}${totalRowNum}`);
        totalValCell.value = rows.length > 0
          ? { formula: `SUM(${lastColLetter}3:${lastColLetter}${totalRowNum - 1})`, result: totalValue }
          : 0;
        totalValCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF000000' } };
        totalValCell.alignment = { horizontal: 'right', vertical: 'middle' };
        totalValCell.numFmt = fcfaFormat;

        ws.getRow(totalRowNum).height = 24;
        for (let c = 1; c <= colCount; c++) {
          ws.getCell(totalRowNum, c).border = mediumBorder;
        }
      });

      // Onglet RÉCAPITULATIF si plusieurs magasins sélectionnés
      if (storeReports.length > 1) {
        const recapName = sanitizeSheetName('RÉCAPITULATIF', usedNames);
        const wsRecap = workbook.addWorksheet(recapName);
        wsRecap.columns = [
          { width: 32 },
          { width: 16 },
          { width: 18 },
          { width: 24 },
        ];
        wsRecap.mergeCells('A1:D1');
        const tCell = wsRecap.getCell('A1');
        tCell.value = `RÉCAPITULATIF VALORISATION (${stockLabel} — ${priceLabel}) LE ${dateFr}`;
        tCell.font = { name: 'Calibri', size: 12, bold: true };
        tCell.alignment = { horizontal: 'center', vertical: 'middle' };
        wsRecap.getRow(1).height = 24;
        for (let c = 1; c <= 4; c++) wsRecap.getCell(1, c).border = mediumBorder;

        const hRow = wsRecap.addRow(['MAGASIN', 'ARTICLES', 'QUANTITÉ TOTALE', 'VALEUR TOTALE']);
        hRow.height = 26;
        hRow.eachCell((cell) => {
          cell.font = { name: 'Calibri', size: 11, bold: true };
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
          cell.border = mediumBorder;
        });

        storeReports.forEach(({ store, rows, totalQty, totalValue }) => {
          const r = wsRecap.addRow([store.name, rows.length, totalQty, totalValue]);
          r.height = 20;
          r.getCell(1).font = { name: 'Calibri', size: 11, bold: true };
          r.getCell(2).alignment = { horizontal: 'center' };
          r.getCell(3).alignment = { horizontal: 'center' };
          r.getCell(3).font = { name: 'Calibri', size: 11, bold: true };
          r.getCell(4).alignment = { horizontal: 'right' };
          r.getCell(4).font = { name: 'Calibri', size: 11, bold: true };
          r.getCell(4).numFmt = fcfaFormat;
          r.eachCell((cell) => { cell.border = thinBorder; });
        });

        const totRowIdx = storeReports.length + 3;
        wsRecap.mergeCells(`A${totRowIdx}:B${totRowIdx}`);
        wsRecap.getCell(`A${totRowIdx}`).value = 'TOTAL GÉNÉRAL';
        wsRecap.getCell(`A${totRowIdx}`).alignment = { horizontal: 'center', vertical: 'middle' };
        wsRecap.getCell(`A${totRowIdx}`).font = { name: 'Calibri', size: 11, bold: true };
        wsRecap.getCell(`C${totRowIdx}`).value = { formula: `SUM(C3:C${totRowIdx - 1})`, result: grandTotals.qty };
        wsRecap.getCell(`C${totRowIdx}`).alignment = { horizontal: 'center', vertical: 'middle' };
        wsRecap.getCell(`C${totRowIdx}`).font = { name: 'Calibri', size: 11, bold: true };
        wsRecap.getCell(`D${totRowIdx}`).value = { formula: `SUM(D3:D${totRowIdx - 1})`, result: grandTotals.value };
        wsRecap.getCell(`D${totRowIdx}`).alignment = { horizontal: 'right', vertical: 'middle' };
        wsRecap.getCell(`D${totRowIdx}`).font = { name: 'Calibri', size: 11, bold: true };
        wsRecap.getCell(`D${totRowIdx}`).numFmt = fcfaFormat;
        wsRecap.getRow(totRowIdx).height = 24;
        for (let c = 1; c <= 4; c++) wsRecap.getCell(totRowIdx, c).border = mediumBorder;
      }

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const scopeSlug = storeReports.length === 1
        ? (storeReports[0].store.name || 'Magasin').replace(/[^a-zA-Z0-9_-]/g, '_')
        : `${storeReports.length}_Magasins`;
      const typeSlug = stockType === 'physical' ? 'Physique' : 'Theorique';
      const basisSlug = priceBasis === 'cost' ? 'PrixAchat' : 'PrixVente';

      const link = document.createElement('a');
      link.href = url;
      link.download = `Valorisation_${scopeSlug}_${typeSlug}_${basisSlug}_${dateSlug}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      message.success('Fichier Excel généré avec succès.');
    } catch (err) {
      message.error(`Erreur lors de l'export Excel : ${err.message}`);
    } finally {
      setExportingExcel(false);
    }
  };

  const handleExportPdf = async () => {
    if (storeReports.length === 0) {
      message.warning('Veuillez sélectionner au moins un magasin.');
      return;
    }
    setExportingPdf(true);
    try {
      const imgMap = includeImages ? await buildImageMap(storeReports) : new Map();

      const printWindow = window.open('', '_blank');
      if (!printWindow) {
        message.error("Impossible d'ouvrir la fenêtre PDF (vérifiez le bloqueur de popups).");
        return;
      }

      const dateFr = new Date().toLocaleDateString('fr-FR');
      const dateSlug = new Date().toISOString().slice(0, 10);
      const companyName = companySettings?.name || '';
      const colSpanAll = includeImages ? 5 : 4;
      const colSpanTotal = includeImages ? 4 : 3;

      const sectionsHtml = storeReports.map(({ store, rows, totalValue }, sIdx) => {
        const rowsHtml = rows.length > 0
          ? rows.map(item => {
              const imgSrc = includeImages
                ? (imgMap.get(item.image)?.dataUrl || item.image || '')
                : '';
              const imgCell = includeImages
                ? `<td class="img-cell">${imgSrc ? `<img src="${escapeHtml(imgSrc)}" alt="" />` : '—'}</td>`
                : '';
              return `
                <tr>
                  ${imgCell}
                  <td class="desc">${escapeHtml(item.name)}</td>
                  <td class="qty">${fmtNum(item.qty)}</td>
                  <td class="money">${fmtNum(item.unitPrice)} FCFA</td>
                  <td class="money">${fmtNum(item.total)} FCFA</td>
                </tr>
              `;
            }).join('')
          : `<tr><td colspan="${colSpanAll}" style="text-align:center; padding:12px; font-style:italic;">Aucun article</td></tr>`;

        return `
          <section class="store-section${sIdx < storeReports.length - 1 ? ' page-break' : ''}">
            ${companyName ? `<div class="company-head">${escapeHtml(companyName)}</div>` : ''}
            <table>
              <thead>
                <tr>
                  <th colspan="${colSpanAll}" class="title-row">INVENTAIRE &nbsp;${escapeHtml((store.name || 'MAGASIN').toUpperCase())}&nbsp; LE ${dateFr}</th>
                </tr>
                <tr>
                  ${includeImages ? '<th style="width:11%;">IMAGE</th>' : ''}
                  <th style="width:${includeImages ? '35%' : '44%'};">DESCRIPTION</th>
                  <th style="width:15%;">${stockLabel}</th>
                  <th style="width:19%;">${priceLabel}</th>
                  <th style="width:20%;">TOTAL</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
                <tr class="total-row">
                  <td colspan="${colSpanTotal}" style="text-align:center;">TOTAL</td>
                  <td class="money">${fmtNum(totalValue)} FCFA</td>
                </tr>
              </tbody>
            </table>
            <div class="meta-foot">
              ${rows.length} article${rows.length > 1 ? 's' : ''} &nbsp;|&nbsp; ${includeZeroStock ? 'Inclut les stocks à 0' : 'Hors articles à stock 0'}
            </div>
          </section>
        `;
      }).join('');

      const recapHtml = storeReports.length > 1
        ? `
          <section class="store-section page-break-before">
            ${companyName ? `<div class="company-head">${escapeHtml(companyName)}</div>` : ''}
            <table>
              <thead>
                <tr>
                  <th colspan="4" class="title-row">RÉCAPITULATIF GÉNÉRAL (${stockLabel} — ${priceLabel}) LE ${dateFr}</th>
                </tr>
                <tr>
                  <th style="width:40%;">MAGASIN</th>
                  <th style="width:18%;">ARTICLES</th>
                  <th style="width:18%;">QUANTITÉ</th>
                  <th style="width:24%;">VALEUR TOTALE</th>
                </tr>
              </thead>
              <tbody>
                ${storeReports.map(({ store, rows, totalQty, totalValue }) => `
                  <tr>
                    <td class="desc">${escapeHtml(store.name)}</td>
                    <td class="center">${rows.length}</td>
                    <td class="qty">${fmtNum(totalQty)}</td>
                    <td class="money">${fmtNum(totalValue)} FCFA</td>
                  </tr>
                `).join('')}
                <tr class="total-row">
                  <td colspan="2" style="text-align:center;">TOTAL GÉNÉRAL</td>
                  <td class="center">${fmtNum(grandTotals.qty)}</td>
                  <td class="money">${fmtNum(grandTotals.value)} FCFA</td>
                </tr>
              </tbody>
            </table>
          </section>
        `
        : '';

      printWindow.document.write(`
        <!DOCTYPE html>
        <html lang="fr">
          <head>
            <meta charset="utf-8" />
            <title>Valorisation_Stock_${dateSlug}</title>
            <style>
              @page { size: A4 portrait; margin: 0; }
              * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
              body { margin: 0; padding: 10mm; font-family: Arial, Calibri, sans-serif; color: #000; background: #fff; font-size: 10pt; }
              .company-head { font-size: 9pt; font-weight: 700; margin-bottom: 4px; text-transform: uppercase; }
              table { width: 100%; border-collapse: collapse; border: 2px solid #000; }
              th, td { border: 1px solid #000; padding: 5px 7px; font-weight: 700; color: #000; background: #fff; vertical-align: middle; }
              thead th { text-align: center; background: #fff; font-size: 9.5pt; border-bottom: 2px solid #000; }
              .title-row { font-size: 11pt; padding: 7px; letter-spacing: 0.3px; }
              .img-cell { text-align: center; padding: 3px; width: 52px; }
              .img-cell img { width: 42px; height: 42px; object-fit: cover; display: block; margin: 0 auto; border-radius: 3px; }
              .desc { text-align: left; }
              .center { text-align: center; }
              .qty { text-align: center; background: #fff; }
              .money { text-align: right; white-space: nowrap; }
              .total-row td { border-top: 2px solid #000; font-size: 10.5pt; padding: 7px; }
              .meta-foot { font-size: 8pt; margin-top: 5px; text-align: right; }
              .page-break { page-break-after: always; break-after: page; }
              .page-break-before { page-break-before: always; break-before: page; }
              tr { page-break-inside: avoid; break-inside: avoid; }
            </style>
          </head>
          <body>
            ${sectionsHtml}
            ${recapHtml}
            <script>
              window.onload = function () {
                setTimeout(function () { window.focus(); window.print(); }, 250);
              };
            </script>
          </body>
        </html>
      `);
      printWindow.document.close();
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <Modal
      title="Valorisation du stock (Excel / PDF)"
      width={720}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-2 flex-wrap w-full">
          <Button onClick={onClose}>Fermer</Button>
          <div className="flex items-center gap-2">
            <Button
              icon={<PrinterOutlined />}
              loading={exportingPdf}
              onClick={handleExportPdf}
              disabled={storeReports.length === 0}
            >
              Télécharger / Imprimer PDF
            </Button>
            <Button
              type="primary"
              icon={<FileExcelOutlined />}
              loading={exportingExcel}
              onClick={handleExportExcel}
              disabled={storeReports.length === 0}
            >
              Télécharger Excel (.xlsx)
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* 1. Magasins */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[0.7rem] font-bold uppercase tracking-wider text-text-muted">
              1. Magasin(s) à inclure (1 onglet Excel par magasin)
            </label>
            <div className="flex items-center gap-1.5">
              {activeStoreId && (
                <Button size="small" onClick={() => setSelectedStoreIds([String(activeStoreId)])}>
                  Magasin actuel
                </Button>
              )}
              <Button size="small" onClick={() => setSelectedStoreIds(stores.map(s => String(s.id)))}>
                Tous les magasins ({stores.length})
              </Button>
            </div>
          </div>
          <Select
            mode="multiple"
            className="w-full"
            placeholder="Choisir un ou plusieurs magasins..."
            value={selectedStoreIds}
            onChange={setSelectedStoreIds}
            options={stores.map(s => ({ value: String(s.id), label: s.name }))}
          />
        </div>

        {/* 2. Stock Physique vs Théorique */}
        <div className="space-y-1.5">
          <label className="text-[0.7rem] font-bold uppercase tracking-wider text-text-muted block">
            2. Type de stock à valoriser
          </label>
          <Segmented
            block
            value={stockType}
            onChange={setStockType}
            options={[
              { value: 'physical', label: 'Stock Physique (au sol en magasin)' },
              { value: 'theoretical', label: 'Stock Théorique (vendable)' },
            ]}
          />
        </div>

        {/* 3. Prix d'achat vs Prix de vente */}
        <div className="space-y-1.5">
          <label className="text-[0.7rem] font-bold uppercase tracking-wider text-text-muted block">
            3. Base de calcul de la valeur
          </label>
          <Segmented
            block
            value={priceBasis}
            onChange={setPriceBasis}
            options={[
              { value: 'cost', label: "Prix d'achat (coût de revient)" },
              { value: 'price', label: 'Prix de vente' },
            ]}
          />
        </div>

        {/* 4. Options : stock 0 & images */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-black/10 dark:border-white/10 px-3.5 py-2.5 bg-black/[0.02] dark:bg-white/[0.02]">
            <div>
              <div className="text-[0.76rem] font-bold text-text-heading">Inclure stock zéro (0)</div>
              <div className="text-[0.65rem] text-text-muted">
                Désactivé par défaut pour éviter les lignes inutiles.
              </div>
            </div>
            <Switch checked={includeZeroStock} onChange={setIncludeZeroStock} />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-black/10 dark:border-white/10 px-3.5 py-2.5 bg-black/[0.02] dark:bg-white/[0.02]">
            <div>
              <div className="text-[0.76rem] font-bold text-text-heading">Inclure les images</div>
              <div className="text-[0.65rem] text-text-muted">
                Désactivé par défaut (ajoute une colonne photo compressée).
              </div>
            </div>
            <Switch checked={includeImages} onChange={setIncludeImages} />
          </div>
        </div>

        {/* Aperçu chiffré */}
        <div className="rounded-xl border border-black/10 dark:border-white/10 overflow-hidden">
          <div className="px-3.5 py-2 bg-black/5 dark:bg-white/5 text-[0.68rem] font-bold uppercase tracking-wider text-text-muted flex items-center justify-between">
            <span>Aperçu ({stockLabel} × {priceLabel})</span>
            <span>{grandTotals.articles} ligne{grandTotals.articles > 1 ? 's' : ''}</span>
          </div>
          {storeReports.length === 0 ? (
            <div className="p-4 text-center text-xs text-text-muted">
              Sélectionnez au moins un magasin pour voir le calcul.
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-black/5 dark:border-white/5 text-text-muted">
                  <th className="text-left px-3 py-2">Magasin</th>
                  <th className="text-center px-3 py-2">Articles</th>
                  <th className="text-center px-3 py-2">Quantité</th>
                  <th className="text-right px-3 py-2">Valeur totale</th>
                </tr>
              </thead>
              <tbody>
                {storeReports.map(({ store, rows, totalQty, totalValue }) => (
                  <tr key={store.id} className="border-b border-black/5 dark:border-white/5">
                    <td className="px-3 py-2 font-semibold text-text-heading flex items-center gap-1.5">
                      <ShopOutlined className="text-primary" /> {store.name}
                    </td>
                    <td className="px-3 py-2 text-center">{rows.length}</td>
                    <td className="px-3 py-2 text-center font-bold">{fmtNum(totalQty)}</td>
                    <td className="px-3 py-2 text-right font-black text-primary">{formatPrice(totalValue)}</td>
                  </tr>
                ))}
                {storeReports.length > 1 && (
                  <tr className="bg-black/[0.03] dark:bg-white/[0.04] font-black">
                    <td className="px-3 py-2 text-text-heading">TOTAL GÉNÉRAL</td>
                    <td className="px-3 py-2 text-center">{grandTotals.articles}</td>
                    <td className="px-3 py-2 text-center">{fmtNum(grandTotals.qty)}</td>
                    <td className="px-3 py-2 text-right text-emerald-600 dark:text-emerald-400">
                      {formatPrice(grandTotals.value)}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </Modal>
  );
};

export default StockValuationExportModal;
