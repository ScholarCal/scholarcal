/* One background preference shared with the signed-in ScholarCal account. */
(() => {
  'use strict';
  const KEY = 'scholarcal_background_v1';
  const presets = {
    default: { name: 'Midnight', image: '' },
    aurora: { name: 'Aurora', image: 'linear-gradient(145deg, #124354, #222044 55%, #491c53)' },
    forest: { name: 'Forest', image: 'url("backgrounds/forest.webp")' },
    lake: { name: 'Mountain lake', image: 'url("backgrounds/lake.webp")' },
  };
  const status = document.getElementById('background-status');
  const options = document.getElementById('appearance-options');
  const upload = document.getElementById('background-upload');
  let revision = 0;
  let owner = null;
  let version = null;
  let saving = false;
  let syncBusy = false;
  let localOverride = false;
  const key = () => `${KEY}:${owner || 'local'}`;
  async function api(path, method = 'GET', body) {
    const response = await chrome.runtime.sendMessage({ type: 'API_FETCH', path, method, ...(body ? { body } : {}) });
    if (!response || response.status < 200 || response.status >= 300) throw new Error(response?.data?.error || 'Background sync is unavailable.');
    return response.data;
  }
  async function sync() {
    if (saving || syncBusy || document.hidden) return;
    syncBusy = true;
    const operation = revision;
    try {
      const auth = await chrome.runtime.sendMessage({ type: 'GET_AUTH_STATUS' });
      const nextOwner = auth?.authenticated ? auth.user?.id : null;
      if (operation !== revision) return;
      if (nextOwner !== owner) {
        owner = nextOwner; version = null; localOverride = false; apply({ preset: 'default' });
        const cached = await chrome.storage.local.get(key());
        if (operation === revision && cached[key()]) apply(cached[key()]);
      }
      if (!owner) { status.textContent = 'Sign in to sync backgrounds with ScholarCal.'; return; }
      if (localOverride) return;
      const result = await api(`/api/appearance${version ? `?version=${encodeURIComponent(version)}` : ''}`);
      if (operation !== revision) return;
      if (result.background) { apply(result.background); await chrome.storage.local.set({ [key()]: result.background }); }
      version = result.version;
      status.textContent = 'Syncs with your ScholarCal account.';
    } catch { status.textContent = 'Background sync is unavailable. Your selection stays on this device.'; }
    finally { syncBusy = false; }
  }
  function apply(value) {
    const custom = value?.type === 'custom' && typeof value.data === 'string'
      && value.data.length < 2800000 && /^data:image\/webp;base64,[A-Za-z0-9+/=]+$/.test(value.data);
    const image = custom ? `url("${value.data}")` : presets[value?.preset]?.image || '';
    document.body.style.backgroundImage = image;
    document.body.classList.toggle('has-background', Boolean(image));
    for (const button of options.children) button.setAttribute('aria-pressed', String(!custom && button.dataset.preset === (value?.preset || 'default')));
  }
  async function save(value) {
    saving = true;
    try {
      await chrome.storage.local.set({ [key()]: value });
      apply(value);
      if (!owner) { status.textContent = 'Saved on this device. Sign in to sync with ScholarCal.'; return; }
      const result = await api('/api/appearance', 'PUT', value);
      revision++;
      version = result.version;
      localOverride = false;
      apply(result.background || value);
      await chrome.storage.local.set({ [key()]: result.background || value });
      status.textContent = 'Saved across ScholarCal and your extension.';
    } catch { localOverride = true; status.textContent = 'Saved on this device. Sync failed; choose it again to retry.'; }
    finally { saving = false; }
  }
  for (const [id, preset] of Object.entries(presets)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sc-notes-secondary';
    button.textContent = preset.name;
    button.dataset.preset = id;
    button.addEventListener('click', async () => {
      if (saving) return;
      revision++;
      try { await save({ type: 'preset', preset: id }); } catch { status.textContent = 'Could not save background. Try again.'; }
    });
    options.append(button);
  }
  upload.addEventListener('change', async () => {
    if (saving) return;
    const file = upload.files?.[0];
    if (!file) return;
    const request = ++revision;
    let bitmap;
    try {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) throw new Error('Choose a JPG, PNG or WebP image under 10 MB.');
      status.textContent = 'Preparing background…';
      bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/webp', 0.8);
      if (data.length >= 2800000) throw new Error('This image is too complex. Please choose a smaller image.');
      if (request === revision) await save({ type: 'custom', data });
    } catch (error) { if (request === revision) status.textContent = error.message || 'Could not load image.'; }
    finally { bitmap?.close(); upload.value = ''; }
  });
  void sync();
  setInterval(sync, 30000);
  window.addEventListener('focus', sync);
  chrome.runtime.onMessage.addListener(message => {
    if (message.type === 'AUTH_CHANGED' || message.type === 'CONSENT_CHANGED') void sync();
  });
})();
