import React, { useMemo, useState } from 'react';
import {
  Modal,
  Button,
  DatePicker,
  Select,
  Checkbox,
  ConfigProvider,
  Collapse,
  Input,
  InputNumber,
  Tag,
  message,
} from 'antd';
import frFR from 'antd/locale/fr_FR';
import dayjs from 'dayjs';
import 'dayjs/locale/fr';
import {
  CheckCircleOutlined,
  DownloadOutlined,
  FileExcelOutlined,
  FileTextOutlined,
  ReloadOutlined,
  SaveOutlined,
  SettingOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { formatPrice, useStore } from '../../context/StoreContext';
import { useSales, useStores, useCustomers, useSettings } from '../../hooks';
import {
  ACCOUNT_LABELS,
  DEFAULT_SAGE_CONFIG,
  buildSageEntries,
  downloadSageCsv,
  downloadSageExcel,
  downloadSageTxt,
  loadSageConfig,
  saveSageConfig,
} from '../../utils/sageSyscohadaExport';

dayjs.locale('fr');
const { RangePicker } = DatePicker;

const SageExportModal = ({ open, onClose }) => {
  const { allSales = [] } = useSales();
  const { stores = [], stockEntries = [] } = useStores();
  const { customers = [], customerTransactions = [] } = useCustomers();
  const { expenses = [], versements = [] } = useStore();
  const { companySettings } = useSettings();

  const [dateRange, setDateRange] = useState([dayjs().startOf('month'), dayjs().endOf('month')]);
  const [storeId, setStoreId] = useState('all');
  const [include, setInclude] = useState({
    sales: true,
    payments: true,
    purchases: true,
    expenses: true,
  });
  const [config, setConfig] = useState(() => loadSageConfig());
  const [exportingXlsx, setExportingXlsx] = useState(false);

  const exportData = useMemo(() => {
    return buildSageEntries({
      sales: allSales,
      stockEntries,
      expenses,
      versements,
      customerTransactions,
      customers,
      stores,
      startDate: dateRange?.[0] ? dateRange[0].toDate() : null,
      endDate: dateRange?.[1] ? dateRange[1].toDate() : null,
      storeId,
      include,
      config,
    });
  }, [allSales, stockEntries, expenses, versements, customerTransactions, customers, stores, dateRange, storeId, include, config]);

  const periodSlug = dateRange?.[0] && dateRange?.[1]
    ? `${dateRange[0].format('YYYY-MM-DD')}_au_${dateRange[1].format('YYYY-MM-DD')}`
    : 'toutes_dates';

  const periodLabel = dateRange?.[0] && dateRange?.[1]
    ? `${dateRange[0].format('DD/MM/YYYY')} au ${dateRange[1].format('DD/MM/YYYY')}`
    : 'Toutes les dates';

  const handleSaveConfig = () => {
    saveSageConfig(config);
    message.success('Plan de comptes SYSCOHADA sauvegardé sur votre poste.');
  };

  const handleResetConfig = () => {
    const fresh = JSON.parse(JSON.stringify(DEFAULT_SAGE_CONFIG));
    setConfig(fresh);
    saveSageConfig(fresh);
    message.info('Plan de comptes SYSCOHADA réinitialisé par défaut.');
  };

  const handleDownloadTxt = () => {
    if (exportData.lines.length === 0) {
      message.warning('Aucune écriture comptable sur cette période.');
      return;
    }
    downloadSageTxt(exportData.lines, periodSlug);
    message.success(`${exportData.lines.length} ligne(s) exportées au format Sage (.txt).`);
  };

  const handleDownloadCsv = () => {
    if (exportData.lines.length === 0) {
      message.warning('Aucune écriture comptable sur cette période.');
      return;
    }
    downloadSageCsv(exportData.lines, periodSlug);
    message.success(`${exportData.lines.length} ligne(s) exportées au format CSV (.csv).`);
  };

  const handleDownloadExcel = async () => {
    if (exportData.lines.length === 0) {
      message.warning('Aucune écriture comptable sur cette période.');
      return;
    }
    setExportingXlsx(true);
    try {
      await downloadSageExcel(exportData, {
        companyName: companySettings?.name || 'STOCK EXPERT',
        periodLabel,
        filenameSlug: periodSlug,
      });
      message.success('Classeur Excel SYSCOHADA (Écritures + Balance + Journaux) téléchargé.');
    } catch (err) {
      message.error(`Erreur export Excel : ${err.message}`);
    } finally {
      setExportingXlsx(false);
    }
  };

  return (
    <ConfigProvider locale={frFR}>
      <Modal
        open={open}
        onCancel={onClose}
        width={760}
        title={
          <div className="flex items-center gap-2.5">
            <FileTextOutlined className="text-primary text-lg" />
            <div>
              <div className="font-black text-base leading-tight">Export Comptable Sage (SYSCOHADA)</div>
              <div className="text-[0.7rem] text-text-muted font-normal">
                Journaux équilibrés Débit / Crédit prêts à importer dans Sage 100 / Saari
              </div>
            </div>
          </div>
        }
        footer={[
          <Button key="close" onClick={onClose}>Fermer</Button>,
          <Button key="txt" icon={<DownloadOutlined />} onClick={handleDownloadTxt} disabled={exportData.lines.length === 0}>
            Sage (.txt)
          </Button>,
          <Button key="csv" icon={<FileTextOutlined />} onClick={handleDownloadCsv} disabled={exportData.lines.length === 0}>
            CSV (.csv)
          </Button>,
          <Button
            key="xlsx"
            type="primary"
            icon={<FileExcelOutlined />}
            loading={exportingXlsx}
            onClick={handleDownloadExcel}
            disabled={exportData.lines.length === 0}
          >
            Excel complet (.xlsx)
          </Button>,
        ]}
      >
        <div className="space-y-4 py-2">
          {/* Filtres période & magasin */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold block mb-1">Période comptable</label>
              <RangePicker
                className="w-full"
                value={dateRange}
                onChange={setDateRange}
                allowClear
                format="DD/MM/YYYY"
                placeholder={['Début', 'Fin']}
                presets={[
                  { label: 'Ce mois', value: [dayjs().startOf('month'), dayjs().endOf('month')] },
                  { label: 'Le mois dernier', value: [dayjs().subtract(1, 'month').startOf('month'), dayjs().subtract(1, 'month').endOf('month')] },
                  { label: 'Cette semaine', value: [dayjs().startOf('week'), dayjs().endOf('week')] },
                  { label: "Aujourd'hui", value: [dayjs().startOf('day'), dayjs().endOf('day')] },
                  { label: 'Cette année', value: [dayjs().startOf('year'), dayjs().endOf('year')] },
                ]}
              />
            </div>
            <div>
              <label className="text-xs font-bold block mb-1">Magasin / Agence</label>
              <Select
                className="w-full"
                value={storeId}
                onChange={setStoreId}
                options={[
                  { value: 'all', label: 'Tous les magasins (consolidé)' },
                  ...stores.map((s) => ({ value: String(s.id), label: s.name })),
                ]}
              />
            </div>
          </div>

          {/* Flux à inclure */}
          <div className="p-3 rounded-xl bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10">
            <div className="text-xs font-bold mb-2">Flux à inclure dans l'export :</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Checkbox checked={include.sales} onChange={(e) => setInclude((p) => ({ ...p, sales: e.target.checked }))}>
                <span className="text-xs font-semibold">Ventes & Avoirs (Journal {config.journals.sales})</span>
              </Checkbox>
              <Checkbox checked={include.payments} onChange={(e) => setInclude((p) => ({ ...p, payments: e.target.checked }))}>
                <span className="text-xs font-semibold">Encaissements & Dépôts ({config.journals.cash} / {config.journals.bank})</span>
              </Checkbox>
              <Checkbox checked={include.purchases} onChange={(e) => setInclude((p) => ({ ...p, purchases: e.target.checked }))}>
                <span className="text-xs font-semibold">Entrées fournisseurs (Journal {config.journals.purchases})</span>
              </Checkbox>
              <Checkbox checked={include.expenses} onChange={(e) => setInclude((p) => ({ ...p, expenses: e.target.checked }))}>
                <span className="text-xs font-semibold">Dépenses & Versements ({config.journals.cash} / {config.journals.bank})</span>
              </Checkbox>
            </div>
          </div>

          {/* Résumé en direct & contrôle d'équilibre Débit = Crédit */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02]">
              <div className="text-[0.65rem] uppercase font-bold text-text-muted">Lignes d'écritures</div>
              <div className="text-xl font-black text-primary mt-0.5">{exportData.lines.length}</div>
            </div>
            <div className="p-3 rounded-xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02]">
              <div className="text-[0.65rem] uppercase font-bold text-text-muted">Total Débit</div>
              <div className="text-base font-black text-text-heading mt-1">{formatPrice(exportData.totalDebit)}</div>
            </div>
            <div className="p-3 rounded-xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02]">
              <div className="text-[0.65rem] uppercase font-bold text-text-muted">Total Crédit</div>
              <div className="text-base font-black text-text-heading mt-1">{formatPrice(exportData.totalCredit)}</div>
            </div>
            <div className="p-3 rounded-xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02] flex flex-col justify-center">
              <div className="text-[0.65rem] uppercase font-bold text-text-muted">Contrôle</div>
              <div className="mt-1">
                {exportData.lines.length === 0 ? (
                  <Tag>Aucune ligne</Tag>
                ) : exportData.isBalanced ? (
                  <Tag color="success" icon={<CheckCircleOutlined />} className="font-bold">Équilibré</Tag>
                ) : (
                  <Tag color="error" icon={<WarningOutlined />} className="font-bold">Écart</Tag>
                )}
              </div>
            </div>
          </div>

          {/* Ventilation rapide par journal */}
          {exportData.byJournal.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {exportData.byJournal.map((j) => (
                <Tag key={j.journal} color="blue" className="text-xs font-bold px-2.5 py-1 m-0">
                  Journal {j.journal} : {j.count} lig. · {formatPrice(j.debit)}
                </Tag>
              ))}
            </div>
          )}

          {/* Personnalisation du plan de comptes SYSCOHADA & TVA */}
          <Collapse
            size="small"
            items={[
              {
                key: 'mapping',
                label: (
                  <span className="text-xs font-bold flex items-center gap-1.5">
                    <SettingOutlined /> Personnaliser les comptes SYSCOHADA, codes journaux & TVA
                  </span>
                ),
                children: (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      {[
                        { key: 'sales', label: 'Journal Ventes' },
                        { key: 'purchases', label: 'Journal Achats' },
                        { key: 'cash', label: 'Journal Caisse' },
                        { key: 'bank', label: 'Journal Banque' },
                        { key: 'misc', label: 'Journal OD' },
                      ].map(({ key, label }) => (
                        <div key={key}>
                          <span className="text-[0.68rem] text-text-muted block">{label}</span>
                          <Input
                            size="small"
                            value={config.journals[key]}
                            onChange={(e) =>
                              setConfig((prev) => ({
                                ...prev,
                                journals: { ...prev.journals, [key]: e.target.value.toUpperCase().slice(0, 6) },
                              }))
                            }
                          />
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {Object.entries(ACCOUNT_LABELS).map(([key, label]) => (
                        <div key={key} className="flex items-center gap-2">
                          <span className="text-[0.72rem] text-text-secondary flex-1 truncate" title={label}>{label}</span>
                          <Input
                            size="small"
                            className="w-28 font-mono font-bold"
                            value={config.accounts[key]}
                            onChange={(e) =>
                              setConfig((prev) => ({
                                ...prev,
                                accounts: { ...prev.accounts, [key]: e.target.value.trim() },
                              }))
                            }
                          />
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/10 dark:border-white/10">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold">Extraire TVA sur ventes (%) :</span>
                        <InputNumber
                          size="small"
                          min={0}
                          max={50}
                          step={0.25}
                          value={config.vatRate}
                          onChange={(v) => setConfig((prev) => ({ ...prev, vatRate: Number(v) || 0 }))}
                        />
                        <span className="text-[0.68rem] text-text-muted">(0 % = TTC direct, 19,25 % = Cameroun)</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button size="small" icon={<ReloadOutlined />} onClick={handleResetConfig}>
                          Défaut
                        </Button>
                        <Button size="small" type="primary" icon={<SaveOutlined />} onClick={handleSaveConfig}>
                          Enregistrer comptes
                        </Button>
                      </div>
                    </div>
                  </div>
                ),
              },
            ]}
          />
        </div>
      </Modal>
    </ConfigProvider>
  );
};

export default SageExportModal;
