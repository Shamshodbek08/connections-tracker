import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { duePeople, load, supabase, type Data } from './data';
import { AddPage, DuePage, PeoplePage, PersonPage, SettingsPage, TipsPage, WeekPage } from './pages';

interface Store { data: Data; busy: boolean; save: (work: () => Promise<unknown>) => Promise<boolean>; reload: () => Promise<Data> }
const StoreContext = createContext<Store | null>(null);
export const useStore = () => useContext(StoreContext)!;

const readRoute = () => location.hash.replace(/^#\/?/, '') || 'due';
export const go = (route: string) => { location.hash = '/' + route; };

export function App() {
  // undefined = still checking. Nothing private is loaded or shown until there is a session.
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [linkError] = useState(() => new URLSearchParams(location.hash.slice(1)).get('error_description'));
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next);
      if (event === 'SIGNED_IN' && location.hash.includes('access_token')) history.replaceState(null, '', location.pathname);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  if (session === undefined) return <main className="gate"><p className="muted">Opening…</p></main>;
  return session ? <Main key={session.user.id} /> : <Login linkError={linkError} />;
}

function Login({ linkError }: { linkError: string | null }) {
  const [email, setEmail] = useState(''), [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle'), [error, setError] = useState(linkError ? 'That link has expired or was already used. Ask for a new one.' : '');
  async function submit(e: FormEvent) {
    e.preventDefault();
    setState('sending'); setError('');
    const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: location.origin } });
    if (!error) return setState('sent');
    setState('idle');
    setError(error.status === 429 ? 'Too many sign-in emails for now. Please wait and try again.' : /signup|not allowed|not authorized/i.test(error.message) ? "This email can't sign in here." : "Couldn't send the email. Check your connection and try again.");
  }
  return (
    <main className="gate">
      <h1>Connections</h1>
      {state === 'sent'
        ? <><p>Check your inbox at <b>{email}</b> and open the sign-in link.</p><button onClick={() => setState('idle')}>Use another email</button></>
        : <form onSubmit={submit}>
            <label>Email<input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <button className="primary" disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Email me a sign-in link'}</button>
          </form>}
      {error && <p className="error" role="alert">{error}</p>}
    </main>
  );
}

const NAV: [string, string][] = [['due', 'Due'], ['people', 'People'], ['add', 'Add'], ['week', 'This week'], ['tips', 'Tips'], ['settings', 'Settings']];

function Main() {
  const [data, setData] = useState<Data | null>(null), [failed, setFailed] = useState(false), [route, setRoute] = useState(readRoute);
  const [status, setStatus] = useState<{ text: string; kind: 'busy' | 'good' | 'bad' } | null>(null);
  const timer = useRef(0), working = useRef(false);

  const reload = useCallback(async () => { const next = await load(); setData(next); return next; }, []);
  const first = useCallback(() => { setFailed(false); reload().catch((e) => { console.error(e); setFailed(true); }); }, [reload]);
  useEffect(first, [first]);
  useEffect(() => {
    const onHash = () => { setRoute(readRoute()); scrollTo(0, 0); };
    // Coming back to the tab picks up whatever was logged in Telegram meanwhile.
    const onShow = () => { if (document.visibilityState === 'visible' && !working.current) reload().catch((e) => console.error(e)); };
    addEventListener('hashchange', onHash); document.addEventListener('visibilitychange', onShow);
    return () => { removeEventListener('hashchange', onHash); document.removeEventListener('visibilitychange', onShow); };
  }, [reload]);

  // Every change goes through here. The screen only changes after the database has confirmed it.
  const save = useCallback(async (work: () => Promise<unknown>) => {
    if (working.current) return false;
    working.current = true; clearTimeout(timer.current); setStatus({ text: 'Saving…', kind: 'busy' });
    try {
      await work();
      try { await reload(); setStatus({ text: 'Saved ✓', kind: 'good' }); }
      catch (e) { console.error(e); setStatus({ text: 'Saved ✓ Reload the page to see it.', kind: 'good' }); }
      timer.current = window.setTimeout(() => setStatus(null), 2500);
      return true;
    } catch (e) {
      console.error(e);
      setStatus({ text: "Couldn't save. Please try again.", kind: 'bad' });
      timer.current = window.setTimeout(() => setStatus(null), 8000);
      return false;
    } finally { working.current = false; }
  }, [reload]);

  if (!data) {
    return <main className="gate">{failed
      ? <><p>Couldn't load your people. Check your connection.</p><button className="primary" onClick={first}>Try again</button><button onClick={() => supabase.auth.signOut({ scope: 'local' })}>Sign out</button></>
      : <p className="muted">Loading…</p>}</main>;
  }
  const [page, id] = route.split('/'), due = duePeople(data.people).length;
  return (
    <StoreContext.Provider value={{ data, busy: status?.kind === 'busy', save, reload }}>
      <nav>{[NAV.slice(0, 2), NAV.slice(2)].map((group, i) => (
        <div key={i} className={i ? 'nav-side' : 'nav-main'}>
          {group.map(([r, label]) => <a key={r} href={'#/' + r} aria-current={page === r || (r === 'people' && page === 'person') ? 'page' : undefined}>{label}{r === 'due' && due > 0 && <span className="count">{due}</span>}</a>)}
        </div>
      ))}</nav>
      <main>
        {page === 'people' ? <PeoplePage /> : page === 'person' ? <PersonPage key={id} id={id} /> : page === 'add' ? <AddPage /> : page === 'week' ? <WeekPage /> : page === 'tips' ? <TipsPage /> : page === 'settings' ? <SettingsPage /> : <DuePage />}
      </main>
      <div className={`status ${status?.kind ?? ''}`} role="status" aria-live="polite">{status?.text}</div>
    </StoreContext.Provider>
  );
}
