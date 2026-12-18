'use client';

import { useEffect, useRef, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import styles from '../time-clock/time-clock.module.css';

export default function CrewPasswordSetup() {
  const token = useRef('');
  const client = useRef(null);
  const verified = useRef(false);
  const pending = useRef(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const value = new URLSearchParams(location.hash.slice(1)).get('setup') || '';
    if (/^[A-Za-z0-9_-]{32,200}$/.test(value)) {
      token.current = value;
      history.replaceState(history.state, '', location.pathname);
    }
    setReady(Boolean(token.current));
    if (!token.current) setError('Open the setup link from your email. If it has expired, ask a JB’s owner for a new one.');
  }, []);

  async function save(event) {
    event.preventDefault();
    if (pending.current || !token.current) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password'));
    setError('');
    if (password !== form.get('confirm')) { setError('The passwords do not match.'); return; }
    if (password.length < 12 || new TextEncoder().encode(password).length > 72 || !password.trim()) {
      setError('Use at least 12 characters and no more than 72 bytes.'); return;
    }
    pending.current = true;
    setBusy(true);
    try {
      client.current ??= createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://bjmdtxxlzzhxskxkllvt.supabase.co',
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_UlU-Bo7t_Hv9lypvIjm9qQ_HaO65V9a',
        { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'jbs-short-lived-crew-setup' } },
      );
      // Don't redeem the one-time email token until the user submits the form.
      if (!verified.current) {
        const result = await client.current.auth.verifyOtp({ token_hash: token.current, type: 'recovery' });
        if (result.error || !result.data.session) {
          setError('This setup link is no longer valid. Ask a JB’s owner for a new one.');
          return;
        }
        verified.current = true;
      }
      const result = await client.current.auth.updateUser({ password });
      if (result.error) {
        setError('That password could not be saved. Choose a different password and try again.');
        return;
      }
      token.current = '';
      setSaved(true);
      await client.current.auth.signOut({ scope: 'local' }).catch(() => {});
    } catch {
      setError('Could not connect. Try again.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return <main className={styles.shell}>
    <header className={styles.head}>
      <div className={styles.mark} aria-hidden="true">JB</div>
      <div><p className={styles.brand}>JB’s Universal Renovations</p><h1>Crew password setup</h1></div>
    </header>
    <section className={styles.card}>
      {saved ? <>
        <h2>Your password is saved</h2>
        <p><a href="/crew/time-clock">Sign in to Time Clock</a> with your email and new password.</p>
      </> : <>
        <h2>Choose your password</h2>
        {error && <p role="alert">{error}</p>}
        {ready && <form onSubmit={save}>
          <label>New password<input name="password" type="password" autoComplete="new-password" minLength={12} required /></label>
          <label>Confirm new password<input name="confirm" type="password" autoComplete="new-password" minLength={12} required /></label>
          <button className={styles.primary} disabled={busy} type="submit">{busy ? 'Saving…' : 'Save password'}</button>
        </form>}
      </>}
    </section>
  </main>;
}
