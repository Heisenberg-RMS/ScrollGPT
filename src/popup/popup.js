(() => {
  'use strict';

  const DEFAULT_SETTINGS = {
    scrollMode: 'balanced',
    theme: 'auto',
    showRail: true,
    autoRefreshTooltip: true,
    defaultFilter: 'all'
  };

  const els = {
    statusPill: document.getElementById('status-pill'),
    statTotal: document.getElementById('stat-total'),
    statReplies: document.getElementById('stat-replies'),
    statCurrent: document.getElementById('stat-current'),
    scrollMode: document.getElementById('scroll-mode'),
    themeMode: document.getElementById('theme-mode'),
    defaultFilter: document.getElementById('default-filter'),
    showRail: document.getElementById('show-rail'),
    autoRefresh: document.getElementById('auto-refresh'),
    btnDrawer: document.getElementById('btn-drawer'),
    btnTop: document.getElementById('btn-top'),
    btnBottom: document.getElementById('btn-bottom')
  };

  let activeTabId = null;
  let tabResolvedTheme = null;

  function applyPopupTheme(themeSetting) {
    let resolved = themeSetting;
    if (resolved !== 'dark' && resolved !== 'light') {
      if (tabResolvedTheme === 'dark' || tabResolvedTheme === 'light') {
        resolved = tabResolvedTheme;
      } else {
        resolved = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      }
    }
    document.documentElement.setAttribute('data-theme', resolved);
  }

  function getStorageArea() {
    return chrome?.storage?.sync || chrome?.storage?.local || null;
  }

  async function saveSetting(partial) {
    const area = getStorageArea();
    if (!area) return;
    try {
      await area.set(partial);
    } catch {
      // Ignore storage errors
    }
  }

  async function sendToActiveTab(payload) {
    if (activeTabId === null) return null;
    try {
      return await chrome.tabs.sendMessage(activeTabId, payload);
    } catch {
      return null;
    }
  }

  function setActionsEnabled(enabled) {
    els.btnDrawer.disabled = !enabled;
    els.btnTop.disabled = !enabled;
    els.btnBottom.disabled = !enabled;
  }

  async function loadTabStatus() {
    setActionsEnabled(false);
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs && tabs[0];
      if (!tab || typeof tab.id !== 'number') {
        els.statusPill.textContent = 'No Active Tab';
        return;
      }

      activeTabId = tab.id;
      let res = await sendToActiveTab({ type: 'GET_STATUS' });

      // If the ChatGPT tab was already open before installing/reloading, inject on demand
      if (!res || !res.ok) {
        const injected = await chrome.runtime.sendMessage({ type: 'INJECT_TAB', tabId: activeTabId });
        if (injected && injected.ok) {
          await new Promise((r) => setTimeout(r, 150));
          res = await sendToActiveTab({ type: 'GET_STATUS' });
        }
      }

      if (!res || !res.ok) {
        els.statusPill.textContent = 'Open ChatGPT';
        els.statusPill.classList.remove('is-active');
        return;
      }

      tabResolvedTheme = res.resolvedTheme;
      applyPopupTheme(els.themeMode.value);

      els.statusPill.textContent = 'Active';
      els.statusPill.classList.add('is-active');
      els.statTotal.textContent = String(res.totalTurns ?? 0);
      els.statReplies.textContent = String(res.assistantTurns ?? 0);
      els.statCurrent.textContent =
        res.totalTurns > 0 && res.activeTurnIndex >= 0 ? `#${res.activeTurnIndex + 1}` : '—';
      setActionsEnabled(res.totalTurns > 0);
    } catch {
      els.statusPill.textContent = 'Open ChatGPT';
    }
  }

  async function init() {
    const area = getStorageArea();
    const settings = area ? { ...DEFAULT_SETTINGS, ...(await area.get(DEFAULT_SETTINGS)) } : DEFAULT_SETTINGS;

    els.scrollMode.value = settings.scrollMode;
    els.themeMode.value = settings.theme;
    els.defaultFilter.value = settings.defaultFilter;
    els.showRail.checked = Boolean(settings.showRail);
    els.autoRefresh.checked = Boolean(settings.autoRefreshTooltip);

    applyPopupTheme(settings.theme);

    els.scrollMode.addEventListener('change', () => saveSetting({ scrollMode: els.scrollMode.value }));
    els.themeMode.addEventListener('change', () => {
      applyPopupTheme(els.themeMode.value);
      saveSetting({ theme: els.themeMode.value });
    });
    els.defaultFilter.addEventListener('change', () => saveSetting({ defaultFilter: els.defaultFilter.value }));
    els.showRail.addEventListener('change', () => saveSetting({ showRail: els.showRail.checked }));
    els.autoRefresh.addEventListener('change', () => saveSetting({ autoRefreshTooltip: els.autoRefresh.checked }));

    els.btnDrawer.addEventListener('click', async () => {
      await sendToActiveTab({ type: 'TOGGLE_DRAWER' });
      window.close();
    });
    els.btnTop.addEventListener('click', async () => {
      await sendToActiveTab({ type: 'JUMP_BOUNDARY', edge: 'top' });
      window.close();
    });
    els.btnBottom.addEventListener('click', async () => {
      await sendToActiveTab({ type: 'JUMP_BOUNDARY', edge: 'bottom' });
      window.close();
    });

    await loadTabStatus();
  }

  init();
})();
