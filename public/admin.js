import { api, esc, money, date, bindForm, toast, navigate, getUser } from './ui.js';

const PAGE_SIZE = 20;
const label = value => String(value || '').replaceAll('_', ' ').replace(/^./, character => character.toUpperCase());
const safeMessage = error => error instanceof Error ? error.message : 'Something went wrong. Please try again.';

function paginationMarkup(pagination) {
  const total = Number(pagination.total || 0);
  const page = Number(pagination.page || 1);
  const pages = Math.max(1, Number(pagination.totalPages || 0));
  return `<span class="muted">${total ? `${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, total)} of ${total}` : '0 results'}</span>
    <div class="toolbar"><button class="button secondary small" type="button" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''} aria-label="Previous page">Previous</button>
    <span class="muted">Page ${page} of ${pages}</span><button class="button secondary small" type="button" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''} aria-label="Next page">Next</button></div>`;
}

function displayError(region, error) {
  region.textContent = safeMessage(error);
  region.hidden = false;
}

function clearError(region) {
  region.textContent = '';
  region.hidden = true;
}

async function performAction(button, errorRegion, action) {
  const previousText = button.textContent;
  clearError(errorRegion);
  button.disabled = true;
  button.textContent = 'Saving…';
  try { await action(); }
  catch (error) { displayError(errorRegion, error); }
  finally { button.disabled = false; button.textContent = previousText; }
}

export async function renderAdministration(container, pathParts = []) {
  const user = getUser();
  if (!user || user.role !== 'admin') {
    container.innerHTML = '<section class="empty-state"><h2>Administrator access required</h2><p class="muted">This area is available to barangay administrators.</p></section>';
    return;
  }
  const tab = pathParts.includes('catalog') ? 'catalog' : 'users';
  const heading = tab === 'users' ? 'People & access' : 'Document services';
  const description = tab === 'users'
    ? 'Manage accounts and give your barangay team the access they need.'
    : 'Keep document requirements, fees, and processing estimates up to date.';
  container.innerHTML = `<div class="page-heading"><div><p class="eyebrow">Administration</p><h1>${heading}</h1><p class="muted">${description}</p></div>
      <button type="button" class="button primary" data-open-form>${tab === 'users' ? 'Add account' : 'Add document service'}</button></div>
    <nav class="tabs" aria-label="Administration sections">
      <button class="button ${tab === 'users' ? 'primary' : 'secondary'}" type="button" data-tab="users" ${tab === 'users' ? 'aria-current="page"' : ''}>Accounts</button>
      <button class="button ${tab === 'catalog' ? 'primary' : 'secondary'}" type="button" data-tab="catalog" ${tab === 'catalog' ? 'aria-current="page"' : ''}>Document catalog</button>
    </nav><div class="stack" data-admin-content></div>`;
  for (const button of container.querySelectorAll('[data-tab]')) {
    button.addEventListener('click', () => navigate(`administration/${button.dataset.tab}`));
  }
  const content = container.querySelector('[data-admin-content]');
  if (tab === 'users') await renderAccounts(content, container.querySelector('[data-open-form]'));
  else await renderCatalog(content, container.querySelector('[data-open-form]'));
}

