/* Modul: Dual-Mode Persistenz (Python-Server /plans/*.json ODER localStorage-Fallback)
   + defensives JSON-Parsing + Blob-Download (.json & .ics iCalendar) */
window.TPStorage = (() => {
  const INDEX_KEY   = 'tp_v16_index';
  const ACTIVE_KEY  = 'tp_v16_active';
  const DATA_PREFIX = 'tp_v16_plan_';

  let serverMode = false;
  let plansDirInfo = '';
  let cachedIndex = [];

  function getDefaultPlan() {
    const today = new Date().toISOString().slice(0, 10);
    return {
      planId: 'demo_' + today,
      label: 'Beispielplan (' + today + ')',
      startTime: '09:00',
      soundOn: false,
      sound: 'gong',
      notifyOn: false,
      items: [
        { type: 'work',   name: 'Arbeitssession 1',        dur: 50, origDur: 50, note: 'Fokusblock', done: false, sel: false },
        { type: 'buffer', name: 'Pause / Morning Stretch', dur: 15, origDur: 15, note: 'Lockerung',  done: false, sel: false },
        { type: 'task',   name: 'Spanisch',                dur: 60, origDur: 60, note: 'Vokabeln & Hören', done: false, sel: false },
        { type: 'buffer', name: 'Puffer',                  dur: 5,  origDur: 5,  note: '',           done: false, sel: false },
        { type: 'task',   name: 'Fuß-Arthrose-Therapie',   dur: 15, origDur: 15, note: 'Tägliche Routine', done: false, sel: false },
        { type: 'buffer', name: 'Puffer',                  dur: 5,  origDur: 5,  note: '',           done: false, sel: false },
        { type: 'task',   name: 'Tigrinya',                dur: 30, origDur: 30, note: 'Asmara-Alltagsdialoge', done: false, sel: false }
      ],
      mustDo: [
        { text: 'Gemini-JSON kopieren und oben auf „⚡ Aus Zwischenablage laden“ klicken', done: false }
      ]
    };
  }

  async function init() {
    if (window.location.protocol.startsWith('http')) {
      try {
        const res = await fetch('/api/health', { cache: 'no-store' });
        if (res.ok) {
          const info = await res.json();
          if (info && info.ok) {
            serverMode = true;
            plansDirInfo = info.plansDir || 'plans/';
          }
        }
      } catch {
        serverMode = false;
      }
    }
    return { serverMode, plansDirInfo };
  }

  function isServerMode() { return serverMode; }
  function getPlansDirInfo() { return plansDirInfo; }

  function getLocalIndex() {
    try {
      const parsed = JSON.parse(localStorage.getItem(INDEX_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveLocalIndex(idx) {
    localStorage.setItem(INDEX_KEY, JSON.stringify(idx));
  }

  async function listPlans() {
    if (serverMode) {
      const res = await fetch('/api/plans', { cache: 'no-store' });
      if (!res.ok) throw new Error('Pläne konnten nicht geladen werden.');
      const data = await res.json();
      cachedIndex = Array.isArray(data.plans) ? data.plans : [];
      return { activeId: data.activeId || null, plans: cachedIndex };
    }
    cachedIndex = getLocalIndex();
    return { activeId: localStorage.getItem(ACTIVE_KEY), plans: cachedIndex };
  }

  function getCachedIndex() {
    return cachedIndex;
  }

  function getPlanLabel(id) {
    const found = cachedIndex.find(p => p.id === id);
    return found ? found.label : id;
  }

  async function loadPlan(id) {
    if (!id) return null;
    if (serverMode) {
      const res = await fetch('/api/plans/' + encodeURIComponent(id), { cache: 'no-store' });
      if (!res.ok) return null;
      const raw = await res.json();
      const normalized = normalizeParsedObject(raw, id);
      await fetch('/api/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activeId: id })
      }).catch(() => {});
      return normalized;
    }
    try {
      const raw = localStorage.getItem(DATA_PREFIX + id);
      return raw ? normalizeParsedObject(JSON.parse(raw), id) : null;
    } catch {
      return null;
    }
  }

  async function savePlan(id, stateObj, refreshIndex = false) {
    if (!id) return;
    try {
      localStorage.setItem(DATA_PREFIX + id, JSON.stringify(stateObj));
      localStorage.setItem(ACTIVE_KEY, id);
      if (refreshIndex || !serverMode) {
        const idx = getLocalIndex().filter(p => p.id !== id);
        idx.unshift({ id, label: stateObj.label || id, updatedAt: Date.now() });
        saveLocalIndex(idx);
        if (!serverMode) cachedIndex = idx;
      }
    } catch {
      // Ignorieren, falls Browser-Speicher voll
    }

    if (serverMode) {
      const res = await fetch('/api/plans/' + encodeURIComponent(id), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(stateObj)
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.plans)) {
          cachedIndex = data.plans;
        }
      }
    }
  }

  async function deletePlan(id) {
    localStorage.removeItem(DATA_PREFIX + id);
    const localRest = getLocalIndex().filter(p => p.id !== id);
    saveLocalIndex(localRest);

    if (serverMode) {
      const res = await fetch('/api/plans/' + encodeURIComponent(id), { method: 'DELETE' });
      if (res.ok) {
        const data = await res.json();
        cachedIndex = Array.isArray(data.plans) ? data.plans : [];
        return cachedIndex;
      }
    }
    cachedIndex = localRest;
    return localRest;
  }

  function parseMinutes(val) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      return Math.max(0, Math.round(val));
    }
    const match = String(val ?? '').match(/\d+/);
    return match ? Math.max(0, Number(match[0])) : 0;
  }

  function extractJsonString(rawText) {
    let text = String(rawText || '').replace(/^\uFEFF/, '').trim();
    if (!text) throw new Error('Die Eingabe bzw. Datei ist leer.');

    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (fenced) text = fenced[1].trim();

    const firstObj = text.indexOf('{');
    const firstArr = text.indexOf('[');
    let start = -1, end = -1;

    if (firstObj !== -1 && (firstArr === -1 || firstObj < firstArr)) {
      start = firstObj;
      end = text.lastIndexOf('}');
    } else if (firstArr !== -1) {
      start = firstArr;
      end = text.lastIndexOf(']');
    }

    if (start === -1 || end <= start) {
      throw new Error('Kein JSON-Objekt ({...}) oder Array ([...]) gefunden.');
    }

    const candidate = text.slice(start, end + 1);
    try {
      JSON.parse(candidate);
      return candidate;
    } catch {
      return candidate.replace(/,\s*([}\]])/g, '$1');
    }
  }

  function normalizeParsedObject(parsed, forcedId = '') {
    const rawItems = Array.isArray(parsed)
      ? parsed
      : (parsed.items || parsed.tasks || parsed.plan || parsed.schedule || parsed.aufgaben || parsed.blocks);

    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      const foundKeys = parsed && typeof parsed === 'object' ? Object.keys(parsed).join(', ') : typeof parsed;
      throw new Error(`Kein Aufgaben-Array gefunden (erwartet z. B. "items"). Gefundene Schlüssel: [${foundKeys}]`);
    }

    const fallbackId = 'plan_' + new Date().toISOString().replace(/[:.T]/g, '-').slice(0, 19);
    const pid = String(forcedId || parsed.planId || parsed.id || fallbackId).replace(/[^a-zA-Z0-9_-]/g, '_');
    const rawStart = String(parsed.startTime || parsed.start || parsed.startzeit || '09:00').trim();
    const validStart = /^\d{1,2}:\d{2}$/.test(rawStart) ? rawStart.padStart(5, '0') : '09:00';
    const rawMust = parsed.mustDo || parsed.must_do || parsed.mussErledigt || [];

    return {
      planId: pid,
      label: String(parsed.label || parsed.title || pid),
      startTime: validStart,
      soundOn: !!parsed.soundOn,
      sound: ['gong', 'double', 'click', 'high'].includes(parsed.sound) ? parsed.sound : 'gong',
      notifyOn: !!parsed.notifyOn,
      items: rawItems.map(it => {
        const durVal = parseMinutes(it.dur ?? it.duration ?? it.minuten ?? it.minutes);
        const origVal = parseMinutes(it.origDur ?? it.originalDuration ?? durVal);
        const rawType = String(it.type || it.kategorie || '').toLowerCase();
        const name = String(it.name || it.title || it.aktivitaet || it.activity || 'Aufgabe');
        const type = ['work', 'buffer', 'task'].includes(rawType)
          ? rawType
          : (/(pause|puffer|break)/i.test(rawType + ' ' + name) ? 'buffer' : 'task');

        return {
          type,
          name,
          dur: durVal,
          origDur: origVal,
          note: String(it.note || it.hinweis || it.notes || ''),
          done: !!(it.done || it.erledigt),
          sel: false
        };
      }),
      mustDo: Array.isArray(rawMust)
        ? rawMust.map(m =>
            typeof m === 'string'
              ? { text: m, done: false }
              : { text: String(m.text || m.name || ''), done: !!m.done }
          ).filter(m => m.text.trim().length > 0)
        : [],
      initialPlanState: parsed.initialPlanState || null
    };
  }

  function parseAndNormalizePlan(rawText) {
    const cleaned = extractJsonString(rawText);
    const parsed = JSON.parse(cleaned);
    return normalizeParsedObject(parsed);
  }

  function triggerBlobDownload(content, mimeType, filename) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function downloadPlanAsJson(stateObj, filenameBase) {
    const out = JSON.stringify(stateObj, null, 2);
    triggerBlobDownload(out, 'application/json;charset=utf-8', (filenameBase || 'tagesplan') + '.json');
  }

  function escapeIcsText(str) {
    return String(str || '')
      .replace(/\\/g, '\\\\')
      .replace(/\r?\n/g, '\\n')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;');
  }

  function formatIcsLocal(dateObj) {
    const p = n => String(n).padStart(2, '0');
    return (
      dateObj.getFullYear() +
      p(dateObj.getMonth() + 1) +
      p(dateObj.getDate()) +
      'T' +
      p(dateObj.getHours()) +
      p(dateObj.getMinutes()) +
      '00'
    );
  }

  function downloadPlanAsIcs(stateObj, filenameBase) {
    const dateMatch = String(stateObj.planId || '').match(/(\d{4})-(\d{2})-(\d{2})/);
    const now = new Date();
    const year = dateMatch ? Number(dateMatch[1]) : now.getFullYear();
    const month = dateMatch ? Number(dateMatch[2]) - 1 : now.getMonth();
    const day = dateMatch ? Number(dateMatch[3]) : now.getDate();

    const [sh, sm] = String(stateObj.startTime || '09:00').split(':').map(Number);
    let cursorMin = (sh || 0) * 60 + (sm || 0);
    const dtStamp = now.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';

    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Produktivitaets-Tagesplaner//v18//DE',
      'CALSCALE:GREGORIAN',
      'X-WR-CALNAME:' + escapeIcsText(stateObj.label || 'Tagesplan')
    ];

    (stateObj.items || []).forEach((item, idx) => {
      const dur = Math.max(1, Number(item.dur) || 0);
      const dtStart = new Date(year, month, day, 0, cursorMin);
      const dtEnd = new Date(year, month, day, 0, cursorMin + dur);
      cursorMin += dur;

      const prefix = item.type === 'work' ? '[Fokus] ' : (item.type === 'buffer' ? '[Pause] ' : '');
      lines.push(
        'BEGIN:VEVENT',
        `UID:${stateObj.planId || 'plan'}-${idx}@tagesplaner.local`,
        `DTSTAMP:${dtStamp}`,
        `DTSTART:${formatIcsLocal(dtStart)}`,
        `DTEND:${formatIcsLocal(dtEnd)}`,
        `SUMMARY:${escapeIcsText(prefix + item.name)}`,
        `DESCRIPTION:${escapeIcsText(item.note || '')}`,
        'END:VEVENT'
      );
    });

    lines.push('END:VCALENDAR');
    triggerBlobDownload(lines.join('\r\n') + '\r\n', 'text/calendar;charset=utf-8', (filenameBase || 'tagesplan') + '.ics');
  }

  return {
    DATA_PREFIX,
    init,
    isServerMode,
    getPlansDirInfo,
    getDefaultPlan,
    listPlans,
    getCachedIndex,
    getPlanLabel,
    loadPlan,
    savePlan,
    deletePlan,
    parseAndNormalizePlan,
    downloadPlanAsJson,
    downloadPlanAsIcs
  };
})();
