// GSAP Motion Choreography — Calm, deliberate ease-in-and-out luxury editorial cadence

let toastHideTimer = null;

export function isMotionEnabled() {
  if (typeof window === 'undefined' || !window.gsap) return false;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return false;
  }
  return true;
}

export function initMotion() {
  if (isMotionEnabled()) {
    document.documentElement.classList.add('has-gsap');
  }
}

export function animateAppBoot() {
  if (!isMotionEnabled()) return;
  const { gsap } = window;

  const sidebarEl = document.getElementById('sidebar');
  const sidebarVisible = sidebarEl && !sidebarEl.classList.contains('collapsed');

  const navItems = sidebarVisible
    ? document.querySelectorAll('.hub-nav .nav-row, .page-tree .tree-row')
    : [];
  const topbar = document.querySelector('.topbar');
  const hairlines = document.querySelectorAll(
    sidebarVisible
      ? '.app-shell > .main-column > .hairline-h, .sidebar > .hairline-h, .sidebar-footer .hairline-h'
      : '.app-shell > .main-column > .hairline-h'
  );

  if (navItems.length > 0) {
    gsap.killTweensOf(navItems);
    gsap.fromTo(
      navItems,
      { opacity: 0, x: -14 },
      {
        opacity: 1,
        x: 0,
        duration: 0.85,
        stagger: 0.055,
        ease: 'power3.inOut',
        clearProps: 'transform,opacity',
      }
    );
  }

  if (topbar) {
    gsap.killTweensOf(topbar);
    gsap.fromTo(
      topbar,
      { opacity: 0, y: -8 },
      {
        opacity: 1,
        y: 0,
        duration: 0.78,
        ease: 'power3.inOut',
        clearProps: 'transform,opacity',
      }
    );
  }

  if (hairlines.length > 0) {
    gsap.killTweensOf(hairlines);
    gsap.fromTo(
      hairlines,
      { scaleX: 0, transformOrigin: 'left center' },
      {
        scaleX: 1,
        duration: 1.05,
        ease: 'power3.inOut',
        clearProps: 'transform',
      }
    );
  }
}

export function animateViewEnter(container) {
  if (!container || !isMotionEnabled()) return;
  const { gsap } = window;

  const headers = container.querySelectorAll('.view-header, .page-header, .reader-toolbar');
  const rules = container.querySelectorAll('.page-title-rule, .section-rule .rule-line, .stream-page-separator .rule');
  const items = Array.from(
    container.querySelectorAll(
      '.hub-row, .task-row, .event-row, .block-wrapper, .stream-page, .doc-reader-body > *, .filter-bar, .docs-filter-row, .pinned-folders-bar, .task-create-form'
    )
  ).slice(0, 18);

  if (headers.length > 0) {
    gsap.killTweensOf(headers);
    gsap.fromTo(
      headers,
      { opacity: 0, y: 16 },
      {
        opacity: 1,
        y: 0,
        duration: 0.78,
        ease: 'power3.inOut',
        clearProps: 'transform,opacity',
      }
    );
  }

  if (rules.length > 0) {
    gsap.killTweensOf(rules);
    gsap.fromTo(
      rules,
      { scaleX: 0, transformOrigin: 'left center' },
      {
        scaleX: 1,
        duration: 0.95,
        stagger: 0.08,
        ease: 'power3.inOut',
        clearProps: 'transform',
      }
    );
  }

  if (items.length > 0) {
    gsap.killTweensOf(items);
    gsap.fromTo(
      items,
      { opacity: 0, y: 14 },
      {
        opacity: 1,
        y: 0,
        duration: 0.72,
        stagger: 0.048,
        ease: 'power3.inOut',
        clearProps: 'transform,opacity',
      }
    );
  }
}

