import { createClient } from '@supabase/supabase-js';

const url = 'https://vemghnhwwhabdsoojjro.supabase.co';
const pubKey = 'sb_publishable_dA6YU6DNijZ_QhDnjddIdQ_6DLsrQg9';
const serviceKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZlbWdobmh3d2hhYmRzb29qanJvIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4OTAzOTAxNSwiZXhwIjoyMTA0NjE1MDE1fQ.o_LtXULq3k8kPgAR29ctPfJnyiqDjiyWsxIunj1_ieU';

async function runHealthCheck() {
  console.log('--- DIAGNOSTIC DE SANTÉ SUPABASE ---\n');
  const report = {};

  // 1. Client anonyme (Frontend)
  const clientStart = Date.now();
  const pubClient = createClient(url, pubKey);
  try {
    const { data: pubData, error: pubErr } = await pubClient.from('companies').select('id, name, slug').limit(5);
    const pubLatency = Date.now() - clientStart;
    report.frontendAccess = {
      status: pubErr ? 'ERROR' : 'OK',
      latencyMs: pubLatency,
      error: pubErr?.message || null,
      companiesCount: pubData ? pubData.length : 0
    };
  } catch (e) {
    report.frontendAccess = { status: 'EXCEPTION', error: e.message };
  }

  // 2. Client Service Role (Backend & BDD globale)
  const adminClient = createClient(url, serviceKey, { auth: { persistSession: false } });
  
  // Test des tables clés
  const tables = ['companies', 'stores', 'products', 'profiles', 'sales', 'sale_items', 'customers', 'transfers', 'stock_entries'];
  report.tables = {};

  for (const table of tables) {
    const t0 = Date.now();
    try {
      const { count, error } = await adminClient.from(table).select('*', { count: 'exact', head: true });
      const lat = Date.now() - t0;
      if (error) {
        report.tables[table] = { status: 'ERROR', error: error.message, latencyMs: lat };
      } else {
        report.tables[table] = { status: 'OK', count, latencyMs: lat };
      }
    } catch (e) {
      report.tables[table] = { status: 'EXCEPTION', error: e.message };
    }
  }

  // 3. Test Storage Bucket
  try {
    const { data: buckets, error: bucketErr } = await adminClient.storage.listBuckets();
    report.storage = {
      status: bucketErr ? 'ERROR' : 'OK',
      buckets: buckets ? buckets.map(b => b.name) : [],
      error: bucketErr?.message || null
    };
  } catch (e) {
    report.storage = { status: 'EXCEPTION', error: e.message };
  }

  // 4. Test Auth Service
  try {
    const { data: usersData, error: usersErr } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1 });
    report.authService = {
      status: usersErr ? 'ERROR' : 'OK',
      totalUsers: usersData?.total ?? usersData?.users?.length ?? 'OK',
      error: usersErr?.message || null
    };
  } catch (e) {
    report.authService = { status: 'EXCEPTION', error: e.message };
  }

  console.log(JSON.stringify(report, null, 2));
}

runHealthCheck().catch(console.error);
