import { useT } from '../../i18n/I18nContext';
import { Table } from '../ui';
import React, { useState, useMemo } from 'react';
import { formatPrice } from '../../context/StoreContext';
import { useSales } from '../../hooks';
import { getEffectiveDeliveryStatus } from '../../utils/businessRules';
import ReceiptView from '../cashier/ReceiptView';
import SearchComponent from '../common/SearchComponent';
import DateField from '../common/DateField';
import SalesHistoryExportModal from '../common/SalesHistoryExportModal';
import { DownloadOutlined, EyeOutlined, FileDoneOutlined } from '@ant-design/icons';
import { Button, Tag } from 'antd';

const parseStart = (ymd) => {
  if (!ymd) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d, 0, 0, 0, 0) : null;
};

const parseEnd = (ymd) => {
  if (!ymd) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d, 23, 59, 59, 999) : null;
};

const TransactionsTable = () => {
  const t = useT();
  const { sales, allSales = [] } = useSales();
  const [search, setSearch] = useState('');
  const [filterMethod, setFilterMethod] = useState('Tous');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [showExportModal, setShowExportModal] = useState(false);
  const [selectedTransactionId, setSelectedTransactionId] = useState(null);

  const sourceSales = allSales.length > 0 ? allSales : sales;

  const selectedTransaction = useMemo(
    () => sourceSales.find((s) => String(s.id) === String(selectedTransactionId)) || null,
    [sourceSales, selectedTransactionId]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const from = parseStart(startDate);
    const to = parseEnd(endDate);
    return sourceSales
      .filter(s => {
        const dt = new Date(s.date);
        if (from && dt < from) return false;
        if (to && dt > to) return false;
        const matchSearch = !q ||
          (s.cashier || '').toLowerCase().includes(q) ||
          (s.customerName || '').toLowerCase().includes(q) ||
          (s.invoiceNumber || '').toLowerCase().includes(q) ||
          (s.items || []).some(i => (i.name || '').toLowerCase().includes(q)) ||
          String(s.id).includes(q);
        const matchMethod = filterMethod === 'Tous' || s.paymentMethod === filterMethod;
        return matchSearch && matchMethod;
      })
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [sourceSales, search, filterMethod, startDate, endDate]);

  const totalFiltered = filtered.reduce((s, sale) => s + (sale.status === 'cancelled' ? 0 : (sale.total || 0)), 0);

  const columns = [
    {
      key: 'invoiceNumber',
      title: t('s.n_facture'),
      render: (val, row) => <span className="font-bold text-primary">{val || `#${row.id}`}</span>,
      width: '120px',
    },
    { key: 'date', title: t('s.date'), render: (val) => new Date(val).toLocaleDateString('fr-FR') },
    { key: 'time', title: 'Heure', render: (_, row) => new Date(row.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) },
    { key: 'cashier', title: t('s.caissier'), render: (val) => <span className="font-medium">{val}</span> },
    {
      key: 'items',
      title: t('s.articles'),
      render: (val) => (
        <span className="text-[0.8rem] opacity-80" title={(val || []).map(i => `${i.name} x${i.quantity}`).join(', ')}>
          {(val || []).length} article(s)
        </span>
      ),
    },
    {
      key: 'paymentMethod',
      title: t('s.paiement'),
      render: (val) => (
        <span className={`badge ${val === 'Espèces' ? 'badge-success' : 'badge-info'}`}>{val || 'N/A'}</span>
      ),
    },
    {
      key: 'deliveryStatus',
      title: t('s.livraison'),
      render: (_, row) => {
        const eff = getEffectiveDeliveryStatus(row);
        if (eff === 'delivered') return <Tag color="success">{t('s.livre')}</Tag>;
        if (eff === 'partially_delivered') return <Tag color="warning">{t('s.partiel')}</Tag>;
        return <Tag color="default">{t('s.non_livre')}</Tag>;
      },
    },
    {
      key: 'total',
      title: t('s.montant'),
      align: 'right',
      render: (val) => (
        <span className="font-black text-primary">{formatPrice(val)}</span>
      ),
    },
    {
      key: 'actions',
      title: t('s.actions'),
      align: 'right',
      render: (_, row) => (
        <Button
          size="small"
          icon={<EyeOutlined style={{ fontSize: 14 }} />}
          onClick={(e) => {
            e.stopPropagation();
            setSelectedTransactionId(row.id);
          }}
          className="bg-primary/10 text-primary border-none hover:bg-primary hover:text-white font-semibold"
          title={t('s.voir_la_facture')}
        >
          Voir / PDF
        </Button>
      ),
    },
  ];

  return (
    <div className="animate-fade-in space-y-6">
      <div className="bg-white/5 p-6 rounded-2xl border border-white/5 space-y-3">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <SearchComponent
            placeholder={t('s.rechercher_une_transaction')}
            value={search}
            onChange={e => setSearch(e.target.value)}
            width="100%"
            className="max-w-md"
          />
          <div className="flex items-center gap-2.5 flex-wrap">
            <Button
              type="primary"
              icon={<DownloadOutlined />}
              onClick={() => setShowExportModal(true)}
            >
              Exporter Ventes (Excel / PDF)
            </Button>
            <div className="flex p-1 bg-black/20 rounded-xl border border-white/5">
              {['Tous', 'Espèces', 'Carte'].map(m => (
                <button
                  key={m}
                  className={`
                    px-5 py-2 rounded-lg text-[0.8rem] font-bold transition-all duration-200
                    ${filterMethod === m
                      ? 'bg-primary text-white shadow-lg shadow-primary/20'
                      : 'text-text-secondary hover:text-text-primary hover:bg-white/5'}
                  `}
                  onClick={() => setFilterMethod(m)}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <span className="text-xs text-text-muted">Plage de dates — Du</span>
          <DateField value={startDate} onChange={setStartDate} placeholder="Date début" />
          <span className="text-xs text-text-muted">au</span>
          <DateField value={endDate} onChange={setEndDate} placeholder="Date fin" />
          {(startDate || endDate) && (
            <Button size="small" onClick={() => { setStartDate(''); setEndDate(''); }}>
              Toutes dates
            </Button>
          )}
        </div>
      </div>

      <SalesHistoryExportModal
        open={showExportModal}
        onClose={() => setShowExportModal(false)}
        defaultStartDate={startDate || null}
        defaultEndDate={endDate || null}
      />

      <div className="flex gap-4">
        <div className="flex-1 p-4 bg-primary/5 border border-primary/20 rounded-xl">
          <div className="text-[0.7rem] font-bold text-text-secondary uppercase tracking-widest mb-1">{t('s.total_transactions')}</div>
          <div className="text-lg font-bold text-primary tracking-tighter">{filtered.length}</div>
        </div>
        <div className="flex-1 p-4 bg-blue-500/5 border border-blue-500/20 rounded-xl">
          <div className="text-[0.7rem] font-bold text-text-secondary uppercase tracking-widest mb-1">{t('s.montant_total')}</div>
          <div className="text-lg font-bold text-blue-500 tracking-tighter">{formatPrice(totalFiltered)}</div>
        </div>
      </div>

      <div className="bg-bg-secondary rounded-2xl border border-white/5 overflow-hidden shadow-2xl cursor-pointer">
        <Table
          columns={columns}
          data={filtered}
          onRowClick={(row) => setSelectedTransactionId(row.id)}
          emptyIcon={FileDoneOutlined}
          emptyTitle={t('s.aucune_transaction')}
          emptyDescription={t('s.aucune_transaction_ne_correspond_a_vos_crite')}
        />
      </div>

      {selectedTransaction && (
        <ReceiptView
          sale={selectedTransaction}
          onClose={() => setSelectedTransactionId(null)}
          showDeliveryBreakdown={true}
        />
      )}
    </div>
  );
};

export default TransactionsTable;