export function animateListRefresh(container) {
  if (!container || !isMotionEnabled()) return;
  const { gsap } = window;

  const items = Array.from(
    container.querySelectorAll('.hub-row, .task-row, .event-row, .muted-line, .section-rule')
  ).slice(0, 18);

  if (items.length === 0) return;
  gsap.killTweensOf(items);
  gsap.fromTo(
    items,
    { opacity: 0, y: 10 },
    {
      opacity: 1,
      y: 0,
      duration: 0.58,
      stagger: 0.04,
      ease: 'power3.inOut',
      clearProps: 'transform,opacity',
    }
  );
}

export function animateHairlineDraw(dividerWrapper) {
  if (!dividerWrapper || !isMotionEnabled()) return;
  const { gsap } = window;
  const rules = dividerWrapper.querySelectorAll('.divider-rule');
  if (rules.length === 0) return;

  gsap.killTweensOf(rules);
  gsap.fromTo(
    rules,
    { scaleX: 0, transformOrigin: 'center center' },
    {
      scaleX: 1,
      duration: 0.9,
      ease: 'power3.inOut',
      clearProps: 'transform',
    }
  );
}

export function animateOverlayOpen(overlayEl) {
  if (!overlayEl) return;
  if (!isMotionEnabled()) {
    overlayEl.classList.remove('hidden');
    return;
  }

  const { gsap } = window;
  const inner = overlayEl.querySelector('.overlay-inner');
  const rules = overlayEl.querySelectorAll('.hairline-h');

  gsap.killTweensOf([overlayEl, inner, ...rules]);
  overlayEl.classList.remove('hidden');

  gsap.fromTo(
    overlayEl,
    { opacity: 0 },
    {
      opacity: 1,
      duration: 0.52,
      ease: 'power2.inOut',
      clearProps: 'opacity',
    }
  );

  if (inner) {
    gsap.fromTo(
      inner,
      { opacity: 0, y: 22 },
      {
        opacity: 1,
        y: 0,
        duration: 0.68,
        ease: 'power3.inOut',
        clearProps: 'transform,opacity',
      }
    );
  }

  if (rules.length > 0) {
    gsap.fromTo(
      rules,
      { scaleX: 0, transformOrigin: 'left center' },
      {
        scaleX: 1,
        duration: 0.85,
        ease: 'power3.inOut',
        clearProps: 'transform',
      }
    );
  }
}

export function animateOverlayClose(overlayEl, instant = false) {
  if (!overlayEl || overlayEl.classList.contains('hidden')) return;
  const inner = overlayEl.querySelector('.overlay-inner');

  if (!isMotionEnabled() || instant) {
    if (window.gsap) {
      window.gsap.killTweensOf([overlayEl, inner]);
      window.gsap.set([overlayEl, inner].filter(Boolean), { clearProps: 'transform,opacity' });
    }
    overlayEl.classList.add('hidden');
    return;
  }

  const { gsap } = window;
  gsap.killTweensOf([overlayEl, inner]);

  if (inner) {
    gsap.to(inner, {
      opacity: 0,
      y: 16,
      duration: 0.4,
      ease: 'power2.inOut',
    });
  }

  gsap.to(overlayEl, {
    opacity: 0,
    duration: 0.44,
    ease: 'power2.inOut',
    onComplete: () => {
      overlayEl.classList.add('hidden');
      gsap.set([overlayEl, inner].filter(Boolean), { clearProps: 'transform,opacity' });
    },
  });
}

export function animatePopoverOpen(el) {
  if (!el) return;
  el.classList.remove('hidden');
  if (!isMotionEnabled()) return;

  const { gsap } = window;
  gsap.killTweensOf(el);
  gsap.fromTo(
    el,
    { opacity: 0, y: -8 },
    {
      opacity: 1,
      y: 0,
      duration: 0.48,
      ease: 'power3.inOut',
      clearProps: 'transform,opacity',
    }
  );
}

