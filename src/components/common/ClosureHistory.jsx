import { useT } from '../../i18n/I18nContext';
import { Table } from '../ui';
import DateField from './DateField';
import React, { useMemo, useState } from 'react';
import { Button } from 'antd';
import Modal from './Modal';
import CashReportA4, { printCashReportElement, getReportDeferredTrace } from './CashReportA4';
import { formatPrice } from '../../context/StoreContext';
import { useSales, useSettings } from '../../hooks';
import { useAuth } from '../../context/AuthContext';
import { CalendarOutlined, CheckCircleOutlined, ClockCircleOutlined, EyeOutlined, FileTextOutlined, HistoryOutlined, MinusCircleOutlined, PrinterOutlined, RiseOutlined, SearchOutlined, UpCircleOutlined, UserOutlined, WalletOutlined } from '@ant-design/icons';
import { useStore } from '../../context/StoreContext';

const getDeferredTrace = getReportDeferredTrace;

const ClosureHistory = () => {
  const t = useT();
  const { cashReports = [] } = useSales();
  const { companySettings } = useSettings();
  const { activeStoreId, stores } = useStore();
  const { currentUser } = useAuth();
  const [searchTerm, setSearchTerm] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Filtrage selon le rôle, la recherche, le magasin actif et la plage de dates
  const filteredReports = useMemo(() => {
    let result = [...cashReports];
    
    const role = currentUser?.role;
    const isGlobalRole = ['ceo', 'admin', 'manager', 'accountant'].includes(role);

    if (!isGlobalRole) {
      // Pour le caissier, uniquement ses propres bilans et pour le magasin actif
      result = result.filter(r => r.cashier === currentUser?.name && String(r.storeId) === String(activeStoreId));
    }

    if (startDate) {
      const [sy, sm, sd] = startDate.split('-').map(Number);
      const start = sy ? new Date(sy, sm - 1, sd, 0, 0, 0, 0) : new Date(startDate);
      result = result.filter(r => new Date(r.date) >= start);
    }
    
    if (endDate) {
      const [ey, em, ed] = endDate.split('-').map(Number);
      const end = ey ? new Date(ey, em - 1, ed, 23, 59, 59, 999) : new Date(endDate);
      result = result.filter(r => new Date(r.date) <= end);
    }

    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      result = result.filter(r => 
        r.cashier?.toLowerCase().includes(term) || 
        r.invoiceRange?.toLowerCase().includes(term) ||
        r.notes?.toLowerCase().includes(term)
      );
    }

    return result.sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [cashReports, currentUser, activeStoreId, startDate, endDate, searchTerm]);

  const columns = [
    { 
      key: 'date', 
      title: t('s.date_heure'), 
      render: (val, row) => {
        const deferredTrace = getDeferredTrace(row);
        return (
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-bold text-text-heading">{new Date(val).toLocaleDateString('fr-FR')}</span>
              {deferredTrace && (
                <span
                  title={deferredTrace}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[0.6rem] font-black uppercase bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30"
                >
                  <ClockCircleOutlined style={{ fontSize: 10 }} /> Différé
                </span>
              )}
            </div>
            {deferredTrace ? (
              <span className="text-[0.65rem] text-amber-700 dark:text-amber-400/90 font-semibold max-w-[230px] leading-snug" title={deferredTrace}>
                {deferredTrace}
              </span>
            ) : (
              <span className="text-[0.65rem] text-text-muted font-medium">{new Date(val).toLocaleTimeString('fr-FR')}</span>
            )}
          </div>
        );
      },
      sorter: (a, b) => new Date(a.date) - new Date(b.date)
    },
    { 
      key: 'cashier', 
      title: t('s.caissier'), 
      render: (val) => (
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-full bg-primary/10 flex items-center justify-center text-primary">
            <UserOutlined style={{ fontSize: 12 }} />
          </div>
          <span className="text-[0.8rem] font-bold text-text-secondary">{val}</span>
        </div>
      ),
      sorter: (a, b) => (a.cashier || '').localeCompare(b.cashier || '')
    },
    {
      key: 'storeName',
      title: t('s.magasin'),
      render: (_, row) => {
        const store = stores.find(s => String(s.id) === String(row.storeId));
        return <span className="text-[0.7rem] font-bold text-text-muted">{store?.name || 'Inconnu'}</span>;
      }
    },
    { 
      key: 'initialFund', 
      title: t('s.fond_initial'), 
      render: (val) => <span className="text-[0.8rem] font-medium text-text-muted">{formatPrice(val)}</span> 
    },
    { 
      key: 'cashSales', 
      title: 'Recettes Esp.', 
      render: (val) => <span className="text-[0.8rem] font-semibold text-emerald-500">+{formatPrice(val)}</span> 
    },
    {
      key: 'depositsTotal',
      title: 'Factures Dépôt',
      render: (_, row) => {
        const depTotal = (row.invoicesList || [])
          .filter(i => i.isDeposit)
          .reduce((s, i) => s + Number(i.amount || 0), 0);
        return (
          <span className={`text-[0.8rem] font-semibold ${depTotal > 0 ? 'text-emerald-600' : 'text-text-muted'}`}>
            +{formatPrice(depTotal)}
          </span>
        );
      }
    },
    { 
      key: 'totalExpenses', 
      title: t('s.depenses'), 
      render: (val) => <span className="text-[0.8rem] font-bold text-red-500">-{formatPrice(val)}</span> 
    },
    { 
      key: 'totalVersements', 
      title: t('s.versements'), 
      render: (val) => <span className="text-[0.8rem] font-bold text-red-500">-{formatPrice(val)}</span> 
    },
    { 
      key: 'finalBalance', 
      title: t('s.solde_final'), 
      render: (val) => (
        <div className="bg-primary/10 px-3 py-1 rounded-lg">
          <span className="text-[0.85rem] font-semibold text-primary">{formatPrice(val)}</span>
        </div>
      ),
      sorter: (a, b) => a.finalBalance - b.finalBalance
    },
    { 
      key: 'invoiceRange',
      title: 'Plage Factures',
      render: (val) => <span className="text-[0.65rem] font-bold text-text-muted uppercase">{val || 'N/A'}</span>
    },
    {
      key: 'actions',
      title: 'Aperçu / PDF',
      render: (val, row) => (
        <div className="flex items-center justify-end gap-1.5">
          <button
            onClick={(e) => {
              e.stopPropagation();
              setPreviewReport(row);
            }}
            className="px-2.5 py-1.5 text-xs font-bold text-primary bg-primary/10 hover:bg-primary hover:text-white transition-all rounded-lg inline-flex items-center gap-1"
            title="Aperçu format A4"
          >
            <EyeOutlined style={{ fontSize: 14 }} />
            <span className="hidden sm:inline">Aperçu A4</span>
          </button>
          <button 
            onClick={(e) => {
              e.stopPropagation();
              handlePrint(row);
            }}
            className="p-2 text-text-muted hover:text-primary hover:bg-primary/10 transition-all rounded-lg"
            title={t('s.reimprimer_ce_bilan')}
          >
            <PrinterOutlined style={{ fontSize: 16 }} />
          </button>
        </div>
      )
    }
  ];

  const [reportToPrint, setReportToPrint] = useState(null);
  const [previewReport, setPreviewReport] = useState(null);

  const getStoreNameForReport = (rep) => {
    if (!rep) return '';
    return stores.find(s => String(s.id) === String(rep.storeId))?.name || '';
  };

  const handlePrint = (report) => {
    setReportToPrint(report);
    setTimeout(() => {
      printCashReportElement(
        'closure-history-a4-print',
        `Bilan_${report?.cashier || 'Caisse'}_${new Date(report?.date || Date.now()).toLocaleDateString('fr-FR')}`
      );
    }, 80);
  };

  return (
    <>
      <div className="space-y-6 animate-fade-in pb-10 print:hidden">
        <div className="glass-panel rounded-xl p-4">
          <div className="flex items-center justify-between mb-5">
            
            <div className="flex flex-col sm:flex-row items-center gap-4">
              <div className="flex items-center gap-2">
                <DateField value={startDate} onChange={setStartDate} placeholder={t('s.du')} />
                <span className="text-text-muted text-[0.78rem]">à</span>
                <DateField value={endDate} onChange={setEndDate} placeholder={t('s.au')} />
              </div>
              <div className="relative w-full sm:w-72">
                <SearchOutlined style={{ fontSize: 18 }} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted" />
                <input 
                  type="text"
                  placeholder={t('s.rechercher_un_caissier')}
                  className="w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-2xl pl-12 pr-4 py-3 text-[0.85rem] text-text-heading focus:outline-none focus:border-primary/50 transition-all font-bold"
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                />
              </div>
            </div>
          </div>

          <Table 
            columns={columns} 
            data={filteredReports}
            onRowClick={(row) => setPreviewReport(row)}
          />

          {filteredReports.length === 0 && (
            <div className="py-20 text-center space-y-4">
              <div className="w-16 h-16 bg-black/5 dark:bg-white/5 rounded-full flex items-center justify-center mx-auto text-text-muted/30">
                <FileTextOutlined style={{ fontSize: 32 }} />
              </div>
              <p className="text-text-muted font-bold">{t('s.aucun_bilan_de_caisse_enregistre_pour_le_mom')}</p>
            </div>
          )}
        </div>
      </div>

      {/* Modale d'Aperçu Format A4 (1 page) */}
      {previewReport && (
        <Modal
          open={Boolean(previewReport)}
          onClose={() => setPreviewReport(null)}
          width={860}
          title={
            <div className="flex items-center gap-2">
              <FileTextOutlined className="text-primary" />
              <span className="text-text-heading font-bold">
                Aperçu Bilan de Caisse (Format A4) — {previewReport.cashier} ({new Date(previewReport.date).toLocaleDateString('fr-FR')})
              </span>
            </div>
          }
          footer={
            <div className="flex items-center justify-end gap-2 w-full">
              <Button onClick={() => setPreviewReport(null)}>Fermer</Button>
              <Button
                type="primary"
                icon={<PrinterOutlined />}
                onClick={() => printCashReportElement('closure-history-a4-preview', `Bilan_${previewReport.cashier}`)}
              >
                Imprimer / Enregistrer en PDF (A4)
              </Button>
            </div>
          }
        >
          <div className="bg-slate-200/70 dark:bg-black/40 p-3 sm:p-5 rounded-xl max-h-[75vh] overflow-y-auto custom-scrollbar">
            <div className="bg-white shadow-xl rounded-sm p-5 sm:p-7 mx-auto" style={{ maxWidth: '210mm' }}>
              <CashReportA4
                id="closure-history-a4-preview"
                report={previewReport}
                companySettings={companySettings}
                storeName={getStoreNameForReport(previewReport)}
                title={t('s.bilan_financier_copie')}
              />
            </div>
          </div>
        </Modal>
      )}

      {/* Conteneur caché dédié à l'impression directe 1 page A4 */}
      {reportToPrint && (
        <div className="hidden">
          <CashReportA4
            id="closure-history-a4-print"
            report={reportToPrint}
            companySettings={companySettings}
            storeName={getStoreNameForReport(reportToPrint)}
            title={t('s.bilan_financier_copie')}
          />
        </div>
      )}
    </>
  );
};

export default ClosureHistory;
