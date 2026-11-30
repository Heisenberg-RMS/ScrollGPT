(() => {
  'use strict';

  const ScrollGPT = (window.ScrollGPT = window.ScrollGPT || {});

  class ScrollOptimizer {
    constructor({ onActiveTurnChange } = {}) {
      this.mode = 'balanced'; // 'balanced' | 'turbo' | 'off'
      this.onActiveTurnChange = onActiveTurnChange || (() => {});
      this.scrollContainer = null;
      this.learnedScrollContainer = null;
      this.orderedTurns = [];
      this.observedTurns = new Set();
      this.visibleRatios = new Map();
      this.lastActiveIndex = -1;
      this.programmaticScrollUntil = 0;
      this.pendingHeights = new Map();
      this.heightFlushRaf = null;
      this.highlightTimer = null;

      this._setupObservers();
    }

    _setupObservers() {
      this.resizeObserver = new ResizeObserver((entries) => {
        if (this.mode === 'off') return;
        for (const entry of entries) {
          const el = entry.target;
          const height =
            entry.borderBoxSize?.[0]?.blockSize ??
            entry.contentRect?.height ??
            0;
          if (height > 20) {
            const rounded = Math.round(height);
            const prev = Number(el.dataset.sgptH || 0);
            if (Math.abs(rounded - prev) >= 4) {
              this.pendingHeights.set(el, rounded);
            }
          }
        }
        if (this.pendingHeights.size > 0 && this.heightFlushRaf === null) {
          this.heightFlushRaf = requestAnimationFrame(() => {
            this.heightFlushRaf = null;
            for (const [el, h] of this.pendingHeights.entries()) {
              el.dataset.sgptH = String(h);
              el.style.setProperty('--sgpt-intrinsic-h', `${h}px`);
            }
            this.pendingHeights.clear();
          });
        }
      });

      // Use viewport root (null) so nested ChatGPT scroll wrappers never break intersection tracking
      this.nearObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const el = entry.target;
            if (entry.isIntersecting) {
              el.classList.add('sgpt-turn-near');
              el.classList.remove('sgpt-turn-far');
            } else {
              el.classList.remove('sgpt-turn-near');
              el.classList.add('sgpt-turn-far');
            }
          }
        },
        {
          root: null,
          rootMargin: '650px 0px'
        }
      );

      this.activeObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              this.visibleRatios.set(entry.target, entry.intersectionRatio);
              entry.target.classList.add('sgpt-turn-visible');
            } else {
              this.visibleRatios.delete(entry.target);
              entry.target.classList.remove('sgpt-turn-visible');
            }
          }
          this._emitBestActiveTurn();
        },
        {
          root: null,
          threshold: [0, 0.1, 0.25, 0.5, 0.8]
        }
      );

      // Capturing scroll listener learns the true scrolling element automatically and tracks active turn
      this._onCapturedScroll = ScrollGPT.Utils.rafThrottle((eventTarget) => {
        if (
          eventTarget instanceof Element &&
          !eventTarget.closest('#sgpt-root, nav, aside') &&
          eventTarget.scrollHeight > eventTarget.clientHeight + 20 &&
          eventTarget.clientHeight > Math.min(200, window.innerHeight * 0.35)
        ) {
          this.learnedScrollContainer = eventTarget;
          this.scrollContainer = eventTarget;
        }
        if (Date.now() >= this.programmaticScrollUntil) {
          this._detectActiveTurnByViewport();
        }
      });

      this._scrollCaptureHandler = (e) => {
        if (e.target && e.target !== document) {
          this._onCapturedScroll(e.target);
        } else {
          this._onCapturedScroll(document.scrollingElement || document.documentElement);
        }
      };
      document.addEventListener('scroll', this._scrollCaptureHandler, {
        capture: true,
        passive: true
      });
    }

    _detectActiveTurnByViewport() {
      if (this.orderedTurns.length === 0) return;

      const anchorY = window.innerHeight * 0.35;
      let lo = 0;
      let hi = this.orderedTurns.length - 1;
      let bestIdx = 0;

      // Binary search for the turn closest to / straddling anchorY
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const rect = this.orderedTurns[mid].getBoundingClientRect();
        if (rect.top <= anchorY && rect.bottom >= anchorY) {
          bestIdx = mid;
          break;
        }
        if (rect.bottom < anchorY) {
          bestIdx = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }

      // Refine around bestIdx in case a tiny turn or gap is closer to anchorY
      let bestDist = Infinity;
      const start = Math.max(0, bestIdx - 1);
      const end = Math.min(this.orderedTurns.length - 1, bestIdx + 2);
      for (let i = start; i <= end; i += 1) {
        const rect = this.orderedTurns[i].getBoundingClientRect();
        if (rect.height === 0) continue;
        const dist =
          rect.top <= anchorY && rect.bottom >= anchorY
            ? 0
            : Math.min(Math.abs(rect.top - anchorY), Math.abs(rect.bottom - anchorY));
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }

      if (bestIdx >= 0 && bestIdx < this.orderedTurns.length) {
        const rawIdx = Number(this.orderedTurns[bestIdx].dataset.sgptIdx);
        const globalIdx = Number.isNaN(rawIdx) ? bestIdx : rawIdx;
        if (globalIdx !== this.lastActiveIndex) {
          this.lastActiveIndex = globalIdx;
          this.onActiveTurnChange(globalIdx);
        }
      }
    }

    _emitBestActiveTurn() {
      if (Date.now() < this.programmaticScrollUntil) return;
      if (this.visibleRatios.size === 0) return;

      let bestEl = null;
      let bestScore = -1;
      const viewportMid = window.innerHeight * 0.4;

      for (const [el, ratio] of this.visibleRatios.entries()) {
        const rect = el.getBoundingClientRect();
        const centerDist = Math.abs((rect.top + rect.bottom) / 2 - viewportMid);
        const proximityBoost = Math.max(0, 1 - centerDist / window.innerHeight) * 0.45;
        const score = ratio + proximityBoost;
        if (score > bestScore) {
          bestScore = score;
          bestEl = el;
        }
      }

      if (bestEl && bestEl.dataset.sgptIdx !== undefined) {
        const idx = Number(bestEl.dataset.sgptIdx);
        if (!Number.isNaN(idx) && idx !== this.lastActiveIndex) {
          this.lastActiveIndex = idx;
          this.onActiveTurnChange(idx);
        }
      }
    }

    setMode(mode) {
      const next = mode === 'turbo' || mode === 'off' ? mode : 'balanced';
      if (this.mode === next) return;
      this.mode = next;
      this._applyModeClassesToAll();
    }

    setScrollContainer(container) {
      if (container) {
        this.scrollContainer = container;
      }
    }

    _applyModeClasses(el, isStreaming, isTail = false) {
      el.classList.remove('sgpt-optimized', 'sgpt-turbo', 'sgpt-turn-streaming', 'sgpt-turn-tail');
      if (this.mode === 'off') {
        return;
      }
      el.classList.add('sgpt-optimized');
      if (this.mode === 'turbo') {
        el.classList.add('sgpt-turbo');
      }
      if (isStreaming) {
        el.classList.add('sgpt-turn-streaming');
      }
      if (isTail) {
        el.classList.add('sgpt-turn-tail');
      }
    }

    _applyModeClassesToAll() {
      const len = this.orderedTurns.length;
      for (let i = 0; i < len; i += 1) {
        const el = this.orderedTurns[i];
        const isStreaming = el.classList.contains('sgpt-turn-streaming');
        const isTail = i >= len - 2;
        this._applyModeClasses(el, isStreaming, isTail);
      }
    }

    /**
     * Synchronizes the optimizer with the latest list of turn metadata objects (some may be unmounted).
     */
    syncTurns(turns) {
      const nextSet = new Set();
      this.totalTurnCount = turns.length;
      const mountedTurns = turns.filter((t) => t.element && t.element.isConnected);
      this.orderedTurns = mountedTurns.map((t) => t.element);
      const total = turns.length;

      for (const turn of mountedTurns) {
        const el = turn.element;
        nextSet.add(el);
        el.dataset.sgptIdx = String(turn.index);

        if (!this.observedTurns.has(el)) {
          this.observedTurns.add(el);
          this.resizeObserver.observe(el);
          this.nearObserver.observe(el);
          this.activeObserver.observe(el);
        }

        const isTail = turn.index >= total - 2;
        this._applyModeClasses(el, turn.isStreaming, isTail);
      }

      for (const oldEl of Array.from(this.observedTurns)) {
        if (!nextSet.has(oldEl)) {
          this.observedTurns.delete(oldEl);
          this.visibleRatios.delete(oldEl);
          this.pendingHeights.delete(oldEl);
          this.resizeObserver.unobserve(oldEl);
          this.nearObserver.unobserve(oldEl);
          this.activeObserver.unobserve(oldEl);
        }
      }

      if (turns.length === 0) {
        this.lastActiveIndex = -1;
      } else if (this.lastActiveIndex === -1 || this.lastActiveIndex >= turns.length) {
        this._detectActiveTurnByViewport();
      }
    }

    _getValidScrollContainer() {
      if (
        this.scrollContainer &&
        this.scrollContainer.isConnected &&
        (!this.orderedTurns[0] || this.scrollContainer.contains(this.orderedTurns[0])) &&
        ScrollGPT.DomAdapter.isScrollableElement(this.scrollContainer)
      ) {
        return this.scrollContainer;
      }
      const detected = ScrollGPT.DomAdapter.findScrollContainer(this.orderedTurns);
      this.scrollContainer = detected;
      return detected;
    }

    _performScroll(container, isRootScroller, top, behavior) {
      if (isRootScroller) {
        window.scrollTo({ top, behavior });
      } else {
        if (behavior === 'instant') {
          const prevSB = container.style.scrollBehavior;
          container.style.scrollBehavior = 'auto';
          container.scrollTop = top;
          container.style.scrollBehavior = prevSB;
        } else {
          container.scrollTo({ top, behavior });
        }
      }
    }

    /**
     * Scrolls reliably to a turn element and highlights it.
     */
    scrollToTurn(turnEl, { instant = false, targetIndex = null } = {}) {
      if (!turnEl || !turnEl.isConnected) return;

      const idx = targetIndex !== null ? targetIndex : Number(turnEl.dataset.sgptIdx);
      if (!Number.isNaN(idx)) {
        this.lastActiveIndex = idx;
        this.programmaticScrollUntil = Date.now() + 650;
      }

      const wasUnmeasured = !turnEl.dataset.sgptH;
      turnEl.classList.add('sgpt-turn-visible');

      const container = this._getValidScrollContainer();
      const reduceMotion =
        window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      const isRootScroller =
        !container ||
        container === document.documentElement ||
        container === document.body ||
        container === document.scrollingElement;

      const getScrollTop = () => (isRootScroller ? window.scrollY : container.scrollTop);
      const computeTargetTop = () => {
        const rect = turnEl.getBoundingClientRect();
        const containerTop = isRootScroller ? 0 : container.getBoundingClientRect().top;
        return Math.max(0, getScrollTop() + (rect.top - containerTop) - 24);
      };

      const beforeTop = getScrollTop();
      const targetTop = computeTargetTop();
      const distance = Math.abs(targetTop - beforeTop);

      // Use 'instant' (never 'auto') to bypass CSS scroll-behavior: smooth on far/unmeasured jumps
      const behavior =
        instant || reduceMotion || wasUnmeasured || distance > 2400 ? 'instant' : 'smooth';

      this._performScroll(container, isRootScroller, targetTop, behavior);

      // Verify movement and re-align if newly rendered content-visibility blocks shifted layout
      setTimeout(() => {
        if (!turnEl.isConnected) return;
        const afterTop = getScrollTop();
        if (Math.abs(afterTop - beforeTop) < 2 && distance > 24) {
          turnEl.scrollIntoView({ behavior: 'instant', block: 'start' });
          return;
        }
        const rect = turnEl.getBoundingClientRect();
        const containerTop = isRootScroller ? 0 : container.getBoundingClientRect().top;
        const offsetFromTop = rect.top - containerTop;
        if (Math.abs(offsetFromTop - 24) > 120) {
          this._performScroll(container, isRootScroller, computeTargetTop(), 'instant');
        }
      }, 110);

      this._flashHighlight(turnEl);
    }

    /**
     * Jumps to a turn that may currently be unmounted by ChatGPT's virtualizer,
     * homing in over a few short steps until ChatGPT mounts the target DOM element.
     */
    scrollToVirtualizedTurn(turn, allTurns, resolveElementForTurn) {
      if (!turn) return;
      if (turn.element && turn.element.isConnected) {
        this.scrollToTurn(turn.element, { targetIndex: turn.index });
        return;
      }

      this.lastActiveIndex = turn.index;
      this.programmaticScrollUntil = Date.now() + 1200;

      const container = this._getValidScrollContainer();
      const isRootScroller =
        !container ||
        container === document.documentElement ||
        container === document.body ||
        container === document.scrollingElement;

      const getMaxScroll = () =>
        isRootScroller ? document.documentElement.scrollHeight : container.scrollHeight;
      const getClientH = () => (isRootScroller ? window.innerHeight : container.clientHeight);
      const getScrollTop = () => (isRootScroller ? window.scrollY : container.scrollTop);

      const maxScroll = Math.max(0, getMaxScroll() - getClientH());
      let targetTop;
      if (typeof turn.approxScrollTop === 'number') {
        targetTop = Math.max(0, Math.min(maxScroll, turn.approxScrollTop));
      } else {
        const ratio = allTurns.length > 1 ? turn.index / (allTurns.length - 1) : 0;
        targetTop = Math.round(ratio * maxScroll);
      }

      this._performScroll(container, isRootScroller, targetTop, 'instant');

      let attempts = 0;
      const seek = () => {
        attempts += 1;
        const resolved = resolveElementForTurn(turn);
        if (resolved && resolved.isConnected) {
          this.scrollToTurn(resolved, { instant: true, targetIndex: turn.index });
          return;
        }
        if (attempts >= 5) return;

        // Inspect currently mounted turns to step toward the target turn index
        const mounted = this.orderedTurns
          .map((el) => ({ el, idx: Number(el.dataset.sgptIdx) }))
          .filter((x) => !Number.isNaN(x.idx))
          .sort((a, b) => a.idx - b.idx);

        const curTop = getScrollTop();
        const curMax = Math.max(0, getMaxScroll() - getClientH());
        let stepTop = curTop;

        if (mounted.length > 0) {
          const minIdx = mounted[0].idx;
          const maxIdx = mounted[mounted.length - 1].idx;
          const stepSize = Math.max(getClientH() * 0.75, 450);
          if (turn.index < minIdx) {
            const diff = minIdx - turn.index;
            stepTop = Math.max(0, curTop - Math.max(stepSize, diff * 260));
          } else if (turn.index > maxIdx) {
            const diff = turn.index - maxIdx;
            stepTop = Math.min(curMax, curTop + Math.max(stepSize, diff * 260));
          }
        } else {
          const ratio = allTurns.length > 1 ? turn.index / (allTurns.length - 1) : 0;
          stepTop = Math.round(ratio * curMax);
        }

        if (Math.abs(stepTop - curTop) < 10) {
          stepTop = turn.index === 0 ? 0 : curMax;
        }
        this._performScroll(container, isRootScroller, stepTop, 'instant');
        setTimeout(seek, 110);
      };

      setTimeout(seek, 110);
    }

    scrollToBoundary(edge) {
      const detected = ScrollGPT.DomAdapter.findScrollContainers(this.orderedTurns);
      const candidates = [];
      if (
        this.learnedScrollContainer &&
        this.learnedScrollContainer.isConnected &&
        this.learnedScrollContainer.scrollHeight > this.learnedScrollContainer.clientHeight + 8
      ) {
        candidates.push(this.learnedScrollContainer);
      }
      for (const c of detected) {
        if (!candidates.includes(c)) candidates.push(c);
      }

      const container = candidates[0] || this._getValidScrollContainer();
      if (container) {
        this.scrollContainer = container;
      }

      const isRoot = (c) =>
        !c ||
        c === document.documentElement ||
        c === document.body ||
        c === document.scrollingElement;

      const getScrollTop = (c = container) => (isRoot(c) ? window.scrollY : c.scrollTop);
      const getMaxScroll = (c = container) =>
        isRoot(c) ? document.documentElement.scrollHeight : c.scrollHeight;
      const getClientH = (c = container) => (isRoot(c) ? window.innerHeight : c.clientHeight);

      const beforeTop = getScrollTop();
      const maxScroll = getMaxScroll();
      const top = edge === 'top' ? 0 : maxScroll;
      const behavior = Math.abs(top - beforeTop) > 2400 ? 'instant' : 'smooth';

      const totalCount = this.totalTurnCount || this.orderedTurns.length;
      if (totalCount > 0) {
        const targetIdx = edge === 'top' ? 0 : totalCount - 1;
        this.lastActiveIndex = targetIdx;
        this.programmaticScrollUntil = Date.now() + 650;
        this.onActiveTurnChange(targetIdx);
      }

      this._performScroll(container, isRoot(container), top, behavior);

      const didReachTarget = (c) => {
        const cur = getScrollTop(c);
        if (edge === 'top') return cur <= 16;
        return getMaxScroll(c) - cur - getClientH(c) <= 32;
      };

      const settle = () => {
        const currentMax = getMaxScroll();
        if (!didReachTarget(container)) {
          this._performScroll(container, isRoot(container), edge === 'top' ? 0 : currentMax, 'instant');
        }

        // If primary container still isn't at target or didn't move, scroll all other valid candidates
        if (!didReachTarget(container) || Math.abs(getScrollTop() - beforeTop) < 2) {
          for (let i = 1; i < candidates.length; i += 1) {
            const alt = candidates[i];
            const altPrev = getScrollTop(alt);
            const altTarget = edge === 'top' ? 0 : getMaxScroll(alt);
            this._performScroll(alt, isRoot(alt), altTarget, 'instant');
            if (Math.abs(getScrollTop(alt) - altPrev) > 2) {
              this.scrollContainer = alt;
              this.learnedScrollContainer = alt;
            }
          }

          // Final anchor fallback using main's first/last content block
          const main = document.querySelector('main');
          const fallbackEl =
            this.orderedTurns.length > 1
              ? edge === 'top'
                ? this.orderedTurns[0]
                : this.orderedTurns[this.orderedTurns.length - 1]
              : main
                ? edge === 'top'
                  ? main.querySelector('article, .markdown, .whitespace-pre-wrap') || this.orderedTurns[0]
                  : (() => {
                      const blocks = main.querySelectorAll('article, .markdown, .whitespace-pre-wrap, [data-testid*="action"]');
                      return blocks[blocks.length - 1] || this.orderedTurns[0];
                    })()
                : this.orderedTurns[0];

          if (fallbackEl && !didReachTarget(this.scrollContainer)) {
            fallbackEl.scrollIntoView({
              behavior: 'instant',
              block: edge === 'top' ? 'start' : 'end'
            });
          }
        }
      };

      setTimeout(settle, 110);
      setTimeout(settle, 280);
    }

    _flashHighlight(turnEl) {
      if (this.highlightTimer) {
        clearTimeout(this.highlightTimer);
      }
      for (const el of this.observedTurns) {
        el.classList.remove('sgpt-jump-highlight');
      }
      void turnEl.offsetWidth;
      turnEl.classList.add('sgpt-jump-highlight');
      this.highlightTimer = setTimeout(() => {
        turnEl.classList.remove('sgpt-jump-highlight');
        this.highlightTimer = null;
      }, 1500);
    }

    destroy() {
      if (this.heightFlushRaf !== null) {
        cancelAnimationFrame(this.heightFlushRaf);
        this.heightFlushRaf = null;
      }
      if (this.highlightTimer) {
        clearTimeout(this.highlightTimer);
        this.highlightTimer = null;
      }
      if (this._onCapturedScroll) {
        this._onCapturedScroll.cancel();
      }
      document.removeEventListener('scroll', this._scrollCaptureHandler, { capture: true });
      this.resizeObserver.disconnect();
      this.nearObserver.disconnect();
      this.activeObserver.disconnect();
      for (const el of this.observedTurns) {
        el.classList.remove(
          'sgpt-optimized',
          'sgpt-turbo',
          'sgpt-turn-near',
          'sgpt-turn-far',
          'sgpt-turn-visible',
          'sgpt-turn-streaming',
          'sgpt-jump-highlight'
        );
        el.style.removeProperty('--sgpt-intrinsic-h');
      }
      this.observedTurns.clear();
      this.orderedTurns = [];
      this.visibleRatios.clear();
      this.pendingHeights.clear();
    }
  }

  ScrollGPT.ScrollOptimizer = ScrollOptimizer;
})();
