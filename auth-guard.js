const RideAuth = {
  key: 'sicc-ride-auth-session', refreshing: null,
  read() { try { return JSON.parse(RideSessionStore.getItem(this.key)); } catch { return null; } },
  async session() {
    const session = this.read();
    if (!session?.access_token) throw new Error('Sign in again to continue.');
    let expires = 0;
    try { expires = JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp; } catch {}
    if (expires * 1000 > Date.now() + 60000 && session.user?.id) return session;
    if (!session.refresh_token) throw new Error('Sign in again to continue.');
    if (!this.refreshing) {
      const original = session.access_token;
      const config = window.SICC_RIDE_SUPABASE;
      this.refreshing = fetch(`${config.url}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST', signal: AbortSignal.timeout(15000),
        headers: { apikey: config.anonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: session.refresh_token })
      }).then(async response => {
        if (!response.ok) throw Object.assign(new Error('Sign in again to continue.'), { status: response.status });
        const next = await response.json();
        if (this.read()?.access_token !== original) throw new Error('Account changed. Reload Ride.');
        RideSessionStore.setItem(this.key, JSON.stringify(next)); return next;
      }).finally(() => { this.refreshing = null; });
    }
    return this.refreshing;
  },
  async verify() {
    const session = await this.session();
    const config = window.SICC_RIDE_SUPABASE;
    const response = await fetch(`${config.url}/auth/v1/user`, {
      signal: AbortSignal.timeout(15000),
      headers: { apikey: config.anonKey, Authorization: `Bearer ${session.access_token}` }
    });
    if (!response.ok) throw Object.assign(new Error('Sign in again to continue.'), { status: response.status });
    const user = await response.json();
    if (this.read()?.access_token !== session.access_token) throw new Error('Account changed. Reload Ride.');
    session.user = user; RideSessionStore.setItem(this.key, JSON.stringify(session));
    return session;
  },
  // No signal or a server that is down says nothing about the sign-in itself.
  unreachable(error) {
    return ['TypeError', 'TimeoutError', 'AbortError'].includes(error?.name)
      || error?.status >= 500 || error?.status === 429;
  },
  // The app stays locked; the rider gets a retry instead of a sign-in form that cannot work.
  showRetry() {
    // index.html hides the page until sign-in is checked, so this box turns itself visible.
    const box = document.createElement('div');
    box.id = 'rideNoSignal';
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Cannot reach RIDE');
    box.style.cssText = 'visibility:visible;position:fixed;inset:0;z-index:100000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center;background:#111;color:#fff;font:18px/1.4 system-ui,sans-serif';
    const title = document.createElement('strong');
    title.textContent = 'Can\u2019t reach RIDE';
    const text = document.createElement('p');
    text.textContent = 'Check your signal, then try again. You have not been signed out.';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Try again';
    retry.style.cssText = 'min-height:48px;min-width:200px;border:0;border-radius:8px;background:#ff6b1a;color:#111;font:700 18px system-ui,sans-serif';
    retry.addEventListener('click', () => location.reload());
    box.append(title, text, retry);
    document.body.append(box);
    retry.focus();
    window.addEventListener('online', () => location.reload(), { once: true });
  }
};
// A password reset or invite link can land on the app instead of the sign-in page
// (an older email, or a server that ignores redirect_to). Pass it on with its token;
// otherwise the rider is bounced to a plain sign-in and cannot set a password.
const passwordLink = /^#(?=.*access_token=)(?=(.*&)?type=(recovery|invite)(&|$))/.test(location.hash || '');
RideAuth.ready = passwordLink
  ? Promise.resolve(location.replace(`auth.html?mode=invite${location.hash}`) || null)
  : RideAuth.verify().catch(error => {
    if (RideAuth.unreachable(error)) RideAuth.showRetry();
    else location.replace('auth.html');
    return null;
  });
