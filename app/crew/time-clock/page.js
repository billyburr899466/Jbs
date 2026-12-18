'use client';

import { useEffect, useRef, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import styles from './time-clock.module.css';

let client;
function authClient() {
  client ??= createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://bjmdtxxlzzhxskxkllvt.supabase.co',
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_UlU-Bo7t_Hv9lypvIjm9qQ_HaO65V9a',
  );
  return client;
}
const when = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });
function duration(start, end) {
  const minutes = Math.max(0, Math.floor((new Date(end) - new Date(start)) / 60000));
  return Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm';
}

async function requestClock(body) {
  const { data: { session } } = await authClient().auth.getSession();
  if (!session?.access_token) return null;
  const response = await fetch('/api/time-clock', {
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
    {shift.clock_out && <strong>{duration(shift.clock_in, shift.clock_out)}</strong>}
  </li>)}</ul>;
}

export default function TimeClock() {
  const [data, setData] = useState(null);
  const [signedIn, setSignedIn] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [crewFilter, setCrewFilter] = useState('');
  const pending = useRef(true);

  async function refresh() {
    const { data: { session } } = await authClient().auth.getSession();
    setSignedIn(Boolean(session));
    setData(null);
    if (session) setData(await requestClock());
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
    {data && <>
      <section className={styles.card}>
        <p className={styles.eyebrow}>{data.name}</p>
        <h2>{data.open ? 'You’re clocked in' : 'You’re clocked out'}</h2>
        <p>{data.open ? 'Started ' + when.format(new Date(data.open.clock_in)) : 'Tap below when you start working.'}</p>
        <button className={styles.primary} disabled={busy} type="button" onClick={punch}>{data.open ? 'Clock out' : 'Clock in'}</button>
      </section>
      <section className={styles.card}><h2>My shifts</h2><ShiftList rows={data.history} /></section>
      {data.owner && <>
        <section className={styles.card}>
          <h2>Crew timesheets</h2><p>Latest {data.company.length} recorded shifts.</p>
          <label>Filter by name or email<input value={crewFilter} onChange={event => setCrewFilter(event.target.value)} /></label>
          <ShiftList company rows={data.company.filter(row => (row.name + ' ' + row.email).toLowerCase().includes(crewFilter.trim().toLowerCase()))} />
        </section>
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