export function setSidebarOpen(sidebarEl, backdropEl, shouldOpen, instant = false) {
  if (!sidebarEl) return;
  sidebarEl.dataset.sidebarOpen = shouldOpen ? 'true' : 'false';
  const isMobile =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(max-width: 768px)').matches;

  if (!isMotionEnabled() || instant) {
    if (window.gsap) {
      window.gsap.killTweensOf([sidebarEl, backdropEl].filter(Boolean));
      window.gsap.set([sidebarEl, backdropEl].filter(Boolean), {
        clearProps: 'transform,width,minWidth,opacity',
      });
    }
    sidebarEl.classList.toggle('collapsed', !shouldOpen);
    if (backdropEl) {
      backdropEl.classList.toggle('hidden', !(isMobile && shouldOpen));
    }
    return;
  }

  const { gsap } = window;
  gsap.killTweensOf([sidebarEl, backdropEl].filter(Boolean));

  if (isMobile) {
    if (shouldOpen) {
      sidebarEl.classList.remove('collapsed');
      if (backdropEl) {
        backdropEl.classList.remove('hidden');
        gsap.fromTo(
          backdropEl,
          { opacity: 0 },
          { opacity: 1, duration: 0.36, ease: 'power2.inOut', clearProps: 'opacity' }
        );
      }
      gsap.fromTo(
        sidebarEl,
        { xPercent: -100, opacity: 0.85 },
        {
          xPercent: 0,
          opacity: 1,
          duration: 0.48,
          ease: 'power3.inOut',
          clearProps: 'transform,opacity',
        }
      );
    } else {
      if (backdropEl && !backdropEl.classList.contains('hidden')) {
        gsap.to(backdropEl, {
          opacity: 0,
          duration: 0.32,
          ease: 'power2.inOut',
          onComplete: () => {
            backdropEl.classList.add('hidden');
            gsap.set(backdropEl, { clearProps: 'opacity' });
          },
        });
      }
      gsap.to(sidebarEl, {
        xPercent: -100,
        opacity: 0,
        duration: 0.38,
        ease: 'power3.inOut',
        onComplete: () => {
          sidebarEl.classList.add('collapsed');
          gsap.set(sidebarEl, { clearProps: 'transform,opacity' });
        },
      });
    }
    return;
  }

  if (backdropEl) backdropEl.classList.add('hidden');

  if (shouldOpen) {
    const sidebarWidth =
      parseInt(getComputedStyle(document.documentElement).getPropertyValue('--sidebar-width'), 10) || 248;
    sidebarEl.classList.remove('collapsed');
    gsap.fromTo(
      sidebarEl,
      { width: 0, minWidth: 0, opacity: 0 },
      {
        width: sidebarWidth,
        minWidth: sidebarWidth,
        opacity: 1,
        duration: 0.68,
        ease: 'power3.inOut',
        clearProps: 'width,minWidth,opacity',
      }
    );
  } else {
    gsap.to(sidebarEl, {
      width: 0,
      minWidth: 0,
      opacity: 0,
      duration: 0.68,
      ease: 'power3.inOut',
      onComplete: () => {
        sidebarEl.classList.add('collapsed');
        gsap.set(sidebarEl, { clearProps: 'width,minWidth,opacity' });
      },
    });
  }
}

export function animateSidebarToggle(sidebarEl, backdropEl = null) {
  if (!sidebarEl) return;
  const currentlyOpen =
    sidebarEl.dataset.sidebarOpen !== undefined
      ? sidebarEl.dataset.sidebarOpen === 'true'
      : !sidebarEl.classList.contains('collapsed');
  setSidebarOpen(sidebarEl, backdropEl, !currentlyOpen);
}

export function animateToastShow(toastEl, message, durationMs = 3000) {
  if (!toastEl) return;
  clearTimeout(toastHideTimer);
  toastEl.textContent = message;
  toastEl.classList.remove('hidden');

  if (!isMotionEnabled()) {
    toastHideTimer = setTimeout(() => toastEl.classList.add('hidden'), durationMs);
    return;
  }

  const { gsap } = window;
  gsap.killTweensOf(toastEl);
  gsap.fromTo(
    toastEl,
    { opacity: 0, y: 14 },
    {
      opacity: 1,
      y: 0,
      duration: 0.55,
      ease: 'power3.inOut',
      clearProps: 'transform,opacity',
    }
  );

  toastHideTimer = setTimeout(() => {
    gsap.to(toastEl, {
      opacity: 0,
      y: 10,
      duration: 0.48,
      ease: 'power2.inOut',
      onComplete: () => {
        toastEl.classList.add('hidden');
        gsap.set(toastEl, { clearProps: 'transform,opacity' });
      },
    });
  }, durationMs);
}

