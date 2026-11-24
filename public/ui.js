const storageKey = 'barangay.session';
let token = '';
let currentUser = null;
let sessionVersion = 0;
try { token = sessionStorage.getItem(storageKey) || ''; } catch { /* In-memory sessions still work if storage is unavailable. */ }

export const getUser = () => currentUser;
export const userRole = () => currentUser?.role;
export const hasSession = () => Boolean(token);
export const getSessionVersion = () => sessionVersion;
export function setUser(user, expectedVersion = sessionVersion) {
  if (!token || expectedVersion !== sessionVersion) return false;
  currentUser = user; window.dispatchEvent(new Event('user-updated')); return true;
}
export function setSession(session, expectedVersion = sessionVersion) {
  if (expectedVersion !== sessionVersion) return false;
  sessionVersion++;
  token = session.accessToken;
  try { sessionStorage.setItem(storageKey, token); } catch { /* Fall back to this page's lifetime. */ }
  setUser(session.user);
  return true;
}
export function clearSession(expectedVersion = sessionVersion) {
  if (expectedVersion !== sessionVersion) return false;
  sessionVersion++;
  token = ''; currentUser = null;
  try { sessionStorage.removeItem(storageKey); } catch { /* Storage can be blocked by the browser. */ }
  return true;
}
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}
export function money(value) { return new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format((Number(value) || 0) / 100); }
export function date(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '—' : new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }).format(parsed);
}
export const requestStatuses = { pending: 'Pending review', processing: 'In progress', approved: 'Approved', ready_for_pickup: 'Ready for pickup', released: 'Released', rejected: 'Not approved', cancelled: 'Cancelled' };
export function statusBadge(status) {
  const known = Object.hasOwn(requestStatuses, status);
  return `<span class="status-badge status-${known ? status : 'neutral'}">${esc(requestStatuses[status] || status)}</span>`;
}
export function navigate(path) {
  const next = `#${path.replace(/^#|^\//g, '')}`;
  if (location.hash === next) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = next;
}
export function toast(message, kind = 'success') {
  const region = document.getElementById('toast-region');
  if (!region) return;
  const item = document.createElement('div');
  item.className = `toast ${kind === 'error' ? 'toast-error' : ''}`;
  item.textContent = message;
  region.append(item);
  setTimeout(() => item.remove(), kind === 'error' ? 8000 : 5000);
}
async function fetchResponse(path, options = {}) {
  const sentToken = token;
  const headers = new Headers(options.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const init = { ...options, headers, cache: 'no-store' };
  if (options.body !== undefined && typeof options.body !== 'string') {
    headers.set('Content-Type', 'application/json');
    init.body = JSON.stringify(options.body);
  }
  let response;
  try { response = await fetch(`/api/v1${path}`, { ...init, signal: options.signal || AbortSignal.timeout(30000) }); }
  catch { throw new Error('We could not reach the barangay service. Check your connection and try again.'); }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const detail = payload.error;
    const error = new Error(detail?.message || 'Something went wrong. Please try again.');
    error.status = response.status;
    error.code = detail?.code;
    error.details = detail?.details;
    if (response.status === 401 && token && token === sentToken) {
      clearSession(); window.dispatchEvent(new Event('session-expired'));
    }
    throw error;
  }
  return response;
}
export async function api(path, options) {
  const response = await fetchResponse(path, options);
  return response.status === 204 ? null : response.json();
}
export async function apiBytes(path) { return (await fetchResponse(path)).blob(); }
export function bindForm(form, handler) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.dataset.busy === 'true' || !form.reportValidity()) return;
    let errorBox = form.querySelector('.form-error');
    if (!errorBox) { errorBox = document.createElement('p'); errorBox.className = 'form-error'; errorBox.setAttribute('role', 'alert'); form.append(errorBox); }
    errorBox.textContent = '';
    errorBox.hidden = true;
    const buttons = [...form.querySelectorAll('button[type="submit"],button:not([type])')];
    const states = buttons.map(button => button.disabled);
    buttons.forEach(button => { button.disabled = true; });
    form.dataset.busy = 'true'; form.setAttribute('aria-busy', 'true');
    try { await handler(event); }
    catch (error) {
      errorBox.textContent = error.message || 'Please try again.';
      errorBox.hidden = false;
      errorBox.tabIndex = -1; errorBox.focus();
    } finally {
      buttons.forEach((button, index) => { button.disabled = states[index]; });
      delete form.dataset.busy; form.removeAttribute('aria-busy');
    }
  });
}
const icons = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-6v-7h-4v7H4a1 1 0 0 1-1-1z"/>',
  document: '<path d="M14 3H5v18h14V8z"/><path d="M14 3v5h5M8 12h8M8 16h6"/>',
  requests: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3h6v4H9zM9 12h6M9 16h4"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6M17 14a5 5 0 0 1 4 5v1"/>',
  chart: '<path d="M4 3v18h17M8 17v-6M13 17V7M18 17V4"/>',
  logout: '<path d="M9 4H4v16h5M13 8l4 4-4 4M8 12h12"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6z"/><path d="m8 11 3 3 5-5"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 17v4h16v-4"/>',
  settings: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
};
export function icon(name) { return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.document}</svg>`; }
