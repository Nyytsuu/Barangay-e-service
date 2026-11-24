import { api, apiBytes, esc, money, date, statusBadge, bindForm, toast, navigate, getUser, userRole, requestStatuses } from './ui.js';

const renders = new WeakMap();
const transitions = { pending: ['processing', 'rejected'], processing: ['approved', 'rejected'], approved: ['ready_for_pickup'], ready_for_pickup: ['released'] };
const actionLabels = { processing: 'Start processing', approved: 'Approve request', ready_for_pickup: 'Mark ready for pickup', released: 'Mark as released', rejected: 'Reject request' };
const errorBox = '<p class="form-error" role="alert" hidden></p>';
const statusOptions = (selected = '') => Object.entries(requestStatuses).map(([value, label]) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`).join('');
const endpoint = id => `/requests/${encodeURIComponent(id)}`;
const readableError = error => error?.message || 'Something went wrong. Please try again.';

function empty(title, detail) {
  return `<div class="empty-state"><h3>${esc(title)}</h3><p class="muted">${esc(detail)}</p></div>`;
}

function pager(pagination) {
  const { page, totalPages, total } = pagination;
  return `<nav class="pagination" aria-label="Page navigation"><span class="muted">${esc(total)} ${total === 1 ? 'record' : 'records'} · Page ${esc(page)} of ${esc(Math.max(1, totalPages))}</span>
    <div><button type="button" class="button secondary small" data-page="${page - 1}"${page <= 1 ? ' disabled' : ''}>Previous</button>
    <button type="button" class="button secondary small" data-page="${page + 1}"${page >= totalPages ? ' disabled' : ''}>Next</button></div></nav>`;
}

async function allPages(path) {
  const rows = [];
  let page = 1;
  let totalPages = 1;
  do {
    const response = await api(`${path}${path.includes('?') ? '&' : '?'}limit=100&page=${page}`);
    rows.push(...response.data);
    totalPages = response.pagination.totalPages;
    page++;
  } while (page <= totalPages);
  return rows;
}

function renderFailure(container, error, retry) {
  container.innerHTML = `<div class="card empty-state"><h2>Unable to load this page</h2><p role="alert">${esc(readableError(error))}</p>
    <button class="button secondary" type="button" data-retry>Try again</button> <a class="button secondary" href="#requests">Back to requests</a></div>`;
  container.querySelector('[data-retry]').addEventListener('click', retry);
}

export async function renderRequests(container, pathParts = []) {
  const token = Symbol('requests');
  const route = window.location.hash;
  renders.set(container, token);
  const current = () => renders.get(container) === token && window.location.hash === route;
  container.innerHTML = '<p class="muted" role="status">Loading requests…</p>';
  try {
    if (!pathParts.length) await renderList(container, current);
    else if (pathParts[0] === 'new') await renderNew(container, current);
    else if (pathParts.length === 1) await renderDetail(container, pathParts[0], current);
    else throw new Error('This request page could not be found.');
  } catch (error) {
    if (current()) renderFailure(container, error, () => renderRequests(container, pathParts));
  }
}

async function renderList(container, current) {
  const resident = userRole() === 'resident';
  let page = 1;
  let status = '';
  let search = '';
  let mine = false;
  let sequence = 0;
  container.innerHTML = `<div class="page-heading"><div><p class="eyebrow">Document services</p><h1>${resident ? 'My requests' : 'Request queue'}</h1>
    <p class="muted">${resident ? 'Follow your applications from submission to pickup.' : 'Review applications, coordinate with residents, and keep requests moving.'}</p></div>
    ${resident ? '<a class="button primary" href="#requests/new">New request</a>' : ''}</div>
    <section class="card"><form class="toolbar" data-filters aria-label="Filter requests">
    <div class="field"><label for="request-search">Reference number</label><input id="request-search" name="search" type="search" maxlength="100" placeholder="Search BRGY reference"></div>
    <div class="field"><label for="request-status">Status</label><select id="request-status" name="status"><option value="">All statuses</option>${statusOptions()}</select></div>
    ${resident ? '' : '<label class="field"><span>Assignment</span><span><input name="mine" type="checkbox"> Assigned to me</span></label>'}
    <button class="button secondary" type="submit">Apply filters</button>${errorBox}</form><div data-results role="region" aria-label="Request results"></div></section>`;
  const results = container.querySelector('[data-results]');
  async function load() {
    const requestSequence = ++sequence;
    results.innerHTML = '<p class="muted" role="status">Loading requests…</p>';
    const query = new URLSearchParams({ page: String(page), limit: '20' });
    if (status) query.set('status', status);
    if (search) query.set('search', search);
    if (mine) query.set('staffId', getUser().id);
    try {
      const response = await api(`/requests?${query}`);
      if (!current() || requestSequence !== sequence) return;
      results.innerHTML = response.data.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">Reference</th><th scope="col">Document</th>
        ${resident ? '' : '<th scope="col">Resident</th>'}<th scope="col">Status</th><th scope="col">Submitted</th><th scope="col">Fee</th></tr></thead><tbody>
        ${response.data.map(item => `<tr><td><a data-action="view-request" href="#requests/${encodeURIComponent(item.id)}">${esc(item.reference)}</a></td>
          <td>${esc(item.serviceSnapshot.name)}</td>${resident ? '' : `<td>${esc(item.residentSnapshot.fullName)}</td>`}
          <td>${statusBadge(item.status)}</td><td>${esc(date(item.createdAt))}</td><td>${esc(money(item.feeCentavos))}</td></tr>`).join('')}</tbody></table></div>${pager(response.pagination)}`
        : `${empty('No requests found', search || status || mine ? 'Try a different reference or filter.' : resident ? 'Choose New request to apply for a barangay document.' : 'New resident applications will appear here.')}${page > 1 ? pager(response.pagination) : ''}`;
      for (const button of results.querySelectorAll('[data-page]')) button.addEventListener('click', async () => { page = Number(button.dataset.page); await load(); });
    } catch (error) {
      if (!current() || requestSequence !== sequence) return;
      results.innerHTML = `<p class="form-error" role="alert">${esc(readableError(error))}</p><button type="button" class="button secondary" data-retry>Try again</button>`;
      results.querySelector('[data-retry]').addEventListener('click', load);
    }
  }
  const filters = container.querySelector('[data-filters]');
  bindForm(filters, async () => {
    const values = new FormData(filters);
    search = String(values.get('search') || '').trim();
    status = String(values.get('status') || '');
    mine = values.get('mine') === 'on';
    page = 1;
    await load();
  });
  await load();
}

