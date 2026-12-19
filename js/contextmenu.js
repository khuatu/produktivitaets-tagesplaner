/* Modul: Wiederverwendbares Rechtsklick-Kontextmenü mit Viewport-Rand-Erkennung
   Unterstützt: Überschriften, Trennlinien, Klick-Einträge (inkl. highlight/danger), Pill-Leisten */
window.TPContextMenu = (() => {
  let menuEl = null;

  function init(selector) {
    menuEl = document.querySelector(selector);
    if (!menuEl) return;

    document.addEventListener('pointerdown', e => {
      if (menuEl.classList.contains('open') && !menuEl.contains(e.target)) {
        close();
      }
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && menuEl.classList.contains('open')) {
        e.preventDefault();
        close();
      }
    });
    window.addEventListener('scroll', close, { passive: true });
    window.addEventListener('resize', close);
  }

  function close() {
    if (!menuEl) return;
    menuEl.classList.remove('open');
    menuEl.setAttribute('aria-hidden', 'true');
    menuEl.innerHTML = '';
  }

  function open(clientX, clientY, entries) {
    if (!menuEl || !Array.isArray(entries) || entries.length === 0) return;

    menuEl.innerHTML = '';
    entries.forEach(entry => {
      if (entry.kind === 'header') {
        const div = document.createElement('div');
        div.className = 'ctx-header';
        div.textContent = entry.text;
        menuEl.append(div);
      } else if (entry.kind === 'sep') {
        const div = document.createElement('div');
        div.className = 'ctx-sep';
        menuEl.append(div);
      } else if (entry.kind === 'pills') {
        const wrap = document.createElement('div');
        wrap.className = 'ctx-pills';
        (entry.pills || []).forEach(p => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ctx-pill' + (p.active ? ' active' : '');
          btn.textContent = p.label;
          btn.onclick = () => {
            close();
            if (typeof p.onClick === 'function') p.onClick();
          };
          wrap.append(btn);
        });
        menuEl.append(wrap);
      } else if (entry.kind === 'footer') {
        const div = document.createElement('div');
        div.className = 'ctx-footer';
        div.textContent = entry.text;
        menuEl.append(div);
      } else {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'menuitem';
        btn.className = 'ctx-item'
          + (entry.danger ? ' ctx-danger' : '')
          + (entry.highlight ? ' ctx-highlight' : '');
        btn.disabled = !!entry.disabled;

        const lbl = document.createElement('span');
        lbl.textContent = entry.label;
        btn.append(lbl);

        if (entry.shortcut) {
          const kbd = document.createElement('span');
          kbd.className = 'ctx-kbd';
          kbd.textContent = entry.shortcut;
          btn.append(kbd);
        }

        btn.onclick = () => {
          close();
          if (typeof entry.onClick === 'function') entry.onClick();
        };
        menuEl.append(btn);
      }
    });

    menuEl.style.visibility = 'hidden';
    menuEl.classList.add('open');
    menuEl.setAttribute('aria-hidden', 'false');

    const pad = 8;
    const width = menuEl.offsetWidth;
    const height = menuEl.offsetHeight;
    const left = Math.max(pad, Math.min(clientX, window.innerWidth - width - pad));
    const top = Math.max(pad, Math.min(clientY, window.innerHeight - height - pad));

    menuEl.style.left = left + 'px';
    menuEl.style.top = top + 'px';
    menuEl.style.visibility = 'visible';
  }

  return { init, open, close };
})();
