import { useT } from '../../i18n/I18nContext';
import React, { useMemo, useState } from 'react';
import {
  AppstoreOutlined,
  DollarCircleOutlined,
  FilePdfOutlined,
  InboxOutlined,
  PrinterOutlined,
  ShopOutlined,
  TagsOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import { Segmented, Checkbox, Popover, Button, Select as AntSelect, message } from 'antd';
import { formatPrice, useStore } from '../../context/StoreContext';
import BulkPriceUpdateModal from '../catalog/BulkPriceUpdateModal';
import CategoryManagerModal from '../catalog/CategoryManagerModal';
import { useUsers, useStores, useSettings, usePagination } from '../../hooks';
import { compareCategoriesByTileOrder, compareProductsByTileOrder } from '../../utils/businessRules';
import { Toolbar, Panel, Table, SearchInput, Select } from '../ui';
import Modal from '../common/Modal';
import { printHeaderHtml } from '../common/PrintHeader';
import Pagination from '../common/Pagination';
import ProductGridCard from '../catalog/ProductGridCard';
import ImageZoom from '../catalog/ImageZoom';

// Construit à l'appel : les libellés dépendent de la langue courante.
const sortOptions = (t) => [
  { value: 'catalog_order', label: 'Ordre Catégories & A–Z' },
  { value: 'name_asc', label: t('s.nom_a_z') },
  { value: 'name_desc', label: t('s.nom_z_a') },
  { value: 'stock_asc', label: t('s.stock_theorique') },
  { value: 'stock_desc', label: t('s.stock_theorique_2') },
  { value: 'physical_asc', label: t('s.stock_physique_2') },
  { value: 'physical_desc', label: t('s.stock_physique_3') },
];

const SORTERS = {
  catalog_order: compareProductsByTileOrder,
  name_asc: (a, b) => (a.designation || a.name || '').localeCompare(b.designation || b.name || '', 'fr', { numeric: true }),
  name_desc: (a, b) => (b.designation || b.name || '').localeCompare(a.designation || a.name || '', 'fr', { numeric: true }),
  category: compareProductsByTileOrder,
  stock_asc: (a, b) => (a.stock ?? 0) - (b.stock ?? 0) || compareProductsByTileOrder(a, b),
  stock_desc: (a, b) => (b.stock ?? 0) - (a.stock ?? 0) || compareProductsByTileOrder(a, b),
  physical_asc: (a, b) => (a.physicalStock ?? 0) - (b.physicalStock ?? 0) || compareProductsByTileOrder(a, b),
  physical_desc: (a, b) => (b.physicalStock ?? 0) - (a.physicalStock ?? 0) || compareProductsByTileOrder(a, b),
};

const escapeHtml = (str) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// Cache mémoire des vignettes déjà optimisées pour éviter tout recalcul
const pdfThumbCache = new Map();

/**
 * Réduit le poids d'une photo produit pour l'impression PDF sans aucune perte de netteté visible :
 * une vignette affichée en 36×36 px sur papier A4 correspond à ~150×150 px en haute définition (300 DPI).
 * Ré-encoder en JPEG haute qualité 150×150 px (~5 Ko au lieu de 2 à 5 Mo) divise la taille finale du PDF par 20 à 50.
 */
const compressImageForPdf = (src, targetPx = 150, quality = 0.84) => {
  if (!src) return Promise.resolve('');
  if (pdfThumbCache.has(src)) return Promise.resolve(pdfThumbCache.get(src));

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(src), 4000);

    img.onload = () => {
      clearTimeout(timer);
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(src);
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = targetPx;
        canvas.height = targetPx;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetPx, targetPx);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        // Recadrage centré identique à object-fit: cover
        const side = Math.min(w, h);
        const sx = Math.floor((w - side) / 2);
        const sy = Math.floor((h - side) / 2);
        ctx.drawImage(img, sx, sy, side, side, 0, 0, targetPx, targetPx);

        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        pdfThumbCache.set(src, dataUrl);
        resolve(dataUrl);
      } catch {
        // Repli transparent vers l'URL d'origine si CORS bloque la lecture canvas
        resolve(src);
      }
    };

    img.onerror = () => {
      clearTimeout(timer);
      resolve(src);
    };

    img.src = src;
  });
};

