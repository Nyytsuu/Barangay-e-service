import { api, esc, money, date, statusBadge, requestStatuses, bindForm, toast, navigate, icon, getUser, setUser, hasSession, setSession, clearSession, getSessionVersion } from './ui.js';
import { renderRequests } from './requests.js';
import { renderAccount, renderNotifications } from './account.js';
import { renderAdministration } from './admin.js';

const app = document.getElementById('app');
let shellUserId = '';
let renderId = 0;
const initials = user => user.fullName.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
const brand = () => `<div class="brand"><div class="brand-mark">${icon('home')}</div><div><strong>Barangay</strong><small>e-Services &amp; requests</small></div></div>`;
const pageHeader = (title, subtitle, action = '') => `<header class="page-heading"><div><p class="eyebrow">Your barangay, connected</p><h1>${esc(title)}</h1><p class="muted">${esc(subtitle)}</p></div>${action}</header>`;
const today = () => new Intl.DateTimeFormat('en-PH', { dateStyle: 'long', timeZone: 'Asia/Manila' }).format(new Date());

function renderAuth(register) {
  shellUserId = '';
  document.title = `${register ? 'Create account' : 'Sign in'} · Barangay e-Services`;
  app.innerHTML = `<main class="auth-page" id="main-content">
    <section class="auth-story" aria-label="Welcome to your barangay portal">${brand()}
      <div class="auth-intro"><p class="eyebrow">A little closer to your community</p><h1>Your barangay.<br>Your services.<br><span>Made simpler.</span></h1>
      <p>Request the documents you need and follow their progress, wherever your day takes you.</p>
      <div class="auth-benefits"><div>${icon('document')} Apply for barangay documents</div><div>${icon('clock')} Stay updated at every step</div><div>${icon('shield')} Keep your personal records private</div></div></div>
      <p class="auth-footer">Barangay e-Services · Here to help you get things done.</p><div class="civic-art" aria-hidden="true"></div>
    </section><section class="auth-form-panel"><div class="auth-form-inner">
      <p class="eyebrow">${register ? 'Join your community portal' : 'Welcome back'}</p><h2>${register ? 'Create your resident account' : 'Sign in to your account'}</h2>
      <p class="muted">${register ? 'A few details to get your requests started.' : 'Your documents and request updates, all in one place.'}</p>
      <nav class="auth-tabs" aria-label="Account access"><a href="#login" class="${!register ? 'active' : ''}" ${!register ? 'aria-current="page"' : ''}>Sign in</a><a href="#register" class="${register ? 'active' : ''}" ${register ? 'aria-current="page"' : ''}>Create account</a></nav>
      <form id="auth-form" class="stack">
        ${register ? '<div class="field"><label for="full-name">Full name</label><input id="full-name" name="fullName" autocomplete="name" placeholder="Your full name" minlength="2" maxlength="150" required></div>' : ''}
        <div class="field"><label for="email">Email address</label><input id="email" name="email" type="email" autocomplete="username" placeholder="you@example.com" maxlength="254" required></div>
        <div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="${register ? 'new-password' : 'current-password'}" ${register ? 'minlength="12"' : ''} maxlength="128" placeholder="${register ? 'At least 12 characters' : 'Enter your password'}" required></div>
        ${register ? '<div class="field"><label for="confirm-password">Confirm password</label><input id="confirm-password" name="confirmPassword" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></div><div class="field"><label for="address">Home address</label><textarea id="address" name="address" autocomplete="street-address" rows="2" minlength="5" maxlength="500" placeholder="House number, street, and barangay" required></textarea></div><div class="field"><label for="phone">Mobile number <span class="muted">(optional)</span></label><input id="phone" name="phone" type="tel" autocomplete="tel" placeholder="+639171234567" maxlength="25"></div>' : ''}
        <p class="form-error" role="alert"></p><button class="button primary full-width" type="submit">${register ? 'Create account' : 'Sign in'}</button>
      </form><p class="auth-hint">${register ? 'Already registered? <a href="#login">Sign in to continue.</a>' : 'Barangay staff use the account provided by their administrator.'}</p>
    </div></section></main>`;
  const form = document.getElementById('auth-form');
  bindForm(form, async () => {
    const authSession = getSessionVersion();
    const stillCurrent = () => form.isConnected && authSession === getSessionVersion();
    const values = new FormData(form);
    const credentials = { email: String(values.get('email')).trim(), password: String(values.get('password')) };
    if (register) {
      if (credentials.password !== values.get('confirmPassword')) throw new Error('Your passwords do not match. Please check them.');
      await api('/auth/register', { method: 'POST', body: { ...credentials, fullName: String(values.get('fullName')).trim(),
        address: String(values.get('address')).trim(), phone: String(values.get('phone') || '').trim() || null } });
      // Registration has already succeeded: a login failure should never lead to a duplicate registration.
      if (!stillCurrent()) return;
      try {
        const session = (await api('/auth/login', { method: 'POST', body: credentials })).data;
        if (!stillCurrent() || !setSession(session, authSession)) return;
      }
      catch { if (stillCurrent()) { navigate('login'); toast('Your account was created. Sign in with your new credentials.'); } return; }
      toast('Welcome! Your resident account is ready.');
    } else {
      const session = (await api('/auth/login', { method: 'POST', body: credentials })).data;
      if (!stillCurrent() || !setSession(session, authSession)) return;
    }
    navigate('dashboard');
  });
}

