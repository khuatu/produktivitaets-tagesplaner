/* Modul: Kernlogik v18 (NEU: 1:1 & N:M Feld-/Block-Tausch-Engine per Auswahl, Rechtsklick
   & Alt+X + Rechtsklick-Kontextmenü, Live-Countdown & Dashboard, Undo/Redo, Dark Mode, .ics) */
(() => {
  const Storage = window.TPStorage;
  const AudioMod = window.TPAudio;
  const CtxMenu = window.TPContextMenu;

  const THEME_KEY = 'tp_v17_theme';
  const BASE_TITLE = 'Produktivitäts-Tagesplaner v18';

  const $ = s => document.querySelector(s);
  const list = $('#list');
  const mustList = $('#mustList');
  const startInput = $('#start');
  const endSpan = $('#end');
  const statusBtn = $('#status');
  const statusCurrent = $('#statusCurrent');
  const statusNext = $('#statusNext');
  const statusCountdown = $('#statusCountdown');
  const statusProgressFill = $('#statusProgressFill');
  const statProgress = $('#statProgress');
  const statPomodoros = $('#statPomodoros');
  const statRemaining = $('#statRemaining');
  const statProgressBar = $('#statProgressBar');
  const soundOn = $('#soundOn');
  const soundSelect = $('#sound');
  const notifyOn = $('#notifyOn');
  const planSelect = $('#planSelect');
  const modeBadge = $('#modeBadge');
  const storageNote = $('#storageNote');
  const jsonFileInput = $('#jsonFileInput');
  const undoBtn = $('#undo');
  const redoBtn = $('#redo');
  const swapBtn = $('#swapBtn');
  const swapBanner = $('#swapBanner');
  const swapBannerText = $('#swapBannerText');
  const swapExecSelectedBtn = $('#swapExecSelectedBtn');
  const swapCancelBtn = $('#swapCancelBtn');
  const themeBtn = $('#themeBtn');

  let currentPlanId = '';
  let currentPlanLabel = '';
  let initialPlanState = null;
  let history = [];
  let historyIndex = -1;
  let swapSourceRows = [];
  let signaled = new Set();
  let lastCheckMin = null;
  let toastTimer = null;
  let debouncedSaveTimer = null;

  function showToast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function fm(m) {
    const norm = ((Math.floor(m) % 1440) + 1440) % 1440;
    return String(Math.floor(norm / 60)).padStart(2, '0') + ':' + String(norm % 60).padStart(2, '0');
  }

  function formatDurationHuman(totalMin) {
    const m = Math.max(0, Math.round(totalMin));
    if (m < 60) return `${m} Min`;
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return rem ? `${h} Std ${rem} Min` : `${h} Std`;
  }

  function formatCountdownSec(totalSec) {
    const s = Math.max(0, Math.ceil(totalSec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const p = n => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
  }

  function sm() {
    const [h, m] = (startInput.value || '09:00').split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  }

  function rows() { return [...list.querySelectorAll('.row')]; }
  function selected() { return rows().filter(r => r.classList.contains('selected')); }

  function setSel(r, v) {
    r.classList.toggle('selected', v);
    r.querySelector('.pick').setAttribute('aria-pressed', String(v));
  }

  function clearSel() {
    selected().forEach(r => setSel(r, false));
    updateSwapUI();
  }

  function getEffectiveNowMin() {
    const now = new Date();
    let nowMin = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    const rs = rows();
    const maxEnd = rs.length ? Number(rs.at(-1).dataset.end || 0) : 0;
    if (maxEnd > 1440 && nowMin < 240) nowMin += 1440;
    return nowMin;
  }

  // =========================================================================
  // TAUSCH-ENGINE (1:1 & N:M Blöcke tauschen per Auswahl, Rechtsklick, Alt+X)
  // =========================================================================

  /**
   * Gruppiert ausgewählte Zeilen in zusammenhängende Blöcke (in aktueller DOM-Reihenfolge).
   * Beispiel: Indizes [2, 3, 10, 11] -> Gruppe A [2, 3] und Gruppe B [10, 11].
   */
  function extractContiguousGroups(targetRows) {
    const all = rows();
    const wanted = new Set(targetRows);
    const groups = [];
    let current = [];

    all.forEach(r => {
      if (wanted.has(r)) {
        current.push(r);
      } else if (current.length) {
        groups.push(current);
        current = [];
      }
    });
    if (current.length) groups.push(current);
    return groups;
  }

  function describeGroup(group) {
    if (!group || !group.length) return '';
    const first = group[0].querySelector('.name').textContent.trim() || 'Zeile';
    return group.length === 1 ? `„${first}“` : `${group.length} Zeilen („${first}“ …)`;
  }

  /**
   * Tauscht zwei disjunkte Gruppen von DOM-Knoten atomar über unsichtbare Kommentar-Anker.
   * Funktioniert für 1:1, 1:N, N:M, benachbarte und weit entfernte Blöcke ohne Event-Verlust.
   */
  function swapGroupsInDom(groupA, groupB) {
    const all = rows();
    const setA = new Set(groupA);
    const setB = new Set(groupB);

    // Sicherstellen, dass beide Gruppen in DOM-Reihenfolge sind und sich nicht überlappen
    const orderedA = all.filter(r => setA.has(r));
    const orderedB = all.filter(r => setB.has(r));
    if (!orderedA.length || !orderedB.length) return false;
    if (orderedA.some(r => setB.has(r))) return false;

    const markerA = document.createComment('swap-anchor-a');
    const markerB = document.createComment('swap-anchor-b');

    orderedA[0].before(markerA);
    orderedB[0].before(markerB);

    orderedB.forEach(node => markerA.before(node));
    orderedA.forEach(node => markerB.before(node));

    markerA.remove();
    markerB.remove();
    return true;
  }

  function pruneStagedSwap() {
    swapSourceRows = swapSourceRows.filter(r => r && r.isConnected);
  }

  function clearSwapSource() {
    rows().forEach(r => r.classList.remove('swap-source'));
    swapSourceRows = [];
    updateSwapUI();
  }

  function stageSwapSource(targetRows) {
    const ordered = rows().filter(r => targetRows.includes(r));
    if (!ordered.length) return;
    rows().forEach(r => r.classList.remove('swap-source'));
    swapSourceRows = ordered;
    swapSourceRows.forEach(r => r.classList.add('swap-source'));
    updateSwapUI();
    showToast(`Zum Tauschen vorgemerkt: ${describeGroup(swapSourceRows)} – jetzt Zielzeile per Rechtsklick wählen`);
  }

  function executeSwap(groupA, groupB) {
    const labelA = describeGroup(groupA);
    const labelB = describeGroup(groupB);
    const ok = swapGroupsInDom(groupA, groupB);
    if (!ok) {
      showToast('Überlappende Zeilen können nicht miteinander getauscht werden');
      return false;
    }
    clearSwapSource();
    clearSel();
    calc();
    commitState(true);
    showToast(`⇄ Getauscht: ${labelA} ↔ ${labelB}`);
    return true;
  }

  function updateSwapUI() {
    pruneStagedSwap();
    const sel = selected();
    const groups = extractContiguousGroups(sel);

    // 1. Live-Banner, wenn ein Block A zum Tauschen vorgemerkt ist
    if (swapSourceRows.length > 0) {
      swapBanner.hidden = false;
      const srcDesc = describeGroup(swapSourceRows);
      const srcSet = new Set(swapSourceRows);
      const disjointSel = sel.filter(r => !srcSet.has(r));

      swapBannerText.textContent =
        `⇄ Vorgemerkt: ${srcDesc} – Rechtsklick auf Zielzeile/Gruppe → „Hiermit tauschen“ (oder Ziel markieren & Alt+X)`;

      if (disjointSel.length > 0) {
        swapExecSelectedBtn.hidden = false;
        swapExecSelectedBtn.textContent = `⇄ Mit ${describeGroup(disjointSel)} tauschen`;
      } else {
        swapExecSelectedBtn.hidden = true;
      }
    } else {
      swapBanner.hidden = true;
      swapExecSelectedBtn.hidden = true;
    }

    // 2. Toolbar-Button „⇄ Tauschen“ dynamisch beschriften
    if (swapSourceRows.length > 0) {
      const srcSet = new Set(swapSourceRows);
      const disjointSel = sel.filter(r => !srcSet.has(r));
      swapBtn.textContent = disjointSel.length > 0 ? '⇄ Jetzt tauschen' : '⇄ Tausch aktiv…';
    } else if (groups.length === 2) {
      swapBtn.textContent = (groups[0].length === 1 && groups[1].length === 1)
        ? '⇄ 2 Zeilen tauschen'
        : `⇄ ${groups[0].length}↔${groups[1].length} tauschen`;
    } else if (groups.length === 1 && groups[0].length === 2) {
      swapBtn.textContent = '⇄ 2 Zeilen tauschen';
    } else {
      swapBtn.textContent = '⇄ Tauschen';
    }
  }

  /**
   * Zentrale Aktion für Toolbar-Button „⇄ Tauschen“ und Shortcut Alt+X:
   * - Fall 1: Block A ist vorgemerkt + andere Zeilen sind markiert -> sofort tauschen.
   * - Fall 2: Exakt 2 getrennte Gruppen (1:1 oder N:M) sind markiert -> sofort tauschen.
   * - Fall 3: Exakt 2 direkt benachbarte Zeilen sind markiert -> sofort 1:1 tauschen.
   * - Fall 4: 1 zusammenhängender Block ist markiert -> als Block A zum Tauschen vormerken.
   */
  function triggerSmartSwap() {
    pruneStagedSwap();
    const sel = selected();
    const groups = extractContiguousGroups(sel);

    if (swapSourceRows.length > 0) {
      const srcSet = new Set(swapSourceRows);
      const targetRows = sel.filter(r => !srcSet.has(r));
      if (targetRows.length > 0) {
        executeSwap(swapSourceRows, targetRows);
        return;
      }
      showToast('Markiere jetzt noch das Ziel (oder Rechtsklick auf eine Zielzeile → „Hiermit tauschen“)');
      return;
    }

    if (groups.length === 2) {
      executeSwap(groups[0], groups[1]);
      return;
    }

    if (groups.length === 1 && groups[0].length === 2) {
      executeSwap([groups[0][0]], [groups[0][1]]);
      return;
    }

    if (sel.length >= 1) {
      stageSwapSource(sel);
      clearSel();
      return;
    }

    showToast('Markiere 2 Felder/Blöcke (Kreis ○ oder Strg+Klick) und klicke ⇄ Tauschen – oder nutze Rechtsklick');
  }

  // =========================================================================
  // DARK / LIGHT MODE
  // =========================================================================
  function applyTheme(theme) {
    const isDark = theme === 'dark';
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    themeBtn.textContent = isDark ? '☀️ Hell' : '🌙 Dunkel';
    try { localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light'); } catch {}
  }

  function toggleTheme() {
    const isDark = document.documentElement.dataset.theme === 'dark';
    applyTheme(isDark ? 'light' : 'dark');
  }

  function rowData(r) {
    const dur = Math.max(0, Number(r.querySelector('.dur').value) || 0);
    const origDur = r.dataset.origDur !== undefined ? Number(r.dataset.origDur) : dur;
    return {
      type: r.dataset.type || 'task',
      name: r.querySelector('.name').textContent.trim(),
      dur,
      origDur,
      note: r.querySelector('.note').textContent.trim(),
      done: r.querySelector('.donebox').checked,
      sel: r.classList.contains('selected')
    };
  }

  function mustDoData() {
    return [...mustList.querySelectorAll('.must-item')]
      .map(el => ({
        text: el.querySelector('.must-text').textContent.trim(),
        done: el.querySelector('input[type="checkbox"]').checked
      }))
      .filter(x => x.text.length > 0);
  }

  function buildStateObject() {
    return {
      planId: currentPlanId,
      label: currentPlanLabel || Storage.getPlanLabel(currentPlanId) || currentPlanId,
      startTime: startInput.value,
      soundOn: soundOn.checked,
      sound: soundSelect.value,
      notifyOn: notifyOn.checked,
      items: rows().map(rowData),
      mustDo: mustDoData(),
      initialPlanState
    };
  }

  function renderPlanSelect() {
    const idx = Storage.getCachedIndex();
    planSelect.innerHTML = '';
    idx.forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.label;
      if (p.id === currentPlanId) opt.selected = true;
      planSelect.append(opt);
    });
    const badge = $('#activeKeyBadge');
    if (badge) {
      badge.textContent = Storage.isServerMode()
        ? `plans/${currentPlanId}.json`
        : Storage.DATA_PREFIX + currentPlanId;
    }
  }

  function updateModeBanner() {
    if (Storage.isServerMode()) {
      modeBadge.textContent = '🟢 Ordner-Sync aktiv (plans/)';
      modeBadge.className = 'mode-badge badge-server';
      storageNote.innerHTML =
        `Auto-Speicherung aktiv als echte JSON-Datei: <code id="activeKeyBadge">plans/${currentPlanId}.json</code> ` +
        `(Ordner: <code>${Storage.getPlansDirInfo()}</code>).`;
    } else {
      modeBadge.textContent = '🟡 Browser-Modus (file:///)';
      modeBadge.className = 'mode-badge badge-local';
      storageNote.innerHTML =
        `Auto-Speicherung aktiv im Browser-localStorage (Schlüssel: <code id="activeKeyBadge">${Storage.DATA_PREFIX + currentPlanId}</code>). ` +
        `Tipp: Starte <code>Start_Tagesplaner.bat</code> für 1-Klick-Zwischenablage & echte Dateien.`;
    }
  }

  // Undo / Redo Verlauf mit Zeiger (historyIndex)
  function updateUndoRedoButtons() {
    undoBtn.disabled = historyIndex <= 0;
    redoBtn.disabled = historyIndex < 0 || historyIndex >= history.length - 1;
  }

  function resetHistoryToCurrent() {
    history = [snap()];
    historyIndex = 0;
    updateUndoRedoButtons();
  }

  function snap() {
    return JSON.stringify(buildStateObject());
  }

  function commitState(pushUndo = true, refreshIndex = false) {
    clearTimeout(debouncedSaveTimer);
    Storage.savePlan(currentPlanId, buildStateObject(), refreshIndex).then(() => {
      if (refreshIndex) renderPlanSelect();
    });
    if (!pushUndo) return;
    const s = snap();
    if (history[historyIndex] !== s) {
      if (historyIndex < history.length - 1) {
        history = history.slice(0, historyIndex + 1);
      }
      history.push(s);
      if (history.length > 50) history.shift();
      historyIndex = history.length - 1;
      updateUndoRedoButtons();
    }
  }

  function scheduleDebouncedSave() {
    clearTimeout(debouncedSaveTimer);
    debouncedSaveTimer = setTimeout(() => {
      Storage.savePlan(currentPlanId, buildStateObject(), false);
    }, 250);
  }

  function applyState(state, resetSignaled = false) {
    clearSwapSource();
    currentPlanLabel = state.label || currentPlanLabel || currentPlanId;
    startInput.value = state.startTime || '09:00';
    soundOn.checked = !!state.soundOn;
    soundSelect.value = state.sound || 'gong';
    notifyOn.checked = !!state.notifyOn;
    list.innerHTML = '';
    (state.items || []).forEach(item => list.append(makeRow(item)));
    renderMustDo(state.mustDo || []);
    calc();
    updateSwapUI();

    if (resetSignaled) {
      signaled.clear();
      const nowMin = getEffectiveNowMin();
      rows().forEach(r => {
        if (Number(r.dataset.end) <= nowMin) signaled.add(r.dataset.key);
      });
      lastCheckMin = nowMin;
    }
    tick();
  }

  function undoNow() {
    if (historyIndex <= 0) {
      showToast('Nichts mehr zum Rückgängigmachen');
      return;
    }
    historyIndex--;
    applyState(JSON.parse(history[historyIndex]), false);
    Storage.savePlan(currentPlanId, buildStateObject(), false);
    updateUndoRedoButtons();
    showToast('Schritt rückgängig gemacht');
  }

  function redoNow() {
    if (historyIndex >= history.length - 1) {
      showToast('Nichts zum Wiederholen');
      return;
    }
    historyIndex++;
    applyState(JSON.parse(history[historyIndex]), false);
    Storage.savePlan(currentPlanId, buildStateObject(), false);
    updateUndoRedoButtons();
    showToast('Schritt wiederhergestellt');
  }

  function isWork(r) {
    return r.dataset.type === 'work' || /(arbeit|fokus|pomodoro)/i.test(r.querySelector('.name').textContent);
  }

  function setRowType(r, newType) {
    r.dataset.type = newType;
    r.classList.toggle('buffer', newType === 'buffer');
    const actionsEl = r.querySelector('.actions');
    const existingNext = actionsEl.querySelector('.next');
    if (newType === 'buffer' && !existingNext) {
      const btn = document.createElement('button');
      btn.className = 'next ok';
      btn.type = 'button';
      btn.textContent = 'Weiter';
      btn.onclick = () => continueNow(r);
      actionsEl.insertBefore(btn, actionsEl.querySelector('.del'));
    } else if (newType !== 'buffer' && existingNext) {
      existingNext.remove();
    }
  }

  function setRowDuration(r, newDur) {
    const val = Math.max(0, Math.round(newDur));
    const durInput = r.querySelector('.dur');
    durInput.value = String(val);
    if (!r.querySelector('.donebox').checked) {
      r.dataset.origDur = String(val);
    }
  }

  function insertItemRelative(refRow, position, itemObj, focusName = false) {
    const newRow = makeRow({
      type: itemObj.type || 'task',
      name: itemObj.name || 'Neue Aufgabe',
      dur: itemObj.dur ?? 30,
      origDur: itemObj.origDur ?? itemObj.dur ?? 30,
      note: itemObj.note || '',
      done: false,
      sel: false
    });
    if (refRow && position === 'before') {
      refRow.before(newRow);
    } else if (refRow && position === 'after') {
      refRow.after(newRow);
    } else {
      list.append(newRow);
    }
    calc();
    commitState(true);
    if (focusName) {
      const nameEl = newRow.querySelector('.name');
      nameEl.focus();
      const range = document.createRange();
      range.selectNodeContents(nameEl);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
    return newRow;
  }

  function insertPomodoroPair(refRow = null, position = 'end') {
    const workRow = makeRow({
      type: 'work',
      name: 'Arbeitssession',
      dur: 50,
      origDur: 50,
      note: 'Fokusblock',
      done: false,
      sel: false
    });
    const pauseRow = makeRow({
      type: 'buffer',
      name: 'Pflichtpause',
      dur: 10,
      origDur: 10,
      note: 'Bewegen & Wasser',
      done: false,
      sel: false
    });
    if (refRow && position === 'after') {
      refRow.after(workRow, pauseRow);
    } else if (refRow && position === 'before') {
      refRow.before(workRow, pauseRow);
    } else {
      list.append(workRow, pauseRow);
    }
    calc();
    commitState(true);
    showToast('🍅 50-Min-Arbeit + 10-Min-Pause hinzugefügt');
  }

  function makeRow(x) {
    const r = document.createElement('article');
    r.className = 'row' +
      (x.type === 'buffer' ? ' buffer' : '') +
      (x.done ? ' done' : '') +
      (x.sel ? ' selected' : '');
    r.dataset.type = x.type || 'task';
    r.dataset.origDur = String(x.origDur ?? x.dur ?? 0);

    r.innerHTML = `
      <div class="handle" title="Nur hier ziehen zum Verschieben">☰</div>
      <button class="pick" type="button" aria-label="Auswählen" aria-pressed="${!!x.sel}"></button>
      <input class="donebox" type="checkbox" aria-label="Erledigt" ${x.done ? 'checked' : ''}>
      <div class="field field-time"><span class="mobile">Zeit</span><div class="time"></div></div>
      <div class="field field-name"><span class="mobile">Aktivität</span><div class="name edit" contenteditable="true"></div></div>
      <div class="duration">
        <span class="mobile" style="grid-column:1/-1;">Dauer</span>
        <input class="dur" type="number" min="0" step="1">
        <span class="unit">Min</span>
      </div>
      <div class="field field-note"><span class="mobile">Hinweis</span><div class="note edit" contenteditable="true"></div></div>
      <div class="actions">
        <button class="up sec" type="button" title="Nach oben">↑</button>
        <button class="down sec" type="button" title="Nach unten">↓</button>
        <button class="dup" type="button">Kopie</button>
        <button class="pause sec" type="button">+Pause</button>
        ${x.type === 'buffer' ? '<button class="next ok" type="button">Weiter</button>' : ''}
        <button class="del danger" type="button" title="Löschen">×</button>
      </div>
    `;

    r.querySelector('.name').textContent = x.name || '';
    r.querySelector('.note').textContent = x.note || '';
    r.querySelector('.dur').value = String(x.dur ?? 0);

    const pickBtn = r.querySelector('.pick');
    pickBtn.addEventListener('click', e => {
      e.stopPropagation();
      setSel(r, pickBtn.getAttribute('aria-pressed') !== 'true');
      updateSwapUI();
      commitState(false);
    });

    r.addEventListener('click', e => {
      if (e.target.closest('button, input, [contenteditable], .handle')) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        setSel(r, !r.classList.contains('selected'));
        updateSwapUI();
        commitState(false);
      } else if (!r.classList.contains('selected')) {
        clearSel();
        commitState(false);
      }
    });

    const donebox = r.querySelector('.donebox');
    const durInput = r.querySelector('.dur');
    donebox.addEventListener('change', () => {
      toggleRowDone(r, donebox.checked);
    });

    durInput.addEventListener('input', () => {
      if (!donebox.checked) {
        r.dataset.origDur = durInput.value;
      }
      calc();
      scheduleDebouncedSave();
    });
    durInput.addEventListener('change', () => {
      if (!donebox.checked) {
        r.dataset.origDur = durInput.value;
      }
      calc();
      commitState(true);
    });

    ['.name', '.note'].forEach(sel => {
      const el = r.querySelector(sel);
      el.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
      });
      el.addEventListener('blur', () => {
        calc();
        commitState(true);
      });
    });

    r.querySelector('.up').onclick = () => moveRow(r, -1);
    r.querySelector('.down').onclick = () => moveRow(r, 1);
    r.querySelector('.dup').onclick = () => duplicateRow(r);
    r.querySelector('.pause').onclick = () => insertAutoPauseAfter(r);
    r.querySelector('.del').onclick = () => deleteRows([r]);

    const nextBtn = r.querySelector('.next');
    if (nextBtn) nextBtn.onclick = () => continueNow(r);

    attachSafeDragging(r);
    return r;
  }

  function toggleRowDone(r, checked) {
    const donebox = r.querySelector('.donebox');
    const durInput = r.querySelector('.dur');
    donebox.checked = checked;
    r.classList.toggle('done', checked);
    const origDur = Number(r.dataset.origDur ?? durInput.value) || 0;

    if (checked) {
      const startMin = Number(r.dataset.start);
      const endMin = Number(r.dataset.end);
      const nowMin = getEffectiveNowMin();
      const isCurrentlyRunning = nowMin > startMin && nowMin < endMin;
      if (isCurrentlyRunning) {
        const elapsedRounded = Math.max(1, Math.ceil(nowMin - startMin));
        durInput.value = String(Math.min(origDur, elapsedRounded));
      }
    } else {
      durInput.value = String(origDur);
    }
    calc();
    commitState(true);
  }

  function duplicateRow(r) {
    const cloneData = { ...rowData(r), done: false, sel: false };
    cloneData.dur = cloneData.origDur;
    r.after(makeRow(cloneData));
    calc();
    commitState(true);
  }

  function insertAutoPauseAfter(r) {
    const dur = Number(r.querySelector('.dur').value) || 0;
    const pDur = (isWork(r) && dur === 50) ? 10 : 5;
    insertItemRelative(r, 'after', {
      type: 'buffer',
      name: pDur === 10 ? 'Pflichtpause' : 'Puffer',
      dur: pDur,
      note: pDur === 10 ? 'Bewegen & Wasser' : ''
    });
  }

  function deleteRows(targetRows) {
    targetRows.forEach(x => x.remove());
    updateSwapUI();
    calc();
    commitState(true);
    showToast(targetRows.length > 1
      ? `${targetRows.length} Zeilen gelöscht (Strg+Z macht es rückgängig)`
      : 'Zeile gelöscht (mit Strg+Z widerrufbar)');
  }

  function moveRow(r, dir) {
    const group = r.classList.contains('selected') ? selected() : [r];
    const anchor = dir < 0 ? group[0].previousElementSibling : group.at(-1).nextElementSibling;
    if (!anchor) return;
    if (dir < 0) {
      group.forEach(x => list.insertBefore(x, anchor));
    } else {
      [...group].reverse().forEach(x => list.insertBefore(x, anchor.nextSibling));
    }
    calc();
    commitState(true);
  }

  function alignRowToNow(r) {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const rowStart = Number(r.dataset.start);
    const diff = nowMin - rowStart;
    const newPlanStart = sm() + diff;
    if (newPlanStart < 0 || newPlanStart >= 1440) {
      showToast('Startzeit läge außerhalb von 00:00–23:59 Uhr');
      return;
    }
    startInput.value = fm(newPlanStart);
    calc();
    commitState(true);
    showToast(`Plan verschoben: „${r.querySelector('.name').textContent}“ startet jetzt um ${fm(nowMin)}`);
  }

  function attachSafeDragging(r) {
    const h = r.querySelector('.handle');
    let sx = 0, sy = 0, lastClientY = 0;
    let started = false;
    let beforeState = null;
    let dragGroup = [];
    let marker = null;
    let scrollRaf = null;

    function updateDropMarker(clientY) {
      const candidates = rows().filter(x => !dragGroup.includes(x));
      const target = candidates.find(x => {
        const rect = x.getBoundingClientRect();
        return clientY < rect.top + rect.height / 2;
      });
      const listRect = list.getBoundingClientRect();
      if (target) {
        list.insertBefore(marker, target);
      } else if (clientY <= listRect.bottom + 40 && clientY >= listRect.top - 40) {
        list.append(marker);
      }
    }

    function autoScrollLoop() {
      if (!started) return;
      const margin = 75;
      const maxSpeed = 14;
      let delta = 0;
      if (lastClientY < margin) {
        delta = -Math.ceil(((margin - lastClientY) / margin) * maxSpeed);
      } else if (lastClientY > window.innerHeight - margin) {
        delta = Math.ceil(((lastClientY - (window.innerHeight - margin)) / margin) * maxSpeed);
      }
      if (delta !== 0) {
        window.scrollBy(0, delta);
        updateDropMarker(lastClientY);
      }
      scrollRaf = requestAnimationFrame(autoScrollLoop);
    }

    function cleanup(abort) {
      cancelAnimationFrame(scrollRaf);
      h.onpointermove = null;
      h.onpointerup = null;
      h.onpointercancel = null;
      document.removeEventListener('keydown', onKey);
      dragGroup.forEach(x => x.classList.remove('dragging'));

      if (started) {
        if (!abort && marker && marker.isConnected) {
          dragGroup.forEach(x => list.insertBefore(x, marker));
          marker.remove();
          calc();
          commitState(true);
        } else {
          if (marker) marker.remove();
          if (beforeState) applyState(JSON.parse(beforeState), false);
        }
      }
      dragGroup = [];
      marker = null;
      started = false;
    }

    function onKey(e) {
      if (e.key === 'Escape') cleanup(true);
    }

    h.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      CtxMenu.close();
      sx = e.clientX;
      sy = e.clientY;
      lastClientY = e.clientY;
      beforeState = snap();
      h.setPointerCapture(e.pointerId);
      document.addEventListener('keydown', onKey);

      h.onpointermove = mv => {
        lastClientY = mv.clientY;
        if (!started && Math.hypot(mv.clientX - sx, mv.clientY - sy) < 8) return;
        if (!started) {
          started = true;
          dragGroup = r.classList.contains('selected') ? selected() : [r];
          dragGroup.forEach(x => x.classList.add('dragging'));
          marker = document.createElement('div');
          marker.className = 'drop-marker';
          scrollRaf = requestAnimationFrame(autoScrollLoop);
        }
        updateDropMarker(mv.clientY);
      };
      h.onpointerup = () => cleanup(false);
      h.onpointercancel = () => cleanup(true);
    });
  }

  function updateDashboardStats() {
    const rs = rows();
    let totalTasks = 0, doneTasks = 0;
    let totalWork = 0, doneWork = 0;
    let totalMin = 0, doneMin = 0, openMin = 0;

    rs.forEach(r => {
      const dur = Math.max(0, Number(r.querySelector('.dur').value) || 0);
      const isDone = r.querySelector('.donebox').checked;
      const type = r.dataset.type;

      totalMin += dur;
      if (isDone) doneMin += dur;
      else openMin += dur;

      if (type !== 'buffer') {
        totalTasks++;
        if (isDone) doneTasks++;
      }
      if (type === 'work') {
        totalWork++;
        if (isDone) doneWork++;
      }
    });

    const pct = totalMin > 0 ? Math.round((doneMin / totalMin) * 100) : 0;
    statProgress.textContent = `${doneTasks}/${totalTasks} (${pct}%)`;
    statPomodoros.textContent = `${doneWork}/${totalWork}`;
    statRemaining.textContent = formatDurationHuman(openMin);
    statProgressBar.style.width = `${pct}%`;
  }

  function calc() {
    let cur = sm();
    rows().forEach((r, i) => {
      const d = Math.max(0, Number(r.querySelector('.dur').value) || 0);
      r.dataset.start = String(cur);
      r.dataset.end = String(cur + d);
      r.dataset.key = `${i}-${cur + d}`;
      r.querySelector('.time').textContent = `${fm(cur)}-${fm(cur + d)}`;
      cur += d;
    });
    endSpan.textContent = fm(cur);
    updateDashboardStats();
    tick();
  }

  function continueNow(r) {
    const startMin = Number(r.dataset.start);
    const endMin = Number(r.dataset.end);
    const nowMin = getEffectiveNowMin();

    if (nowMin >= endMin) {
      showToast('Diese Pause ist bereits vorbei – Zeitplan bleibt unverändert');
      return;
    }
    if (nowMin <= startMin) {
      showToast('Diese Pause hat noch nicht begonnen');
      return;
    }

    const origDur = Number(r.dataset.origDur ?? r.querySelector('.dur').value) || 0;
    const elapsed = Math.min(origDur, Math.max(0, Math.ceil(nowMin - startMin)));
    r.querySelector('.dur').value = String(elapsed);
    r.querySelector('.donebox').checked = true;
    r.classList.add('done');
    calc();
    commitState(true);
  }

  function tick() {
    const nowMin = getEffectiveNowMin();
    const prevMin = lastCheckMin === null ? nowMin : lastCheckMin;
    const rs = rows();
    let curIdx = -1;

    rs.forEach((r, i) => {
      r.classList.remove('current');
      const a = Number(r.dataset.start);
      const b = Number(r.dataset.end);
      const isDone = r.querySelector('.donebox').checked;

      if (nowMin >= a && nowMin < b) {
        r.classList.add('current');
        curIdx = i;
      }

      const key = r.dataset.key;
      const crossedEnd = prevMin < b && nowMin >= b && (nowMin - b) <= 5;
      if (!isDone && !signaled.has(key) && crossedEnd) {
        signaled.add(key);
        const taskName = r.querySelector('.name').textContent.trim();
        const nextRow = rs[i + 1];
        const nextTxt = nextRow ? `Danach: ${nextRow.querySelector('.name').textContent.trim()}` : 'Tagesplan beendet';
        if (soundOn.checked) {
          AudioMod.play(soundSelect.value);
        }
        if (notifyOn.checked) {
          AudioMod.notify(`Zeit abgelaufen: ${taskName}`, nextTxt);
        }
      }
    });

    const current = curIdx >= 0 ? rs[curIdx] : null;
    const next = current
      ? rs[curIdx + 1]
      : rs.find(r => Number(r.dataset.start) > nowMin);

    const curLabel = current ? current.querySelector('.name').textContent.trim() : 'außerhalb des Plans';
    const nextLabel = next
      ? `${next.querySelector('.name').textContent.trim()} ab ${fm(Number(next.dataset.start))}`
      : 'Tagesplan beendet';

    statusCurrent.textContent = 'Aktuell: ' + curLabel;
    statusNext.textContent = 'Danach: ' + nextLabel;
    statusBtn.dataset.i = String(curIdx);

    if (current) {
      const a = Number(current.dataset.start);
      const b = Number(current.dataset.end);
      const remSec = Math.max(0, (b - nowMin) * 60);
      const totalSec = Math.max(1, (b - a) * 60);
      const pct = Math.min(100, Math.max(0, ((totalSec - remSec) / totalSec) * 100));
      const cd = formatCountdownSec(remSec);
      statusCountdown.textContent = `⏱️ noch ${cd}`;
      statusProgressFill.style.width = `${pct.toFixed(1)}%`;
      document.title = `(${cd}) ${curLabel} – Tagesplaner`;
    } else {
      statusCountdown.textContent = '';
      statusProgressFill.style.width = '0%';
      document.title = BASE_TITLE;
    }

    lastCheckMin = nowMin;
  }

  // Muss-erledigt-Zettel (unten)
  function renderMustDo(items) {
    mustList.innerHTML = '';
    items.forEach(item => {
      const obj = typeof item === 'string' ? { text: item, done: false } : item;
      mustList.append(makeMustItem(obj));
    });
    updateMustCount();
  }

  function makeMustItem(obj) {
    const div = document.createElement('div');
    div.className = 'must-item' + (obj.done ? ' done' : '');
    div.innerHTML = `
      <input type="checkbox" ${obj.done ? 'checked' : ''} style="width:18px;height:18px;min-height:18px;accent-color:#16a34a;">
      <div class="must-text" contenteditable="true"></div>
      <button class="danger" type="button" style="min-height:28px;padding:2px 9px;">×</button>
    `;
    const txt = div.querySelector('.must-text');
    txt.textContent = obj.text;
    txt.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); txt.blur(); }
    });
    txt.addEventListener('blur', () => commitState(true));
    div.querySelector('input').addEventListener('change', e => {
      div.classList.toggle('done', e.target.checked);
      updateMustCount();
      commitState(true);
    });
    div.querySelector('button').onclick = () => {
      div.remove();
      updateMustCount();
      commitState(true);
    };
    return div;
  }

  function updateMustCount() {
    const all = mustList.querySelectorAll('.must-item').length;
    const done = mustList.querySelectorAll('.must-item.done').length;
    $('#mustCount').textContent = all ? `${done}/${all} erledigt` : 'Noch keine Einträge';
  }

  function addMustText(text) {
    const val = String(text || '').trim();
    if (!val) return;
    mustList.append(makeMustItem({ text: val, done: false }));
    updateMustCount();
    commitState(true);
  }

  function addMustFromInput() {
    const inp = $('#mustInput');
    const val = inp.value.trim();
    if (!val) return;
    addMustText(val);
    inp.value = '';
  }

  // Kontextabhängiges Rechtsklick-Menü (inkl. 1:1 & N:M Tauschen!)
  function handleContextMenu(e) {
    if (e.shiftKey) return;
    if (e.target.closest('#importModal')) return;

    const row = e.target.closest('.row');
    if (row) {
      e.preventDefault();
      openRowContextMenu(e, row);
      return;
    }

    const mustItem = e.target.closest('.must-item');
    if (mustItem) {
      e.preventDefault();
      openMustContextMenu(e, mustItem);
      return;
    }

    if (e.target.closest('#panel, #mustPanel')) {
      e.preventDefault();
      openPanelContextMenu(e);
    }
  }

  function openRowContextMenu(e, r) {
    pruneStagedSwap();
    const sel = selected();
    const selGroups = extractContiguousGroups(sel);
    const group = r.classList.contains('selected') && sel.length > 1 ? sel : [r];
    const multi = group.length > 1;
    const curDur = Number(r.querySelector('.dur').value) || 0;
    const curType = r.dataset.type || 'task';
    const curName = r.querySelector('.name').textContent.trim() || 'Zeile';
    const isDone = r.querySelector('.donebox').checked;
    const pauseDur = (isWork(r) && curDur === 50) ? 10 : 5;
    const clickedDur = !!e.target.closest('.duration');
    const clickedNote = !!e.target.closest('.field-note');
    const clickedTime = !!e.target.closest('.field-time');

    const entries = [
      { kind: 'header', text: multi ? `${group.length} Zeilen ausgewählt` : curName }
    ];

    // --- TAUSCH-AKTIONEN GANZ OBEN IM KONTEXTMENÜ ---
    const srcSet = new Set(swapSourceRows);
    const clickedOverlapsSource = group.some(x => srcSet.has(x));

    if (swapSourceRows.length > 0 && !clickedOverlapsSource) {
      entries.push(
        {
          kind: 'item',
          label: `⇄ Mit ${describeGroup(swapSourceRows)} tauschen`,
          highlight: true,
          onClick: () => executeSwap(swapSourceRows, group)
        },
        {
          kind: 'item',
          label: '✖ Tausch-Vormerkung abbrechen',
          onClick: clearSwapSource
        },
        { kind: 'sep' }
      );
    } else if (swapSourceRows.length > 0 && clickedOverlapsSource) {
      entries.push(
        {
          kind: 'item',
          label: '✖ Tausch-Vormerkung aufheben',
          highlight: true,
          onClick: clearSwapSource
        },
        { kind: 'sep' }
      );
    } else if (selGroups.length === 2 && r.classList.contains('selected')) {
      entries.push(
        {
          kind: 'item',
          label: `⇄ ${describeGroup(selGroups[0])} ↔ ${describeGroup(selGroups[1])} tauschen`,
          shortcut: 'Alt+X',
          highlight: true,
          onClick: () => executeSwap(selGroups[0], selGroups[1])
        },
        { kind: 'sep' }
      );
    } else if (selGroups.length === 1 && selGroups[0].length === 2 && r.classList.contains('selected')) {
      entries.push(
        {
          kind: 'item',
          label: '⇄ Beide markierten Zeilen tauschen',
          shortcut: 'Alt+X',
          highlight: true,
          onClick: () => executeSwap([selGroups[0][0]], [selGroups[0][1]])
        },
        { kind: 'sep' }
      );
    }

    // Feld-spezifischer Schnellblock je nach angeklicktem Feld
    if (clickedDur) {
      entries.push({
        kind: 'pills',
        pills: [
          { label: '-5', onClick: () => { group.forEach(x => setRowDuration(x, (Number(x.querySelector('.dur').value) || 0) - 5)); calc(); commitState(true); } },
          { label: '+5', onClick: () => { group.forEach(x => setRowDuration(x, (Number(x.querySelector('.dur').value) || 0) + 5)); calc(); commitState(true); } },
          { label: '+10', onClick: () => { group.forEach(x => setRowDuration(x, (Number(x.querySelector('.dur').value) || 0) + 10)); calc(); commitState(true); } },
          { label: '15m', active: curDur === 15, onClick: () => { group.forEach(x => setRowDuration(x, 15)); calc(); commitState(true); } },
          { label: '30m', active: curDur === 30, onClick: () => { group.forEach(x => setRowDuration(x, 30)); calc(); commitState(true); } },
          { label: '50m', active: curDur === 50, onClick: () => { group.forEach(x => setRowDuration(x, 50)); calc(); commitState(true); } },
          { label: '60m', active: curDur === 60, onClick: () => { group.forEach(x => setRowDuration(x, 60)); calc(); commitState(true); } }
        ]
      }, { kind: 'sep' });
    } else if (clickedTime) {
      entries.push(
        { kind: 'item', label: '🕒 Diesen Block auf „Jetzt“ legen', onClick: () => alignRowToNow(r) },
        { kind: 'sep' }
      );
    } else if (clickedNote) {
      entries.push(
        { kind: 'item', label: '✏️ Hinweis bearbeiten', onClick: () => r.querySelector('.note').focus() },
        { kind: 'item', label: '🧹 Hinweis leeren', onClick: () => { r.querySelector('.note').textContent = ''; calc(); commitState(true); } },
        { kind: 'sep' }
      );
    }

    // Zum Tauschen vormerken (immer verfügbar, solange nicht selbst vorgemerkt)
    if (!clickedOverlapsSource) {
      entries.push({
        kind: 'item',
        label: multi ? `⇄ Diese ${group.length} Zeilen zum Tauschen vormerken` : '⇄ Zum Tauschen vormerken',
        shortcut: 'Alt+X',
        onClick: () => stageSwapSource(group)
      });
    }

    // Einfügen direkt an dieser Position
    entries.push(
      { kind: 'item', label: '➕ Neue Aufgabe darunter', onClick: () => insertItemRelative(r, 'after', { type: 'task', name: 'Neue Aufgabe', dur: 30 }, true) },
      { kind: 'item', label: '⬆️ Neue Aufgabe darüber', onClick: () => insertItemRelative(r, 'before', { type: 'task', name: 'Neue Aufgabe', dur: 30 }, true) },
      { kind: 'item', label: `☕ ${pauseDur}-Min-${pauseDur === 10 ? 'Pflichtpause' : 'Puffer'} darunter`, onClick: () => insertAutoPauseAfter(r) },
      { kind: 'item', label: '🍅 Arbeitsblock (50 + 10 Min) darunter', onClick: () => insertPomodoroPair(r, 'after') },
      { kind: 'sep' },
      { kind: 'header', text: 'Block-Typ' },
      {
        kind: 'pills',
        pills: [
          { label: '🍅 Arbeit', active: curType === 'work', onClick: () => { group.forEach(x => setRowType(x, 'work')); calc(); commitState(true); } },
          { label: '☕ Pause', active: curType === 'buffer', onClick: () => { group.forEach(x => setRowType(x, 'buffer')); calc(); commitState(true); } },
          { label: '📌 Aufgabe', active: curType === 'task', onClick: () => { group.forEach(x => setRowType(x, 'task')); calc(); commitState(true); } }
        ]
      }
    );

    if (!clickedDur) {
      entries.push(
        { kind: 'header', text: 'Dauer schnell anpassen' },
        {
          kind: 'pills',
          pills: [
            { label: '-5', onClick: () => { group.forEach(x => setRowDuration(x, (Number(x.querySelector('.dur').value) || 0) - 5)); calc(); commitState(true); } },
            { label: '+5', onClick: () => { group.forEach(x => setRowDuration(x, (Number(x.querySelector('.dur').value) || 0) + 5)); calc(); commitState(true); } },
            { label: '+15', onClick: () => { group.forEach(x => setRowDuration(x, (Number(x.querySelector('.dur').value) || 0) + 15)); calc(); commitState(true); } },
            { label: '50m', active: curDur === 50, onClick: () => { group.forEach(x => setRowDuration(x, 50)); calc(); commitState(true); } },
            { label: '60m', active: curDur === 60, onClick: () => { group.forEach(x => setRowDuration(x, 60)); calc(); commitState(true); } }
          ]
        }
      );
    }

    entries.push({ kind: 'sep' });

    if (!multi) {
      entries.push({
        kind: 'item',
        label: isDone ? '↩️ Als unerledigt markieren' : '✅ Als erledigt abhaken',
        onClick: () => toggleRowDone(r, !isDone)
      });
      if (curType === 'buffer') {
        entries.push({ kind: 'item', label: '⏭️ Pause jetzt beenden (Weiter)', onClick: () => continueNow(r) });
      }
      if (!clickedTime) {
        entries.push({ kind: 'item', label: '🕒 Diesen Block auf „Jetzt“ legen', onClick: () => alignRowToNow(r) });
      }
      entries.push(
        { kind: 'item', label: '📄 Zeile duplizieren', onClick: () => duplicateRow(r) },
        { kind: 'item', label: '📝 In Muss-erledigt-Zettel kopieren', onClick: () => { addMustText(curName); showToast('Zum Muss-erledigt-Zettel hinzugefügt'); } }
      );
    }

    entries.push(
      { kind: 'item', label: multi ? `↑ ${group.length} Zeilen nach oben` : '↑ Nach oben verschieben', onClick: () => moveRow(r, -1) },
      { kind: 'item', label: multi ? `↓ ${group.length} Zeilen nach unten` : '↓ Nach unten verschieben', onClick: () => moveRow(r, 1) },
      { kind: 'sep' },
      { kind: 'item', label: multi ? `🗑️ ${group.length} markierte Zeilen löschen` : '🗑️ Zeile löschen', danger: true, onClick: () => deleteRows(group) },
      { kind: 'footer', text: 'Shift + Rechtsklick = Browser-Menü' }
    );

    CtxMenu.open(e.clientX, e.clientY, entries);
  }

  function openMustContextMenu(e, itemEl) {
    const text = itemEl.querySelector('.must-text').textContent.trim();
    const cb = itemEl.querySelector('input[type="checkbox"]');
    CtxMenu.open(e.clientX, e.clientY, [
      { kind: 'header', text: text || 'Muss-erledigt-Eintrag' },
      {
        kind: 'item',
        label: '📅 Als 30-Min-Block in Tagesplan übernehmen',
        onClick: () => {
          insertItemRelative(null, 'end', { type: 'task', name: text || 'Aufgabe', dur: 30, note: 'Vom Muss-erledigt-Zettel' });
          showToast('In den Tagesplan übernommen');
        }
      },
      {
        kind: 'item',
        label: cb.checked ? '↩️ Als offen markieren' : '✅ Abhaken',
        onClick: () => {
          cb.checked = !cb.checked;
          itemEl.classList.toggle('done', cb.checked);
          updateMustCount();
          commitState(true);
        }
      },
      { kind: 'sep' },
      {
        kind: 'item',
        label: '🗑️ Eintrag löschen',
        danger: true,
        onClick: () => {
          itemEl.remove();
          updateMustCount();
          commitState(true);
        }
      },
      { kind: 'footer', text: 'Shift + Rechtsklick = Browser-Menü' }
    ]);
  }

  function openPanelContextMenu(e) {
    CtxMenu.open(e.clientX, e.clientY, [
      { kind: 'header', text: 'Tagesplan – Schnellaktionen' },
      { kind: 'item', label: '➕ Neue Aufgabe am Ende', onClick: () => insertItemRelative(null, 'end', { type: 'task', name: 'Neue Aufgabe', dur: 30 }, true) },
      { kind: 'item', label: '🍅 Arbeitsblock (50 + 10 Min) hinzufügen', onClick: () => insertPomodoroPair(null, 'end') },
      { kind: 'item', label: '☕ 5-Min-Puffer am Ende', onClick: () => insertItemRelative(null, 'end', { type: 'buffer', name: 'Puffer', dur: 5 }) },
      { kind: 'sep' },
      { kind: 'item', label: '⇄ Markierte Blöcke tauschen', shortcut: 'Alt+X', onClick: triggerSmartSwap },
      { kind: 'item', label: '🕒 Startzeit auf „Jetzt“ setzen', onClick: setStartToNow },
      { kind: 'item', label: '⚡ Plan aus Zwischenablage laden', onClick: () => $('#importClipboardBtn').click() },
      { kind: 'item', label: '📅 Als Kalender (.ics) exportieren', onClick: exportIcs },
      { kind: 'sep' },
      { kind: 'item', label: '↶ Rückgängig', shortcut: 'Strg+Z', disabled: historyIndex <= 0, onClick: undoNow },
      { kind: 'item', label: '↷ Wiederholen', shortcut: 'Strg+Y', disabled: historyIndex >= history.length - 1, onClick: redoNow },
      { kind: 'item', label: '🌓 Hell-/Dunkelmodus umschalten', onClick: toggleTheme },
      { kind: 'footer', text: 'Shift + Rechtsklick = Browser-Menü' }
    ]);
  }

  function setStartToNow() {
    const now = new Date();
    startInput.value = fm(now.getHours() * 60 + now.getMinutes());
    calc();
    commitState(true);
    showToast(`Startzeit auf ${startInput.value} Uhr gesetzt`);
  }

  function exportIcs() {
    Storage.downloadPlanAsIcs(buildStateObject(), currentPlanId);
    showToast('Kalenderdatei (.ics) heruntergeladen');
  }

  // Laden & Importieren
  async function loadPlanById(id) {
    const state = await Storage.loadPlan(id);
    if (!state) return false;
    currentPlanId = id;
    currentPlanLabel = state.label || Storage.getPlanLabel(id) || id;
    initialPlanState = state.initialPlanState || JSON.parse(JSON.stringify(state));
    applyState(state, true);
    updateModeBanner();
    renderPlanSelect();
    resetHistoryToCurrent();
    return true;
  }

  async function loadImportedJson(rawText) {
    const normalized = Storage.parseAndNormalizePlan(rawText);
    currentPlanId = normalized.planId;
    currentPlanLabel = normalized.label;
    initialPlanState = JSON.parse(JSON.stringify(normalized));
    applyState(normalized, true);
    await Storage.savePlan(currentPlanId, buildStateObject(), true);
    updateModeBanner();
    renderPlanSelect();
    resetHistoryToCurrent();
    showToast(
      Storage.isServerMode()
        ? `Gespeichert als plans/${currentPlanId}.json`
        : 'Plan geladen & im Browser gespeichert'
    );
  }

  // Event-Bindings
  CtxMenu.init('#ctxMenu');
  document.addEventListener('contextmenu', handleContextMenu);

  document.addEventListener('click', e => {
    if (!e.ctrlKey && !e.metaKey && !e.target.closest('.row') && !e.target.closest('#clear') && !e.target.closest('#ctxMenu') && !e.target.closest('#swapBtn') && !e.target.closest('#swapBanner')) {
      if (selected().length) { clearSel(); commitState(false); }
    }
  });

  statusBtn.onclick = () => {
    const r = rows()[Number(statusBtn.dataset.i)];
    if (r) r.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  themeBtn.onclick = toggleTheme;
  $('#startNowBtn').onclick = setStartToNow;
  $('#addPomodoroBtn').onclick = () => insertPomodoroPair(null, 'end');
  $('#exportIcsBtn').onclick = exportIcs;
  swapBtn.onclick = triggerSmartSwap;
  swapCancelBtn.onclick = clearSwapSource;
  swapExecSelectedBtn.onclick = triggerSmartSwap;

  $('#renamePlanBtn').onclick = async () => {
    const nextLabel = prompt('Neuer Name für diesen Tagesplan:', currentPlanLabel || currentPlanId);
    if (!nextLabel || !nextLabel.trim()) return;
    currentPlanLabel = nextLabel.trim();
    await Storage.savePlan(currentPlanId, buildStateObject(), true);
    renderPlanSelect();
    commitState(true, true);
    showToast('Plan umbenannt');
  };

  soundOn.onchange = () => {
    if (soundOn.checked) AudioMod.ensureAudio();
    commitState(false);
  };
  soundSelect.onchange = () => commitState(false);
  notifyOn.onchange = async () => {
    if (notifyOn.checked) {
      const granted = await AudioMod.requestNotificationPermission();
      if (!granted) {
        notifyOn.checked = false;
        showToast('Browser-Benachrichtigungen wurden nicht erlaubt');
      } else {
        showToast('Desktop-Benachrichtigungen aktiviert');
      }
    }
    commitState(false);
  };
  $('#test').onclick = () => {
    AudioMod.play(soundSelect.value);
    if (notifyOn.checked) {
      AudioMod.notify('Tagesplaner – Test', 'So erscheint dein Hinweis bei Zeitablauf.');
    }
  };
  $('#clear').onclick = () => { clearSel(); commitState(false); };
  undoBtn.onclick = undoNow;
  redoBtn.onclick = redoNow;
  startInput.onchange = () => { calc(); commitState(true); };
  $('#add').onclick = () => insertItemRelative(null, 'end', { type: 'task', name: 'Neue Aufgabe', dur: 30 }, true);

  $('#saveBtn').onclick = async () => {
    await Storage.savePlan(currentPlanId, buildStateObject(), false);
    showToast(Storage.isServerMode() ? `In plans/${currentPlanId}.json gespeichert` : 'Im Browser gespeichert');
  };
  $('#resetBtn').onclick = () => {
    if (!initialPlanState) return;
    if (!confirm('Diesen Tagesplan auf den ursprünglichen Zustand zurücksetzen?')) return;
    applyState(initialPlanState, true);
    commitState(true);
    showToast('Plan zurückgesetzt');
  };

  planSelect.onchange = () => loadPlanById(planSelect.value);
  $('#deletePlanBtn').onclick = async () => {
    const idx = Storage.getCachedIndex();
    if (idx.length <= 1) {
      showToast('Mindestens ein Plan bleibt erhalten');
      return;
    }
    if (!confirm(`Gespeicherten Plan "${currentPlanLabel || currentPlanId}" wirklich löschen?`)) return;
    const rest = await Storage.deletePlan(currentPlanId);
    if (rest.length) {
      await loadPlanById(rest[0].id);
    }
    showToast('Plan gelöscht');
  };

  $('#importClipboardBtn').onclick = async () => {
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      openImportModal('Direktes Lesen der Zwischenablage ist hier blockiert – bitte mit Strg+V einfügen:');
      return;
    }
    try {
      const clipText = await navigator.clipboard.readText();
      await loadImportedJson(clipText);
    } catch (err) {
      openImportModal('Zwischenablage enthielt kein gültiges Plan-JSON (' + err.message + '). Bitte manuell einfügen:');
    }
  };

  $('#importFileBtn').onclick = () => {
    jsonFileInput.value = '';
    jsonFileInput.click();
  };
  jsonFileInput.addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await loadImportedJson(text);
    } catch (err) {
      alert('Fehler beim Laden der JSON-Datei:\n' + err.message);
    }
  });

  $('#exportBtn').onclick = () => {
    Storage.downloadPlanAsJson(buildStateObject(), currentPlanId);
    showToast('JSON-Datei heruntergeladen');
  };

  const modal = $('#importModal');
  function openImportModal(hintMsg = '') {
    $('#jsonInput').value = '';
    $('#importError').textContent = hintMsg;
    modal.classList.add('open');
    $('#jsonInput').focus();
  }

  $('#importBtn').onclick = () => openImportModal('');
  $('#importCancel').onclick = () => modal.classList.remove('open');
  modal.addEventListener('click', e => { if (e.target === modal) modal.classList.remove('open'); });
  $('#importConfirm').onclick = async () => {
    try {
      await loadImportedJson($('#jsonInput').value);
      modal.classList.remove('open');
    } catch (err) {
      $('#importError').textContent = 'Ungültiges JSON: ' + err.message;
    }
  };

  $('#mustAdd').onclick = addMustFromInput;
  $('#mustInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); addMustFromInput(); }
  });

  // Tastaturkürzel: Strg+Z (Undo), Strg+Y / Strg+Shift+Z (Redo), Alt+X (Tauschen), Esc (Tausch abbrechen)
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && swapSourceRows.length > 0) {
      clearSwapSource();
      showToast('Tausch-Vormerkung abgebrochen');
      return;
    }
    if (e.target.matches('input, textarea, [contenteditable]')) return;
    const key = e.key.toLowerCase();
    if (e.altKey && !e.ctrlKey && !e.metaKey && key === 'x') {
      e.preventDefault();
      triggerSmartSwap();
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault();
      undoNow();
    } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
      e.preventDefault();
      redoNow();
    }
  });

  // App-Start
  (async function init() {
    const savedTheme = (() => {
      try { return localStorage.getItem(THEME_KEY); } catch { return null; }
    })();
    applyTheme(savedTheme || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

    await Storage.init();
    const { activeId, plans } = await Storage.listPlans();

    if (activeId && await loadPlanById(activeId)) return;
    if (plans.length && await loadPlanById(plans[0].id)) return;

    const def = Storage.getDefaultPlan();
    currentPlanId = def.planId;
    currentPlanLabel = def.label;
    initialPlanState = JSON.parse(JSON.stringify(def));
    applyState(def, true);
    await Storage.savePlan(currentPlanId, buildStateObject(), true);
    updateModeBanner();
    renderPlanSelect();
    resetHistoryToCurrent();
  })();

  setInterval(tick, 1000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) tick();
  });
})();
