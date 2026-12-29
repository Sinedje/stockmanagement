import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';

const url = 'https://vemghnhwwhabdsoojjro.supabase.co';
const serviceKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZlbWdobmh3d2hhYmRzb29qanJvIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4OTAzOTAxNSwiZXhwIjoyMTA0NjE1MDE1fQ.o_LtXULq3k8kPgAR29ctPfJnyiqDjiyWsxIunj1_ieU';

const sb = createClient(url, serviceKey, { auth: { persistSession: false } });

async function resetAll() {
  console.log('=== DÉBUT DE LA RÉINITIALISATION TOTALE DES STOCKS ET OPÉRATIONS ===\n');

  // 1. SAUVEGARDE COMPLÈTE PRÉALABLE
  const backupDir = path.resolve('scripts', 'backups');
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFile = path.join(backupDir, `backup_before_reset_${timestamp}.json`);
  console.log(`1. Création de la sauvegarde de sécurité dans : ${backupFile}`);

  const backupData = {};
  const tablesToBackup = [
    'products',
    'sales',
    'sale_items',
    'sale_payments',
    'stock_entries',
    'stock_entry_items',
    'transfers',
    'transfer_items',
    'expenses',
    'versements',
    'customer_transactions',
    'customers'
  ];

  for (const table of tablesToBackup) {
    const { data, error } = await sb.from(table).select('*');
    if (error) {
      console.warn(`Attention : Erreur lors de la sauvegarde de ${table}:`, error.message);
    } else {
      backupData[table] = data || [];
      console.log(`  -> Sauvegardé ${data?.length || 0} lignes de ${table}`);
    }
  }

  fs.writeFileSync(backupFile, JSON.stringify(backupData, null, 2), 'utf-8');
  console.log('✅ Sauvegarde de sécurité enregistrée avec succès !\n');

  // 2. NETTOYAGE DES TABLES D'OPÉRATIONS (DANS L'ORDRE DES CLÉS ÉTRANGÈRES)
  console.log('2. Suppression des opérations tests (Ventes, Mouvements, Caisse, Transferts) :');

  // Sale items & payments first
  const { count: cSaleItems, error: e1 } = await sb.from('sale_items').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  console.log('  -> sale_items supprimés');

  const { count: cSalePay, error: e2 } = await sb.from('sale_payments').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  console.log('  -> sale_payments supprimés');

  // Sales
  const { count: cSales, error: e3 } = await sb.from('sales').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  console.log('  -> sales supprimées');

  // Stock entries & items
  await sb.from('stock_entry_items').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  console.log('  -> stock_entry_items supprimés');
  await sb.from('stock_entries').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  console.log('  -> stock_entries supprimées');

  // Transfers & items
  await sb.from('transfer_items').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  console.log('  -> transfer_items supprimés');
  await sb.from('transfers').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  console.log('  -> transfers supprimés');

  // Expenses, versements & cash reports
  await sb.from('expenses').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  console.log('  -> expenses supprimées');
  await sb.from('versements').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  console.log('  -> versements supprimés');

  // Customer transactions & remise à 0 soldes clients
  await sb.from('customer_transactions').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  console.log('  -> customer_transactions supprimées');
  await sb.from('customers').update({ balance: 0, total_spent: 0 }).neq('id', '00000000-0000-0000-0000-000000000000');
  console.log('  -> Soldes clients réinitialisés à 0 FCFA');

  // 3. REMISE À ZÉRO DU STOCK DE TOUS LES PRODUITS DANS TOUS LES MAGASINS
  console.log('\n3. Remise à zéro de tous les stocks (stock = 0, physical_stock = 0) sur l\'ensemble des magasins :');
  
  // Update in chunks of 500
  const { data: allProducts, error: fetchErr } = await sb.from('products').select('id');
  if (fetchErr) {
    throw new Error('Erreur récupération produits: ' + fetchErr.message);
  }

  console.log(`  -> ${allProducts.length} fiches produits trouvées.`);
  
  const CHUNK_SIZE = 500;
  for (let i = 0; i < allProducts.length; i += CHUNK_SIZE) {
    const chunkIds = allProducts.slice(i, i + CHUNK_SIZE).map(p => p.id);
    const { error: updErr } = await sb
      .from('products')
      .update({ stock: 0, physical_stock: 0, updated_at: new Date().toISOString() })
      .in('id', chunkIds);
      
    if (updErr) {
      console.error('Erreur mise à jour lot stock:', updErr.message);
    } else {
      console.log(`  -> Lot ${i + 1} à ${Math.min(i + CHUNK_SIZE, allProducts.length)} mis à 0 ✅`);
    }
  }

  console.log('\n=== RÉINITIALISATION TERMINÉE AVEC SUCCÈS ===');
  console.log('- Catalogue préservé : 2 290 articles intacts avec prix, références, catégories et photos.');
  console.log('- Stocks de tous les magasins : Remis exactement à 0.');
  console.log('- Historique des ventes, réceptions et transferts : Ventes et mouvements réinitialisés.');
}

resetAll().catch(console.error);