export function animateDrawerOpen(backdropEl, panelEl, isPopup = false) {
  if (!panelEl) return;
  if (!isMotionEnabled()) {
    backdropEl?.classList.remove('hidden');
    panelEl.classList.remove('hidden');
    return;
  }

  const { gsap } = window;
  const targets = [backdropEl, panelEl].filter(Boolean);
  gsap.killTweensOf(targets);

  backdropEl?.classList.remove('hidden');
  panelEl.classList.remove('hidden');

  if (backdropEl) {
    gsap.fromTo(
      backdropEl,
      { opacity: 0 },
      { opacity: 1, duration: 0.42, ease: 'power2.inOut', clearProps: 'opacity' }
    );
  }

  if (isPopup) {
    gsap.fromTo(
      panelEl,
      { opacity: 0, y: 20, scale: 0.985 },
      {
        opacity: 1,
        y: 0,
        scale: 1,
        duration: 0.52,
        ease: 'power3.inOut',
        clearProps: 'transform,opacity',
      }
    );
  } else {
    gsap.fromTo(
      panelEl,
      { xPercent: 100, opacity: 0.92 },
      {
        xPercent: 0,
        opacity: 1,
        duration: 0.56,
        ease: 'power3.inOut',
        clearProps: 'transform,opacity',
      }
    );
  }
}

export function animateDrawerClose(backdropEl, panelEl, isPopup = false, instant = false) {
  if (!panelEl || panelEl.classList.contains('hidden')) return;
  const targets = [backdropEl, panelEl].filter(Boolean);

  if (!isMotionEnabled() || instant) {
    if (window.gsap) {
      window.gsap.killTweensOf(targets);
      window.gsap.set(targets, { clearProps: 'transform,opacity' });
    }
    backdropEl?.classList.add('hidden');
    panelEl.classList.add('hidden');
    return;
  }

  const { gsap } = window;
  gsap.killTweensOf(targets);

  if (backdropEl) {
    gsap.to(backdropEl, {
      opacity: 0,
      duration: 0.36,
      ease: 'power2.inOut',
      onComplete: () => {
        backdropEl.classList.add('hidden');
        gsap.set(backdropEl, { clearProps: 'opacity' });
      },
    });
  }

  if (isPopup) {
    gsap.to(panelEl, {
      opacity: 0,
      y: 16,
      scale: 0.985,
      duration: 0.38,
      ease: 'power2.inOut',
      onComplete: () => {
        panelEl.classList.add('hidden');
        gsap.set(panelEl, { clearProps: 'transform,opacity' });
      },
    });
  } else {
    gsap.to(panelEl, {
      xPercent: 100,
      opacity: 0.85,
      duration: 0.44,
      ease: 'power3.inOut',
      onComplete: () => {
        panelEl.classList.add('hidden');
        gsap.set(panelEl, { clearProps: 'transform,opacity' });
      },
    });
  }
}

export function animateDrawerContent(container) {
  if (!container || !isMotionEnabled()) return;
  const { gsap } = window;
  const items = Array.from(
    container.querySelectorAll('.source-article-meta, .source-article-title, .source-article-desc, .source-article-hero, .source-article-body > *')
  ).slice(0, 14);
  if (items.length === 0) return;

  gsap.killTweensOf(items);
  gsap.fromTo(
    items,
    { opacity: 0, y: 12 },
    {
      opacity: 1,
      y: 0,
      duration: 0.56,
      stagger: 0.036,
      ease: 'power3.inOut',
      clearProps: 'transform,opacity',
    }
  );
}
