import { createClient } from '@supabase/supabase-js';

// Clés lues dans l'environnement, jamais écrites dans le dépôt (public) :
//   node --env-file=.env.local scripts/<script>.js
const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('VITE_SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont requis (voir .env.example).');
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function run() {
  console.log('=== SYNC PHYSICAL STOCK ===');
  // Copy stock to physical_stock for all products where physical_stock is 0
  const { data, error } = await admin.from('products').select('id, stock, physical_stock');
  if (error) { console.error(error); return; }

  let updated = 0;
  for (const p of data) {
    if (p.physical_stock === 0 && p.stock > 0) {
      const { error: updateErr } = await admin.from('products').update({ physical_stock: p.stock }).eq('id', p.id);
      if (updateErr) console.error(updateErr);
      else updated++;
    }
  }
  console.log(`Updated ${updated} products physical_stock to match theoretical stock.`);
}

run();
