import React, { useMemo, useState } from 'react';
import Modal from '../common/Modal';
import { useProducts } from '../../hooks';
import { compareCategoriesByTileOrder } from '../../utils/businessRules';
import {
  CheckOutlined,
  CloseOutlined,
  DeleteOutlined,
  EditOutlined,
  ExclamationCircleOutlined,
  PlusOutlined,
  TagsOutlined,
} from '@ant-design/icons';
import { Button, Input, Popconfirm, Select, Tag, message } from 'antd';

const CategoryManagerModal = ({ open, onClose }) => {
  const {
    categories = [],
    allProducts = [],
    addCategory,
    renameCategory,
    removeCategory,
  } = useProducts();

  const [newCatName, setNewCatName] = useState('');
  const [adding, setAdding] = useState(false);

  const [editingCat, setEditingCat] = useState(null);
  const [editingValue, setEditingValue] = useState('');
  const [savingRename, setSavingRename] = useState(false);

  const [deletingCat, setDeletingCat] = useState(null);
  const [reassignTarget, setReassignTarget] = useState('');
  const [savingDelete, setSavingDelete] = useState(false);

  const categoryRows = useMemo(() => {
    const countMap = new Map();
    const refSets = new Map();

    for (const c of categories) {
      const trimmed = String(c || '').trim();
      if (!trimmed) continue;
      if (!countMap.has(trimmed)) {
        countMap.set(trimmed, 0);
        refSets.set(trimmed, new Set());
      }
    }

    for (const p of allProducts) {
      const cat = String(p.category || '').trim();
      if (!cat) continue;
      countMap.set(cat, (countMap.get(cat) || 0) + 1);
      if (!refSets.has(cat)) refSets.set(cat, new Set());
      refSets.get(cat).add(String(p.name || '').trim().toLowerCase());
    }

    return Array.from(countMap.keys())
      .sort(compareCategoriesByTileOrder)
      .map(cat => ({
        name: cat,
        storeRows: countMap.get(cat) || 0,
        uniqueRefs: refSets.get(cat)?.size || 0,
      }));
  }, [categories, allProducts]);

  if (!open) return null;

  const handleAddCategory = async () => {
    const trimmed = newCatName.trim();
    if (!trimmed) {
      message.warning('Veuillez saisir un nom de catégorie.');
      return;
    }
    if (categoryRows.some(r => r.name.toLowerCase() === trimmed.toLowerCase())) {
      message.warning('Cette catégorie existe déjà.');
      return;
    }
    setAdding(true);
    try {
      await addCategory(trimmed);
      setNewCatName('');
      message.success(`Catégorie "${trimmed}" ajoutée.`);
    } catch (err) {
      message.error(`Impossible d'ajouter la catégorie : ${err?.message || 'Erreur'}`);
    } finally {
      setAdding(false);
    }
  };

  const startRename = (catName) => {
    setDeletingCat(null);
    setEditingCat(catName);
    setEditingValue(catName);
  };

  const handleConfirmRename = async () => {
    const trimmed = editingValue.trim();
    if (!trimmed) {
      message.warning('Le nouveau nom de catégorie ne peut pas être vide.');
      return;
    }
    if (trimmed === editingCat) {
      setEditingCat(null);
      return;
    }
    setSavingRename(true);
    try {
      await renameCategory(editingCat, trimmed);
      message.success(`Catégorie "${editingCat}" renommée en "${trimmed}" sur tous les articles.`);
      setEditingCat(null);
      setEditingValue('');
    } catch (err) {
      message.error(`Erreur lors de la modification : ${err?.message || 'Opération échouée'}`);
    } finally {
      setSavingRename(false);
    }
  };

  const handleDeleteCategory = async (catName, targetCat = '') => {
    setSavingDelete(true);
    try {
      await removeCategory(catName, targetCat);
      if (targetCat) {
        message.success(`Catégorie "${catName}" supprimée et articles déplacés vers "${targetCat}".`);
      } else {
        message.success(`Catégorie "${catName}" supprimée.`);
      }
      setDeletingCat(null);
      setReassignTarget('');
    } catch (err) {
      message.error(`Erreur lors de la suppression : ${err?.message || 'Opération échouée'}`);
    } finally {
      setSavingDelete(false);
    }
  };

  return (
    <Modal
      title="Gestion des catégories d'articles"
      width={660}
      onClose={onClose}
      footer={
        <div className="flex justify-end">
          <Button onClick={onClose}>Fermer</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="bg-primary/5 border border-primary/20 rounded-xl p-3 text-xs text-text-secondary">
          Modifiez ou supprimez les catégories obsolètes afin d'éviter toute confusion lors des entrées de stock.
          Renommer une catégorie met automatiquement à jour tous les articles correspondants dans tous les magasins.
        </div>

        {/* Ajout d'une catégorie */}
        <div className="flex items-center gap-2">
          <Input
            placeholder="Nouvelle catégorie (ex: 30/60 MAT, 60/120...)"
            value={newCatName}
            onChange={e => setNewCatName(e.target.value)}
            onPressEnter={handleAddCategory}
            prefix={<TagsOutlined className="text-text-muted" />}
          />
          <Button
            type="primary"
            icon={<PlusOutlined />}
            loading={adding}
            onClick={handleAddCategory}
          >
            Ajouter
          </Button>
        </div>

        {/* Liste des catégories */}
        <div className="max-h-[400px] overflow-y-auto custom-scrollbar border border-black/10 dark:border-white/10 rounded-xl divide-y divide-black/5 dark:divide-white/5">
          {categoryRows.length === 0 ? (
            <div className="py-10 text-center text-sm text-text-muted italic">
              Aucune catégorie enregistrée.
            </div>
          ) : (
            categoryRows.map(row => {
              const isEditing = editingCat === row.name;
              const isDeletingWithProducts = deletingCat === row.name;
              const otherCategories = categoryRows
                .filter(c => c.name !== row.name)
                .map(c => ({ label: c.name, value: c.name }));

              return (
                <div key={row.name} className="p-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors space-y-2">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    {isEditing ? (
                      <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                        <Input
                          size="small"
                          value={editingValue}
                          onChange={e => setEditingValue(e.target.value)}
                          onPressEnter={handleConfirmRename}
                          autoFocus
                        />
                        <Button
                          type="primary"
                          size="small"
                          icon={<CheckOutlined />}
                          loading={savingRename}
                          onClick={handleConfirmRename}
                        >
                          Valider
                        </Button>
                        <Button
                          size="small"
                          icon={<CloseOutlined />}
                          disabled={savingRename}
                          onClick={() => setEditingCat(null)}
                        />
                      </div>
                    ) : (
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Tag color="blue" className="font-bold text-xs m-0 px-2.5 py-0.5">
                          {row.name}
                        </Tag>
                        <span className="text-xs text-text-muted font-medium">
                          {row.uniqueRefs > 0
                            ? `${row.uniqueRefs} réf. (${row.storeRows} fiches magasins)`
                            : 'Aucun article rattaché'}
                        </span>
                      </div>
                    )}

                    {!isEditing && (
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="small"
                          icon={<EditOutlined />}
                          onClick={() => startRename(row.name)}
                        >
                          Modifier
                        </Button>

                        {row.storeRows === 0 ? (
                          <Popconfirm
                            title={`Supprimer la catégorie "${row.name}" ?`}
                            description="Aucun article n'utilise cette catégorie."
                            okText="Supprimer"
                            cancelText="Annuler"
                            okButtonProps={{ danger: true, loading: savingDelete }}
                            onConfirm={() => handleDeleteCategory(row.name, '')}
                          >
                            <Button size="small" danger icon={<DeleteOutlined />}>
                              Supprimer
                            </Button>
                          </Popconfirm>
                        ) : (
                          <Button
                            size="small"
                            danger
                            icon={<DeleteOutlined />}
                            onClick={() => {
                              setEditingCat(null);
                              setDeletingCat(isDeletingWithProducts ? null : row.name);
                              setReassignTarget('');
                            }}
                          >
                            Supprimer
                          </Button>
                        )}
                      </div>
                    )}
                  </div>

                  {isDeletingWithProducts && (
                    <div className="bg-red-500/10 border border-red-500/25 rounded-lg p-3 space-y-2.5">
                      <div className="flex items-start gap-2 text-xs text-red-600 dark:text-red-400 font-semibold">
                        <ExclamationCircleOutlined className="mt-0.5 shrink-0" />
                        <span>
                          Cette catégorie contient encore <strong>{row.uniqueRefs} référence(s)</strong>.
                          Choisissez une catégorie de remplacement (ou laissez vide pour retirer la catégorie) avant de confirmer :
                        </span>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <Select
                          size="small"
                          className="min-w-[240px] flex-1"
                          value={reassignTarget}
                          onChange={setReassignTarget}
                          options={[
                            { value: '', label: '— Sans catégorie (retirer la catégorie) —' },
                            ...otherCategories,
                          ]}
                        />
                        <Button
                          size="small"
                          type="primary"
                          danger
                          loading={savingDelete}
                          onClick={() => handleDeleteCategory(row.name, reassignTarget)}
                        >
                          Confirmer la suppression
                        </Button>
                        <Button
                          size="small"
                          disabled={savingDelete}
                          onClick={() => {
                            setDeletingCat(null);
                            setReassignTarget('');
                          }}
                        >
                          Annuler
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
};

export default CategoryManagerModal;