async function renderNew(container, current) {
  if (userRole() !== 'resident') throw new Error('Document applications are submitted through a resident account.');
  const services = await allPages('/document-types');
  if (!current()) return;
  container.innerHTML = `<div class="page-heading"><div><p class="eyebrow">Document services</p><h1>New document request</h1><p class="muted">Choose a service and tell us what you need it for.</p></div><a class="button secondary" href="#requests">Back to requests</a></div>
    ${!services.length ? `<section class="card">${empty('No services available', 'Please check again later or contact the barangay office.')}</section>` : `<div class="grid two-columns"><section class="card"><form data-create class="stack">
    <div class="field"><label for="document-type">Document type</label><select id="document-type" name="documentTypeId" required><option value="">Choose a document</option>${services.map(service => `<option value="${esc(service.id)}">${esc(service.name)}</option>`).join('')}</select></div>
    <div class="field"><label for="request-purpose">Purpose of your request</label><textarea id="request-purpose" name="purpose" rows="5" minlength="3" maxlength="1000" placeholder="For example, employment requirements" required></textarea><p class="muted">Include the reason this document is needed.</p></div>
    <div class="notice">Your current profile details will be saved with this application. You can add supporting files after submitting.</div>${errorBox}
    <div><button type="submit" class="button primary">Submit request</button></div></form></section><aside class="card" data-service-details aria-live="polite">${empty('Choose a document', 'The requirements, fee, and processing time will appear here.')}</aside></div>`}`;
  if (!services.length) return;
  const select = container.querySelector('[name=documentTypeId]');
  select.addEventListener('change', () => {
    const service = services.find(item => item.id === select.value);
    container.querySelector('[data-service-details]').innerHTML = service ? `<p class="eyebrow">Service details</p><h2>${esc(service.name)}</h2><p>${esc(service.description)}</p>
      <dl class="detail-grid"><div><dt>Fee</dt><dd>${esc(money(service.feeCentavos))}</dd></div><div><dt>Estimated processing</dt><dd>${esc(service.processingDays)} ${service.processingDays === 1 ? 'day' : 'days'}</dd></div></dl>
      <h3>Requirements</h3>${service.requirements.length ? `<ul>${service.requirements.map(item => `<li>${esc(item)}</li>`).join('')}</ul>` : '<p class="muted">No supporting requirements listed.</p>'}`
      : empty('Choose a document', 'The requirements, fee, and processing time will appear here.');
  });
  const form = container.querySelector('[data-create]');
  bindForm(form, async () => {
    const values = new FormData(form);
    const response = await api('/requests', { method: 'POST', body: { documentTypeId: String(values.get('documentTypeId')), purpose: String(values.get('purpose')).trim() } });
    toast('Request submitted. You can now add your supporting files.');
    navigate(`requests/${response.data.id}`);
  });
}

