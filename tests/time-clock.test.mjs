import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { workDayBounds } from '../lib/clock-day.mjs';
import { timeClock } from '../lib/time-clock.mjs';

const alice = '00000000-0000-4000-8000-000000000001';
const bob = '00000000-0000-4000-8000-000000000002';
const owner = '00000000-0000-4000-8000-000000000003';
const customer = '00000000-0000-4000-8000-000000000004';

const onboardingToken = 'test.' + Buffer.from(JSON.stringify({
  app_metadata: { jbs_password_setup: {} },
})).toString('base64url') + '.sig';
const tempForTest = 'temporary-test-password';

function fixture(shifts = [], { setup = false, expired = false } = {}) {
  const rows = {
    jbs_clock_crew: [{ email: 'alice@example.com', name: 'Alice', active: true }, { email: 'bob@example.com', name: 'Bob', active: true }],
    jbs_clock_shifts: [...shifts],
  };
  const people = {
    alice: { id: alice, email: 'alice@example.com' },
    bob: { id: bob, email: 'bob@example.com' },
    owner: { id: owner, email: 'billyburr89@gmail.com' },
    jeremiah: { id: '00000000-0000-4000-8000-000000000005', email: 'jeremiahgrider24@gmail.com' },
    customer: { id: customer, email: 'customer@example.com', user_metadata: { role: 'owner' } },
    unverified: { id: owner, email: 'billyburr89@gmail.com', email_confirmed_at: null },
  };
  if (setup) {
    people[onboardingToken] = people.alice;
    people.alice.app_metadata = { jbs_password_setup: {
      expires_at: new Date(Date.now() + (expired ? -60_000 : 60_000)).toISOString(),
      temporary_hash: createHash('sha256').update(tempForTest).digest('hex'),
    } };
  }
  const db = {
    auth: {
      getUser: async token => ({ data: { user: people[token] ? { email_confirmed_at: '2026-01-01', ...people[token] } : null } }),
      admin: { updateUserById: async (id, info) => {
        assert.equal(id, alice);
        assert.equal(info.password, 'independent-worker-chosen-password');
        assert.equal(info.app_metadata.jbs_password_setup, null);
        people.alice.app_metadata = info.app_metadata;
        return { data: { user: people.alice } };
      } },
    },
    from(table) {
      let one = false, op, values;
      const filters = [];
      const query = {
        select() { return this; },
        eq(key, value) { filters.push(row => row[key] === value); return this; },
        lt(key, value) { filters.push(row => row[key] < value); return this; },
        or(clause) {
          const bound = clause.replace('clock_out.is.null,clock_out.gt.', '');
          filters.push(row => row.clock_out === null || row.clock_out > bound);
          return this;
        },
        is(key, value) { return this.eq(key, value); },
        maybeSingle() { one = true; return this; },
        single() { one = true; return this; },
        limit() { return this; },
        order() { return this; },
        insert(value) { op = 'insert'; values = value; return this; },
        update(value) { op = 'update'; values = value; return this; },
        upsert(value) { op = 'upsert'; values = value; return this; },
        then(resolve) {
          const records = rows[table];
          if (op === 'insert') {
            if (records.some(row => row.user_id === values.user_id && row.clock_out === null)) return resolve({ error: { code: '23505' } });
            const row = { ...values, id: crypto.randomUUID(), clock_in: new Date().toISOString(), clock_out: null };
            records.push(row);
            return resolve({ data: row });
          }
          if (op === 'upsert') {
            const index = records.findIndex(row => row.email === values.email);
            if (index === -1) records.push(values); else records[index] = values;
            return resolve({ data: null });
          }
          const found = records.filter(row => filters.every(filter => filter(row)));
          if (op === 'update') found.forEach(row => Object.assign(row, values));
          return resolve({ data: one ? found[0] ?? null : found });
        },
      };
      return query;
    },
  };
  return (token, body, query = "") => timeClock(new Request('https://example.com/api/time-clock' + query, {
    method: body ? 'POST' : 'GET', headers: token ? { Authorization: 'Bearer ' + token } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
  }), db);
}

test('verified owner and approved crew only; no customer metadata escalation', async () => {
  const request = fixture();
  assert.equal((await request()).status, 401);
  assert.equal((await request('unverified')).status, 401);
  assert.equal((await request('customer')).status, 403);
  assert.equal((await request('alice', { action: 'save-crew', email: 'customer@example.com', name: 'Customer', active: true })).status, 403);
  assert.equal((await request('owner', { action: 'save-crew', email: 'customer@example.com', name: 'Crew', active: true })).status, 200);
  assert.equal((await request('customer')).status, 200);
  assert.equal((await request('owner', { action: 'save-crew', email: 'customer@example.com', name: 'Crew', active: false })).status, 200);
  assert.equal((await request('customer', { action: 'clock-in' })).status, 403);
});

