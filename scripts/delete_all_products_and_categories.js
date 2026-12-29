import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';

const url = 'https://vemghnhwwhabdsoojjro.supabase.co';
const serviceKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZlbWdobmh3d2hhYmRzb29qanJvIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4OTAzOTAxNSwiZXhwIjoyMTA0NjE1MDE1fQ.o_LtXULq3k8kPgAR29ctPfJnyiqDjiyWsxIunj1_ieU';

const sb = createClient(url, serviceKey, { auth: { persistSession: false } });

async function deleteAllProductsAndCategories() {
  console.log('=== DÉBUT SUPPRESSION TOTALE ARTICLES ET CATÉGORIES ===\n');

  // 1. Sauvegarde des catégories et des produits
  const backupDir = path.resolve('scripts', 'backups');
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFile = path.join(backupDir, `backup_catalog_before_wipe_${timestamp}.json`);

  const { data: allProds } = await sb.from('products').select('*');
  const { data: allCats } = await sb.from('categories').select('*');

  fs.writeFileSync(backupFile, JSON.stringify({ products: allProds || [], categories: allCats || [] }, null, 2), 'utf-8');
  console.log(`✅ Sauvegarde enregistrée : ${backupFile} (${allProds?.length || 0} articles, ${allCats?.length || 0} catégories)\n`);

  // 2. Suppression de tous les articles de la table products
  console.log('2. Suppression de tous les articles...');
  const { error: prodErr } = await sb.from('products').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  if (prodErr) {
    console.error('Erreur suppression produits:', prodErr.message);
    throw prodErr;
  }
  console.log('  -> Tous les articles ont été supprimés avec succès.');

  // 3. Suppression de toutes les catégories
  console.log('3. Suppression de toutes les catégories...');
  const { error: catErr } = await sb.from('categories').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  if (catErr) {
    console.error('Erreur suppression catégories:', catErr.message);
    throw catErr;
  }
  console.log('  -> Toutes les catégories ont été supprimées avec succès.');

  // 4. Vérification finale
  const { count: finalProdCount } = await sb.from('products').select('*', { count: 'exact', head: true });
  const { count: finalCatCount } = await sb.from('categories').select('*', { count: 'exact', head: true });

  console.log('\n=== RÉSULTAT DU NETTOYAGE ===');
  console.log(`- Nombre d'articles restants dans le catalogue : ${finalProdCount}`);
  console.log(`- Nombre de catégories restantes : ${finalCatCount}`);
}

deleteAllProductsAndCategories().catch(console.error);
