'use client';

import { useEffect, useRef, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { workDate } from '../../../lib/clock-day.mjs';
import styles from './time-clock.module.css';

let client;
function authClient() {
  client ??= createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://bjmdtxxlzzhxskxkllvt.supabase.co',
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_UlU-Bo7t_Hv9lypvIjm9qQ_HaO65V9a',
  );
  return client;
}
const when = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Indiana/Indianapolis' });
function duration(start, end) {
  const minutes = Math.max(0, Math.floor((new Date(end) - new Date(start)) / 60000));
  return formatMinutes(minutes);
}
function formatMinutes(minutes) {
  return Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm';
}

async function requestClock(body, query = '', signal) {
  const { data: { session } } = await authClient().auth.getSession();
  if (!session?.access_token) return null;
  const response = await fetch('/api/time-clock' + query, {
    signal,
    method: body ? 'POST' : 'GET', cache: 'no-store',
    headers: { Authorization: 'Bearer ' + session.access_token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Time clock is unavailable.');
  return data;
}

function ShiftList({ rows, company = false }) {
  if (!rows.length) return <p className={styles.muted}>No shifts yet.</p>;
  return <ul className={styles.list}>{rows.map(shift => <li key={shift.id}>
    <div>{company && <strong title={shift.email}>{shift.name}</strong>}
      <span>{when.format(new Date(shift.clock_in))}</span>
      <small>{shift.clock_out ? 'Out ' + when.format(new Date(shift.clock_out)) : 'Still on the clock'}</small>
    </div>
    {shift.clock_out && <strong>{shift.milliseconds == null ? duration(shift.clock_in, shift.clock_out) : formatMinutes(Math.floor(shift.milliseconds / 60000))}</strong>}
  </li>)}</ul>;
}

function CrewTimesheets({ data }) {
  const [date, setDate] = useState(() => workDate());
  const [email, setEmail] = useState('');
  const [nameFilter, setNameFilter] = useState('');
  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);
  const { company } = data;
  const people = [...new Map([...company, ...data.roster, ...data.owners]
    .map(person => [person.email, person])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const selected = people.find(person => person.email === email);
  const search = nameFilter.trim().toLowerCase();
  const visible = people.filter(person => (person.name + ' ' + person.email).toLowerCase().includes(search));
  useEffect(() => {
    if (!date) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ view: 'day', date, ...(email ? { email } : {}) });
    requestClock(undefined, '?' + query.toString(), controller.signal).then(output => {
      if (!controller.signal.aborted) setResult({ date, email, company, revision,
        output, error: output ? '' : 'Sign in again to see timesheets.' });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ date, email, company, revision, error: error.message });
    });
    return () => controller.abort();
  }, [date, email, company, revision]);
  const view = result?.date === date && result?.email === email &&
    result?.company === company && result?.revision === revision ? result : null;
  return <section className={styles.card}>
    <h2>Crew timesheets</h2>
    <label>Work date<input type="date" min="2000-01-01" max={workDate()} value={date}
      onChange={event => setDate(event.target.value)} /></label>
    <label>Find a crew member<input type="search" value={nameFilter}
      onChange={event => setNameFilter(event.target.value)} placeholder="Name or email" /></label>
    <div className={styles.personButtons} aria-label="Filter timesheets by worker">
      <button type="button" aria-pressed={!email} onClick={() => setEmail('')}>All crew</button>
      {visible.map(person => <button type="button" key={person.email} aria-pressed={email === person.email}
        title={person.email} onClick={() => setEmail(person.email)}>
        {person.name}{people.filter(other => other.name === person.name).length > 1 ? ' (' + person.email + ')' : ''}
      </button>)}
    </div>
    {search && !visible.length && <p className={styles.muted}>No matching crew members.</p>}
    <div className={styles.totals}>
      <strong>{selected?.name || 'All crew'}</strong>
      <button type="button" onClick={() => setRevision(n => n + 1)}>Refresh hours</button>
    </div>
    <div aria-live="polite">
      {!date ? <p>Choose a work date.</p> : !view ? <p>Loading hours…</p> : view.error ? <p role="alert">{view.error}</p> : <>
        <p><strong>{formatMinutes(view.output.minutes)}</strong> logged on this date</p>
        <p className={styles.muted}>Eastern Time. Open shifts are not included in the total.</p>
        <ShiftList rows={view.output.shifts} company={!email} />
      </>}
    </div>
  </section>;
}

