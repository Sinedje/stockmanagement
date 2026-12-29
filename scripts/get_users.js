import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://vemghnhwwhabdsoojjro.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZlbWdobmh3d2hhYmRzb29qanJvIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4OTAzOTAxNSwiZXhwIjoyMTA0NjE1MDE1fQ.o_LtXULq3k8kPgAR29ctPfJnyiqDjiyWsxIunj1_ieU';

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function main() {
  const { data: companies } = await admin.from('companies').select('id, name, slug');
  console.log('COMPANIES:', JSON.stringify(companies));

  const { data: profiles } = await admin.from('profiles').select('id, name, username, role, company_id').limit(10);
  console.log('PROFILES:', JSON.stringify(profiles));

  const { data: authUsers } = await admin.auth.admin.listUsers();
  console.log('AUTH_USERS:', JSON.stringify(authUsers?.users?.map(u => ({ id: u.id, email: u.email }))));
}

main().catch(console.error);
