import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://vemghnhwwhabdsoojjro.supabase.co';
const SERVICE_KEY  = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZlbWdobmh3d2hhYmRzb29qanJvIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4OTAzOTAxNSwiZXhwIjoyMTA0NjE1MDE1fQ.o_LtXULq3k8kPgAR29ctPfJnyiqDjiyWsxIunj1_ieU';
const COMPANY_ID   = '0ba12ceb-6107-40a8-bc2e-f008ce55b9d4';
const MOKOLO_ID    = 'b0877f72-873d-47bd-b5ac-b0151a76f61d';

const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function run() {
  console.log('=== REPLICATION DES ARTICLES DE MOKOLO VERS TOUS LES AUTRES MAGASINS ===');

  // 1. Récupérer les magasins
  const { data: stores, error: errStores } = await sb
    .from('stores')
    .select('id, name')
    .eq('company_id', COMPANY_ID);

  if (errStores) {
    console.error('Erreur chargement magasins:', errStores);
    return;
  }

  const mokoloStore = stores.find(s => s.id === MOKOLO_ID || (s.name && s.name.toUpperCase().includes('MOKOLO')));
  if (!mokoloStore) {
    console.error('Magasin Mokolo introuvable !');
    return;
  }
  console.log(`Magasin source: ${mokoloStore.name} (${mokoloStore.id})`);

  const otherStores = stores.filter(s => s.id !== mokoloStore.id);
  console.log(`Magasins cibles (${otherStores.length}): ${otherStores.map(s => s.name).join(', ')}`);

  // 2. Récupérer tous les articles de Mokolo (gestion pagination si > 1000)
  let mokoloProducts = [];
  let from = 0;
  const step = 1000;
  while (true) {
    const { data, error } = await sb
      .from('products')
      .select('*')
      .eq('store_id', mokoloStore.id)
      .range(from, from + step - 1);
    if (error) {
      console.error('Erreur chargement articles Mokolo:', error);
      return;
    }
    mokoloProducts = mokoloProducts.concat(data);
    if (data.length < step) break;
    from += step;
  }

  console.log(`Nombre total d'articles dans ${mokoloStore.name}: ${mokoloProducts.length}`);

  // 3. Traiter magasin par magasin
  for (const targetStore of otherStores) {
    console.log(`\n--- Traitement de ${targetStore.name} (${targetStore.id}) ---`);

    // Récupérer les articles existants dans ce magasin
    let existingTargetProducts = [];
    from = 0;
    while (true) {
      const { data, error } = await sb
        .from('products')
        .select('name')
        .eq('store_id', targetStore.id)
        .range(from, from + step - 1);
      if (error) {
        console.error(`Erreur lecture articles existants pour ${targetStore.name}:`, error);
        break;
      }
      existingTargetProducts = existingTargetProducts.concat(data);
      if (data.length < step) break;
      from += step;
    }

    const existingNamesSet = new Set(
      existingTargetProducts.map(p => (p.name || '').toLowerCase().trim())
    );

    console.log(`Articles déjà existants dans ${targetStore.name}: ${existingTargetProducts.length}`);

    // Filtrer les articles de Mokolo qui ne sont pas encore dans le magasin cible
    const toInsert = [];
    const seenNew = new Set();

    for (const p of mokoloProducts) {
      const normName = (p.name || '').toLowerCase().trim();
      if (!normName) continue;

      if (!existingNamesSet.has(normName) && !seenNew.has(normName)) {
        seenNew.add(normName);
        toInsert.push({
          company_id: COMPANY_ID,
          store_id: targetStore.id,
          name: p.name.trim(),
          designation: p.designation || '',
          category: p.category || '',
          price: Number(p.price) || 0,
          cost: Number(p.cost) || 0,
          stock: 0,
          physical_stock: 0,
          min_stock: Number(p.min_stock) || 0,
          image_path: p.image_path || null,
          supplier: p.supplier || '',
          delivery_note: p.delivery_note || '',
          is_non_inventory: Boolean(p.is_non_inventory)
        });
      }
    }

    console.log(`Articles à insérer pour ${targetStore.name}: ${toInsert.length}`);

    if (toInsert.length > 0) {
      // Insérer par lots de 100
      const batchSize = 100;
      let insertedCount = 0;
      for (let i = 0; i < toInsert.length; i += batchSize) {
        const batch = toInsert.slice(i, i + batchSize);
        const { error: insertErr } = await sb.from('products').insert(batch);
        if (insertErr) {
          console.error(`Erreur insertion lot [${i} - ${i + batch.length}]:`, insertErr.message);
        } else {
          insertedCount += batch.length;
        }
      }
      console.log(`✅ ${insertedCount} articles insérés avec succès dans ${targetStore.name} (stock=0) !`);
    } else {
      console.log(`Aucun article à insérer (tout est déjà présent).`);
    }
  }

  // 4. Vérification finale
  console.log('\n=== VÉRIFICATION FINALE APRES RÉPLICATION ===');
  const { data: allProducts, error: vErr } = await sb
    .from('products')
    .select('id, name, store_id')
    .eq('company_id', COMPANY_ID);

  if (!vErr) {
    const mokNames = new Set(mokoloProducts.map(p => (p.name || '').toLowerCase().trim()));
    for (const st of stores) {
      const sp = allProducts.filter(p => p.store_id === st.id);
      const sn = new Set(sp.map(p => (p.name || '').toLowerCase().trim()));
      const missing = [...mokNames].filter(n => !sn.has(n));
      console.log(`${st.name}: ${sp.length} articles total | ${mokNames.size - missing.length}/${mokNames.size} de Mokolo présents ${missing.length === 0 ? '✅' : `❌ (manque ${missing.length})`}`);
    }
  }

  console.log('\n🎉 Réplication terminée avec succès !');
}

run().catch(console.error);