async function renderAccounts(container, openButton) {
  let page = 1;
  let loadSequence = 0;
  let currentUsers = [];
  const filters = { search: '', role: '', isActive: '' };
  container.innerHTML = `
    <section class="card" data-account-form-panel hidden aria-labelledby="account-form-heading">
      <div class="card-header"><div><h2 id="account-form-heading">Add a team account</h2><p class="muted">Create access for a staff member or administrator.</p></div><button class="button secondary small" type="button" data-close-form>Cancel</button></div>
      <form data-account-form>
        <div class="form-grid">
          <label class="field">Full name<input name="fullName" type="text" required minlength="2" maxlength="150" autocomplete="name" placeholder="e.g. Maria Santos"></label>
          <label class="field">Email address<input name="email" type="email" required maxlength="254" autocomplete="email" placeholder="name@example.com"></label>
          <label class="field">Role<select name="role"><option value="staff">Staff</option><option value="admin">Administrator</option></select></label>
          <label class="field">Phone number <span class="muted">(optional)</span><input name="phone" type="tel" maxlength="25" autocomplete="tel" placeholder="+639171234567"></label>
          <label class="field">Initial password<input name="password" type="password" required minlength="12" maxlength="128" autocomplete="new-password" aria-describedby="initial-password-help"><small class="muted" id="initial-password-help">Use 12–128 characters. Share it privately with the account owner.</small></label>
        </div>
        <p class="form-error" role="alert" hidden></p>
        <div class="toolbar"><button type="submit" class="button primary">Create account</button><button type="button" class="button secondary" data-close-form>Cancel</button></div>
      </form>
    </section>
    <section class="card" aria-labelledby="accounts-heading">
      <div class="card-header"><div><h2 id="accounts-heading">Account directory</h2><p class="muted">Residents, staff, and administrators.</p></div><button class="button secondary small" type="button" data-refresh>Refresh</button></div>
      <form class="toolbar" data-filters>
        <label class="field">Search<input name="search" type="search" maxlength="100" placeholder="Name or email"></label>
        <label class="field">Role<select name="role"><option value="">All roles</option><option value="resident">Resident</option><option value="staff">Staff</option><option value="admin">Administrator</option></select></label>
        <label class="field">Account status<select name="isActive"><option value="">All accounts</option><option value="true">Active</option><option value="false">Inactive</option></select></label>
        <button type="submit" class="button secondary">Search</button>
      </form>
      <p class="form-error" data-list-error role="alert" hidden></p>
      <div data-accounts-table aria-live="polite"><p class="muted">Loading accounts…</p></div>
      <div class="pagination" data-pagination></div>
    </section>`;
  const panel = container.querySelector('[data-account-form-panel]');
  const form = container.querySelector('[data-account-form]');
  const table = container.querySelector('[data-accounts-table]');
  const errorRegion = container.querySelector('[data-list-error]');
  const pagination = container.querySelector('[data-pagination]');
  const filterForm = container.querySelector('[data-filters]');

  const closeForm = () => { panel.hidden = true; form.reset(); clearError(form.querySelector('.form-error')); openButton.focus(); };
  openButton.addEventListener('click', () => {
    panel.hidden = false;
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    form.elements.fullName.focus();
  });
  for (const button of container.querySelectorAll('[data-close-form]')) button.addEventListener('click', closeForm);
  bindForm(form, async () => {
    const values = new FormData(form);
    const body = { fullName: String(values.get('fullName')).trim(), email: String(values.get('email')).trim(),
      password: String(values.get('password')), role: String(values.get('role')) };
    const phone = String(values.get('phone') || '').trim();
    if (phone) body.phone = phone;
    await api('/users', { method: 'POST', body });
    closeForm();
    toast('Account created.');
    page = 1;
    await loadAccounts();
  });
  filterForm.addEventListener('submit', event => {
    event.preventDefault();
    const values = new FormData(filterForm);
    filters.search = String(values.get('search') || '').trim();
    filters.role = String(values.get('role') || '');
    filters.isActive = String(values.get('isActive') || '');
    page = 1;
    void loadAccounts();
  });
  for (const select of filterForm.querySelectorAll('select')) select.addEventListener('change', () => filterForm.requestSubmit());
  container.querySelector('[data-refresh]').addEventListener('click', () => { void loadAccounts(); });
  pagination.addEventListener('click', event => {
    const button = event.target.closest('[data-page]');
    if (button && !button.disabled) { page = Number(button.dataset.page); void loadAccounts(); }
  });
  table.addEventListener('click', async event => {
    const button = event.target.closest('[data-toggle-account]');
    if (!button || button.disabled) return;
    const account = currentUsers.find(item => item.id === button.dataset.toggleAccount);
    if (!account) return;
    const ownAccount = account.id === getUser()?.id;
    const action = account.isActive ? 'Disable' : 'Reactivate';
    const detail = account.isActive
      ? `They will be signed out and unable to access the system. Their records will be kept.${ownAccount ? ' This is your account, so you will also be signed out.' : ''}`
      : 'They will be able to sign in again with their existing password.';
    if (!window.confirm(`${action} ${account.fullName} (${account.email})?\n\n${detail}`)) return;
    await performAction(button, errorRegion, async () => {
      await api(`/users/${encodeURIComponent(account.id)}`, account.isActive
        ? { method: 'DELETE' }
        : { method: 'PATCH', body: { isActive: true } });
      toast(account.isActive ? 'Account disabled.' : 'Account reactivated.');
      await loadAccounts();
    });
  });

  async function loadAccounts() {
    const sequence = ++loadSequence;
    clearError(errorRegion);
    table.setAttribute('aria-busy', 'true');
    const query = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
    try {
      const result = await api(`/users?${query}`);
      if (sequence !== loadSequence || !container.isConnected) return;
      if (page > 1 && result.pagination.totalPages < page) { page = Math.max(1, result.pagination.totalPages); return await loadAccounts(); }
      currentUsers = result.data;
      table.innerHTML = currentUsers.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">Account</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Created</th><th scope="col">Action</th></tr></thead><tbody>${currentUsers.map(account => `
        <tr><th scope="row"><strong>${esc(account.fullName)}</strong>${account.id === getUser()?.id ? ' <span class="muted">(you)</span>' : ''}<div class="muted">${esc(account.email)}</div></th>
        <td>${esc(label(account.role))}</td><td>${account.isActive ? 'Active' : 'Inactive'}</td><td>${esc(date(account.createdAt))}</td>
        <td><button type="button" class="button ${account.isActive ? 'danger' : 'secondary'} small" data-toggle-account="${esc(account.id)}" aria-label="${account.isActive ? 'Disable' : 'Reactivate'} ${esc(account.fullName)}">${account.isActive ? 'Disable' : 'Reactivate'}</button></td></tr>`).join('')}</tbody></table></div>`
        : '<div class="empty-state"><h3>No matching accounts</h3><p class="muted">Try another name or adjust the role and status filters.</p></div>';
      pagination.innerHTML = paginationMarkup(result.pagination);
    } catch (error) {
      if (sequence === loadSequence && container.isConnected) {
        displayError(errorRegion, error);
        if (!currentUsers.length) table.innerHTML = '<div class="empty-state"><h3>Accounts could not be loaded</h3><p class="muted">Use Refresh to try again.</p></div>';
      }
    } finally { if (sequence === loadSequence) table.removeAttribute('aria-busy'); }
  }
  await loadAccounts();
}

