// GLB Swap — runs in the page's MAIN world at document_start.
//
// Replaces the old workflow (cors_server.py + Tampermonkey userscript):
//   - No local server: the GLB you pick is read in-browser and handed back to
//     the page directly, so there is no cross-origin request to allow.
//   - No userscript: this content script installs the same fetch/XHR hooks.
//
// The picked file is stored in IndexedDB (page origin) so it survives reloads.

(() => {
  'use strict';

  if (window.__glbSwap) return;
  window.__glbSwap = true;

  // Flip to false to silence the console output.
  const DEBUG = true;
  const PREFIX = '[GLB-Swap]';
  const log = (...a) => { if (DEBUG) console.log(PREFIX, ...a); };

  // Quick-fill presets carried over from the original userscript.
  const PRESETS = [
    { label: 'E116-Simple-ISO80-B.glb  (default)', value: 'E116-Simple-ISO80-B.glb' },
    { label: 'E86-Simple-ISO50-C.glb  (L-Modules)', value: 'E86-Simple-ISO50-C.glb' }
  ];
  const DEFAULT_TARGET = PRESETS[0].value;

  const LS_TARGET = 'glb-swap:target';
  const DB_NAME = 'glb-swap';
  const STORE = 'files';
  const KEY = 'current';

  const state = {
    // Substring of the URL whose GLB should be replaced.
    target: localStorage.getItem(LS_TARGET) || DEFAULT_TARGET,
    blob: null,        // the selected File/Blob
    blobUrl: null,     // object URL for the XHR path
    fileName: null
  };

  // Resolves once we've tried to restore a previously-saved file. The fetch
  // hook awaits this so an early GLB request still gets the swap.
  let resolveReady;
  state.ready = new Promise((r) => { resolveReady = r; });

  // ---------------------------------------------------------------- IndexedDB
  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(key) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbSet(key, value) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbDel(key) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // ------------------------------------------------------------------- helpers
  function setBlob(blob, fileName) {
    if (state.blobUrl) {
      try { URL.revokeObjectURL(state.blobUrl); } catch (e) { /* ignore */ }
    }
    state.blob = blob || null;
    state.fileName = blob ? (fileName || blob.name || 'model.glb') : null;
    state.blobUrl = blob ? URL.createObjectURL(blob) : null;
  }

  const matches = (url) =>
    typeof url === 'string' && !!state.target && url.includes(state.target);

  // -------------------------------------------------------- GLB auto-detect
  // Every .glb the page asks for is recorded so the UI can list the actual
  // files present instead of making you guess the name.
  const detected = new Map(); // filename -> last seen full URL

  function glbName(url) {
    try {
      const u = new URL(url, location.href);
      return decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || u.pathname);
    } catch (e) {
      return String(url).split('?')[0].split('#')[0].split('/').pop();
    }
  }

  function record(url) {
    if (typeof url !== 'string' || !url.includes('.glb')) return;
    const name = glbName(url);
    if (!name) return;
    const isNew = !detected.has(name);
    detected.set(name, url);
    if (isNew) renderDetected();
  }

  // --------------------------------------------------------------- fetch hook
  // Returns a synthesized Response built straight from the local bytes — no
  // network request, so it sidesteps CORS and connect-src CSP entirely.
  const origFetch = window.fetch;
  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url);
    if (url && url.includes('.glb')) { log('fetch glb:', url); record(url); }

    if (matches(url)) {
      await state.ready;
      if (state.blob) {
        log('swap (fetch):', url, '-> local', state.fileName);
        return new Response(state.blob, {
          status: 200,
          statusText: 'OK',
          headers: { 'Content-Type': 'model/gltf-binary' }
        });
      }
    }
    return origFetch.call(this, input, init);
  };

  // ----------------------------------------------------------------- XHR hook
  // three.js' GLTFLoader uses XHR by default; here we just point it at the
  // local blob URL (same origin as the page, so no CORS).
  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    if (typeof url === 'string' && url.includes('.glb')) record(url);
    if (matches(url) && state.blobUrl) {
      log('swap (xhr):', url, '-> local', state.fileName);
      url = state.blobUrl;
    }
    return origOpen.call(this, method, url, ...rest);
  };

  // ------------------------------------------------------- restore saved file
  (async () => {
    try {
      const saved = await idbGet(KEY);
      if (saved && saved.blob) {
        setBlob(saved.blob, saved.name);
        log('restored saved file:', state.fileName);
      }
    } catch (e) {
      log('restore failed:', e);
    } finally {
      resolveReady();
      updateStatus();
    }
  })();

  // ---------------------------------------------------------------------- UI
  let ui = null;

  function el(tag, styles, props) {
    const node = document.createElement(tag);
    if (styles) Object.assign(node.style, styles);
    if (props) Object.assign(node, props);
    return node;
  }

  // The known ISO-flange GLBs are pinned to the top; everything else stays
  // hidden behind them until the user clicks the pinned entry.
  const PRIORITY = PRESETS.map((p) => p.value);
  let detectedExpanded = false;

  function priorityRank(name) {
    for (let i = 0; i < PRIORITY.length; i++) {
      if (name.includes(PRIORITY[i])) return i;
    }
    return -1;
  }

  function detectedRow(name, caret) {
    const active = !!state.target && name.includes(state.target);
    const isPrio = priorityRank(name) >= 0;
    const item = el('div', {
      padding: '4px 6px', borderRadius: '5px', cursor: 'pointer',
      wordBreak: 'break-all', fontWeight: isPrio ? '600' : '400',
      background: active ? '#173a2a' : 'transparent',
      color: active ? '#7CFFB2' : (isPrio ? '#e8eaed' : '#cfd2d6')
    }, { textContent: (caret || '') + name, title: detected.get(name) });
    item.addEventListener('mouseenter', () => { if (!active) item.style.background = '#26272b'; });
    item.addEventListener('mouseleave', () => { if (!active) item.style.background = 'transparent'; });
    item.addEventListener('click', () => {
      ui.targetInput.value = name;
      saveTarget(name);
      if (isPrio) detectedExpanded = !detectedExpanded; // clicking the anchor reveals/hides the rest
      renderDetected();
    });
    return item;
  }

  function renderDetected() {
    if (!ui || !ui.detected) return;
    const list = ui.detected;
    list.textContent = '';

    const names = Array.from(detected.keys());
    if (names.length === 0) {
      list.appendChild(el('div', { color: '#9aa0a6', fontStyle: 'italic' },
        { textContent: 'none yet — load / interact with the scene' }));
      return;
    }

    const priority = names.filter((n) => priorityRank(n) >= 0)
      .sort((a, b) => priorityRank(a) - priorityRank(b));
    const others = names.filter((n) => priorityRank(n) < 0).sort();

    // With no known flange to anchor on, there's nothing to hide behind.
    const expanded = detectedExpanded || priority.length === 0;
    const caret = others.length ? (expanded ? '▾ ' : '▸ ') : '';

    priority.forEach((name) => list.appendChild(detectedRow(name, caret)));

    if (expanded) {
      if (priority.length && others.length) {
        list.appendChild(el('div', { borderTop: '1px solid #3c4043', margin: '4px 0' }));
      }
      others.forEach((name) => list.appendChild(detectedRow(name)));
    } else if (others.length) {
      list.appendChild(el('div', { color: '#9aa0a6', fontStyle: 'italic', padding: '2px 6px' },
        { textContent: '+' + others.length + ' more — click above to show' }));
    }
  }

  function updateStatus() {
    if (!ui) return;
    if (state.blob) {
      ui.status.textContent = 'Loaded: ' + state.fileName;
      ui.status.style.color = '#7CFFB2';
    } else {
      ui.status.textContent = 'No file selected';
      ui.status.style.color = '#9aa0a6';
    }
    ui.targetInput.value = state.target;
  }

  async function onFile(file) {
    if (!file) return;
    setBlob(file, file.name);
    try {
      await idbSet(KEY, { blob: file, name: file.name });
    } catch (e) {
      log('save failed:', e);
    }
    updateStatus();
    ui.status.textContent = 'Loaded: ' + state.fileName + ' — reload to apply';
    ui.status.style.color = '#FFD479';
  }

  async function onClear() {
    setBlob(null, null);
    try { await idbDel(KEY); } catch (e) { log('clear failed:', e); }
    updateStatus();
  }

  function saveTarget(value) {
    state.target = (value || '').trim();
    localStorage.setItem(LS_TARGET, state.target);
  }

  function buildUi() {
    if (ui) return;

    const root = el('div', {
      position: 'fixed', bottom: '16px', right: '16px', zIndex: '2147483647',
      width: '260px', font: '12px/1.4 system-ui, sans-serif', color: '#e8eaed',
      background: '#1b1b1f', border: '1px solid #3c4043', borderRadius: '10px',
      boxShadow: '0 6px 24px rgba(0,0,0,.45)', overflow: 'hidden',
      userSelect: 'none'
    });

    // Header (click to collapse).
    const header = el('div', {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '8px 10px', background: '#26272b', cursor: 'pointer'
    });
    header.appendChild(el('span', { fontWeight: '600' }, { textContent: 'GLB Swap' }));
    const caret = el('span', { color: '#9aa0a6' }, { textContent: '▾' });
    header.appendChild(caret);

    const body = el('div', { padding: '10px', display: 'block' });

    // Target field + preset quick-fill.
    body.appendChild(el('div', { marginBottom: '4px', color: '#9aa0a6' },
      { textContent: 'Replace request containing:' }));

    const targetInput = el('input', {
      width: '100%', boxSizing: 'border-box', padding: '5px 6px',
      background: '#0f0f12', color: '#e8eaed', border: '1px solid #3c4043',
      borderRadius: '6px', marginBottom: '6px'
    }, { type: 'text', value: state.target });
    targetInput.addEventListener('input', () => { saveTarget(targetInput.value); renderDetected(); });
    body.appendChild(targetInput);

    const preset = el('select', {
      width: '100%', boxSizing: 'border-box', padding: '5px 6px',
      background: '#0f0f12', color: '#e8eaed', border: '1px solid #3c4043',
      borderRadius: '6px', marginBottom: '10px'
    });
    preset.appendChild(el('option', null, { value: '', textContent: 'Presets…', disabled: true, selected: true }));
    PRESETS.forEach((p) => preset.appendChild(el('option', null, { value: p.value, textContent: p.label })));
    preset.addEventListener('change', () => {
      if (!preset.value) return;
      targetInput.value = preset.value;
      saveTarget(preset.value);
      renderDetected();
      preset.selectedIndex = 0;
    });
    body.appendChild(preset);

    // Auto-detected GLBs (populated live by the fetch/XHR hooks).
    body.appendChild(el('div', { margin: '2px 0 4px', color: '#9aa0a6' },
      { textContent: 'Detected GLBs (click to target):' }));
    const detectedBox = el('div', {
      maxHeight: '120px', overflowY: 'auto', marginBottom: '10px',
      border: '1px solid #3c4043', borderRadius: '6px', padding: '4px',
      background: '#0f0f12'
    });
    body.appendChild(detectedBox);

    // File picker.
    const fileInput = el('input', { display: 'none' },
      { type: 'file', accept: '.glb,model/gltf-binary' });
    fileInput.addEventListener('change', () => {
      onFile(fileInput.files && fileInput.files[0]);
      fileInput.value = '';
    });

    const chooseBtn = el('button', {
      width: '100%', padding: '8px', cursor: 'pointer', fontWeight: '600',
      background: '#1a73e8', color: '#fff', border: '0', borderRadius: '6px',
      marginBottom: '8px'
    }, { type: 'button', textContent: 'Choose GLB…' });
    chooseBtn.addEventListener('click', () => fileInput.click());
    body.appendChild(chooseBtn);
    body.appendChild(fileInput);

    const status = el('div', {
      marginBottom: '8px', color: '#9aa0a6', wordBreak: 'break-all'
    }, { textContent: 'No file selected' });
    body.appendChild(status);

    const row = el('div', { display: 'flex', gap: '6px' });
    const reloadBtn = el('button', {
      flex: '1', padding: '6px', cursor: 'pointer',
      background: '#26272b', color: '#e8eaed', border: '1px solid #3c4043',
      borderRadius: '6px'
    }, { type: 'button', textContent: 'Reload' });
    reloadBtn.addEventListener('click', () => location.reload());
    const clearBtn = el('button', {
      flex: '1', padding: '6px', cursor: 'pointer',
      background: '#26272b', color: '#e8eaed', border: '1px solid #3c4043',
      borderRadius: '6px'
    }, { type: 'button', textContent: 'Clear' });
    clearBtn.addEventListener('click', onClear);
    row.appendChild(reloadBtn);
    row.appendChild(clearBtn);
    body.appendChild(row);

    let collapsed = false;
    header.addEventListener('click', () => {
      collapsed = !collapsed;
      body.style.display = collapsed ? 'none' : 'block';
      caret.textContent = collapsed ? '▸' : '▾';
    });

    root.appendChild(header);
    root.appendChild(body);
    document.documentElement.appendChild(root);

    ui = { root, status, targetInput, detected: detectedBox };
    updateStatus();
    renderDetected();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', buildUi, { once: true });
  } else {
    buildUi();
  }
})();
