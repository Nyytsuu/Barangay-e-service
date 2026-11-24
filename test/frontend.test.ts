import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { readConfig } from '../src/config.ts';

test('frontend and all its modules are served with security headers without exposing private files', async () => {
  const app = await buildApp({ config: readConfig({ NODE_ENV: 'test', DATABASE_PATH: ':memory:', JWT_SECRET: 'frontend-route-test-secret-'.repeat(3) }), logger: false });
  try {
    const home = await app.inject('/');
    assert.equal(home.statusCode, 200, home.body);
    assert.match(home.headers['content-type'] as string, /^text\/html/);
    assert.match(home.body, /<script type="module" src="\/app.js"><\/script>/);
    assert.ok(home.headers['content-security-policy']);
    assert.equal(home.headers['x-content-type-options'], 'nosniff');
    for (const name of ['styles.css', 'app.js', 'ui.js', 'requests.js', 'account.js', 'admin.js']) {
      const asset = await app.inject(`/${name}`);
      assert.equal(asset.statusCode, 200, name);
      assert.match(asset.headers['content-type'] as string, name.endsWith('.css') ? /^text\/css/ : /^text\/javascript/);
      assert.ok(asset.body.length > 100, name);
      assert.equal(asset.headers['cache-control'], 'no-store');
    }
    for (const path of ['/.env', '/data/barangay.sqlite', '/src/config.ts', '/package.json', '/%2e%2e/.env']) {
      const response = await app.inject(path);
      assert.equal(response.statusCode, 404, path);
    }
    const contract = (await app.inject('/openapi.json')).json();
    assert.equal(contract.paths['/'], undefined);
    assert.equal(contract.paths['/app.js'], undefined);
    assert.ok(contract.paths['/api/v1/auth/login']);
  } finally { await app.close(); }
});

async function withUi(run: (ui: any, window: EventTarget) => Promise<void> | void) {
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const originalFetch = globalThis.fetch;
  const store = new Map<string, string>();
  const window = new EventTarget();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: window });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key),
  } });
  try {
    const ui = await import(`${new URL('../public/ui.js', import.meta.url).href}?test=${Math.random()}`);
    await run(ui, window);
  } finally {
    globalThis.fetch = originalFetch;
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor); else Reflect.deleteProperty(globalThis, 'window');
    if (storageDescriptor) Object.defineProperty(globalThis, 'sessionStorage', storageDescriptor); else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
}

test('late profile, login and logout responses cannot replace a newer signed-in account', async () => {
  await withUi(ui => {
    const ana = { id: 'ana', fullName: 'Ana Santos', role: 'resident' };
    const marco = { id: 'marco', fullName: 'Marco Reyes', role: 'staff' };
    ui.setSession({ accessToken: 'resident-token', user: ana });
    const oldSession = ui.getSessionVersion();
    assert.equal(ui.clearSession(oldSession), true);
    assert.equal(ui.setUser(ana, oldSession), false);
    assert.equal(ui.getUser(), null);
    ui.setSession({ accessToken: 'staff-token', user: marco });
    assert.equal(ui.setUser(ana, oldSession), false);
    assert.equal(ui.setSession({ accessToken: 'late-token', user: ana }, oldSession), false);
    assert.equal(ui.clearSession(oldSession), false);
    assert.equal(ui.getUser().id, 'marco');
    assert.equal(ui.hasSession(), true);
  });
});

test('API client sends authenticated JSON and a delayed unauthorized response preserves a newer session', async () => {
  await withUi(async (ui, window) => {
    let expired = 0;
    window.addEventListener('session-expired', () => { expired++; });
    ui.setSession({ accessToken: 'old-token', user: { id: 'old' } });
    let release!: (response: Response) => void;
    globalThis.fetch = async (url, init) => {
      assert.equal(url, '/api/v1/requests');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer old-token');
      assert.equal(new Headers(init?.headers).get('content-type'), 'application/json');
      assert.deepEqual(JSON.parse(String(init?.body)), { purpose: 'Test request' });
      return new Promise<Response>(resolve => { release = resolve; });
    };
    const pending = ui.api('/requests', { method: 'POST', body: { purpose: 'Test request' } });
    ui.setSession({ accessToken: 'new-token', user: { id: 'new' } });
    release(Response.json({ error: { message: 'Expired token', code: 'UNAUTHORIZED' } }, { status: 401 }));
    await assert.rejects(pending, { message: 'Expired token', status: 401 });
    assert.equal(ui.getUser().id, 'new');
    assert.equal(expired, 0);
    globalThis.fetch = async () => Response.json({ error: { message: 'Expired token' } }, { status: 401 });
    await assert.rejects(ui.api('/auth/me'));
    assert.equal(ui.getUser(), null);
    assert.equal(expired, 1);
  });
});

test('user supplied markup is escaped and invalid status values cannot inject CSS classes', async () => {
  await withUi(ui => {
    assert.equal(ui.esc('<img src=x onerror="alert(1)"> & \'value\''), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;value&#39;');
    const badge = ui.statusBadge('" onclick="alert(1)');
    assert.match(badge, /status-neutral/);
    assert.equal(badge.includes(' onclick="'), false);
    assert.match(badge, /&quot;/);
  });
});

test('form failures become visible and duplicate submissions wait for the current attempt', async () => {
  await withUi(async ui => {
    let submit!: (event: { preventDefault: () => void }) => Promise<void>;
    let release!: () => void;
    let calls = 0;
    const button = { disabled: false };
    const errorBox = { hidden: true, textContent: '', tabIndex: 0, focus() {} };
    const form = {
      dataset: {} as Record<string, string>, reportValidity: () => true,
      addEventListener(_event: string, callback: typeof submit) { submit = callback; },
      querySelector: () => errorBox, querySelectorAll: () => [button], setAttribute() {}, removeAttribute() {},
    };
    ui.bindForm(form, async () => { calls++; await new Promise<void>(resolve => { release = resolve; }); throw new Error('Please check your details.'); });
    const first = submit({ preventDefault() {} });
    assert.equal(button.disabled, true);
    await submit({ preventDefault() {} });
    assert.equal(calls, 1);
    release(); await first;
    assert.equal(button.disabled, false);
    assert.equal(errorBox.hidden, false);
    assert.equal(errorBox.textContent, 'Please check your details.');
  });
});
