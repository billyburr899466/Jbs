import { createClient } from '@supabase/supabase-js';
import { timeClock } from '../../../lib/time-clock.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
function handler(request) {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const db = url && key ? createClient(url, key, { auth: {
    persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
  } }) : null;
  return timeClock(request, db);
}
export const GET = handler;
export const POST = handler;