function renderShell() {
  const user = getUser();
  const staff = user.role !== 'resident';
  const links = [ ['dashboard', 'home', 'Overview'], ['requests', 'requests', staff ? 'Request queue' : 'My requests'],
    ['services', 'document', 'Document services'], ['notifications', 'bell', 'Notifications'],
    ...(staff ? [['residents', 'users', 'Resident records'], ['reports', 'chart', 'Reports']] : []),
    ...(user.role === 'admin' ? [['administration', 'settings', 'Administration']] : []), ['account', 'user', 'Profile & settings'] ];
  app.innerHTML = `<div class="app-layout"><aside class="sidebar" aria-label="Main navigation">${brand()}<p class="nav-caption">${staff ? 'Barangay workspace' : 'Resident portal'}</p>
    <nav class="nav-list">${links.map(([path, symbol, label]) => `<a class="nav-link" href="#${path}" data-nav="${path}">${icon(symbol)}<span>${label}</span></a>`).join('')}</nav>
    <div class="sidebar-bottom"><div class="account-mini"><span class="avatar" data-initials>${esc(initials(user))}</span><div><strong data-user-name>${esc(user.fullName)}</strong><small>${user.role === 'admin' ? 'Administrator' : esc(user.role)}</small></div></div>
    <button class="nav-link logout-button" id="logout" type="button">${icon('logout')} Sign out</button></div></aside>
    <button type="button" class="mobile-overlay" aria-label="Close navigation"></button>
    <div class="workspace"><header class="topbar"><button class="icon-button mobile-menu" type="button" aria-label="Open navigation" aria-expanded="false">${icon('menu')}</button><span class="topbar-title">${staff ? 'Barangay workspace' : 'Resident portal'}</span>
      <div class="topbar-actions"><span class="topbar-date">${esc(today())}</span><a class="icon-button" href="#notifications" aria-label="Open notifications">${icon('bell')}</a><a class="avatar" data-initials href="#account" aria-label="Open your profile">${esc(initials(user))}</a></div></header>
      <main class="main-content" id="main-content" tabindex="-1"></main></div></div>`;
  shellUserId = user.id;
  const menu = app.querySelector('.mobile-menu');
  const closeMenu = () => { app.querySelector('.app-layout').classList.remove('menu-open'); menu.setAttribute('aria-expanded', 'false'); };
  menu.addEventListener('click', () => { const open = app.querySelector('.app-layout').classList.toggle('menu-open'); menu.setAttribute('aria-expanded', String(open)); });
  app.querySelector('.mobile-overlay').addEventListener('click', closeMenu);
  app.querySelectorAll('.nav-link').forEach(link => link.addEventListener('click', closeMenu));
  document.getElementById('logout').addEventListener('click', async event => {
    const button = event.currentTarget;
    if (button.disabled) return;
    button.disabled = true;
    const signingOut = getSessionVersion();
    try { await api('/auth/logout', { method: 'POST' }); }
    catch { toast('Signed out of this browser. Other sessions may still be active.', 'error'); }
    finally { if (clearSession(signingOut)) navigate('login'); }
  });
}

