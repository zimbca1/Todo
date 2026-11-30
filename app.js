(() => {
  'use strict';

  const STORE = 'tarefas.v1';

  // ---------- estado ----------
  let tasks = load();
  const now = new Date();
  let viewYear = now.getFullYear();
  let viewMonth = now.getMonth();
  let selected = toKey(now);
  let openMenu = null;   // id da tarefa com o menu aberto
  let refocus = null;    // seletor a focar depois de renderizar

  // ---------- util ----------
  function load() {
    try { return JSON.parse(localStorage.getItem(STORE)) || []; }
    catch { return []; }
  }
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(tasks)); } catch {}
  }
  function toKey(d) {
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }
  function fromKey(k) {
    const [y, m, d] = k.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const find = id => tasks.find(t => t.id === id);

  // cria elemento: el('div', {class: 'x', onclick: fn}, filho1, filho2...)
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'class') n.className = v;
      else if (k in n && typeof v !== 'string') n[k] = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids) if (c != null) n.append(c);
    return n;
  }

  const fmtMonth = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' });
  const fmtDay = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });

  // ---------- lógica ----------
  function addTask(title) {
    tasks.push({ id: uid(), title, date: selected, done: false, subtasks: [], created: Date.now() });
    save(); render();
  }

  function toggleTask(t) {
    t.done = !t.done;
    t.subtasks.forEach(s => (s.done = t.done));
    save(); render();
  }

  function toggleSub(t, s) {
    s.done = !s.done;
    if (t.subtasks.length) t.done = t.subtasks.every(x => x.done);
    save(); render();
  }

  function addSub(t, text) {
    t.subtasks.push({ id: uid(), text, done: false });
    t.done = false;
    refocus = `[data-add="${t.id}"]`;
    save(); render();
  }

  function removeSub(t, s) {
    t.subtasks = t.subtasks.filter(x => x !== s);
    if (t.subtasks.length) t.done = t.subtasks.every(x => x.done);
    save(); render();
  }

  function removeTask(t) {
    if (!confirm(`Excluir "${t.title}"?`)) return;
    tasks = tasks.filter(x => x !== t);
    openMenu = null;
    save(); render();
  }

  function moveTask(t, date) {
    if (!date) return;
    t.date = date;
    openMenu = null;
    save(); render();
  }

  // ---------- render ----------
  function render() {
    renderCalendar();
    renderDay();
    if (refocus) {
      const n = document.querySelector(refocus);
      if (n) n.focus();
      refocus = null;
    }
  }

  function renderCalendar() {
    document.getElementById('month-label').textContent =
      fmtMonth.format(new Date(viewYear, viewMonth, 1)).replace(' de ', ' ');

    // contagem por dia
    const byDay = {};
    for (const t of tasks) {
      const d = byDay[t.date] || (byDay[t.date] = { total: 0, open: 0 });
      d.total++;
      if (!t.done) d.open++;
    }

    const first = new Date(viewYear, viewMonth, 1);
    const start = new Date(viewYear, viewMonth, 1 - first.getDay());
    const todayKey = toKey(new Date());
    const grid = document.getElementById('grid');
    grid.replaceChildren();

    for (let i = 0; i < 42; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const key = toKey(d);
      const info = byDay[key];
      const cls = ['cell'];
      if (d.getMonth() !== viewMonth) cls.push('other');
      if (key === todayKey) cls.push('today');
      if (key === selected) cls.push('selected');

      let mark = null;
      if (info) {
        mark = info.open
          ? el('span', { class: 'mark', title: `${info.open} pendente(s)` }, String(info.open))
          : el('span', { class: 'mark done', title: 'Tudo feito' }, '✓');
      }

      grid.append(el('button', {
        class: cls.join(' '),
        'aria-label': fmtDay.format(d),
        onclick: () => {
          selected = key;
          if (d.getMonth() !== viewMonth) { viewYear = d.getFullYear(); viewMonth = d.getMonth(); }
          openMenu = null;
          render();
        },
      }, el('span', { class: 'num' }, String(d.getDate())), mark));
    }
  }

  function renderDay() {
    const date = fromKey(selected);
    document.getElementById('day-label').textContent = fmtDay.format(date);

    const list = tasks
      .filter(t => t.date === selected)
      .sort((a, b) => (a.done - b.done) || (a.created - b.created));

    const done = list.filter(t => t.done).length;
    document.getElementById('day-count').textContent = list.length ? `${done} de ${list.length} feitas` : '';
    document.getElementById('empty').hidden = list.length > 0;

    const ul = document.getElementById('tasks');
    ul.replaceChildren(...list.map(taskEl));
  }

  function taskEl(t) {
    const total = t.subtasks.length;
    const doneSubs = t.subtasks.filter(s => s.done).length;

    const head = el('div', { class: 'row' },
      el('input', { type: 'checkbox', checked: t.done, 'aria-label': 'Concluir tarefa', onchange: () => toggleTask(t) }),
      el('input', {
        class: 'text', type: 'text', value: t.title, 'aria-label': 'Título da tarefa',
        onchange: e => {
          const v = e.target.value.trim();
          if (v) { t.title = v; save(); } else e.target.value = t.title;
        },
        onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
      }),
      total ? el('span', { class: 'progress' }, `${doneSubs}/${total}`) : null,
      el('button', {
        class: 'small-btn', 'aria-label': 'Opções', title: 'Opções',
        onclick: () => { openMenu = openMenu === t.id ? null : t.id; render(); },
      }, '···'),
    );

    const subs = el('ul', { class: 'subs' },
      ...t.subtasks.map(s => el('li', { class: 'sub' + (s.done ? ' done' : '') },
        el('div', { class: 'row' },
          el('input', { type: 'checkbox', checked: s.done, 'aria-label': 'Concluir subtarefa', onchange: () => toggleSub(t, s) }),
          el('input', {
            class: 'text', type: 'text', value: s.text, 'aria-label': 'Subtarefa',
            onchange: e => {
              const v = e.target.value.trim();
              if (v) { s.text = v; save(); } else removeSub(t, s);
            },
            onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
          }),
          el('button', { class: 'del', 'aria-label': 'Remover subtarefa', title: 'Remover', onclick: () => removeSub(t, s) }, '×'),
        ),
      )),
      el('li', { class: 'add-sub' },
        el('div', { class: 'row' },
          el('span', { class: 'plus' }, '+'),
          el('input', {
            class: 'text', type: 'text', placeholder: 'subtarefa', 'data-add': t.id, 'aria-label': 'Adicionar subtarefa',
            onkeydown: e => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              const v = e.target.value.trim();
              if (v) addSub(t, v);
            },
          }),
        ),
      ),
    );

    const menu = openMenu === t.id
      ? el('div', { class: 'menu' },
          el('label', {}, 'Mover para',
            el('input', { type: 'date', value: t.date, onchange: e => moveTask(t, e.target.value) })),
          el('button', { class: 'danger', onclick: () => removeTask(t) }, 'Excluir tarefa'),
        )
      : null;

    return el('li', { class: 'task' + (t.done ? ' done' : '') }, head, subs, menu);
  }

  // ---------- eventos fixos ----------
  document.getElementById('prev').onclick = () => {
    viewMonth--; if (viewMonth < 0) { viewMonth = 11; viewYear--; }
    renderCalendar();
  };
  document.getElementById('next').onclick = () => {
    viewMonth++; if (viewMonth > 11) { viewMonth = 0; viewYear++; }
    renderCalendar();
  };
  document.getElementById('today-btn').onclick = () => {
    const d = new Date();
    viewYear = d.getFullYear(); viewMonth = d.getMonth(); selected = toKey(d);
    render();
  };
  document.getElementById('new-task').onsubmit = e => {
    e.preventDefault();
    const input = document.getElementById('new-task-input');
    const v = input.value.trim();
    if (!v) return;
    input.value = '';
    addTask(v);
    input.focus();
  };

  // sincroniza se o app estiver aberto em outra aba
  window.addEventListener('storage', e => { if (e.key === STORE) { tasks = load(); render(); } });

  render();

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