export default function TimeClock() {
  const [data, setData] = useState(null);
  const [passwordSetup, setPasswordSetup] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const pending = useRef(true);

  async function refresh() {
    const { data: { session } } = await authClient().auth.getSession();
    setSignedIn(Boolean(session));
    setData(null);
    setPasswordSetup(false);
    if (session) {
      const result = await requestClock();
      if (result?.passwordSetupRequired) setPasswordSetup(true);
      else setData(result);
    }
  }
  async function run(action) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try { await action(); }
    catch (err) { setError(err.message || 'Could not connect. Try again.'); }
    finally { pending.current = false; setBusy(false); }
  }

  useEffect(() => {
    pending.current = false;
    run(refresh);
  }, []);

  async function signIn(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    await run(async () => {
      const result = await authClient().auth.signInWithPassword({
        email: String(fields.get('email')).trim(), password: String(fields.get('password')),
      });
      if (result.error) throw new Error('Could not sign in. Check your verified JB’s email and password.');
      await refresh();
    });
  }
  async function setFirstPassword(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get('password'));
    await run(async () => {
      if (password !== fields.get('confirmPassword')) throw new Error('The passwords do not match.');
      const { data: { session } } = await authClient().auth.getSession();
      if (!session?.user?.email) { await refresh(); return; }
      const result = await requestClock({ action: 'set-first-password', password });
      if (!result?.passwordSaved) throw new Error('Could not save your password. Try again.');
      // Establish a fresh session using the worker's new password, not the
      // earlier access token issued for the temporary credential.
      const { error } = await authClient().auth.signInWithPassword({ email: session.user.email, password });
      if (error) await authClient().auth.signOut({ scope: 'local' });
      await refresh();
      setMessage(error ? 'Password saved. Sign in with your new password.' : 'Your new password is saved.');
    });
  }
  async function punch() {
    await run(async () => {
      const out = Boolean(data?.open);
      const result = await requestClock(out ? { action: 'clock-out', shiftId: data.open.id } : { action: 'clock-in' });
      if (!result?.shift) { await refresh(); return; }
      const shift = result.shift;
      setData(old => old ? { ...old, open: out ? null : shift,
        history: [shift, ...old.history.filter(entry => entry.id !== shift.id)].slice(0, 100),
        ...(old.owner ? { company: [shift, ...old.company.filter(entry => entry.id !== shift.id)]
          .sort((a, b) => Date.parse(b.clock_in) - Date.parse(a.clock_in)).slice(0, 200) } : {}),
      } : old);
      setMessage(out ? 'Clock-out recorded.' : 'Clock-in recorded.');
    });
  }
  async function saveCrew(fields, active) {
    await run(async () => {
      const result = await requestClock({ action: 'save-crew', ...fields, active });
      if (!result?.saved) { await refresh(); return; }
      await refresh();
      setMessage(active ? 'Crew access enabled.' : 'Crew access paused.');
    });
  }

  return <main className={styles.shell}>
    <header className={styles.head}>
      <div className={styles.mark} aria-hidden="true">JB</div>
      <div><p className={styles.brand}>JB’s Universal Renovations</p><h1>Crew Time Clock</h1></div>
    </header>
    <div className={styles.notice} aria-live="polite">{error || message || (busy ? 'Working…' : '')}</div>
    {!signedIn && !busy && <section className={styles.card}>
      <h2>Crew sign-in</h2><p>Use your verified JB’s app account. An owner must enable crew access for your email.</p>
      <form onSubmit={signIn}>
        <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        <button className={styles.primary} type="submit">Sign in</button>
      </form><p><a href="/portal">Create an app account or reset your password</a></p>
    </section>}
    {signedIn && <div className={styles.controls}>
      <button type="button" disabled={busy} onClick={() => run(refresh)}>Refresh</button>
      <button type="button" disabled={busy} onClick={() => run(async () => {
        await authClient().auth.signOut({ scope: 'local' });
        await refresh();
      })}>Sign out</button>
    </div>}
    {passwordSetup && <section className={styles.card}>
      <h2>Choose your new password</h2>
      <p>This is your first sign-in. Save your own password to open Time Clock.</p>
      <form onSubmit={setFirstPassword}>
        <label>New password<input name="password" type="password" autoComplete="new-password" minLength={12} required /></label>
        <label>Confirm new password<input name="confirmPassword" type="password" autoComplete="new-password" minLength={12} required /></label>
        <button className={styles.primary} type="submit" disabled={busy}>Save password</button>
      </form>
    </section>}
    {data && <>
      <section className={styles.card}>
        <p className={styles.eyebrow}>{data.name}</p>
        <h2>{data.open ? 'You’re clocked in' : 'You’re clocked out'}</h2>
        <p>{data.open ? 'Started ' + when.format(new Date(data.open.clock_in)) : 'Tap below when you start working.'}</p>
        <button className={styles.primary} disabled={busy} type="button" onClick={punch}>{data.open ? 'Clock out' : 'Clock in'}</button>
      </section>
      <section className={styles.card}><h2>My shifts</h2><ShiftList rows={data.history} /></section>
      {data.owner && <>
        <CrewTimesheets data={data} />
        <section className={styles.card}>
          <h2>Crew access</h2>
          <p>Add the email the worker uses for their JB’s app account, then share this time clock link with them. No invitation is sent automatically.</p>
          <form onSubmit={event => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            saveCrew({ name: fields.get('name'), email: fields.get('email') }, true);
          }}>
            <label>Name<input name="name" required maxLength={80} /></label>
            <label>Email<input name="email" type="email" required maxLength={254} /></label>
            <button type="submit" disabled={busy}>Enable crew access</button>
          </form>
          <ul className={styles.list}>{data.roster.map(member => <li key={member.email}>
            <div><strong>{member.name}</strong><small>{member.email} · {member.active ? 'Enabled' : 'Paused'}</small></div>
            <button type="button" disabled={busy} onClick={() => saveCrew({ name: member.name, email: member.email }, !member.active)}>{member.active ? 'Pause' : 'Enable'}</button>
          </li>)}</ul>
        </section>
      </>}
    </>}
    {data && <nav className={styles.bottomNav} aria-label="Crew navigation">
      <a href="/portal">Home</a>
      <a href="/crew/time-clock" aria-current="page">Time Clock</a>
    </nav>}
  </main>;
}