function dashboardTable(items, staff) {
  if (!items.length) return `<div class="empty-state">${icon('requests')}<h3>${staff ? 'The queue is clear' : 'Your first request starts here'}</h3><p>${staff ? 'Resident document requests will appear here as they arrive.' : 'Choose a document service, submit your request, and follow its progress here.'}</p>${staff ? '' : '<a class="button secondary" href="#requests/new">Create a request</a>'}</div>`;
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Document / reference</th>${staff ? '<th>Resident</th>' : ''}<th>Submitted</th><th>Status</th></tr></thead><tbody>${items.map(item => `<tr><td><a href="#requests/${encodeURIComponent(item.id)}"><strong>${esc(item.serviceSnapshot.name)}</strong></a><small>${esc(item.reference)}</small></td>${staff ? `<td>${esc(item.residentSnapshot.fullName)}</td>` : ''}<td>${esc(new Intl.DateTimeFormat('en-PH', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' }).format(new Date(item.createdAt)))}</td><td>${statusBadge(item.status)}</td></tr>`).join('')}</tbody></table></div>`;
}

async function renderDashboard(container) {
  const user = getUser();
  const staff = user.role !== 'resident';
  const [recent, services, counts] = await Promise.all([
    api('/requests?limit=5'), api('/document-types?limit=3'),
    staff ? api('/reports/summary').then(result => ({ total: result.data.totalRequests, ...Object.fromEntries(result.data.byStatus.map(item => [item.status, item.count])) }))
      : Promise.all(['pending', 'ready_for_pickup', 'released'].map(status => api(`/requests?status=${status}&limit=1`))).then(results => ({ pending: results[0].pagination.total, ready_for_pickup: results[1].pagination.total, released: results[2].pagination.total })),
  ]);
  const stats = [['All requests', counts.total ?? recent.pagination.total, 'requests', staff ? 'Across your barangay' : 'Your applications'],
    ['Pending review', counts.pending || 0, 'clock', 'Waiting for assessment'], ['Ready for pickup', counts.ready_for_pickup || 0, 'document', 'Available at the office'], ['Released', counts.released || 0, 'check', 'Completed requests']];
  container.innerHTML = `${pageHeader(`Welcome, ${user.fullName.split(' ')[0]}.`, staff ? 'Here’s what’s happening in your barangay today.' : 'A simpler way to take care of your barangay needs.',
    `<a class="button primary" href="#${staff ? 'requests' : 'requests/new'}">${icon(staff ? 'requests' : 'plus')}${staff ? 'Open request queue' : 'New request'}</a>`)}
    ${staff ? '' : `<section class="welcome-card"><div><p class="eyebrow">Less waiting. More living.</p><h2>Your next document starts here.</h2><p>Apply for a clearance or certificate online. We’ll keep you updated as your request moves forward.</p><a class="button secondary small" href="#services">Explore document services</a></div>
      <svg class="welcome-illustration" viewBox="0 0 150 120" fill="none" aria-hidden="true"><rect x="32" y="15" width="82" height="94" rx="9" fill="#f6faf1" stroke="#91ac82" stroke-width="1.4"/><path d="M50 38h40M50 49h45M50 60h29" stroke="#91ac82" stroke-width="3" stroke-linecap="round"/><circle cx="106" cy="84" r="26" fill="#b2cf9a" stroke="#779966" stroke-width="1.4"/><path d="m95 84 8 8 15-18" stroke="#436d40" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M18 43v35M11 50h14" stroke="#bad0ac" stroke-width="2" stroke-linecap="round"/></svg></section>`}
    <section class="stats-grid" aria-label="Request summary">${stats.map(([title, value, symbol, note]) => `<article class="stat-card"><div class="stat-label"><span>${title}</span>${icon(symbol)}</div><p class="stat-value">${value}</p><span class="stat-note">${note}</span></article>`).join('')}</section>
    <div class="dashboard-columns"><section class="card"><div class="card-header"><h2>Recent requests</h2><a href="#requests">View all requests</a></div>${dashboardTable(recent.data, staff)}</section>
    <aside><section class="card"><div class="card-header"><h2>Document services</h2><a href="#services">View all</a></div><div class="service-list">${services.data.length ? services.data.map(service => `<div class="service-row"><span class="service-symbol">${icon('document')}</span><div><strong>${esc(service.name)}</strong><small>${service.processingDays} ${service.processingDays === 1 ? 'day' : 'days'} estimated · ${esc(money(service.feeCentavos))}</small></div></div>`).join('') : '<p class="muted">Your barangay is preparing its document services.</p>'}</div></section>
    <section class="help-card"><h3>${icon('shield')} A quick reminder</h3><p>${staff ? 'Review supporting documents and resident details before approving a request.' : 'Keep your profile up to date and prepare the required documents for a smooth application.'}</p></section></aside></div>`;
}

async function renderServices(container) {
  const services = [];
  let page = 1;
  while (true) {
    const response = await api(`/document-types?limit=100&page=${page}`);
    services.push(...response.data);
    if (page >= response.pagination.totalPages) break;
    page++;
  }
  const resident = getUser().role === 'resident';
  container.innerHTML = `${pageHeader('Document services', 'Find the requirements and choose the document you need.')}
    ${services.length ? `<div class="service-cards">${services.map(service => `<article class="card service-card"><span class="service-symbol">${icon('document')}</span><h2>${esc(service.name)}</h2><p>${esc(service.description)}</p><h3>What to prepare</h3>${service.requirements.length ? `<ul>${service.requirements.map(item => `<li>${esc(item)}</li>`).join('')}</ul>` : '<p>No supporting requirements listed.</p>'}<div class="service-meta"><span>${esc(money(service.feeCentavos))}</span><span>${service.processingDays} ${service.processingDays === 1 ? 'day' : 'days'} estimated</span></div>${resident ? `<a class="button secondary" href="#requests/new?service=${encodeURIComponent(service.id)}">Request this document</a>` : ''}</article>`).join('')}</div>` : '<section class="card empty-state"><h2>No services available yet</h2><p>Check again later or contact your barangay office.</p></section>'}
    <p class="muted" style="margin-top:1.5rem">Processing times are estimates. Staff will review your application and supporting documents.</p>`;
}

async function renderReports(container) {
  if (getUser().role === 'resident') throw new Error('Reports are available to barangay staff.');
  container.innerHTML = `${pageHeader('Reports', 'A clear view of requests and services in your barangay.')}
    <section class="card"><form id="report-filter" class="toolbar"><div class="field"><label for="report-from">Submitted from</label><input id="report-from" name="from" type="date"></div><div class="field"><label for="report-to">Submitted through</label><input id="report-to" name="to" type="date"></div><button class="button primary" type="submit">Update report</button><p class="form-error" role="alert"></p></form><small class="muted">Date filters use UTC calendar dates. Account totals always show the current records.</small></section><div data-report class="stack"></div>`;
  const result = container.querySelector('[data-report]');
  let reportSequence = 0;
  async function load(values = new FormData()) {
    const sequence = ++reportSequence;
    const query = new URLSearchParams();
    for (const [key, value] of values) if (value) query.set(key, value);
    let response;
    try { response = await api(`/reports/summary?${query}`); }
    catch (error) { if (sequence !== reportSequence) return; throw error; }
    if (sequence !== reportSequence) return;
    const { data } = response;
    result.innerHTML = `<div class="stats-grid"><article class="stat-card"><div class="stat-label">Requests in period</div><p class="stat-value">${data.totalRequests}</p></article><article class="stat-card"><div class="stat-label">Registered residents</div><p class="stat-value">${data.currentUsers.residents}</p></article><article class="stat-card"><div class="stat-label">Staff &amp; administrators</div><p class="stat-value">${data.currentUsers.staff + data.currentUsers.admins}</p></article><article class="stat-card"><div class="stat-label">Active accounts</div><p class="stat-value">${data.currentUsers.active}</p></article></div>
      <div class="two-columns"><section class="card"><h2>Requests by status</h2>${Object.entries(requestStatuses).map(([key, label]) => `<div class="report-row"><span>${label}</span><strong>${data.byStatus.find(row => row.status === key)?.count || 0}</strong></div>`).join('')}</section><section class="card"><h2>Requests by document</h2>${data.byDocumentType.length ? data.byDocumentType.map(row => `<div class="report-row"><span>${esc(row.name)}</span><strong>${row.count}</strong></div>`).join('') : '<p class="muted">No requests in the selected period.</p>'}</section></div>`;
  }
  const form = container.querySelector('form');
  bindForm(form, () => load(new FormData(form)));
  await load();
}

async function renderResidents(container) {
  if (getUser().role === 'resident') throw new Error('Resident records are available to barangay staff.');
  let page = 1;
  let search = '';
  let rows = [];
  let residentSequence = 0;
  container.innerHTML = `${pageHeader('Resident records', 'Look up residents and record identity and residency checks.')}<section class="card"><form class="toolbar"><div class="field"><label for="resident-search">Name or email address</label><input id="resident-search" type="search" name="search" maxlength="100" placeholder="Search residents"></div><button class="button secondary" type="submit">Search</button><p class="form-error" role="alert"></p></form><div data-residents></div></section>`;
  const region = container.querySelector('[data-residents]');
  async function load() {
    const sequence = ++residentSequence;
    let result;
    try { result = await api(`/residents?limit=20&page=${page}&search=${encodeURIComponent(search)}`); }
    catch (error) { if (sequence !== residentSequence) return; throw error; }
    if (sequence !== residentSequence) return;
    page = result.pagination.page;
    rows = result.data;
    region.innerHTML = rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Resident</th><th>Address</th><th>Contact</th><th>Residency check</th><th>Action</th></tr></thead><tbody>${rows.map(user => `<tr><td><strong>${esc(user.fullName)}</strong>${!user.isActive ? '<small>Account disabled</small>' : ''}</td><td>${esc(user.address)}</td><td>${esc(user.email)}<small>${esc(user.phone || '')}</small></td><td>${user.verifiedAt ? 'Verified' : 'Not yet verified'}</td><td><button type="button" class="button secondary small" data-verify="${esc(user.id)}" ${!user.isActive ? 'disabled' : ''}>${user.verifiedAt ? 'Clear verification' : 'Mark verified'}</button></td></tr>`).join('')}</tbody></table></div><div class="pagination"><span>${result.pagination.total} residents · Page ${page} of ${Math.max(1, result.pagination.totalPages)}</span><div><button type="button" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>Previous</button> <button type="button" data-page="${page + 1}" ${page >= result.pagination.totalPages ? 'disabled' : ''}>Next</button></div></div>` : '<div class="empty-state"><h3>No residents found</h3><p>Try another name or email address.</p></div>';
  }
  bindForm(container.querySelector('form'), async () => { page = 1; search = container.querySelector('input').value.trim(); await load(); });
  region.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    button.disabled = true;
    try {
      if (button.dataset.page) { page = Number(button.dataset.page); await load(); }
      if (button.dataset.verify) {
        const user = rows.find(row => row.id === button.dataset.verify);
        if (!confirm(`${user.verifiedAt ? 'Clear the residency verification for' : 'Confirm that you have checked the identity and residency of'} ${user.fullName}?`)) return;
        await api(`/users/${user.id}/verification`, { method: 'PATCH', body: { verified: !user.verifiedAt } });
        toast('Resident verification updated.'); await load();
      }
    } catch (error) { toast(error.message, 'error'); }
    finally { button.disabled = false; }
  });
  await load();
}

