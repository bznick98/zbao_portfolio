import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, LoaderCircle } from 'lucide-react';
import { HousePasswordError, unlockLiveHouse } from '../lib/livehouse-release';
import './livehouse.css';

export function LiveHouse() {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [passwordError, setPasswordError] = useState(false);
  const [page, setPage] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    const { overflow } = document.documentElement.style;
    document.documentElement.style.overflow = 'hidden';
    return () => { document.documentElement.style.overflow = overflow; request.current?.abort(); };
  }, []);

  async function enter(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !password) return;
    const controller = request.current = new AbortController();
    setBusy(true); setError(''); setPasswordError(false);
    try {
      const unlocked = await unlockLiveHouse(password, controller.signal);
      setPassword(''); setPage(unlocked);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'Unable to open LiveHouse. Please try again.');
      setPasswordError(err instanceof HousePasswordError);
      input.current?.focus(); input.current?.select();
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }

  return (
    <section className="house-page" aria-label="LiveHouse">
      {page ? <iframe className="house-frame" srcDoc={page} title="LiveHouse" allow="fullscreen" allowFullScreen /> : (
        <>
          <a className="house-back" href="#home" aria-label="Back to home"><ArrowLeft size={20} aria-hidden="true" /></a>
          <form className="house-form" onSubmit={enter} aria-busy={busy}>
            <h1 className="livehouse-name">LiveHouse</h1>
            <label htmlFor="livehouse-password" className="house-sr-only">Password / 访问密码</label>
            <div className="house-password-row">
              <input id="livehouse-password" ref={input} type="password" inputMode="numeric" autoComplete="current-password"
                value={password} onChange={e => setPassword(e.target.value)} required maxLength={128} disabled={busy}
                aria-invalid={passwordError || undefined} aria-describedby={error ? 'livehouse-error' : undefined} placeholder="Password" />
              <button type="submit" className="house-enter" disabled={busy || !password} aria-label="Open LiveHouse">
                {busy ? <LoaderCircle className="house-spinner" size={20} aria-hidden="true" /> : <ArrowRight size={20} aria-hidden="true" />}
              </button>
            </div>
            <p className="house-sr-only" role="status">{busy ? 'Opening LiveHouse…' : ''}</p>
            {error && <p id="livehouse-error" className="house-error" role="alert">{error}</p>}
          </form>
        </>
      )}
    </section>
  );
}