test('one open shift, identity-bound clock-out, private history and owner overview', async () => {
  const request = fixture();
  const punch = await request('alice', { action: 'clock-in', user_id: bob, clock_in: '2000-01-01' });
  assert.equal(punch.status, 201);
  const { shift } = await punch.json();
  assert.equal(shift.email, 'alice@example.com');
  assert.ok(Date.parse(shift.clock_in) > Date.parse('2020-01-01'));
  assert.equal((await request('alice', { action: 'clock-in' })).status, 409);
  assert.equal((await request('bob', { action: 'clock-out', shiftId: shift.id })).status, 409);
  const coworker = await (await request('bob')).json();
  assert.deepEqual(coworker.history, []);
  assert.equal(coworker.company, undefined);
  const overview = await (await request('owner')).json();
  assert.equal(overview.company[0].id, shift.id);
  const closed = await request('alice', { action: 'clock-out', shiftId: shift.id });
  assert.equal(closed.status, 200);
  assert.ok((await closed.json()).shift.clock_out);
  assert.equal((await request('alice', { action: 'clock-out', shiftId: shift.id })).status, 409);
  const end = await request('alice');
  assert.match(end.headers.get('cache-control'), /no-store/);
  assert.equal((await end.json()).open, null);
});

test('navigation capability only reports approval, never timesheet data', async () => {
  const request = fixture();
  for (const [user, allowed] of [['alice', true], ['customer', false], ['owner', true]]) {
    const result = await request(user, undefined, '?view=access');
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { allowed });
    assert.match(result.headers.get('cache-control'), /no-store/);
  }
  assert.equal((await request(null, undefined, '?view=access')).status, 401);
});

test('both owners can look up one another and crew by Eastern work date; workers cannot', async () => {
  const shifts = [
    { email: 'alice@example.com', clock_in: '2026-03-08T04:00:00.000Z', clock_out: '2026-03-08T08:00:00.000Z' },
    { email: 'bob@example.com', clock_in: '2026-03-08T12:00:00.000Z', clock_out: '2026-03-08T17:00:00.000Z' },
    { email: 'alice@example.com', clock_in: '2026-03-08T16:00:00.000Z', clock_out: null },
    { email: 'alice@example.com', clock_in: '2026-03-09T04:00:00.000Z', clock_out: '2026-03-09T05:00:00.000Z' },
    { email: 'billyburr89@gmail.com', clock_in: '2026-03-08T10:00:00.000Z', clock_out: '2026-03-08T12:00:00.000Z' },
    { email: 'jeremiahgrider24@gmail.com', clock_in: '2026-03-08T10:00:00.000Z', clock_out: '2026-03-08T11:00:00.000Z' },
  ];
  const request = fixture(shifts);
  const day = '?view=day&date=2026-03-08';
  assert.deepEqual(workDayBounds('2026-03-08'), { start: '2026-03-08T05:00:00.000Z', end: '2026-03-09T04:00:00.000Z' });
  assert.deepEqual(workDayBounds('2026-11-01'), { start: '2026-11-01T04:00:00.000Z', end: '2026-11-02T05:00:00.000Z' });
  const aliceDay = await (await request('owner', undefined, day + '&email=alice@example.com')).json();
  assert.equal(aliceDay.minutes, 180);
  assert.equal(aliceDay.shifts.length, 2);
  assert.equal(aliceDay.shifts[1].milliseconds, null);
  assert.equal((await (await request('jeremiah', undefined, day + '&email=billyburr89@gmail.com')).json()).minutes, 120);
  assert.equal((await (await request('owner', undefined, day + '&email=jeremiahgrider24@gmail.com')).json()).minutes, 60);
  assert.equal((await request('alice', undefined, day)).status, 403);
  assert.equal((await request('customer', undefined, day)).status, 403);
  assert.equal((await request('owner', undefined, '?view=day&date=2026-02-30')).status, 400);
  assert.equal((await request('owner', undefined, '?view=day&date=2099-12-31')).status, 400);
});


test('first sign-in only allows password setup, and old session cannot clock in', async () => {
  const request = fixture([], { setup: true });
  assert.deepEqual(await (await request(onboardingToken)).json(), { passwordSetupRequired: true });
  assert.equal((await request(onboardingToken, { action: 'clock-in' })).status, 403);
  assert.equal((await request(onboardingToken, { action: 'set-first-password', password: tempForTest })).status, 400);
  assert.equal((await request(onboardingToken, { action: 'set-first-password', password: 'short' })).status, 400);
  const body = { action: 'set-first-password', password: 'independent-worker-chosen-password' };
  assert.deepEqual(await (await request(onboardingToken, body)).json(), { passwordSaved: true });
  assert.equal((await request(onboardingToken, { action: 'clock-in' })).status, 401);
  assert.equal((await request(onboardingToken, body)).status, 401);
  assert.equal((await request('alice')).status, 200);
  assert.equal((await request('bob', body)).status, 400);
});

test('expired temporary credentials cannot be used to set a password or clock in', async () => {
  const request = fixture([], { setup: true, expired: true });
  assert.equal((await request(onboardingToken)).status, 403);
  assert.equal((await request(onboardingToken, { action: 'clock-in' })).status, 403);
});
