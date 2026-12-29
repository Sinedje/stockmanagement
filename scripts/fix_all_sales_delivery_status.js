import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://vemghnhwwhabdsoojjro.supabase.co';
const SERVICE_KEY  = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZlbWdobmh3d2hhYmRzb29qanJvIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4OTAzOTAxNSwiZXhwIjoyMTA0NjE1MDE1fQ.o_LtXULq3k8kPgAR29ctPfJnyiqDjiyWsxIunj1_ieU';

const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function fixAllSalesDeliveryStatus() {
  const { data: sales, error: sErr } = await sb.from('sales').select('id, invoice_number, delivery_status');
  if (sErr) {
    console.error('Error fetching sales:', sErr);
    return;
  }

  const { data: items, error: iErr } = await sb.from('sale_items').select('id, sale_id, quantity, quantity_delivered, is_delivered');
  if (iErr) {
    console.error('Error fetching sale_items:', iErr);
    return;
  }

  const itemsBySale = {};
  for (const item of items) {
    if (!itemsBySale[item.sale_id]) itemsBySale[item.sale_id] = [];
    itemsBySale[item.sale_id].push(item);
  }

  let updatedCount = 0;
  for (const s of sales) {
    const saleItems = itemsBySale[s.id] || [];
    if (saleItems.length === 0) continue;

    const allDelivered = saleItems.every(i => i.is_delivered || (i.quantity_delivered || 0) >= i.quantity);
    const anyDelivered = saleItems.some(i => (i.quantity_delivered || 0) > 0 || i.is_delivered);
    const correctStatus = allDelivered ? 'delivered' : anyDelivered ? 'partially_delivered' : 'pending';

    if (s.delivery_status !== correctStatus) {
      console.log(`Sale #${s.invoice_number} (${s.id}): changing ${s.delivery_status} -> ${correctStatus}`);
      const { error: uErr } = await sb
        .from('sales')
        .update({ delivery_status: correctStatus, updated_at: new Date().toISOString() })
        .eq('id', s.id);
      if (uErr) {
        console.error(`  Failed to update #${s.invoice_number}:`, uErr);
      } else {
        console.log(`  Updated #${s.invoice_number} successfully.`);
        updatedCount++;
      }
    }
  }

  console.log(`\nDone. Updated ${updatedCount} sales.`);
}

fixAllSalesDeliveryStatus();
