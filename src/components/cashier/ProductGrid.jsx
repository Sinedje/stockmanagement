import { useT } from '../../i18n/I18nContext';
import React, { useState } from 'react';
import { formatPrice } from '../../context/StoreContext';
import { useUsers, useProducts, useSales, useStores } from '../../hooks';
import SearchComponent from '../common/SearchComponent';
import { ShopOutlined } from '@ant-design/icons';

const ProductGrid = () => {
  const t = useT();
  const { allCashierProducts } = useUsers();
  const { categories } = useProducts();
  const { addToCart } = useSales();
  const { stores } = useStores();
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState('Tous');
  const [filterStore, setFilterStore] = useState('Tous');

  const filtered = allCashierProducts.filter(p => {
    const displayName = p.designation || p.name || '';
    const matchSearch = displayName.toLowerCase().includes(search.toLowerCase()) || 
                        p.name.toLowerCase().includes(search.toLowerCase());
    const matchCat = filterCat === 'Tous' || p.category === filterCat;
    const pStoreId = String(p.storeId?._id || p.storeId?.id || p.storeId);
    const fStoreId = String(filterStore?._id || filterStore?.id || filterStore);
    const matchStore = filterStore === 'Tous' || pStoreId === fStoreId;
    return matchSearch && matchCat && matchStore;
  });

  return (
    <div className="flex flex-col gap-4">
      {/* Barre de filtres */}
      <div className="glass-panel p-4 rounded-2xl flex flex-col gap-3">
        <div className="flex flex-col md:flex-row items-center gap-3">
          <SearchComponent
            placeholder={t('s.rechercher_par_designation_ou_reference')}
            value={search}
            onChange={e => setSearch(e.target.value)}
            width="100%"
            className="max-w-md"
          />
        </div>

        {/* Filtre par magasin */}
        {stores.length > 1 && (
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 text-text-muted opacity-60 mr-1">
              <ShopOutlined style={{ fontSize: 12 }} />
              <span className="text-[0.65rem] font-semibold uppercase tracking-widest">{t('s.magasin')}</span>
            </div>
            {['Tous', ...stores.map(s => s.id)].map(val => {
              const label = val === 'Tous' ? 'Tous' : stores.find(s => s.id === val)?.name;
              return (
                <button
                  key={val}
                  className={`px-3 py-1 rounded-lg text-[0.75rem] font-bold transition-all duration-200
                    ${filterStore === val
                      ? 'bg-primary text-white shadow-lg shadow-primary/20'
                      : 'text-text-secondary hover:text-text-primary hover:bg-white/5 border border-white/5'}`}
                  onClick={() => setFilterStore(val)}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        {/* Filtre par catégorie */}
        <div className="flex flex-wrap gap-2 p-1 bg-black/20 rounded-xl border border-white/5">
          {['Tous', ...categories].map(cat => (
            <button
              key={cat}
              className={`px-4 py-1.5 rounded-lg text-[0.8rem] font-bold transition-all duration-200
                ${filterCat === cat
                  ? 'bg-primary text-white shadow-lg shadow-primary/20'
                  : 'text-text-secondary hover:text-text-primary hover:bg-white/5'}`}
              onClick={() => setFilterCat(cat)}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Grille de produits */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
        {filtered.map(product => (
          <div
            key={`${product.id}-${product.storeId}`}
            className={`group relative p-3 glass-panel rounded-xl cursor-pointer flex flex-col justify-between
              transition-all duration-300 hover:border-primary/30 hover:shadow-sm hover:shadow-primary/10 hover:-translate-y-1
              ${product.stock <= 0 ? 'opacity-50 grayscale pointer-events-none' : ''}`}
            onClick={() => addToCart(product)}
          >
            {/* Image Produit */}
            <div className="w-full h-28 rounded-xl overflow-hidden bg-black/10 dark:bg-white/5 border border-white/5 mb-2 flex items-center justify-center">
              {(product.image || product.image_path) ? (
                <img src={product.image || product.image_path} alt={product.designation || product.name} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
              ) : (
                <div className="text-text-muted opacity-20 font-semibold text-xs uppercase">{t('s.pas_d_image')}</div>
              )}
            </div>

            {/* Badge magasin */}
            {stores.length > 1 && (
              <div className="flex items-center gap-1 mb-1">
                <ShopOutlined style={{ fontSize: 9 }} className="text-primary opacity-60" />
                <span className="text-[0.58rem] font-semibold text-primary uppercase tracking-widest opacity-60 truncate">
                  {product.storeName}
                </span>
              </div>
            )}

            <div className="text-[0.65rem] font-semibold text-primary uppercase tracking-widest mb-0.5 opacity-60 group-hover:opacity-100 transition-opacity">
              {product.category}
            </div>
            <div className="text-xs font-bold text-text-heading mb-2 line-clamp-2 min-h-[2rem]" title={product.designation || product.name}>
              {product.designation || product.name}
            </div>
            <div className="flex items-end justify-between mt-auto pt-2 border-t border-white/5">
              <div className="text-base font-black text-primary tracking-tight">
                {formatPrice(product.price)}
              </div>
              <div className="text-[0.7rem] font-bold bg-white/5 px-2 py-0.5 rounded-md border border-white/5">
                <span className="text-text-muted mr-1">{t('s.stock_2')}</span>
                <span className={product.stock <= product.minStock ? 'text-red-500' : 'text-primary'}>
                  {product.stock}
                </span>
              </div>
            </div>
            {product.stock <= 0 && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/60 rounded-2xl">
                <span className="bg-red-500 text-white text-[0.7rem] font-semibold px-3 py-1 rounded-full uppercase tracking-widest shadow-lg">
                  {t('s.epuise')}
                </span>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

export default ProductGrid;
