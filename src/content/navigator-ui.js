(() => {
  'use strict';

  const ScrollGPT = (window.ScrollGPT = window.ScrollGPT || {});

  const FILTER_MODES = ['all', 'assistant', 'user'];
  const FILTER_LABELS = {
    all: 'ALL',
    assistant: 'GPT',
    user: 'YOU'
  };

  class NavigatorUI {
    constructor({ onJumpToTurn, onJumpBoundary, onSettingChange } = {}) {
      this.onJumpToTurn = onJumpToTurn || (() => {});
      this.onJumpBoundary = onJumpBoundary || (() => {});
      this.onSettingChange = onSettingChange || (() => {});

      this.turns = [];
      this.turnById = new Map();
      this.activeTurnIndex = -1;
      this.filterMode = 'all';
      this.searchQuery = '';
      this.drawerOpen = false;
      this.collapsed = false;
      this.visible = true;
      this.theme = 'dark';
      this.autoRefreshTooltip = true;
      this.tooltipRefreshMs = 400;

      this.hoveredTurnId = null;
      this.hoveredMarkerEl = null;
      this.lastTooltipHash = null;
      this.hideTooltipTimer = null;
      this.tooltipRefreshTimer = null;
      this.lastTrackSignature = '';
      this.lastDrawerSignature = '';

      this._buildDom();
      this._bindEvents();
    }

    _el(tag, className, attrs = {}) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'text') {
          node.textContent = v;
        } else {
          node.setAttribute(k, v);
        }
      }
      return node;
    }

    _buildDom() {
      const existing = document.getElementById('sgpt-root');
      if (existing) existing.remove();

      this.root = this._el('div', '', { id: 'sgpt-root', 'data-sgpt-theme': this.theme });

      // --- Floating Vertical Rail ---
      this.rail = this._el('aside', '', { id: 'sgpt-rail', 'aria-label': 'ScrollGPT Reply Navigator' });

      const header = this._el('div', 'sgpt-rail-header');
      this.collapseBtn = this._el('button', 'sgpt-icon-btn', {
        type: 'button',
        title: 'Collapse / Expand Navigator',
        text: '⇄'
      });
      this.counterBadge = this._el('div', 'sgpt-counter-badge', { text: '0/0' });
      header.append(this.collapseBtn, this.counterBadge);

      const body = this._el('div', 'sgpt-rail-body');
      this.drawerBtn = this._el('button', 'sgpt-icon-btn', {
        type: 'button',
        title: 'Open Reply Switcher (Alt+G)',
        text: '☰'
      });
      this.filterBtn = this._el('button', 'sgpt-filter-pill', {
        type: 'button',
        title: 'Filter: All / GPT Replies / User Prompts',
        text: 'ALL'
      });

      this.topBtn = this._el('button', 'sgpt-icon-btn', {
        type: 'button',
        title: 'Jump to Top (Alt+Shift+↑)',
        text: '⤒'
      });
      this.prevBtn = this._el('button', 'sgpt-icon-btn', {
        type: 'button',
        title: 'Previous Turn (Alt+↑)',
        text: '↑'
      });

      this.track = this._el('div', 'sgpt-track', { role: 'list', 'aria-label': 'Conversation turns' });

      this.nextBtn = this._el('button', 'sgpt-icon-btn', {
        type: 'button',
        title: 'Next Turn (Alt+↓)',
        text: '↓'
      });
      this.bottomBtn = this._el('button', 'sgpt-icon-btn', {
        type: 'button',
        title: 'Jump to Latest (Alt+Shift+↓)',
        text: '⤓'
      });

      body.append(
        this.drawerBtn,
        this.filterBtn,
        this._el('div', 'sgpt-divider'),
        this.topBtn,
        this.prevBtn,
        this.track,
        this.nextBtn,
        this.bottomBtn
      );

      this.rail.append(header, body);

      // --- Auto-Refreshing Tooltip ---
      this.tooltip = this._el('div', '', { id: 'sgpt-tooltip', role: 'tooltip' });
      const tipHeader = this._el('div', 'sgpt-tip-header');
      const tipBadges = this._el('div', 'sgpt-tip-badges');
      this.tipRoleBadge = this._el('span', 'sgpt-role-badge sgpt-role-assistant', { text: 'ChatGPT' });
      this.tipNum = this._el('span', 'sgpt-tip-num', { text: '#1' });
      this.tipCodeBadge = this._el('span', 'sgpt-tip-code', { text: 'CODE' });
      tipBadges.append(this.tipRoleBadge, this.tipNum, this.tipCodeBadge);

      const tipMeta = this._el('div', 'sgpt-tip-meta');
      this.tipLiveDot = this._el('span', 'sgpt-live-dot', { title: 'Auto-refreshing preview' });
      this.tipWords = this._el('span', '', { text: '' });
      tipMeta.append(this.tipLiveDot, this.tipWords);
      tipHeader.append(tipBadges, tipMeta);

      this.tipBody = this._el('div', 'sgpt-tip-body');
      const tipFooter = this._el('div', 'sgpt-tip-footer');
      this.tipHintLeft = this._el('span', '', { text: 'Click marker to jump' });
      this.tipHintRight = this._el('span', '', { text: 'Auto-refresh: On' });
      tipFooter.append(this.tipHintLeft, this.tipHintRight);

      this.tooltip.append(tipHeader, this.tipBody, tipFooter);

      // --- Quick-Switch Drawer ---
      this.drawer = this._el('section', '', { id: 'sgpt-drawer', 'aria-label': 'Reply Switcher' });
      const drawerTop = this._el('div', 'sgpt-drawer-top');
      const titleRow = this._el('div', 'sgpt-drawer-title-row');
      const titleLeft = this._el('div', 'sgpt-drawer-title', { text: 'Reply Switcher' });
      this.drawerStats = this._el('span', 'sgpt-drawer-stats', { text: '0 turns' });
      this.drawerCloseBtn = this._el('button', 'sgpt-icon-btn', {
        type: 'button',
        title: 'Close (Esc)',
        text: '✕'
      });
      titleRow.append(titleLeft, this.drawerStats, this.drawerCloseBtn);

      this.searchInput = this._el('input', 'sgpt-search-input', {
        type: 'search',
        placeholder: 'Search replies or #number…',
        'aria-label': 'Search conversation turns'
      });

      const tabs = this._el('div', 'sgpt-drawer-tabs');
      this.tabButtons = {};
      for (const mode of FILTER_MODES) {
        const btn = this._el('button', 'sgpt-tab-btn', {
          type: 'button',
          'data-filter': mode,
          text: mode === 'all' ? 'All' : mode === 'assistant' ? 'Replies' : 'Prompts'
        });
        this.tabButtons[mode] = btn;
        tabs.append(btn);
      }

      drawerTop.append(titleRow, this.searchInput, tabs);
      this.drawerList = this._el('div', 'sgpt-drawer-list');
      this.drawer.append(drawerTop, this.drawerList);

      this.root.append(this.rail, this.drawer, this.tooltip);
      document.documentElement.appendChild(this.root);
    }

    _bindEvents() {
      this.collapseBtn.addEventListener('click', () => {
        this.setCollapsed(!this.collapsed);
        this.onSettingChange({ railCollapsed: this.collapsed });
      });

      this.drawerBtn.addEventListener('click', () => this.toggleDrawer());
      this.drawerCloseBtn.addEventListener('click', () => this.setDrawerOpen(false));

      this.filterBtn.addEventListener('click', () => {
        const idx = FILTER_MODES.indexOf(this.filterMode);
        const next = FILTER_MODES[(idx + 1) % FILTER_MODES.length];
        this.setFilterMode(next);
        this.onSettingChange({ defaultFilter: next });
      });

      this.topBtn.addEventListener('click', () => this.onJumpBoundary('top'));
      this.bottomBtn.addEventListener('click', () => this.onJumpBoundary('bottom'));
      this.prevBtn.addEventListener('click', () => this.jumpRelative(-1));
      this.nextBtn.addEventListener('click', () => this.jumpRelative(1));

      // Event delegation on marker track
      this.track.addEventListener('click', (e) => {
        const marker = e.target.closest('.sgpt-marker');
        if (!marker) return;
        const turn = this.turnById.get(marker.dataset.turnId);
        if (turn) {
          this.onJumpToTurn(turn);
        }
      });

      this.track.addEventListener('mouseover', (e) => {
        const marker = e.target.closest('.sgpt-marker');
        if (!marker) return;
        this._showTooltipForMarker(marker);
      });

      this.track.addEventListener('mouseout', (e) => {
        const related = e.relatedTarget;
        if (related && related.closest && related.closest('.sgpt-marker') === this.hoveredMarkerEl) {
          return;
        }
        if (!related || !this.track.contains(related)) {
          this._scheduleHideTooltip();
        }
      });

      // Drawer interactions
      for (const mode of FILTER_MODES) {
        this.tabButtons[mode].addEventListener('click', () => {
          this.setFilterMode(mode);
          this.onSettingChange({ defaultFilter: mode });
        });
      }

      this.searchInput.addEventListener('input', () => {
        this.searchQuery = this.searchInput.value.trim().toLowerCase();
        this.lastDrawerSignature = '';
        this._renderDrawerList();
      });

      this.drawerList.addEventListener('click', (e) => {
        const item = e.target.closest('.sgpt-drawer-item');
        if (!item) return;
        const turn = this.turnById.get(item.dataset.turnId);
        if (turn) {
          this.onJumpToTurn(turn);
        }
      });

      // Keyboard navigation shortcuts
      this._onKeyDown = (e) => {
        if (!this.visible) return;
        if (e.key === 'Escape' && this.drawerOpen) {
          this.setDrawerOpen(false);
          return;
        }
        if (e.altKey && !e.ctrlKey && !e.metaKey) {
          if (e.key === 'g' || e.key === 'G') {
            e.preventDefault();
            this.toggleDrawer();
          } else if (e.key === 'ArrowUp' && e.shiftKey) {
            e.preventDefault();
            this.onJumpBoundary('top');
          } else if (e.key === 'ArrowDown' && e.shiftKey) {
            e.preventDefault();
            this.onJumpBoundary('bottom');
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            this.jumpRelative(-1);
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            this.jumpRelative(1);
          }
        }
      };
      document.addEventListener('keydown', this._onKeyDown);
    }

    setTheme(theme) {
      this.theme = theme === 'light' ? 'light' : 'dark';
      this.root.setAttribute('data-sgpt-theme', this.theme);
    }

    setVisible(visible) {
      this.visible = Boolean(visible);
      this.root.classList.toggle('sgpt-hidden', !this.visible);
      if (!this.visible) {
        this._hideTooltipNow();
      }
    }

    setCollapsed(collapsed) {
      this.collapsed = Boolean(collapsed);
      this.rail.classList.toggle('sgpt-collapsed', this.collapsed);
      this.collapseBtn.textContent = this.collapsed ? '◧' : '⇄';
      if (this.collapsed) {
        this._hideTooltipNow();
      }
    }

    setAutoRefreshTooltip(enabled, refreshMs = 400) {
      this.autoRefreshTooltip = Boolean(enabled);
      this.tooltipRefreshMs = Math.max(200, Math.min(2000, Number(refreshMs) || 400));
      this.tipHintRight.textContent = this.autoRefreshTooltip ? 'Auto-refresh: On' : 'Auto-refresh: Off';
      this.tipLiveDot.classList.toggle('sgpt-live-on', this.autoRefreshTooltip);
      if (this.hoveredTurnId) {
        this._restartTooltipRefreshTimer();
      }
    }

    setFilterMode(mode) {
      const next = FILTER_MODES.includes(mode) ? mode : 'all';
      this.filterMode = next;
      this.filterBtn.textContent = FILTER_LABELS[next];
      for (const m of FILTER_MODES) {
        this.tabButtons[m].classList.toggle('sgpt-tab-active', m === next);
      }
      this.lastTrackSignature = '';
      this.lastDrawerSignature = '';
      this._renderTrack();
      this._renderDrawerList();
    }

    toggleDrawer() {
      this.setDrawerOpen(!this.drawerOpen);
    }

    setDrawerOpen(open) {
      this.drawerOpen = Boolean(open);
      this.drawer.classList.toggle('sgpt-open', this.drawerOpen);
      this.drawerBtn.classList.toggle('sgpt-btn-active', this.drawerOpen);
      if (this.drawerOpen) {
        this.lastDrawerSignature = '';
        this._renderDrawerList();
        requestAnimationFrame(() => this.searchInput.focus());
      }
    }

    _getFilteredTurns({ applySearch = false } = {}) {
      let list = this.turns;
      if (this.filterMode === 'assistant') {
        list = list.filter((t) => t.role === 'assistant');
      } else if (this.filterMode === 'user') {
        list = list.filter((t) => t.role === 'user');
      }

      if (applySearch && this.searchQuery) {
        const q = this.searchQuery;
        const numMatch = q.startsWith('#') ? Number(q.slice(1)) : NaN;
        list = list.filter((t) => {
          if (!Number.isNaN(numMatch) && t.number === numMatch) return true;
          return t.preview.toLowerCase().includes(q) || String(t.number) === q;
        });
      }
      return list;
    }

    setTurns(turns) {
      const prevLen = this.turns.length;
      this.turns = turns || [];
      this.turnById.clear();
      for (const turn of this.turns) {
        this.turnById.set(turn.id, turn);
      }

      this._updateCounter();
      this._renderTrack();
      if (this.drawerOpen) {
        this._renderDrawerList();
      }

      // If new turns were added while user was near the end, keep the latest markers visible in the rail/drawer
      if (this.turns.length > prevLen && (this.activeTurnIndex >= prevLen - 2 || prevLen === 0)) {
        this.track.scrollTop = this.track.scrollHeight;
        if (this.drawerOpen && !this.searchQuery) {
          this.drawerList.scrollTop = this.drawerList.scrollHeight;
        }
      }

      // Live auto-refresh tooltip if currently open
      if (this.autoRefreshTooltip && this.hoveredTurnId) {
        const refreshed = this.turnById.get(this.hoveredTurnId);
        if (refreshed) {
          this._populateTooltip(refreshed, true);
        } else {
          this._hideTooltipNow();
        }
      }
    }

    setActiveTurnIndex(index) {
      if (this.activeTurnIndex === index) return;
      this.activeTurnIndex = index;
      this._updateCounter();
      this._syncActiveClasses();
    }

    _updateCounter() {
      const total = this.turns.length;
      const current = this.activeTurnIndex >= 0 && total > 0 ? this.activeTurnIndex + 1 : 0;
      this.counterBadge.textContent = `${current}/${total}`;

      const assistantCount = this.turns.filter((t) => t.role === 'assistant').length;
      const userCount = this.turns.filter((t) => t.role === 'user').length;
      this.drawerStats.textContent = `${total} turns · ${assistantCount} replies`;
      this.tabButtons.all.textContent = `All (${total})`;
      this.tabButtons.assistant.textContent = `Replies (${assistantCount})`;
      this.tabButtons.user.textContent = `Prompts (${userCount})`;
    }

    _renderTrack() {
      const filtered = this._getFilteredTurns();
      const signature = filtered.map((t) => `${t.id}:${t.role}:${t.isStreaming ? 1 : 0}`).join('|');
      if (signature === this.lastTrackSignature) {
        this._syncActiveClasses();
        return;
      }
      this.lastTrackSignature = signature;

      this.track.textContent = '';
      if (filtered.length === 0) {
        this.track.append(this._el('div', 'sgpt-empty-track', { text: '—' }));
        return;
      }

      const frag = document.createDocumentFragment();
      for (const turn of filtered) {
        const btn = this._el('button', 'sgpt-marker', {
          type: 'button',
          role: 'listitem',
          'data-turn-id': turn.id,
          'data-turn-idx': String(turn.index),
          'data-role': turn.role,
          'aria-label': `${turn.role === 'user' ? 'Prompt' : 'Reply'} #${turn.number}`
        });
        if (turn.isStreaming) {
          btn.classList.add('sgpt-marker-streaming');
        }
        btn.append(this._el('span', 'sgpt-marker-bar'));
        frag.append(btn);
      }

      this.track.append(frag);
      this._syncActiveClasses();
    }

    _renderDrawerList() {
      if (!this.drawerOpen) return;
      const filtered = this._getFilteredTurns({ applySearch: true });
      const signature = filtered.map((t) => `${t.id}:${t.hash}`).join('|') + `|active:${this.activeTurnIndex}`;
      if (signature === this.lastDrawerSignature) return;
      this.lastDrawerSignature = signature;

      this.drawerList.textContent = '';
      if (filtered.length === 0) {
        this.drawerList.append(
          this._el('div', 'sgpt-drawer-empty', {
            text: this.turns.length === 0 ? 'Open a ChatGPT conversation to see turns.' : 'No matching turns found.'
          })
        );
        return;
      }

      const frag = document.createDocumentFragment();
      for (const turn of filtered) {
        const item = this._el('button', 'sgpt-drawer-item', {
          type: 'button',
          'data-turn-id': turn.id,
          'data-turn-idx': String(turn.index)
        });
        if (turn.index === this.activeTurnIndex) {
          item.classList.add('sgpt-item-active');
        }

        const top = this._el('div', 'sgpt-item-top');
        const leftBadges = this._el('div', 'sgpt-tip-badges');
        const roleCls =
          turn.role === 'user' ? 'sgpt-role-user' : turn.role === 'assistant' ? 'sgpt-role-assistant' : 'sgpt-role-other';
        const roleLabel = turn.role === 'user' ? 'You' : turn.role === 'assistant' ? 'ChatGPT' : 'Turn';
        leftBadges.append(
          this._el('span', `sgpt-role-badge ${roleCls}`, { text: roleLabel }),
          this._el('span', 'sgpt-tip-num', { text: `#${turn.number}` })
        );
        if (turn.hasCode) {
          leftBadges.append(this._el('span', 'sgpt-tip-code', { text: 'CODE' }));
        }

        const rightMeta = this._el('span', 'sgpt-tip-meta', {
          text: turn.isStreaming ? 'Streaming…' : `${turn.approxWords}w`
        });
        top.append(leftBadges, rightMeta);

        const preview = this._el('div', 'sgpt-item-preview', { text: turn.preview });
        item.append(top, preview);
        frag.append(item);
      }

      this.drawerList.append(frag);
    }

    _syncActiveClasses() {
      const markers = this.track.querySelectorAll('.sgpt-marker');
      let activeMarker = null;
      for (const m of markers) {
        const isActive = Number(m.dataset.turnIdx) === this.activeTurnIndex;
        m.classList.toggle('sgpt-marker-active', isActive);
        if (isActive) activeMarker = m;
      }
      if (activeMarker) {
        const markerTop = activeMarker.offsetTop;
        const markerBottom = markerTop + activeMarker.offsetHeight;
        const viewTop = this.track.scrollTop;
        const viewBottom = viewTop + this.track.clientHeight;
        if (markerTop < viewTop) {
          this.track.scrollTop = markerTop - 4;
        } else if (markerBottom > viewBottom) {
          this.track.scrollTop = markerBottom - this.track.clientHeight + 4;
        }
      }

      if (this.drawerOpen) {
        const items = this.drawerList.querySelectorAll('.sgpt-drawer-item');
        for (const item of items) {
          item.classList.toggle('sgpt-item-active', Number(item.dataset.turnIdx) === this.activeTurnIndex);
        }
      }
    }

    jumpRelative(delta) {
      const filtered = this._getFilteredTurns();
      if (filtered.length === 0) return;

      let pos = filtered.findIndex((t) => t.index === this.activeTurnIndex);
      if (pos === -1) {
        if (this.activeTurnIndex === -1) {
          pos = delta > 0 ? 0 : filtered.length - 1;
        } else if (delta > 0) {
          pos = filtered.findIndex((t) => t.index > this.activeTurnIndex);
          if (pos === -1) pos = filtered.length - 1;
        } else {
          for (let i = filtered.length - 1; i >= 0; i -= 1) {
            if (filtered[i].index < this.activeTurnIndex) {
              pos = i;
              break;
            }
          }
          if (pos === -1) pos = 0;
        }
      } else {
        pos = Math.max(0, Math.min(filtered.length - 1, pos + delta));
      }

      const target = filtered[pos];
      if (target) {
        this.onJumpToTurn(target);
      }
    }

    _showTooltipForMarker(markerEl) {
      if (this.hideTooltipTimer) {
        clearTimeout(this.hideTooltipTimer);
        this.hideTooltipTimer = null;
      }

      const turnId = markerEl.dataset.turnId;
      const turn = this.turnById.get(turnId);
      if (!turn) return;

      if (this.hoveredMarkerEl && this.hoveredMarkerEl !== markerEl) {
        this.hoveredMarkerEl.classList.remove('sgpt-marker-hovered');
      }

      this.hoveredMarkerEl = markerEl;
      this.hoveredMarkerEl.classList.add('sgpt-marker-hovered');
      this.hoveredTurnId = turnId;
      this.lastTooltipHash = null;

      this._populateTooltip(turn, false);
      this._positionTooltip(markerEl);
      this.tooltip.classList.add('sgpt-visible');
      this._restartTooltipRefreshTimer();
    }

    _populateTooltip(turn, pulseOnChange) {
      const roleCls =
        turn.role === 'user' ? 'sgpt-role-user' : turn.role === 'assistant' ? 'sgpt-role-assistant' : 'sgpt-role-other';
      const roleLabel = turn.role === 'user' ? 'You' : turn.role === 'assistant' ? 'ChatGPT' : 'Message';

      this.tipRoleBadge.className = `sgpt-role-badge ${roleCls}`;
      this.tipRoleBadge.textContent = roleLabel;
      this.tipNum.textContent = `#${turn.number} of ${this.turns.length}`;
      this.tipCodeBadge.style.display = turn.hasCode ? 'inline-block' : 'none';
      this.tipWords.textContent = turn.isStreaming ? 'Live…' : `~${turn.approxWords} words`;
      this.tipBody.textContent = turn.preview;
      this.tipLiveDot.classList.toggle('sgpt-live-on', this.autoRefreshTooltip);

      const changed = this.lastTooltipHash !== null && this.lastTooltipHash !== turn.hash;
      this.lastTooltipHash = turn.hash;

      if (pulseOnChange && changed) {
        this.tipLiveDot.classList.remove('sgpt-live-pulse');
        void this.tipLiveDot.offsetWidth;
        this.tipLiveDot.classList.add('sgpt-live-pulse');
        if (this.hoveredMarkerEl) {
          this._positionTooltip(this.hoveredMarkerEl);
        }
      }
    }

    _positionTooltip(markerEl) {
      const markerRect = markerEl.getBoundingClientRect();
      const railRect = this.rail.getBoundingClientRect();
      const tipRect = this.tooltip.getBoundingClientRect();
      const tipHeight = tipRect.height || 120;

      const rightPos = Math.max(16, window.innerWidth - railRect.left + 12);
      const centeredTop = markerRect.top + markerRect.height / 2 - tipHeight / 2;
      const clampedTop = Math.max(12, Math.min(window.innerHeight - tipHeight - 12, centeredTop));

      this.tooltip.style.right = `${rightPos}px`;
      this.tooltip.style.top = `${Math.round(clampedTop)}px`;
    }

    _restartTooltipRefreshTimer() {
      if (this.tooltipRefreshTimer) {
        clearInterval(this.tooltipRefreshTimer);
        this.tooltipRefreshTimer = null;
      }
      if (!this.autoRefreshTooltip || !this.hoveredTurnId) return;

      this.tooltipRefreshTimer = setInterval(() => {
        if (!this.hoveredTurnId || !this.autoRefreshTooltip) return;
        const turn = this.turnById.get(this.hoveredTurnId);
        if (!turn || !turn.element || !turn.element.isConnected) return;

        // Re-extract only the hovered turn so tooltip stays live with zero global overhead
        const streamingActive = ScrollGPT.DomAdapter.isAppStreaming();
        const fresh = ScrollGPT.DomAdapter.getTurnMetadata(
          turn.element,
          turn.index,
          this.turns.length,
          streamingActive
        );
        if (fresh.hash !== turn.hash) {
          this.turns[turn.index] = fresh;
          this.turnById.set(fresh.id, fresh);
          this._populateTooltip(fresh, true);
        }
      }, this.tooltipRefreshMs);
    }

    _scheduleHideTooltip() {
      if (this.hideTooltipTimer) clearTimeout(this.hideTooltipTimer);
      this.hideTooltipTimer = setTimeout(() => {
        this._hideTooltipNow();
      }, 90);
    }

    _hideTooltipNow() {
      if (this.hideTooltipTimer) {
        clearTimeout(this.hideTooltipTimer);
        this.hideTooltipTimer = null;
      }
      if (this.tooltipRefreshTimer) {
        clearInterval(this.tooltipRefreshTimer);
        this.tooltipRefreshTimer = null;
      }
      if (this.hoveredMarkerEl) {
        this.hoveredMarkerEl.classList.remove('sgpt-marker-hovered');
        this.hoveredMarkerEl = null;
      }
      this.hoveredTurnId = null;
      this.lastTooltipHash = null;
      this.tooltip.classList.remove('sgpt-visible');
    }

    destroy() {
      this._hideTooltipNow();
      document.removeEventListener('keydown', this._onKeyDown);
      if (this.root && this.root.parentNode) {
        this.root.remove();
      }
    }
  }

  ScrollGPT.NavigatorUI = NavigatorUI;
})();
