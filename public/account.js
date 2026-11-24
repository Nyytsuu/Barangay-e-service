import { api, esc, date, bindForm, toast, navigate, getUser, setUser, clearSession, getSessionVersion } from './ui.js';

const channels = { email: 'Email', sms: 'SMS' };

function formError() {
  return '<p class="form-error" role="alert" hidden></p>';
}

function displayError(element, error) {
  element.textContent = error?.message || 'Something went wrong. Please try again.';
  element.hidden = false;
}

function residencyStatus(user) {
  return user.verifiedAt
    ? '<span class="status-badge">Resident verified</span>'
    : '<span class="status-badge">Awaiting resident verification</span>';
}

export async function renderAccount(container, pathParts = []) {
  const accountSession = getSessionVersion();
  const resident = getUser()?.role === 'resident';
  let user = (await api(resident ? '/residents/me' : '/auth/me')).data;
  if (!setUser(user, accountSession)) return;
  container.innerHTML = `
    <div class="stack">
      <header class="page-heading">
        <div><p class="eyebrow">Your account</p><h1>Profile &amp; settings</h1>
        <p class="muted">Keep your details up to date and manage your sign-in.</p></div>
      </header>
      <div class="grid two-columns">
        <section class="card" aria-labelledby="profile-heading">
          <div class="card-header"><div><h2 id="profile-heading">Personal details</h2>
            <p class="muted">${resident ? 'These details help the barangay process your requests.' : 'Contact your administrator to update your account details.'}</p>
          </div></div>
          ${resident ? `
            <div data-residency-status>${residencyStatus(user)}</div>
            <form data-profile class="stack">
              <div class="field"><label for="profile-name">Full name</label>
                <input id="profile-name" name="fullName" value="${esc(user.fullName)}" autocomplete="name" minlength="2" maxlength="150" required></div>
              <div class="field"><label for="profile-email">Email address</label>
                <input id="profile-email" type="email" value="${esc(user.email)}" readonly aria-describedby="profile-email-help">
                <small id="profile-email-help" class="muted">Contact the barangay to change your email address.</small></div>
              <div class="field"><label for="profile-address">Home address</label>
                <textarea id="profile-address" name="address" autocomplete="street-address" rows="3" minlength="5" maxlength="500" required>${esc(user.address)}</textarea></div>
              <div class="field"><label for="profile-phone">Mobile number <span class="muted">(optional)</span></label>
                <input id="profile-phone" name="phone" type="tel" value="${esc(user.phone || '')}" autocomplete="tel" maxlength="25" aria-describedby="profile-phone-help">
                <small id="profile-phone-help" class="muted">For SMS alerts, use an international number such as +639171234567.</small></div>
              <p class="notice">Changing your name or address requires the barangay to verify your resident details again.</p>
              ${formError()}
              <div><button class="button primary" type="submit">Save profile</button></div>
            </form>` : `
            <dl class="stack">
              <div><dt class="muted">Full name</dt><dd>${esc(user.fullName)}</dd></div>
              <div><dt class="muted">Email address</dt><dd>${esc(user.email)}</dd></div>
              <div><dt class="muted">Mobile number</dt><dd>${esc(user.phone || 'Not provided')}</dd></div>
              <div><dt class="muted">Address</dt><dd>${esc(user.address || 'Not provided')}</dd></div>
              <div><dt class="muted">Account role</dt><dd>${esc(user.role === 'admin' ? 'Administrator' : 'Staff')}</dd></div>
            </dl>`}
        </section>
        <div class="stack">
          <section class="card" aria-labelledby="password-heading">
            <div class="card-header"><div><h2 id="password-heading">Change password</h2>
              <p class="muted">You will be signed out on all devices after saving.</p></div></div>
            <form data-password class="stack">
              <div class="field"><label for="current-password">Current password</label>
                <input id="current-password" name="currentPassword" type="password" autocomplete="current-password" maxlength="128" required></div>
              <div class="field"><label for="new-password">New password</label>
                <input id="new-password" name="newPassword" type="password" autocomplete="new-password" minlength="12" maxlength="128" required aria-describedby="password-help">
                <small id="password-help" class="muted">Use at least 12 characters and a different password from your current one.</small></div>
              <div class="field"><label for="confirm-password">Confirm new password</label>
                <input id="confirm-password" name="confirmPassword" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></div>
              ${formError()}
              <div><button class="button primary" type="submit">Update password</button></div>
            </form>
          </section>
          <section class="card" aria-labelledby="account-alerts-heading">
            <h2 id="account-alerts-heading">Notifications</h2>
            <p class="muted">Read request updates and choose whether to receive email or SMS alerts.</p>
            <button type="button" class="button secondary" data-open-notifications>Manage notifications</button>
          </section>
        </div>
      </div>
    </div>`;

  const profileForm = container.querySelector('[data-profile]');
  if (profileForm) {
    const residentStatus = container.querySelector('[data-residency-status]');
    bindForm(profileForm, async () => {
      const form = new FormData(profileForm);
      const phone = String(form.get('phone') || '').trim();
      const body = {
        fullName: String(form.get('fullName') || '').trim(),
        address: String(form.get('address') || '').trim(),
        phone: phone || null,
      };
      if (phone && (!/^\+?[0-9 ()-]{7,25}$/.test(phone) || phone.replace(/\D/g, '').length < 7 || phone.replace(/\D/g, '').length > 15)) {
        throw new Error('Enter a valid phone number with 7 to 15 digits, or leave the field empty.');
      }
      user = (await api('/residents/me', { method: 'PATCH', body })).data;
      if (!setUser(user, accountSession)) return;
      residentStatus.innerHTML = residencyStatus(user);
      toast('Your profile has been updated.');
    });
  }

  const passwordForm = container.querySelector('[data-password]');
  bindForm(passwordForm, async () => {
    const form = new FormData(passwordForm);
    const currentPassword = String(form.get('currentPassword') || '');
    const newPassword = String(form.get('newPassword') || '');
    if (newPassword !== form.get('confirmPassword')) throw new Error('The new passwords do not match.');
    if (/^\s+$/.test(newPassword)) throw new Error('Choose a password containing more than spaces.');
    if (newPassword === currentPassword) throw new Error('Choose a different password from your current one.');
    await api('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } });
    passwordForm.reset();
    if (!clearSession(accountSession)) return;
    toast('Password updated. Sign in again with your new password.');
    navigate('login');
  });
  container.querySelector('[data-open-notifications]').addEventListener('click', () => navigate('notifications'));
}

function paginationMarkup(pagination, label) {
  return `<nav class="pagination" aria-label="${esc(label)}">
    <button type="button" class="button secondary small" data-previous ${pagination.page <= 1 ? 'disabled' : ''}>Previous</button>
    <span class="muted">Page ${esc(pagination.page)} of ${esc(Math.max(1, pagination.totalPages))} · ${esc(pagination.total)} total</span>
    <button type="button" class="button secondary small" data-next ${pagination.page >= pagination.totalPages ? 'disabled' : ''}>Next</button>
  </nav>`;
}

async function mountPreferences(container) {
  let preferences = (await api('/notifications/preferences')).data;
  // The challenge stays in this closure; only codes entered by the user come from a form.
  let challenge = null;
  let selectedChannel = 'email';
  let verificationSequence = 0;

  function render() {
    container.innerHTML = `
      <div class="card-header"><div><h2 id="alert-preferences-heading">Email &amp; SMS alerts</h2>
        <p class="muted">Updates are always available here. External alerts only remind you to sign in; they do not include request details.</p></div></div>
      <div class="grid two-columns">
        ${Object.entries(channels).map(([channel, label]) => {
          const preference = preferences[channel];
          const canEnable = preference.available && preference.verified;
          return `<section class="stack" aria-labelledby="${channel}-alerts-heading">
            <div><h3 id="${channel}-alerts-heading">${label} alerts</h3>
              <p>${esc(preference.destination || (channel === 'sms' ? 'No international mobile number set' : 'No email address set'))}</p>
              <span class="status-badge">${preference.verified ? 'Contact verified' : 'Contact not verified'}</span></div>
            ${!preference.available ? `<p class="notice">${label} alerts are not enabled by your barangay yet.</p>` : ''}
            ${preference.available && !preference.destination ? `<p class="notice">${channel === 'sms' ? 'Add an international mobile number to your profile, such as +639171234567, before verifying SMS.' : 'Ask the barangay to add a valid email address to your account.'}</p>` : ''}
            <form class="stack" data-preference="${channel}">
              <div class="field"><label><input name="enabled" type="checkbox" ${preference.enabled ? 'checked' : ''} ${!canEnable && !preference.enabled ? 'disabled' : ''}> Receive ${label === 'SMS' ? 'SMS' : 'email'} alerts</label></div>
              ${preference.available && !preference.verified ? '<small class="muted">Verify this contact before turning on alerts.</small>' : ''}
              ${formError()}
              <div><button type="submit" class="button secondary small" ${!canEnable && !preference.enabled ? 'disabled' : ''}>Save ${label === 'SMS' ? 'SMS' : 'email'} preference</button></div>
            </form>
          </section>`;
        }).join('')}
      </div>
      <section class="stack" aria-labelledby="contact-verification-heading">
        <h3 id="contact-verification-heading">Verify a contact</h3>
        <p class="muted">Request a six-digit code, then enter it below. Verification does not turn on alerts automatically.</p>
        <form data-request-code class="stack">
          <div class="field"><label for="verification-channel">Send a code by</label>
            <select id="verification-channel" name="channel">
              ${Object.entries(channels).map(([channel, label]) => `<option value="${channel}" ${selectedChannel === channel ? 'selected' : ''}>${label}</option>`).join('')}
            </select></div>
          <p data-code-destination class="muted"></p>
          ${formError()}
          <div><button type="submit" class="button secondary" data-send-code>Request verification code</button></div>
        </form>
        <div data-confirm-code></div>
      </section>`;

    for (const [channel, label] of Object.entries(channels)) {
      const form = container.querySelector(`[data-preference="${channel}"]`);
      bindForm(form, async () => {
        const enabled = form.querySelector('[name="enabled"]').checked;
        preferences = (await api('/notifications/preferences', { method: 'PATCH', body: { [channel]: enabled } })).data;
        render();
        toast(`${label} alerts ${enabled ? 'turned on' : 'turned off'}.`);
      });
    }

    const requestForm = container.querySelector('[data-request-code]');
    const channelSelect = requestForm.querySelector('[name="channel"]');
    function updateChannel() {
      selectedChannel = channelSelect.value === 'sms' ? 'sms' : 'email';
      const preference = preferences[selectedChannel];
      requestForm.querySelector('[data-send-code]').disabled = !preference.available || !preference.destination;
      requestForm.querySelector('[data-code-destination]').textContent = !preference.available
        ? `${channels[selectedChannel]} alerts are not enabled by your barangay yet.`
        : preference.destination ? `The code will be sent to ${preference.destination}.`
          : 'Update your contact details before requesting a code.';
    }
    channelSelect.addEventListener('change', () => {
      verificationSequence += 1;
      challenge = null;
      container.querySelector('[data-confirm-code]').replaceChildren();
      const error = requestForm.querySelector('.form-error');
      error.hidden = true;
      error.textContent = '';
      updateChannel();
    });
    bindForm(requestForm, async () => {
      const requestSequence = ++verificationSequence;
      const channel = selectedChannel;
      const preference = preferences[channel];
      if (!preference.available || !preference.destination) throw new Error('This contact is not ready for verification.');
      const result = await api('/notifications/verification', { method: 'POST', body: { channel } });
      if (requestSequence !== verificationSequence) return;
      challenge = { id: result.data.challengeId, expiresAt: result.data.expiresAt, channel, destination: preference.destination };
      renderConfirmation();
      toast('Your verification code has been queued. Check your email or phone shortly.');
    });
    updateChannel();
    renderConfirmation();
  }

  function renderConfirmation() {
    const target = container.querySelector('[data-confirm-code]');
    if (!challenge) { target.replaceChildren(); return; }
    const activeChallenge = challenge;
    target.innerHTML = `<form data-confirmation class="stack">
      <p class="notice">A code was requested for ${esc(activeChallenge.destination)}. Codes are valid for 15 minutes; this code expires ${esc(date(activeChallenge.expiresAt))}. You have up to five attempts.</p>
      <div class="field"><label for="verification-code">Six-digit verification code</label>
        <input id="verification-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" minlength="6" maxlength="6" required></div>
      ${formError()}
      <div><button type="submit" class="button primary">Verify ${channels[activeChallenge.channel] === 'SMS' ? 'mobile number' : 'email address'}</button></div>
      <small class="muted">Allow a minute before requesting another code. You can request up to five codes per day for each contact.</small>
    </form>`;
    const form = target.querySelector('form');
    bindForm(form, async () => {
      if (challenge !== activeChallenge) throw new Error('Request a new code to verify this contact.');
      const code = String(new FormData(form).get('code') || '').trim();
      preferences = (await api('/notifications/verification/confirm', {
        method: 'POST', body: { challengeId: activeChallenge.id, code },
      })).data;
      challenge = null;
      render();
      toast('Contact verified. You can now turn on alerts using the checkbox above.');
    });
    form.querySelector('[name="code"]').focus();
  }
  render();
}

const deliveryLabels = {
  queued: 'Waiting to send', processing: 'Sending', accepted: 'Accepted by service',
  failed: 'Could not send', unknown: 'Delivery outcome unknown', cancelled: 'Cancelled',
};

async function mountDeliveries(container) {
  let page = 1;
  let loading = false;
  async function load(nextPage = page) {
    if (loading) return;
    loading = true;
    container.setAttribute('aria-busy', 'true');
    try {
      const result = await api(`/notifications/deliveries?page=${nextPage}&limit=20`);
      page = result.pagination.page;
      container.innerHTML = `
        <div><button type="button" class="button secondary small" data-refresh-history>Refresh history</button></div>
        <p class="muted">“Accepted by service” means the email or SMS service accepted the message. It does not confirm that it reached you.</p>
        ${result.data.length ? `<ul class="stack">${result.data.map(item => `<li class="card">
          <div class="toolbar"><strong>${esc(channels[item.channel] || item.channel)} ${item.notificationId ? 'alert' : 'verification code'}</strong>
            <span class="status-badge">${esc(deliveryLabels[item.status] || item.status)}</span></div>
          <p class="muted">${esc(date(item.createdAt))} · ${esc(item.attempts)} send ${item.attempts === 1 ? 'attempt' : 'attempts'}</p>
          ${item.status === 'unknown' ? '<p class="muted">The result could not be confirmed. The message is not automatically resent to avoid duplicates.</p>' : ''}
        </li>`).join('')}</ul>` : '<p class="empty-state">No email or SMS messages yet.</p>'}
        ${paginationMarkup(result.pagination, 'Email and SMS history pages')}
        ${formError()}`;
      container.querySelector('[data-previous]').addEventListener('click', () => load(page - 1));
      container.querySelector('[data-next]').addEventListener('click', () => load(page + 1));
      container.querySelector('[data-refresh-history]').addEventListener('click', () => load(page));
    } catch (error) {
      let errorElement = container.querySelector('.form-error');
      if (!errorElement) {
        container.innerHTML = formError() + '<button type="button" class="button secondary small" data-retry-history>Try again</button>';
        errorElement = container.querySelector('.form-error');
        container.querySelector('[data-retry-history]').addEventListener('click', () => load(page));
      }
      displayError(errorElement, error);
    } finally {
      loading = false;
      container.removeAttribute('aria-busy');
    }
  }
  await load();
}

export async function renderNotifications(container, pathParts = []) {
  container.innerHTML = `<div class="stack">
    <header class="page-heading"><div><p class="eyebrow">Stay up to date</p><h1>Notifications</h1>
      <p class="muted">Follow your request updates and manage your alerts.</p></div></header>
    <section class="card" aria-labelledby="inbox-heading">
      <div class="card-header"><div><h2 id="inbox-heading">Your updates</h2><p data-unread-count class="muted" aria-live="polite"></p></div>
        <div class="field"><label for="notification-filter">Show updates</label>
          <select id="notification-filter"><option value="">All updates</option><option value="unread">Unread</option><option value="read">Read</option></select></div>
        <button type="button" class="button secondary small" data-refresh-inbox>Refresh updates</button>
      </div>
      <div data-inbox aria-live="polite"><p class="muted">Loading updates…</p></div>
    </section>
    <section class="card stack" data-preferences aria-labelledby="alert-preferences-heading"><h2 id="alert-preferences-heading">Email &amp; SMS alerts</h2><p class="muted">Loading preferences…</p></section>
    <details class="card" data-delivery-details><summary>Email &amp; SMS history</summary><div class="stack" data-deliveries></div></details>
  </div>`;
  const inbox = container.querySelector('[data-inbox]');
  const preferencesSection = container.querySelector('[data-preferences]');
  const deliveriesSection = container.querySelector('[data-deliveries]');
  const filter = container.querySelector('#notification-filter');
  const unreadCount = container.querySelector('[data-unread-count]');
  let page = 1;
  let sequence = 0;

  async function loadInbox(nextPage = page) {
    const currentSequence = ++sequence;
    inbox.setAttribute('aria-busy', 'true');
    try {
      const status = filter.value;
      const result = await api(`/notifications?page=${nextPage}&limit=20${status ? `&status=${encodeURIComponent(status)}` : ''}`);
      if (currentSequence !== sequence) return;
      if (nextPage > 1 && nextPage > result.pagination.totalPages) {
        await loadInbox(Math.max(1, result.pagination.totalPages));
        return;
      }
      page = result.pagination.page;
      unreadCount.textContent = `${result.unreadCount} unread ${result.unreadCount === 1 ? 'update' : 'updates'}`;
      inbox.innerHTML = `${result.data.length ? `<ul class="stack">${result.data.map(item => `<li class="card" data-notification="${esc(item.id)}">
        <div class="toolbar"><span class="status-badge">${item.status === 'unread' ? 'Unread' : 'Read'}</span><span class="muted">${esc(date(item.createdAt))}</span></div>
        <p>${esc(item.message)}</p><div class="toolbar">
          ${item.requestId ? `<button type="button" class="button secondary small" data-view-request>View request</button>` : ''}
          ${item.status === 'unread' ? '<button type="button" class="button secondary small" data-mark-read>Mark as read</button>' : ''}
        </div>
      </li>`).join('')}</ul>` : `<div class="empty-state"><p>${status === 'unread' ? 'You are all caught up.' : 'No updates to show yet.'}</p></div>`}
      ${paginationMarkup(result.pagination, 'Notification pages')}${formError()}`;
      inbox.querySelector('[data-previous]').addEventListener('click', () => loadInbox(page - 1));
      inbox.querySelector('[data-next]').addEventListener('click', () => loadInbox(page + 1));
      for (const item of result.data) {
        const row = [...inbox.querySelectorAll('[data-notification]')].find(element => element.dataset.notification === item.id);
        const view = row.querySelector('[data-view-request]');
        if (view) view.addEventListener('click', () => navigate(`requests/${encodeURIComponent(item.requestId)}`));
        const mark = row.querySelector('[data-mark-read]');
        if (mark) mark.addEventListener('click', async () => {
          mark.disabled = true;
          try {
            await api(`/notifications/${encodeURIComponent(item.id)}/read`, { method: 'PATCH' });
            await loadInbox(page);
          } catch (error) {
            displayError(inbox.querySelector('.form-error'), error);
          } finally { mark.disabled = false; }
        });
      }
    } catch (error) {
      if (currentSequence !== sequence) return;
      let errorElement = inbox.querySelector('.form-error');
      if (!errorElement) { inbox.innerHTML = formError(); errorElement = inbox.querySelector('.form-error'); }
      displayError(errorElement, error);
    } finally {
      if (currentSequence === sequence) inbox.removeAttribute('aria-busy');
    }
  }
  filter.addEventListener('change', () => loadInbox(1));
  container.querySelector('[data-refresh-inbox]').addEventListener('click', () => loadInbox(page));
  const details = container.querySelector('[data-delivery-details]');
  let historyLoaded = false;
  details.addEventListener('toggle', async () => {
    if (!details.open || historyLoaded) return;
    historyLoaded = true;
    await mountDeliveries(deliveriesSection);
  });
  await Promise.all([
    loadInbox(1),
    mountPreferences(preferencesSection).catch(error => {
      preferencesSection.innerHTML = '<h2 id="alert-preferences-heading">Email &amp; SMS alerts</h2>' + formError();
      displayError(preferencesSection.querySelector('.form-error'), error);
    }),
  ]);
}