async function renderDetail(container, requestId, current) {
  const path = endpoint(requestId);
  const user = getUser();
  const resident = userRole() === 'resident';
  const admin = userRole() === 'admin';
  let commentPage = 1;
  let staffChoices;
  let sequence = 0;
  async function refresh(message = '') {
    const requestSequence = ++sequence;
    const [requestResponse, attachmentResponse, commentResponse] = await Promise.all([
      api(path), api(`${path}/attachments`), api(`${path}/comments?page=${commentPage}&limit=20`),
    ]);
    if (!current() || requestSequence !== sequence) return;
    const item = requestResponse.data;
    const files = attachmentResponse.data;
    const service = item.serviceSnapshot;
    const residentProfile = item.residentSnapshot;
    const closed = ['released', 'rejected', 'cancelled'].includes(item.status);
    const canWork = !resident && (admin || !item.processedByStaffId || item.processedByStaffId === user.id);
    const canEditFiles = resident ? item.status === 'pending' : canWork && ['pending', 'processing'].includes(item.status);
    const nextStatuses = canWork ? transitions[item.status] || [] : [];
    container.innerHTML = `<div class="page-heading"><div><p class="eyebrow">${esc(service.name)}</p><h1>${esc(item.reference)}</h1><p class="muted">Submitted ${esc(date(item.createdAt))}</p></div>
      <div class="toolbar">${statusBadge(item.status)}<a class="button secondary" href="#requests">Back to requests</a></div></div>
      ${message ? `<div class="notice" role="status">${esc(message)}</div>` : ''}
      <div class="stack"><div class="grid two-columns"><section class="card"><div class="card-header"><h2>Request details</h2></div>
      <dl class="detail-grid"><div><dt>Document</dt><dd>${esc(service.name)}</dd></div><div><dt>Fee</dt><dd>${esc(money(item.feeCentavos))}</dd></div>
      <div><dt>Estimated processing</dt><dd>${esc(service.processingDays)} days</dd></div><div><dt>Last updated</dt><dd>${esc(date(item.updatedAt))}</dd></div>
      <div><dt>Purpose</dt><dd class="preserve-lines">${esc(item.purpose)}</dd></div><div><dt>Assignment</dt><dd>${item.processedByStaffId === user.id ? 'Assigned to you' : item.processedByStaffId ? 'Assigned to a staff member' : 'Awaiting staff assignment'}</dd></div></dl>
      ${Object.keys(item.details || {}).length ? `<h3>Additional details</h3><dl class="detail-grid">${Object.entries(item.details).map(([key, value]) => `<div><dt>${esc(key)}</dt><dd>${esc(value ?? '—')}</dd></div>`).join('')}</dl>` : ''}
      <h3>Requirements</h3>${service.requirements.length ? `<ul>${service.requirements.map(value => `<li>${esc(value)}</li>`).join('')}</ul>` : '<p class="muted">No supporting requirements listed.</p>'}</section>
      <section class="card"><div class="card-header"><h2>Resident details</h2></div><p class="muted">Details recorded when this request was submitted.</p>
      <dl class="detail-grid"><div><dt>Full name</dt><dd>${esc(residentProfile.fullName)}</dd></div><div><dt>Email</dt><dd>${esc(residentProfile.email)}</dd></div>
      <div><dt>Phone</dt><dd>${esc(residentProfile.phone || 'Not provided')}</dd></div><div><dt>Address</dt><dd>${esc(residentProfile.address)}</dd></div></dl>
      ${!resident && !canWork && !closed ? '<div class="notice">Another staff member is handling this request. You can view its details and add comments.</div>' : ''}
      ${!resident && !closed && (admin || !item.processedByStaffId) ? `<form data-claim class="stack"><p class="muted">${item.processedByStaffId ? 'Take responsibility for this request.' : 'Claim this request to take responsibility for processing it.'}</p>${errorBox}<button type="submit" class="button secondary">${item.processedByStaffId === user.id ? 'Keep assigned to me' : 'Assign to me'}</button></form>` : ''}
      ${admin && !closed ? '<div data-assignment></div>' : ''}</section></div>
      ${nextStatuses.length ? `<section class="card"><h2>Update request</h2><form data-status class="form-grid"><div class="field"><label for="next-status">Next step</label>
        <select id="next-status" name="status">${nextStatuses.map(status => `<option value="${esc(status)}">${esc(actionLabels[status])}</option>`).join('')}</select></div>
        <div class="field"><label for="status-note">Message to the resident <span data-note-required>(optional)</span></label><textarea id="status-note" name="note" rows="3" maxlength="2000"></textarea></div>
        <p class="muted">The resident will see this update and your message.</p>${errorBox}<div><button type="submit" class="button primary">Save update</button></div></form></section>` : ''}
      ${resident && item.status === 'pending' ? `<section class="card"><h2>Need to cancel?</h2><form data-cancel class="stack"><p class="muted">You can cancel while your request is pending.</p>${errorBox}<div><button type="submit" class="button danger">Cancel request</button></div></form></section>` : ''}
      <div class="grid two-columns"><section class="card"><div class="card-header"><h2>Supporting files</h2><span class="muted">${files.length} of 10</span></div>
      <div data-file-error>${errorBox}</div>${files.length ? `<ul class="attachment-list">${files.map(file => `<li><div><strong>${esc(file.fileName)}</strong><p class="muted">${esc((file.byteSize / 1024).toFixed(1))} KB · ${esc(date(file.createdAt))}</p></div>
        <div class="toolbar"><button class="button secondary small" type="button" data-download="${esc(file.id)}">Download<span class="sr-only"> ${esc(file.fileName)}</span></button>
        ${canEditFiles && (!resident || file.uploadedBy === user.id) ? `<button class="button danger small" type="button" data-delete="${esc(file.id)}">Remove<span class="sr-only"> ${esc(file.fileName)}</span></button>` : ''}</div></li>`).join('')}</ul>` : '<p class="muted">No files attached yet.</p>'}
      ${canEditFiles && files.length < 10 ? `<form data-upload class="stack"><div class="field"><label for="request-file">Add a supporting file</label><input id="request-file" name="file" type="file" accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg" required><p class="muted">PDF, PNG, or JPEG. Maximum 5 MB per file.</p></div>${errorBox}<div><button class="button secondary" type="submit">Upload file</button></div></form>` : `<p class="muted">${files.length >= 10 && canEditFiles ? 'The attachment limit has been reached.' : 'Attachments are locked at this stage.'}</p>`}</section>
      <section class="card"><h2>Status history</h2><ol class="timeline">${item.history.map(entry => `<li class="timeline-item"><div>${statusBadge(entry.toStatus)}</div><p class="muted">${esc(date(entry.createdAt))}</p>${entry.note ? `<p class="preserve-lines">${esc(entry.note)}</p>` : ''}</li>`).join('')}</ol></section></div>
      <section class="card"><div class="card-header"><h2>Comments</h2><span class="muted">${commentResponse.pagination.total} total</span></div>
      ${commentResponse.data.length ? `<div class="stack">${commentResponse.data.map(comment => `<article class="comment"><div class="card-header"><strong>${esc(comment.authorName)}${comment.authorId === user.id ? ' (you)' : ''}</strong>
      <span class="muted">${esc(date(comment.createdAt))}</span></div>${comment.isInternal ? '<span class="status-badge">Staff note</span>' : ''}<p class="preserve-lines">${esc(comment.body)}</p></article>`).join('')}</div>` : '<p class="muted">No comments yet. Add a message if you need to clarify something.</p>'}
      <div data-comment-pages>${pager(commentResponse.pagination)}</div><form data-comment class="stack"><div class="field"><label for="comment-body">Your message</label><textarea id="comment-body" name="body" rows="3" maxlength="3000" required></textarea></div>
      ${resident ? '' : '<label><input type="checkbox" name="isInternal"> Internal staff note (hidden from the resident)</label>'}${errorBox}<div><button class="button primary" type="submit">Post comment</button></div></form></section></div>`;

    async function mutate(operation, success) {
      try { await operation(); }
      catch (error) {
        if (error.status === 409 || error.statusCode === 409) {
          await refresh('This request has changed. The latest details are shown below; review them before trying again.');
          toast('Request refreshed. Please review the latest details.');
          return;
        }
        throw error;
      }
      toast(success);
      try { await refresh(); }
      catch (error) {
        if (current()) renderFailure(container, new Error(`Your change was saved, but the updated request could not be loaded. ${readableError(error)}`),
          () => renderRequests(container, [requestId]));
      }
    }
    const claim = container.querySelector('[data-claim]');
    if (claim) bindForm(claim, () => mutate(() => api(`${path}/assignment`, { method: 'PATCH', body: { staffId: user.id, version: item.version } }), 'Request assigned to you.'));
    const statusForm = container.querySelector('[data-status]');
    if (statusForm) {
      const select = statusForm.querySelector('[name=status]');
      const note = statusForm.querySelector('[name=note]');
      select.addEventListener('change', () => {
        note.required = select.value === 'rejected';
        note.minLength = select.value === 'rejected' ? 3 : 1;
        statusForm.querySelector('[data-note-required]').textContent = select.value === 'rejected' ? '(required for rejection)' : '(optional)';
      });
      bindForm(statusForm, async () => {
        const values = new FormData(statusForm);
        const status = String(values.get('status'));
        const message = String(values.get('note') || '').trim();
        if (status === 'rejected' && message.length < 3) throw new Error('Please explain the rejection using at least three characters.');
        await mutate(() => api(`${path}/status`, { method: 'PATCH', body: { status, version: item.version, ...(message ? { note: message } : {}) } }), 'Request status updated.');
      });
    }
    const cancel = container.querySelector('[data-cancel]');
    if (cancel) bindForm(cancel, async () => {
      if (!window.confirm('Cancel this document request? You will need to submit a new request if you change your mind.')) return;
      await mutate(() => api(`${path}/status`, { method: 'PATCH', body: { status: 'cancelled', version: item.version } }), 'Request cancelled.');
    });
    const commentForm = container.querySelector('[data-comment]');
    bindForm(commentForm, async () => {
      const values = new FormData(commentForm);
      await mutate(async () => {
        await api(`${path}/comments`, { method: 'POST', body: { body: String(values.get('body')).trim(), isInternal: !resident && values.get('isInternal') === 'on' } });
        commentPage = Math.max(1, Math.ceil((commentResponse.pagination.total + 1) / 20));
      }, 'Comment posted.');
    });
    for (const button of container.querySelectorAll('[data-comment-pages] [data-page]')) button.addEventListener('click', async () => {
      button.disabled = true;
      commentPage = Number(button.dataset.page);
      try { await refresh(); } catch (error) { toast(readableError(error)); button.disabled = false; }
    });
    const upload = container.querySelector('[data-upload]');
    if (upload) bindForm(upload, async () => {
      const file = upload.querySelector('[name=file]').files[0];
      if (!file || !file.size || file.size > 5 * 1024 * 1024) throw new Error('Choose a file between 1 byte and 5 MB.');
      const fallbackTypes = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
      const contentType = file.type || fallbackTypes[file.name.split('.').pop().toLowerCase()];
      if (!['application/pdf', 'image/png', 'image/jpeg'].includes(contentType)) throw new Error('Choose a PDF, PNG, or JPEG file.');
      if (file.name.length > 180) throw new Error('Shorten the filename to 180 characters or fewer.');
      const contentBase64 = await fileBase64(file);
      await mutate(() => api(`${path}/attachments`, { method: 'POST', body: { fileName: file.name, contentType, contentBase64 } }), 'File uploaded.');
    });
    const fileError = container.querySelector('[data-file-error] .form-error');
    for (const button of container.querySelectorAll('[data-download]')) button.addEventListener('click', async () => {
      button.disabled = true;
      fileError.hidden = true;
      try {
        const file = files.find(entry => entry.id === button.dataset.download);
        const blob = await apiBytes(`${path}/attachments/${encodeURIComponent(file.id)}`);
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = file.fileName;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
      } catch (error) { fileError.textContent = readableError(error); fileError.hidden = false; }
      finally { button.disabled = false; }
    });
    for (const button of container.querySelectorAll('[data-delete]')) button.addEventListener('click', async () => {
      const file = files.find(entry => entry.id === button.dataset.delete);
      if (!window.confirm(`Remove “${file.fileName}” from this request?`)) return;
      button.disabled = true;
      fileError.hidden = true;
      try { await mutate(() => api(`${path}/attachments/${encodeURIComponent(file.id)}`, { method: 'DELETE' }), 'File removed.'); }
      catch (error) { fileError.textContent = readableError(error); fileError.hidden = false; button.disabled = false; }
    });
    if (admin && !closed) {
      const assignment = container.querySelector('[data-assignment]');
      assignment.innerHTML = '<p class="muted" role="status">Loading staff assignment options…</p>';
      try {
        if (!staffChoices) staffChoices = (await Promise.all([allPages('/users?role=staff&isActive=true'), allPages('/users?role=admin&isActive=true')])).flat();
        if (!current() || requestSequence !== sequence) return;
        assignment.innerHTML = `<form data-assign class="stack"><div class="field"><label for="staff-assignment">Assign a staff member</label><select id="staff-assignment" name="staffId"><option value="">Unassigned</option>
        ${staffChoices.map(staff => `<option value="${esc(staff.id)}"${staff.id === item.processedByStaffId ? ' selected' : ''}>${esc(staff.fullName)}${staff.role === 'admin' ? ' (Administrator)' : ''}</option>`).join('')}</select></div>${errorBox}<div><button class="button secondary" type="submit">Save assignment</button></div></form>`;
        const assignForm = assignment.querySelector('form');
        bindForm(assignForm, () => mutate(() => api(`${path}/assignment`, { method: 'PATCH', body: { staffId: String(new FormData(assignForm).get('staffId')) || null, version: item.version } }), 'Assignment updated.'));
      } catch (error) {
        if (current() && requestSequence === sequence) assignment.innerHTML = `<p class="form-error" role="alert">Staff assignment options could not be loaded. ${esc(readableError(error))}</p>`;
      }
    }
  }
  await refresh();
}

function fileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('This file could not be read. Choose it again and retry.'));
    reader.onabort = () => reject(new Error('The file read was cancelled.'));
    reader.onload = () => {
      const value = String(reader.result);
      const separator = value.indexOf(',');
      if (separator < 0) reject(new Error('This file could not be prepared for upload.'));
      else resolve(value.slice(separator + 1));
    };
    reader.readAsDataURL(file);
  });
}