async function renderCatalog(container, openButton) {
  let page = 1;
  let loadSequence = 0;
  let editingId = null;
  let services = [];
  container.innerHTML = `
    <section class="card" data-service-form-panel hidden aria-labelledby="service-form-heading">
      <div class="card-header"><div><h2 id="service-form-heading">Add document service</h2><p class="muted">Set the details residents see when choosing a service.</p></div><button class="button secondary small" type="button" data-close-form>Cancel</button></div>
      <form data-service-form>
        <div class="form-grid">
          <label class="field">Document name<input name="name" type="text" required minlength="3" maxlength="150" placeholder="e.g. Barangay Clearance"></label>
          <label class="field">Availability<select name="isActive"><option value="true">Active — available to residents</option><option value="false">Inactive — hidden from new requests</option></select></label>
          <label class="field">Fee (PHP)<input name="feePesos" type="number" min="0" max="1000000" step="0.01" value="0.00" required inputmode="decimal"><small class="muted">Use 0 for a free service.</small></label>
          <label class="field">Estimated processing days<input name="processingDays" type="number" min="0" max="365" step="1" value="3" required></label>
          <label class="field">Description<textarea name="description" rows="3" maxlength="5000" placeholder="Describe what this document is for."></textarea></label>
          <label class="field">Requirements<textarea name="requirements" rows="4" maxlength="12524" placeholder="Valid identification&#10;Proof of residence" aria-describedby="requirements-help"></textarea><small class="muted" id="requirements-help">One requirement per line, up to 25. Each line can contain up to 500 characters.</small></label>
        </div>
        <p class="form-error" role="alert" hidden></p>
        <div class="toolbar"><button type="submit" class="button primary" data-save-service>Create service</button><button type="button" class="button secondary" data-close-form>Cancel</button></div>
      </form>
    </section>
    <section class="card" aria-labelledby="services-heading">
      <div class="card-header"><div><h2 id="services-heading">Document catalog</h2><p class="muted">Active and inactive services. Existing requests keep the details recorded when submitted.</p></div><button class="button secondary small" type="button" data-refresh>Refresh</button></div>
      <p class="form-error" data-list-error role="alert" hidden></p>
      <div data-services-table aria-live="polite"><p class="muted">Loading document services…</p></div>
      <div class="pagination" data-pagination></div>
    </section>`;
  const panel = container.querySelector('[data-service-form-panel]');
  const form = container.querySelector('[data-service-form]');
  const heading = container.querySelector('#service-form-heading');
  const submitButton = container.querySelector('[data-save-service]');
  const table = container.querySelector('[data-services-table]');
  const errorRegion = container.querySelector('[data-list-error]');
  const pagination = container.querySelector('[data-pagination]');

  function showForm(service = null) {
    editingId = service?.id ?? null;
    form.reset();
    clearError(form.querySelector('.form-error'));
    heading.textContent = service ? 'Edit document service' : 'Add document service';
    submitButton.textContent = service ? 'Save changes' : 'Create service';
    if (service) {
      form.elements.name.value = service.name;
      form.elements.description.value = service.description;
      form.elements.requirements.value = service.requirements.join('\n');
      form.elements.feePesos.value = (service.feeCentavos / 100).toFixed(2);
      form.elements.processingDays.value = service.processingDays;
      form.elements.isActive.value = String(service.isActive);
    }
    panel.hidden = false;
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    form.elements.name.focus();
  }
  function closeForm() { editingId = null; panel.hidden = true; form.reset(); clearError(form.querySelector('.form-error')); openButton.focus(); }
  openButton.addEventListener('click', () => showForm());
  for (const button of container.querySelectorAll('[data-close-form]')) button.addEventListener('click', closeForm);
  bindForm(form, async () => {
    const values = new FormData(form);
    const requirements = String(values.get('requirements') || '').split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    if (requirements.length > 25 || requirements.some(value => value.length > 500)) throw new Error('Use no more than 25 requirements, with up to 500 characters per line.');
    const pesos = Number(values.get('feePesos'));
    const feeCentavos = Math.round(pesos * 100);
    if (!Number.isFinite(pesos) || !Number.isSafeInteger(feeCentavos) || feeCentavos < 0 || feeCentavos > 100_000_000) throw new Error('Enter a fee between PHP 0.00 and PHP 1,000,000.00.');
    const processingDays = Number(values.get('processingDays'));
    if (!Number.isInteger(processingDays) || processingDays < 0 || processingDays > 365) throw new Error('Processing days must be a whole number between 0 and 365.');
    const body = { name: String(values.get('name')).trim(), description: String(values.get('description') || '').trim(),
      requirements, feeCentavos, processingDays, isActive: values.get('isActive') === 'true' };
    const targetId = editingId;
    await api(targetId ? `/document-types/${encodeURIComponent(targetId)}` : '/document-types', { method: targetId ? 'PATCH' : 'POST', body });
    closeForm();
    toast(targetId ? 'Document service updated.' : 'Document service created.');
    if (!targetId) page = 1;
    await loadServices();
  });
  container.querySelector('[data-refresh]').addEventListener('click', () => { void loadServices(); });
  pagination.addEventListener('click', event => {
    const button = event.target.closest('[data-page]');
    if (button && !button.disabled) { page = Number(button.dataset.page); void loadServices(); }
  });
  table.addEventListener('click', async event => {
    const editButton = event.target.closest('[data-edit-service]');
    if (editButton) {
      const service = services.find(item => item.id === editButton.dataset.editService);
      if (service) showForm(service);
      return;
    }
    const button = event.target.closest('[data-toggle-service]');
    if (!button || button.disabled) return;
    const service = services.find(item => item.id === button.dataset.toggleService);
    if (!service) return;
    if (service.isActive && !window.confirm(`Deactivate ${service.name}?\n\nResidents will no longer be able to submit new requests for this service. Existing requests will be kept.`)) return;
    await performAction(button, errorRegion, async () => {
      await api(`/document-types/${encodeURIComponent(service.id)}`, { method: 'PATCH', body: { isActive: !service.isActive } });
      toast(service.isActive ? 'Document service deactivated.' : 'Document service activated.');
      if (editingId === service.id) closeForm();
      await loadServices();
    });
  });

  async function loadServices() {
    const sequence = ++loadSequence;
    clearError(errorRegion);
    table.setAttribute('aria-busy', 'true');
    try {
      const result = await api(`/document-types?includeInactive=true&page=${page}&limit=${PAGE_SIZE}`);
      if (sequence !== loadSequence || !container.isConnected) return;
      if (page > 1 && result.pagination.totalPages < page) { page = Math.max(1, result.pagination.totalPages); return await loadServices(); }
      services = result.data;
      table.innerHTML = services.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">Document service</th><th scope="col">Fee</th><th scope="col">Processing</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead><tbody>${services.map(service => `
        <tr><th scope="row"><strong>${esc(service.name)}</strong><div class="muted">${esc(service.description.length > 140 ? service.description.slice(0, 140) + '…' : service.description)}</div><small class="muted">${service.requirements.length} requirement${service.requirements.length === 1 ? '' : 's'}</small></th>
        <td>${esc(money(service.feeCentavos))}</td><td>${service.processingDays} day${service.processingDays === 1 ? '' : 's'}</td><td>${service.isActive ? 'Active' : 'Inactive'}</td>
        <td><div class="toolbar"><button type="button" class="button secondary small" data-edit-service="${esc(service.id)}" aria-label="Edit ${esc(service.name)}">Edit</button>
        <button type="button" class="button ${service.isActive ? 'danger' : 'secondary'} small" data-toggle-service="${esc(service.id)}" aria-label="${service.isActive ? 'Deactivate' : 'Activate'} ${esc(service.name)}">${service.isActive ? 'Deactivate' : 'Activate'}</button></div></td></tr>`).join('')}</tbody></table></div>`
        : '<div class="empty-state"><h3>No document services yet</h3><p class="muted">Add your first service so residents can submit a request.</p></div>';
      pagination.innerHTML = paginationMarkup(result.pagination);
    } catch (error) {
      if (sequence === loadSequence && container.isConnected) {
        displayError(errorRegion, error);
        if (!services.length) table.innerHTML = '<div class="empty-state"><h3>Services could not be loaded</h3><p class="muted">Use Refresh to try again.</p></div>';
      }
    } finally { if (sequence === loadSequence) table.removeAttribute('aria-busy'); }
  }
  await loadServices();
}