const ProductList = () => {
  const t = useT();
  const { allCashierProducts } = useUsers();
  const { stores } = useStores();
  const { companySettings } = useSettings();
  const { activeStoreId, currentUser } = useStore();
  const canManagePrices = ['manager', 'ceo', 'admin'].includes(currentUser?.role);
  const [bulkPriceModalOpen, setBulkPriceModalOpen] = useState(false);
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedStore, setSelectedStore] = useState(null);
  // Par défaut sur le magasin actif de l'utilisateur, ou 'Tous' si pas encore disponible
  const effectiveStore = selectedStore ?? (activeStoreId || 'Tous');

  const [selectedCategory, setSelectedCategory] = useState('Toutes');
  const [sortBy, setSortBy] = useState('catalog_order');
  const [viewMode, setViewMode] = useState('list');
  const [zoomedImage, setZoomedImage] = useState(null);
  const [hideEmptyStock, setHideEmptyStock] = useState(false);

  // Modale d'export PDF personnalisable par magasin
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const [pdfStoreId, setPdfStoreId] = useState(null);
  const [pdfExcludeZero, setPdfExcludeZero] = useState(true);
  const [pdfIncludeImages, setPdfIncludeImages] = useState(true);
  const [generatingPdf, setGeneratingPdf] = useState(false);

  const categoryOptions = useMemo(() => {
    const cats = new Set((allCashierProducts || []).map(p => p.category).filter(Boolean));
    return ['Toutes', ...[...cats].sort(compareCategoriesByTileOrder)].map(c => ({ value: c, label: c }));
  }, [allCashierProducts]);

  const storeOptions = useMemo(
    () => [{ value: 'Tous', label: t('s.tous_les_magasins') }, ...(stores || []).map(s => ({ value: s.id, label: s.name }))],
    [stores, t]
  );

  const buildDisplayList = (targetStoreId, { term = '', category = 'Toutes', excludeZero = false, sorter = compareProductsByTileOrder } = {}) => {
    const q = term.trim().toLowerCase();
    const isAllStores = targetStoreId === 'Tous';

    if (isAllStores) {
      const groupedMap = new Map();

      for (const p of allCashierProducts || []) {
        const normKey = (p.name || p.designation || '').toLowerCase().trim();
        if (!normKey) continue;

        if (!groupedMap.has(normKey)) {
          groupedMap.set(normKey, {
            id: `grp-${normKey}`,
            name: p.name,
            designation: p.designation || p.name,
            reference: p.reference || p.name,
            category: p.category,
            price: p.price,
            cost: p.cost,
            image: p.image || p.image_path,
            stock: 0,
            physicalStock: 0,
            storeName: t('s.tous_les_magasins'),
            isGrouped: true,
            storeBreakdown: [],
          });
        }

        const grp = groupedMap.get(normKey);
        grp.stock += (p.stock || 0);
        grp.physicalStock += (p.physicalStock || 0);
        if (!grp.image && (p.image || p.image_path)) grp.image = p.image || p.image_path;
        if (!grp.price && p.price) grp.price = p.price;
        if (!grp.cost && p.cost) grp.cost = p.cost;
        if (!grp.category && p.category) grp.category = p.category;

        grp.storeBreakdown.push({
          storeId: p.storeId?._id || p.storeId?.id || p.storeId,
          storeName: p.storeName,
          stock: p.stock || 0,
          physicalStock: p.physicalStock || 0,
        });
      }

      const list = Array.from(groupedMap.values()).filter(p => {
        const matchSearch = !q
          || (p.name || '').toLowerCase().includes(q)
          || (p.designation || '').toLowerCase().includes(q)
          || (p.category || '').toLowerCase().includes(q);
        const matchCategory = category === 'Toutes' || p.category === category;
        const matchStock = !excludeZero || (Number(p.stock || 0) > 0 || Number(p.physicalStock || 0) > 0);
        return matchSearch && matchCategory && matchStock;
      });

      return list.sort(sorter);
    }

    const result = (allCashierProducts || []).filter(p => {
      const matchSearch = !q
        || (p.name || '').toLowerCase().includes(q)
        || (p.designation || '').toLowerCase().includes(q)
        || (p.category || '').toLowerCase().includes(q);
      const pStoreId = String(p.storeId?._id || p.storeId?.id || p.storeId);
      const matchStore = pStoreId === String(targetStoreId);
      const matchCategory = category === 'Toutes' || p.category === category;
      const matchStock = !excludeZero || (Number(p.stock || 0) > 0 || Number(p.physicalStock || 0) > 0);
      return matchSearch && matchStore && matchCategory && matchStock;
    });

    return result.sort(sorter);
  };

  const products = useMemo(
    () =>
      buildDisplayList(effectiveStore, {
        term: searchTerm,
        category: selectedCategory,
        excludeZero: hideEmptyStock,
        sorter: SORTERS[sortBy] || compareProductsByTileOrder,
      }),
    [allCashierProducts, searchTerm, effectiveStore, selectedCategory, sortBy, hideEmptyStock, t]
  );

  const openPdfExportModal = () => {
    const defaultTarget = effectiveStore !== 'Tous'
      ? effectiveStore
      : (activeStoreId || stores?.[0]?.id || 'Tous');
    setPdfStoreId(defaultTarget);
    setPdfExcludeZero(true);
    setPdfIncludeImages(true);
    setPdfModalOpen(true);
  };

  const handleDownloadPdf = async () => {
    const targetStore = pdfStoreId || effectiveStore;
    const exportItems = buildDisplayList(targetStore, {
      term: searchTerm,
      category: selectedCategory,
      excludeZero: pdfExcludeZero,
      sorter: compareProductsByTileOrder,
    });

    if (exportItems.length === 0) {
      message.warning('Aucun article à exporter avec ces critères (tous les stocks sont peut-être à zéro).');
      return;
    }

    const storeLabel = targetStore === 'Tous'
      ? 'Tous les magasins'
      : (stores.find(s => String(s.id) === String(targetStore))?.name || 'Magasin');
    const cleanFileStore = storeLabel.replace(/[^a-zA-Z0-9_-]/g, '_');
    const dateSlug = new Date().toISOString().slice(0, 10);

    // Ouvrir la fenêtre immédiatement au clic pour éviter tout blocage de popup navigateur
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      message.error("Impossible d'ouvrir la fenêtre PDF (vérifiez le bloqueur de popups).");
      return;
    }

    setGeneratingPdf(true);
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head><title>Préparation du PDF...</title></head>
        <body style="font-family:Arial,sans-serif;display:flex;align-items:center;justify-content:center;height:90vh;color:#334155;">
          <div style="text-align:center;">
            <div style="font-size:15px;font-weight:bold;margin-bottom:6px;">Optimisation haute définition (300 DPI) des images en cours...</div>
            <div style="font-size:12px;color:#64748b;">Réduction de la taille du fichier PDF sans perte de netteté (${exportItems.length} articles).</div>
          </div>
        </body>
      </html>
    `);

    const compressedMap = new Map();
    if (pdfIncludeImages) {
      const uniqueUrls = [...new Set(exportItems.map(p => p.image || p.image_path || '').filter(Boolean))];
      const BATCH_SIZE = 12;
      for (let i = 0; i < uniqueUrls.length; i += BATCH_SIZE) {
        const chunk = uniqueUrls.slice(i, i + BATCH_SIZE);
        const optimizedChunk = await Promise.all(chunk.map(u => compressImageForPdf(u, 150, 0.84)));
        chunk.forEach((u, idx) => compressedMap.set(u, optimizedChunk[idx] || u));
      }
    }

    const totalTheo = exportItems.reduce((s, p) => s + Number(p.stock || 0), 0);
    const totalPhys = exportItems.reduce((s, p) => s + Number(p.physicalStock ?? p.stock ?? 0), 0);

    const rowsHtml = exportItems.map((p, idx) => {
      const rawUrl = p.image || p.image_path || '';
      const imgUrl = compressedMap.get(rawUrl) || rawUrl;
      const imgCell = pdfIncludeImages
        ? `<td class="img-cell">${
            imgUrl
              ? `<img src="${escapeHtml(imgUrl)}" alt="" />`
              : `<div class="no-img">—</div>`
          }</td>`
        : '';

      return `
        <tr>
          <td class="num-col">${idx + 1}</td>
          ${imgCell}
          <td class="cat-col">${escapeHtml(p.category || '—')}</td>
          <td class="name-col">
            <div class="prod-ref">${escapeHtml(p.name || '')}</div>
            ${p.designation && p.designation !== p.name ? `<div class="prod-des">${escapeHtml(p.designation)}</div>` : ''}
          </td>
          <td class="price-col">${formatPrice(p.price || 0)}</td>
          <td class="stock-col">${Number(p.stock || 0)}</td>
          <td class="phys-col">${Number(p.physicalStock ?? p.stock ?? 0)}</td>
        </tr>
      `;
    }).join('');

    printWindow.document.open();
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Stock_${escapeHtml(cleanFileStore)}_${dateSlug}</title>
          <style>
            @page { size: A4 portrait; margin: 8mm; }
            * { box-sizing: border-box; }
            body {
              font-family: Arial, Helvetica, sans-serif;
              color: #0f172a;
              background: #fff;
              margin: 0;
              padding: 4px;
              font-size: 9pt;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            .meta-bar {
              display: flex;
              justify-content: space-between;
              align-items: center;
              flex-wrap: wrap;
              gap: 8px;
              background: #f8fafc;
              border: 1px solid #cbd5e1;
              border-radius: 5px;
              padding: 6px 10px;
              margin: 8px 0 10px 0;
              font-size: 8.5pt;
            }
            table { width: 100%; border-collapse: collapse; }
            thead { display: table-header-group; }
            tr { page-break-inside: avoid; break-inside: avoid; }
            th, td {
              border: 1px solid #cbd5e1;
              padding: ${pdfIncludeImages ? '3px 6px' : '2.5px 6px'};
              vertical-align: middle;
            }
            th {
              background: #f1f5f9;
              font-size: 7.8pt;
              font-weight: 800;
              text-transform: uppercase;
              color: #1e293b;
            }
            .num-col { width: 28px; text-align: center; font-size: 7.5pt; color: #64748b; }
            .img-cell { width: 44px; text-align: center; padding: 2px !important; }
            .img-cell img {
              width: 36px;
              height: 36px;
              object-fit: cover;
              border-radius: 4px;
              border: 1px solid #cbd5e1;
              display: block;
              margin: 0 auto;
            }
            .no-img {
              width: 36px;
              height: 36px;
              line-height: 36px;
              border-radius: 4px;
              background: #f8fafc;
              border: 1px dashed #cbd5e1;
              color: #94a3b8;
              font-size: 8pt;
              margin: 0 auto;
            }
            .cat-col { width: 82px; font-weight: 800; font-size: 8pt; color: #1d4ed8; }
            .name-col { text-align: left; }
            .prod-ref { font-weight: 800; font-size: 8.8pt; color: #0f172a; }
            .prod-des { font-size: 7.4pt; color: #475569; margin-top: 1px; }
            .price-col { width: 92px; text-align: right; font-weight: 700; font-size: 8.2pt; white-space: nowrap; }
            .stock-col { width: 56px; text-align: center; font-weight: 800; font-size: 8.8pt; }
            .phys-col { width: 56px; text-align: center; font-weight: 900; font-size: 8.8pt; color: #047857; }
            tfoot td {
              background: #f1f5f9;
              font-weight: 900;
              border-top: 2px solid #0f172a;
              font-size: 8.8pt;
            }
          </style>
        </head>
        <body>
          ${printHeaderHtml(companySettings, { title: `ÉTAT DU STOCK — ${escapeHtml(storeLabel.toUpperCase())}` })}
          <div class="meta-bar">
            <span>
              <strong>Magasin :</strong> ${escapeHtml(storeLabel)}
              &nbsp;|&nbsp; <strong>Articles :</strong> ${exportItems.length}
              ${pdfExcludeZero ? ' (hors stock à zéro)' : ' (catalogue complet)'}
              ${selectedCategory !== 'Toutes' ? ` &nbsp;|&nbsp; <strong>Catégorie :</strong> ${escapeHtml(selectedCategory)}` : ''}
            </span>
            <span>Édité le ${new Date().toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</span>
          </div>
          <table>
            <thead>
              <tr>
                <th class="num-col">#</th>
                ${pdfIncludeImages ? '<th style="width:44px;text-align:center;">Photo</th>' : ''}
                <th style="text-align:left;">Catégorie</th>
                <th style="text-align:left;">Article / Désignation</th>
                <th style="text-align:right;">Prix</th>
                <th style="text-align:center;">Théo.</th>
                <th style="text-align:center;">Phys.</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
            <tfoot>
              <tr>
                <td colspan="${pdfIncludeImages ? 5 : 4}" style="text-align:right;">TOTAUX QUANTITÉS (${exportItems.length} ARTICLES) :</td>
                <td style="text-align:center;">${totalTheo}</td>
                <td style="text-align:center;color:#047857;">${totalPhys}</td>
              </tr>
            </tfoot>
          </table>
          <script>
            (function() {
              var imgs = Array.prototype.slice.call(document.images || []);
              var triggered = false;
              function go() {
                if (triggered) return;
                triggered = true;
                setTimeout(function() { window.focus(); window.print(); }, 150);
              }
              if (imgs.length === 0) {
                window.onload = go;
                setTimeout(go, 300);
                return;
              }
              var remaining = imgs.length;
              function done() {
                remaining -= 1;
                if (remaining <= 0) go();
              }
              imgs.forEach(function(img) {
                if (img.complete) done();
                else {
                  img.addEventListener('load', done, { once: true });
                  img.addEventListener('error', done, { once: true });
                }
              });
              // Délai maximum de sécurité si une image réseau tarde à répondre
              setTimeout(go, 3500);
            })();
          </script>
        </body>
      </html>
    `);
    printWindow.document.close();
    setGeneratingPdf(false);
    setPdfModalOpen(false);
  };

  const columns = [
    {
      key: 'designation',
      title: t('s.article'),
      render: (_, p) => (
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-9 h-9 rounded-md overflow-hidden shrink-0 bg-black/5 dark:bg-white/5 flex items-center justify-center ${(p.image || p.image_path) ? 'cursor-zoom-in' : ''}`}
            onClick={(e) => { e.stopPropagation(); (p.image || p.image_path) && setZoomedImage({ url: p.image || p.image_path, name: p.designation || p.name }); }}
          >
            {(p.image || p.image_path)
              ? <img src={p.image || p.image_path} alt="" loading="lazy" className="w-full h-full object-cover" />
              : <InboxOutlined className="text-text-muted opacity-40" style={{ fontSize: 14 }} />}
          </span>
          <span className="min-w-0">
            <span className="block text-[0.8rem] font-medium text-text-heading truncate" title={p.designation || p.name}>
              {p.designation || p.name}
            </span>
            <span className="block text-[0.66rem] text-text-muted truncate">{p.reference || p.name}</span>
          </span>
        </div>
      ),
    },
    { key: 'category', title: t('s.categorie'), render: (v) => <span className="text-[0.72rem] font-bold text-primary">{v || '—'}</span> },
    {
      key: 'storeName', title: t('s.magasin'),
      render: (v, p) => {
        if (p.isGrouped) {
          const withStock = (p.storeBreakdown || []).filter(sb => sb.stock > 0 || sb.physicalStock > 0);
          return (
            <Popover
              trigger={['click', 'hover']}
              placement="bottomLeft"
              title={
                <div className="text-xs font-semibold text-text-heading border-b border-black/10 dark:border-white/10 pb-1">
                  Détail des stocks par magasin
                </div>
              }
              content={
                <div className="min-w-[220px] space-y-1.5 pt-1">
                  {(p.storeBreakdown || []).map(sb => {
                    const hasSome = sb.stock > 0 || sb.physicalStock > 0;
                    return (
                      <div key={sb.storeId} className={`flex justify-between items-center px-1.5 py-1 rounded text-xs ${hasSome ? 'bg-primary/5 font-medium' : 'text-text-muted'}`}>
                        <span className={hasSome ? 'text-text-heading' : 'text-text-muted'}>{sb.storeName}</span>
                        <span className="font-mono text-[0.72rem] ml-3">
                          <span className={sb.stock > 0 ? 'font-bold text-primary' : 'text-text-muted'}>
                            {sb.stock} théo
                          </span>
                          <span className="text-text-muted mx-1">/</span>
                          <span className={sb.physicalStock > 0 ? 'font-bold text-emerald-600' : 'text-text-muted'}>
                            {sb.physicalStock} phys
                          </span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              }
            >
              <span className="cursor-pointer text-[0.72rem] text-primary hover:text-primary-hover flex items-center gap-1.5 whitespace-nowrap bg-primary/10 hover:bg-primary/15 transition-colors px-2 py-0.5 rounded-full inline-flex font-medium">
                <ShopOutlined style={{ fontSize: 10 }} />
                <span>Tous les magasins ({stores.length})</span>
                {withStock.length > 0 ? (
                  <span className="text-[0.62rem] bg-emerald-600 text-white rounded-full px-1.5 py-0 font-bold">
                    {withStock.length} dispo
                  </span>
                ) : (
                  <span className="text-[0.62rem] bg-black/10 dark:bg-white/10 text-text-muted rounded-full px-1.5 py-0">
                    vide
                  </span>
                )}
              </span>
            </Popover>
          );
        }

        return (
          <span className="text-[0.72rem] text-text-secondary flex items-center gap-1 whitespace-nowrap">
            <ShopOutlined style={{ fontSize: 10 }} className="text-primary" />{v}
          </span>
        );
      },
    },
    { key: 'price', title: t('s.prix'), align: 'right', render: (v) => <span className="text-[0.78rem] font-semibold text-primary tabular-nums whitespace-nowrap">{formatPrice(v)}</span> },
    {
      key: 'stock',
      title: effectiveStore === 'Tous' ? `${t('s.theorique')} (Total)` : t('s.theorique'),
      align: 'right',
      render: (v, p) => (
        <span className={`tabular-nums ${v <= 5 && !p.isGrouped ? 'text-red-500 font-semibold' : ''} ${p.isGrouped && v > 0 ? 'text-primary font-bold' : ''}`}>
          {v}
        </span>
      ),
    },
    {
      key: 'physicalStock',
      title: effectiveStore === 'Tous' ? `${t('s.physique')} (Total)` : t('s.physique'),
      align: 'right',
      render: (v, p) => (
        <span className={`tabular-nums ${v <= 5 && !p.isGrouped ? 'text-red-500 font-semibold' : ''} ${p.isGrouped && v > 0 ? 'text-emerald-600 font-bold' : ''}`}>
          {v}
        </span>
      ),
    },
  ];

  return (
    <div className="animate-fade-in space-y-4">
      {/* Commandes — carte distincte de celle des données */}
      <Toolbar
        right={
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              type="primary"
              icon={<FilePdfOutlined />}
              onClick={openPdfExportModal}
              className="font-bold text-xs"
            >
              Télécharger PDF
            </Button>
            {canManagePrices && (
              <>
                <Button
                  icon={<TagsOutlined />}
                  onClick={() => setCategoryModalOpen(true)}
                  className="font-bold text-xs"
                >
                  Catégories
                </Button>
                <Button
                  icon={<DollarCircleOutlined className="text-amber-500" />}
                  onClick={() => setBulkPriceModalOpen(true)}
                  className="font-bold border-amber-500/40 hover:border-amber-500 hover:text-amber-500 text-xs"
                >
                  Changer les prix en masse
                </Button>
              </>
            )}
            <Segmented
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: 'list', icon: <UnorderedListOutlined /> },
                { value: 'grid', icon: <AppstoreOutlined /> },
              ]}
            />
          </div>
        }
      >
        <SearchInput value={searchTerm} onChange={setSearchTerm} placeholder={t('s.rechercher_un_article')} width={210} />
        <Select value={selectedCategory} onChange={setSelectedCategory} options={categoryOptions} width={160} />
        <Select
          value={effectiveStore}
          onChange={setSelectedStore}
          options={storeOptions}
          width={175}
        />
        <Select value={sortBy} onChange={setSortBy} options={sortOptions(t)} width={190} />
        <Checkbox
          checked={hideEmptyStock}
          onChange={e => setHideEmptyStock(e.target.checked)}
          className="text-[0.72rem] text-text-heading ml-2"
        >
          Masquer stock zéro
        </Checkbox>
        <span className="text-[0.72rem] text-text-muted tabular-nums pl-1">
          {products.length} {effectiveStore === 'Tous' ? 'articles uniques (regroupés)' : 'articles'}
        </span>
      </Toolbar>

      {/* Données */}
      {viewMode === 'grid' ? (
        <GridView products={products} onZoom={setZoomedImage} />
      ) : (
        <Panel noPadding>
          <Table
            columns={columns}
            data={products}
            rowKey="id"
            emptyIcon={InboxOutlined}
            emptyTitle={t('s.aucun_article')}
            emptyDescription={t('s.aucun_article_ne_correspond_a_ces_filtres')}
          />
        </Panel>
      )}

      <ImageZoom image={zoomedImage} onClose={() => setZoomedImage(null)} />

      {/* Modale d'export PDF par magasin (sans stock zéro + avec images compactes) */}
      {pdfModalOpen && (
        <Modal
          open={pdfModalOpen}
          onClose={() => setPdfModalOpen(false)}
          title={
            <div className="flex items-center gap-2">
              <FilePdfOutlined className="text-primary" />
              <span className="font-bold text-text-heading">Télécharger le Stock / Catalogue en PDF</span>
            </div>
          }
          footer={
            <div className="flex items-center justify-end gap-2 w-full">
              <Button disabled={generatingPdf} onClick={() => setPdfModalOpen(false)}>Annuler</Button>
              <Button type="primary" loading={generatingPdf} icon={<PrinterOutlined />} onClick={handleDownloadPdf}>
                Générer / Enregistrer en PDF (Optimisé léger)
              </Button>
            </div>
          }
        >
          <div className="space-y-4 pt-2">
            <div>
              <label className="text-xs font-bold text-text-muted uppercase tracking-wider block mb-1.5">
                Magasin à exporter
              </label>
              <AntSelect
                className="w-full"
                size="large"
                value={pdfStoreId}
                onChange={setPdfStoreId}
                options={[
                  ...(stores || []).map(s => ({ value: s.id, label: `Magasin : ${s.name}` })),
                  { value: 'Tous', label: 'Tous les magasins (regroupés)' },
                ]}
              />
            </div>

            <div className="space-y-2.5 bg-black/[0.03] dark:bg-white/5 p-3.5 rounded-xl border border-black/10 dark:border-white/10">
              <Checkbox
                checked={pdfExcludeZero}
                onChange={e => setPdfExcludeZero(e.target.checked)}
                className="font-semibold text-text-heading"
              >
                Exclure les articles dont le stock est à « zéro » (0)
              </Checkbox>
              <div className="border-t border-black/5 dark:border-white/5 pt-2">
                <Checkbox
                  checked={pdfIncludeImages}
                  onChange={e => setPdfIncludeImages(e.target.checked)}
                  className="font-semibold text-text-heading"
                >
                  Inclure l'image de chaque article (vignettes compactes et lisibles de 36×36 px)
                </Checkbox>
              </div>
            </div>

            <p className="text-[0.72rem] text-text-muted">
              Les articles sont automatiquement classés selon l'ordre des catégories (<strong>1, 15/15, 20/20, 20/30, 20/40, 25/40, 30/30, 30/60, 40/40, 60/60, 60/120, 120/120, 2</strong>) puis par ordre alphabétique. Dans la fenêtre d'impression qui s'ouvre, choisissez <strong>« Enregistrer au format PDF »</strong>.
            </p>
          </div>
        </Modal>
      )}

      {/* Modal Changement Groupé des Prix */}
      <BulkPriceUpdateModal
        open={bulkPriceModalOpen}
        onClose={() => setBulkPriceModalOpen(false)}
        initialCategory={selectedCategory !== 'Toutes' ? selectedCategory : 'Tous'}
      />

      {/* Modal Gestion des Catégories */}
      <CategoryManagerModal
        open={categoryModalOpen}
        onClose={() => setCategoryModalOpen(false)}
      />
    </div>
  );
};

/** Vue vignettes : paginée à 20 articles pour un affichage instantané et fluide. */
const GridView = ({ products, onZoom }) => {
  const t = useT();
  const { page, setPage, pageCount, total, pageSize, pageItems } = usePagination(products, 20);

  if (products.length === 0) {
    return (
      <Panel>
        <p className="py-10 text-center text-[0.8rem] text-text-muted">{t('s.aucun_article_ne_correspond_a_ces_filtres')}</p>
      </Panel>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
        {pageItems.map(p => <ProductGridCard key={p.id} product={p} onZoom={onZoom} />)}
      </div>
      <Pagination page={page} pageCount={pageCount} total={total} pageSize={pageSize} onChange={setPage} label={t('s.articles')} />
    </div>
  );
};

export default ProductList;