async function render() {
  const sequence = ++renderId;
  const [path, query = ''] = location.hash.slice(1).split('?');
  const parts = (path || 'dashboard').split('/').filter(Boolean);
  const route = parts[0];
  if (!getUser()) { renderAuth(route === 'register'); return; }
  if (route === 'login' || route === 'register') { navigate('dashboard'); return; }
  if (shellUserId !== getUser().id || !document.querySelector('.main-content')) renderShell();
  for (const link of app.querySelectorAll('[data-nav]')) {
    const active = link.dataset.nav === route;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }
  app.querySelector('.app-layout').classList.remove('menu-open');
  app.querySelector('.mobile-menu').setAttribute('aria-expanded', 'false');
  const main = document.getElementById('main-content');
  // Each navigation gets a separate element; late responses can only update a detached view.
  const container = document.createElement('div');
  container.innerHTML = '<p class="loading" role="status">Loading your page…</p>';
  main.replaceChildren(container);
  document.title = 'Barangay e-Services';
  try {
    if (route === 'dashboard') await renderDashboard(container);
    else if (route === 'requests') {
      await renderRequests(container, parts.slice(1));
      const selected = new URLSearchParams(query).get('service');
      const select = container.querySelector('[name="documentTypeId"]');
      if (selected && select && [...select.options].some(option => option.value === selected)) { select.value = selected; select.dispatchEvent(new Event('change')); }
    } else if (route === 'services') await renderServices(container);
    else if (route === 'notifications') await renderNotifications(container, parts.slice(1));
    else if (route === 'account') await renderAccount(container, parts.slice(1));
    else if (route === 'administration') await renderAdministration(container, parts.slice(1));
    else if (route === 'reports') await renderReports(container);
    else if (route === 'residents') await renderResidents(container);
    else throw new Error('This page could not be found. Choose a page from the menu.');
    if (sequence === renderId) { document.title = `${container.querySelector('h1')?.textContent || 'Your portal'} · Barangay e-Services`; main.focus({ preventScroll: true }); window.scrollTo(0, 0); }
  } catch (error) {
    if (sequence !== renderId) return;
    container.innerHTML = `<section class="card empty-state"><h1>We couldn’t open this page</h1><p role="alert">${esc(error.message)}</p><button class="button secondary" type="button" data-retry>Try again</button></section>`;
    container.querySelector('[data-retry]').addEventListener('click', render);
  }
}

window.addEventListener('hashchange', render);
document.querySelector('.skip-link').addEventListener('click', event => {
  event.preventDefault();
  const main = document.getElementById('main-content');
  if (main) { main.tabIndex = -1; main.focus(); main.scrollIntoView({ block: 'start' }); }
});
window.addEventListener('session-expired', () => { shellUserId = ''; toast('Your session has ended. Please sign in again.', 'error'); navigate('login'); });
window.addEventListener('user-updated', () => {
  if (!getUser()) return;
  for (const node of app.querySelectorAll('[data-user-name]')) node.textContent = getUser().fullName;
  for (const node of app.querySelectorAll('[data-initials]')) node.textContent = initials(getUser());
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') { app.querySelector('.app-layout')?.classList.remove('menu-open'); app.querySelector('.mobile-menu')?.setAttribute('aria-expanded', 'false'); }
});
if (hasSession()) {
  const initialSession = getSessionVersion();
  try { setUser((await api('/auth/me')).data, initialSession); }
  catch { clearSession(initialSession); }
}
await render();
