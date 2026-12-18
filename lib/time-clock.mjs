import { createHash } from 'node:crypto';
import { summarizeDay, workDayBounds, workDate } from './clock-day.mjs';

const OWNERS = new Map([
  ['billyburr89@gmail.com', 'Billy'],
  ['jeremiahgrider24@gmail.com', 'Jeremiah'],
]);
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const emailFormat = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const shiftColumns = 'id,name,email,clock_in,clock_out';
export const clockJson = (data, status = 200) => Response.json(data, { status, headers: {
  'Cache-Control': 'private, no-store, max-age=0', 'Vary': 'Authorization',
  'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff',
} });
const fail = (message, status) => clockJson({ error: message }, status);
const read = ({ data, error }) => { if (error) throw error; return data; };

// Only read claims after Auth has validated the exact same token. A session
// issued for password setup must not become a normal session after rotation.
function setupToken(token) {
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return claims.app_metadata?.jbs_password_setup != null;
  } catch { return false; }
}

export async function timeClock(request, db) {
  const match = /^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization') || '');
  if (!match) return fail('Sign in to open the time clock.', 401);
  if (!db) return fail('Time clock storage is not configured.', 503);
  try {
    const { data, error } = await db.auth.getUser(match[1]);
    const user = data?.user;
    if (error || !user?.email_confirmed_at || !user.email || !uuid.test(user.id)) {
      return fail('Sign in with a verified JB’s account.', 401);
    }
    const email = user.email.toLowerCase();
    const crew = db.from('jbs_clock_crew');
    const shifts = db.from('jbs_clock_shifts');
    const owner = OWNERS.has(email);
    const member = owner ? { name: OWNERS.get(email), active: true } :
      read(await crew.select('name,active').eq('email', email).maybeSingle());
    const setup = user.app_metadata?.jbs_password_setup;
    const body = request.method === 'POST' ? await request.json().catch(() => null) : null;
    if (setup != null) {
      if (owner || !member?.active) return fail('This account is not eligible for crew password setup.', 403);
      if (!(Date.parse(setup.expires_at) > Date.now())) {
        return fail('Your temporary password expired. Ask a JB’s owner for a new one.', 403);
      }
      if (request.method === 'GET') return clockJson({ passwordSetupRequired: true });
      if (body?.action !== 'set-first-password') return fail('Choose a new password first.', 403);
      const password = body.password;
      if (typeof password !== 'string' || password.length < 12 ||
          Buffer.byteLength(password, 'utf8') > 72 || !password.trim()) {
        return fail('Use at least 12 characters for your new password.', 400);
      }
      if (createHash('sha256').update(password).digest('hex') === setup.temporary_hash) {
        return fail('Pick a password different from the temporary one.', 400);
      }
      const result = await db.auth.admin.updateUserById(user.id, {
        password, app_metadata: { jbs_password_setup: null },
      });
      if (result.error) return fail('Could not save that password. Try a different one.', 400);
      return clockJson({ passwordSaved: true });
    }
    if (setupToken(match[1])) return fail('Sign in with your new password.', 401);
    const params = new URL(request.url).searchParams;
    if (request.method === 'GET' && params.get('view') === 'access') return clockJson({ allowed: Boolean(member?.active) });
    if (request.method === 'GET' && params.get('view') === 'day') {
      if (!owner) return fail('Only JB’s owners can view crew timesheets.', 403);
      const day = workDayBounds(params.get('date') || '');
      const person = (params.get('email') || '').toLowerCase();
      if (!day || params.get('date') > workDate() || (person && (person.length > 254 || !emailFormat.test(person)))) {
        return fail('Choose a valid date and crew member.', 400);
      }
      let query = shifts.select(shiftColumns, { count: 'exact' }).lt('clock_in', day.end)
        .or('clock_out.is.null,clock_out.gt.' + day.start);
      if (person) query = query.eq('email', person);
      const result = await query.order('clock_in').limit(1000);
      const rows = read(result);
      if (result.count > rows.length) return fail('Too many shifts for one view. Select a worker.', 422);
      return clockJson(summarizeDay(rows, day));
    }
    if (!member?.active) return fail('An owner needs to enable time clock access for this email.', 403);
    if (request.method === 'GET') {
      const [open, history, company, roster] = await Promise.all([
        shifts.select(shiftColumns).eq('user_id', user.id).is('clock_out', null).maybeSingle(),
        db.from('jbs_clock_shifts').select(shiftColumns).eq('user_id', user.id).order('clock_in', { ascending: false }).limit(100),
        owner ? db.from('jbs_clock_shifts').select(shiftColumns).order('clock_in', { ascending: false }).limit(200) : null,
        owner ? db.from('jbs_clock_crew').select('name,email,active').order('name') : null,
      ]);
      return clockJson({ owner, name: member.name, open: read(open), history: read(history),
        ...(owner ? { company: read(company), roster: read(roster), owners: [...OWNERS].map(([email, name]) => ({ email, name })) } : {}) });
    }
    if (!body || typeof body !== 'object') return fail('Invalid time clock request.', 400);
    if (body.action === 'clock-in') {
      const result = await shifts.insert({ user_id: user.id, email, name: member.name }).select(shiftColumns).single();
      if (result.error?.code === '23505') return fail('You’re already clocked in. Refresh to see the active shift.', 409);
      return clockJson({ shift: read(result) }, 201);
    }
    if (body.action === 'clock-out') {
      if (typeof body.shiftId !== 'string' || !uuid.test(body.shiftId)) return fail('Select your active shift.', 400);
      const closed = read(await shifts.update({ clock_out: new Date().toISOString() })
        .eq('user_id', user.id).eq('id', body.shiftId).is('clock_out', null).select(shiftColumns).maybeSingle());
      return closed ? clockJson({ shift: closed }) : fail('That shift is no longer open. Refresh to see your current status.', 409);
    }
    if (body.action === 'save-crew') {
      if (!owner) return fail('Only JB’s owners can manage crew access.', 403);
      const target = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (target.length > 254 || !emailFormat.test(target) || OWNERS.has(target) ||
          !name || name.length > 80 || typeof body.active !== 'boolean') return fail('Enter a name and a valid crew email.', 400);
      read(await crew.upsert({ email: target, name, active: body.active }, { onConflict: 'email' }));
      return clockJson({ saved: true });
    }
    return fail('Unknown time clock action.', 400);
  } catch (error) {
    console.error('[time-clock]', error?.code || error?.name);
    return fail('Time clock storage is unavailable. Your punch wasn’t confirmed; refresh before trying again.', 503);
  }
}
