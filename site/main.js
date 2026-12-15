// Progressive enhancement only: without this file every section is visible and usable.
(() => {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.documentElement.classList.add('js');

  // Mobile menu
  const toggle = document.querySelector('.menu-toggle');
  const nav = document.getElementById('site-nav');
  if (toggle && nav) {
    toggle.hidden = false;
    const close = () => {
      toggle.setAttribute('aria-expanded', 'false');
      nav.classList.remove('open');
    };
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(open));
      nav.classList.toggle('open', open);
    });
    nav.addEventListener('click', (e) => {
      if (e.target.closest('a')) close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && nav.classList.contains('open')) {
        close();
        toggle.focus();
      }
    });
  }

  // Copy buttons
  const copyTargets = document.querySelectorAll('[data-copy], [data-copy-from]');
  for (const box of copyTargets) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'copy';
    btn.textContent = 'Copy';
    btn.setAttribute('aria-label', 'Copy to clipboard');
    btn.addEventListener('click', async () => {
      const text = box.dataset.copy ?? box.querySelector('code').textContent;
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = 'Copied';
      } catch {
        btn.textContent = 'Press Ctrl+C';
        const range = document.createRange();
        range.selectNodeContents(box.querySelector('code'));
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
      setTimeout(() => { btn.textContent = 'Copy'; }, 1800);
    });
    (box.querySelector('.term-title') ?? box).appendChild(btn);
  }

  // Tabs
  for (const root of document.querySelectorAll('[data-tabs]')) {
    const list = root.querySelector('[role="tablist"]');
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    const panels = tabs.map((t) => document.getElementById(t.getAttribute('aria-controls')));
    list.hidden = false;
    root.classList.add('is-tabbed');
    const select = (i, focus) => {
      tabs.forEach((t, j) => {
        const on = i === j;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        panels[j].hidden = !on;
      });
      if (focus) tabs[i].focus();
    };
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => select(i, false));
      t.addEventListener('keydown', (e) => {
        const n = tabs.length;
        if (e.key === 'ArrowRight') select((i + 1) % n, true);
        else if (e.key === 'ArrowLeft') select((i - 1 + n) % n, true);
        else if (e.key === 'Home') select(0, true);
        else if (e.key === 'End') select(n - 1, true);
        else return;
        e.preventDefault();
      });
    });
    select(0, false);
  }

  // Hero terminal replay
  const term = document.querySelector('.hero-term');
  if (term && !reduceMotion) {
    const lines = [...term.querySelectorAll('.ln')];
    const replay = term.querySelector('.replay');
    let timers = [];
    const play = () => {
      timers.forEach(clearTimeout);
      timers = [];
      lines.forEach((l) => l.classList.remove('shown'));
      term.classList.add('is-playing');
      replay.hidden = true;
      let t = 300;
      for (const l of lines) {
        const isCmd = !l.classList.contains('out') && !l.classList.contains('err');
        timers.push(setTimeout(() => l.classList.add('shown'), t));
        t += isCmd ? 650 : 350;
      }
      timers.push(setTimeout(() => { replay.hidden = false; }, t));
    };
    term.classList.add('is-playing');
    replay.addEventListener('click', play);
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        play();
      }
    });
    io.observe(term);
  }
})();
