import React, { useState } from 'react';
import { Modal, Select, InputNumber, Switch, Button, Divider, message } from 'antd';
import { PrinterOutlined, ReloadOutlined, SaveOutlined, SettingOutlined } from '@ant-design/icons';
import { DRIVER_PAGE_MODES, FONT_FAMILIES } from '../../utils/printSettings';
import {
  DEFAULT_STOCK_ENTRY_PRINT_SETTINGS,
  STOCK_ENTRY_PAPER_PRESETS,
  getStockEntrySheetMm,
  loadStockEntryPrintSettings,
  printStockEntryWithSettings,
  sanitizeStockEntryPrintSettings,
  saveStockEntryPrintSettings,
} from '../../utils/stockEntryPrintSettings';

const StockEntryPrintSettingsModal = ({ open, onClose, userId, companySettings, storeName, sampleData }) => {
  const [draft, setDraft] = useState(() => loadStockEntryPrintSettings(userId));

  const update = (patch) => setDraft((prev) => sanitizeStockEntryPrintSettings({ ...prev, ...patch }));
  const sheet = getStockEntrySheetMm(draft);

  const handleSave = () => {
    saveStockEntryPrintSettings(userId, draft);
    message.success('Paramètres d\'impression des bons d\'entrée enregistrés sur votre poste.');
    onClose?.(draft);
  };

  const handleReset = () => {
    const reset = { ...DEFAULT_STOCK_ENTRY_PRINT_SETTINGS };
    setDraft(reset);
    saveStockEntryPrintSettings(userId, reset);
    message.info('Paramètres réinitialisés par défaut (A5 : 20 × 13 cm).');
  };

  const handleTestPrint = () => {
    const testPayload = sampleData || {
      companySettings,
      storeName: storeName || 'MOKOLO',
      supplier: 'FOURNISSEUR EXEMPLE',
      noteNumber: 'BL-TEST-01',
      date: new Date().toISOString(),
      items: [
        { name: 'ARTICLE EXEMPLE 1', quantity: 50, cost: 5000, minSellingPrice: 5500 },
        { name: 'ARTICLE EXEMPLE 2', quantity: 20, cost: 8000, minSellingPrice: 8800 },
      ],
      summary: { totalCost: 410000, totalMinSelling: 451000, totalProfit: 41000 },
    };
    printStockEntryWithSettings(testPayload, draft, { title: "Essai Bon d'entrée" });
  };

  return (
    <Modal
      open={open}
      onCancel={() => onClose?.()}
      title={
        <div className="flex items-center gap-2 font-black">
          <SettingOutlined className="text-primary" />
          <span>Paramètres d'impression — Bons d'entrée</span>
        </div>
      }
      width={620}
      footer={[
        <Button key="reset" icon={<ReloadOutlined />} onClick={handleReset}>
          Réinitialiser (20 × 13 cm)
        </Button>,
        <Button key="test" icon={<PrinterOutlined />} onClick={handleTestPrint}>
          Imprimer un essai
        </Button>,
        <Button key="save" type="primary" icon={<SaveOutlined />} onClick={handleSave}>
          Enregistrer
        </Button>,
      ]}
    >
      <div className="space-y-4 py-2">
        <div className="p-3 rounded-xl bg-primary/5 border border-primary/20 text-xs">
          Format actif : <strong>{(sheet.width / 10).toFixed(1)} cm × {(sheet.height / 10).toFixed(1)} cm</strong> ({sheet.width} × {sheet.height} mm) — sauvegardé uniquement pour les <strong>Bons d'entrée</strong> sur ce poste.
        </div>

        {/* Format papier & Dimensions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="text-xs font-bold block mb-1">Format du papier</label>
            <Select
              className="w-full"
              value={draft.paperPreset}
              onChange={(val) => {
                const preset = STOCK_ENTRY_PAPER_PRESETS[val];
                update({
                  paperPreset: val,
                  ...(preset && val !== 'custom' ? { customWidthMm: preset.width, customHeightMm: preset.height } : {}),
                });
              }}
              options={Object.entries(STOCK_ENTRY_PAPER_PRESETS).map(([value, p]) => ({
                value,
                label: p.label,
              }))}
            />
          </div>

          {draft.paperPreset === 'custom' && (
            <>
              <div>
                <label className="text-xs font-bold block mb-1">Largeur (cm)</label>
                <InputNumber
                  className="w-full"
                  min={5}
                  max={42}
                  step={0.5}
                  value={Number((draft.customWidthMm / 10).toFixed(1))}
                  onChange={(v) => update({ customWidthMm: Math.round((Number(v) || 20) * 10) })}
                />
              </div>
              <div>
                <label className="text-xs font-bold block mb-1">Hauteur (cm)</label>
                <InputNumber
                  className="w-full"
                  min={5}
                  max={42}
                  step={0.5}
                  value={Number((draft.customHeightMm / 10).toFixed(1))}
                  onChange={(v) => update({ customHeightMm: Math.round((Number(v) || 13) * 10) })}
                />
              </div>
            </>
          )}

          <div>
            <label className="text-xs font-bold block mb-1">Orientation</label>
            <Select
              className="w-full"
              value={draft.orientation}
              onChange={(v) => update({ orientation: v })}
              options={[
                { value: 'landscape', label: 'Horizontal (paysage — par défaut)' },
                { value: 'portrait', label: 'Vertical (portrait)' },
              ]}
            />
          </div>

          <div>
            <label className="text-xs font-bold block mb-1">Rotation manuelle</label>
            <Select
              className="w-full"
              value={draft.rotation}
              onChange={(v) => update({ rotation: v })}
              options={[
                { value: 0, label: '0° (Normal)' },
                { value: 90, label: '90°' },
                { value: 180, label: '180°' },
                { value: 270, label: '270°' },
              ]}
            />
          </div>

          <div className="sm:col-span-2">
            <label className="text-xs font-bold block mb-1">Mode pilote imprimante</label>
            <Select
              className="w-full"
              value={draft.driverPageMode}
              onChange={(v) => update({ driverPageMode: v })}
              options={DRIVER_PAGE_MODES}
            />
          </div>
        </div>

        <Divider className="my-2" />

        {/* Police & Lisibilité */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-bold block mb-1">Police d'écriture</label>
            <Select
              className="w-full"
              value={draft.fontFamily}
              onChange={(v) => update({ fontFamily: v })}
              options={FONT_FAMILIES}
            />
          </div>
          <div>
            <label className="text-xs font-bold block mb-1">Taille de police (px)</label>
            <InputNumber
              className="w-full"
              min={7}
              max={20}
              value={draft.baseFontPx}
              onChange={(v) => update({ baseFontPx: Number(v) || 11 })}
            />
          </div>
        </div>

        {/* Marges */}
        <div>
          <label className="text-xs font-bold block mb-1">Marges (mm)</label>
          <div className="grid grid-cols-4 gap-2">
            <div>
              <span className="text-[0.68rem] text-text-muted block">Haut</span>
              <InputNumber className="w-full" min={0} max={25} value={draft.marginTopMm} onChange={(v) => update({ marginTopMm: v ?? 0 })} />
            </div>
            <div>
              <span className="text-[0.68rem] text-text-muted block">Droite</span>
              <InputNumber className="w-full" min={0} max={25} value={draft.marginRightMm} onChange={(v) => update({ marginRightMm: v ?? 0 })} />
            </div>
            <div>
              <span className="text-[0.68rem] text-text-muted block">Bas</span>
              <InputNumber className="w-full" min={0} max={25} value={draft.marginBottomMm} onChange={(v) => update({ marginBottomMm: v ?? 0 })} />
            </div>
            <div>
              <span className="text-[0.68rem] text-text-muted block">Gauche</span>
              <InputNumber className="w-full" min={0} max={25} value={draft.marginLeftMm} onChange={(v) => update({ marginLeftMm: v ?? 0 })} />
            </div>
          </div>
        </div>

        {/* Options */}
        <div className="flex flex-col gap-2 pt-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold">Ajuster automatiquement sur 1 seule feuille</span>
            <Switch checked={draft.fitToPage} onChange={(v) => update({ fitToPage: v })} />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold">Texte foncé / gras (encre 100 % noire)</span>
            <Switch checked={draft.boldText} onChange={(v) => update({ boldText: v })} />
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default StockEntryPrintSettingsModal;
