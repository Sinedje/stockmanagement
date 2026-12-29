import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://vemghnhwwhabdsoojjro.supabase.co';
const SERVICE_KEY  = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZlbWdobmh3d2hhYmRzb29qanJvIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4OTAzOTAxNSwiZXhwIjoyMTA0NjE1MDE1fQ.o_LtXULq3k8kPgAR29ctPfJnyiqDjiyWsxIunj1_ieU';

const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function syncAllImages() {
  console.log('=== SYNCHRONISATION DES IMAGES ENTRE TOUS LES MAGASINS ===\n');

  // 1. Récupérer tous les articles qui ont une image_path
  let allWithImg = [];
  let from = 0;
  const step = 1000;
  while (true) {
    const { data, error } = await sb
      .from('products')
      .select('name, image_path, company_id')
      .not('image_path', 'is', null)
      .range(from, from + step - 1);
    if (error) {
      console.error('Erreur lecture articles avec image:', error);
      return;
    }
    allWithImg = allWithImg.concat(data);
    if (data.length < step) break;
    from += step;
  }

  console.log(`Articles avec image trouvés : ${allWithImg.length}`);

  // 2. Dédupliquer par (company_id, nom normalisé)
  const imageMap = new Map();
  for (const p of allWithImg) {
    if (!p.name || !p.image_path) continue;
    const key = `${p.company_id}:::${p.name.trim().toLowerCase()}`;
    if (!imageMap.has(key)) {
      imageMap.set(key, { companyId: p.company_id, name: p.name.trim(), imagePath: p.image_path });
    }
  }

  console.log(`Références uniques avec image : ${imageMap.size}`);

  // 3. Mettre à jour tous les autres magasins pour chaque référence
  let totalUpdated = 0;
  for (const [key, item] of imageMap.entries()) {
    const { data, error } = await sb
      .from('products')
      .update({ image_path: item.imagePath, updated_at: new Date().toISOString() })
      .eq('company_id', item.companyId)
      .eq('name', item.name)
      .is('image_path', null)
      .select('id');

    if (!error && data && data.length > 0) {
      totalUpdated += data.length;
      console.log(`✓ Article "${item.name}" : image propagée à ${data.length} magasin(s)`);
    }
  }

  console.log(`\nTerminé ! Total de lignes mises à jour dans les autres magasins : ${totalUpdated}`);
}

syncAllImages().catch(console.error);

