import { createStore, cleanUser, validUser } from './store.js';
import {
  toKey, fromKey, addDays, todayKey, itemsFor, isDone, itemDone, pendingSubs, isOverdue,
  nextOccurrence, REPEAT_LABEL, NODATE,
} from './recur.js';
import * as notify from './notify.js';

const $ = id => document.getElementById(id);

// ---------- estado ----------
let store;
let tasks = [];
const now = new Date();
let viewYear = now.getFullYear();
let viewMonth = now.getMonth();
let selected = toKey(now);  // dia aberto, ou NODATE para a lista "Sem data"
let openMenu = null;        // "taskId|data" do item com o menu aberto
let refocus = null;         // seletor para focar após renderizar
let query = '';             // texto da busca
let dragging = false;       // não redesenhar a tela no meio de um arrasto
let pendingRender = false;

const DEFAULT_OPTS = () => ({ time: '', before: 15, repeat: { type: 'none', days: [], until: '' }, carry: false, priority: false });
const newOpts = DEFAULT_OPTS();

// ---------- util ----------
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clone = o => JSON.parse(JSON.stringify(o));
const save = t => { t.updated = Date.now(); store.put(clone(t)); };
const rank = t => t.order ?? t.created;
const norm = s => (s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else if (k === 'value' && tag === 'textarea') n.value = v;
    else if (k in n && typeof v !== 'string') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c);
  return n;
}

const fmtMonth = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' });
const fmtDay = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtShort = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' });
const shortDate = k => (k === NODATE ? 'sem data' : fmtShort.format(fromKey(k)).replace('.', ''));
const WD = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const WD_NAME = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const REPEATS = [
  ['none', 'Não repete'], ['daily', 'Todo dia'], ['weekdays', 'Dias úteis (seg a sex)'],
  ['weekly', 'Toda semana'], ['biweekly', 'A cada 2 semanas'], ['monthly', 'Todo mês'],
];
const BEFORES = [[0, 'Só na hora'], [5, '5 min antes'], [15, '15 min antes'], [30, '30 min antes'], [60, '1 h antes']];

function repeatText(t) {
  const r = t.repeat || {};
  let s = REPEAT_LABEL[r.type] || '';
  if ((r.type === 'weekly' || r.type === 'biweekly') && r.days && r.days.length && r.days.length < 7) {
    s = r.days.slice().sort().map(d => WD_NAME[d]).join(', ') + (r.type === 'biweekly' ? ' (a cada 2 sem.)' : '');
  }
  if (r.until) s += ' até ' + shortDate(r.until);
  return s;
}

// Copia as opções do editor para a tarefa, limpando o que não se aplica.
function applyOpts(t, o) {
  t.time = t.date ? o.time : '';
  t.before = o.before;
  t.carry = t.date ? o.carry : false;
  t.priority = o.priority;
  t.repeat = t.date ? clone(o.repeat) : { type: 'none' };
  if (!t.repeat.until) delete t.repeat.until;
  if (t.repeat.type === 'none') t.repeat = { type: 'none' };
  else if ((t.repeat.type === 'weekly' || t.repeat.type === 'biweekly') && !(t.repeat.days || []).length) {
    t.repeat.days = [fromKey(t.date).getDay()];
  }
}

// ---------- ações ----------
// Posição de uma tarefa nova: com horário, entra antes da primeira tarefa
// com horário mais tarde; sem horário, vai para o fim.
function orderForNew(time) {
  const list = dayItems(selected).filter(it => !itemDone(it)).map(it => it.task);
  const i = time ? list.findIndex(t => t.time && t.time > time) : -1;
  if (i < 0) return Math.max(Date.now(), ...list.map(rank).map(r => r + 1));
  const after = rank(list[i]);
  const before = i > 0 ? rank(list[i - 1]) : after - 2;
  return (before + after) / 2;
}

function addTask(title) {
  const date = selected === NODATE ? null : selected;
  const t = {
    id: uid(), title, date, notes: '',
    subtasks: [], done: {}, subDone: {}, skip: {},
    created: Date.now(), updated: Date.now(),
  };
  applyOpts(t, newOpts);
  t.order = orderForNew(t.time);
  if (t.time) notify.requestPermission();
  store.put(t);
  Object.assign(newOpts, DEFAULT_OPTS()); // volta ao padrão para a próxima
  renderNewOpts();
}

// Concluir a tarefa não mexe nas subtarefas: cada uma mantém o próprio check.
function setDone(t, date, value) {
  if (value) t.done[date] = true; else delete t.done[date];
  save(t);
}

function toggleSub(t, date, s) {
  const m = t.subDone[date] || (t.subDone[date] = {});
  if (m[s.id]) delete m[s.id]; else m[s.id] = true;
  save(t);
}

function addSub(t, date, text) {
  t.subtasks.push({ id: uid(), text });
  refocus = `[data-add="${t.id}|${date}"]`;
  save(t);
}

function removeSub(t, s) {
  t.subtasks = t.subtasks.filter(x => x.id !== s.id);
  save(t);
}

function removeTask(t) {
  if (!confirm(`Excluir "${t.title}"${t.repeat.type !== 'none' ? ' e todas as repetições' : ''}?`)) return;
  openMenu = null;
  store.remove(t.id);
}

function skipDay(t, date) {
  t.skip[date] = true;
  openMenu = null;
  save(t);
}

// Muda o dia de uma tarefa (ou tira a data). Em tarefa que não repete,
// os checks vão junto.
function moveTask(t, newDate) {
  const oldKey = t.date || NODATE;
  const newKey = newDate || NODATE;
  if (oldKey === newKey) return;
  if (t.repeat.type === 'none') {
    for (const m of [t.done, t.subDone]) {
      if (oldKey in m) { m[newKey] = m[oldKey]; delete m[oldKey]; }
    }
  }
  t.date = newDate || null;
  if (!t.date) { t.time = ''; t.carry = false; t.repeat = { type: 'none' }; }
  openMenu = null;
  save(t);
}

function duplicateTask(t, date) {
  const copy = {
    ...clone(t),
    id: uid(), date: date || null,
    repeat: { type: 'none' },
    subtasks: t.subtasks.map(s => ({ id: uid(), text: s.text })),
    done: {}, subDone: {}, skip: {},
    created: Date.now(), updated: Date.now(),
    order: rank(t) + 0.001,
  };
  if (!copy.date) { copy.time = ''; copy.carry = false; }
  store.put(copy);
  openMenu = null;
  const key = copy.date || NODATE;
  showToast(`Duplicada para ${key === NODATE ? '"Sem data"' : shortDate(key)}`, key);
  render();
}

// Grava a nova ordem depois de arrastar: reaproveita as posições que
// essas tarefas já tinham, só trocando quem fica em cada uma.
function reorderTasks(ids) {
  const list = ids.map(id => tasks.find(t => t.id === id)).filter(Boolean);
  const slots = list.map(rank).sort((a, b) => a - b);
  for (let i = 1; i < slots.length; i++) if (slots[i] <= slots[i - 1]) slots[i] = slots[i - 1] + 0.001;
  list.forEach((t, i) => { if (rank(t) !== slots[i]) { t.order = slots[i]; save(t); } });
}

function reorderSubs(t, ids) {
  t.subtasks = ids.map(id => t.subtasks.find(s => s.id === id)).filter(Boolean);
  save(t);
}

// ---------- arrastar para reordenar (mouse e toque) ----------
function sortable(container, itemSel, onEnd) {
  container.addEventListener('pointerdown', e => {
    const grip = e.target.closest('.grip');
    if (!grip) return;
    const item = grip.closest(itemSel);
    if (!item || item.parentElement !== container) return;
    e.preventDefault();
    e.stopPropagation();
    dragging = true;
    item.classList.add('dragging');
    const items = () => [...container.children].filter(c => c.matches(itemSel));

    const move = ev => {
      if (ev.clientY < 60) window.scrollBy(0, -12);
      else if (ev.clientY > window.innerHeight - 60) window.scrollBy(0, 12);
      const others = items().filter(c => c !== item);
      const before = others.find(c => { const r = c.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
      if (before) { if (item.nextElementSibling !== before) container.insertBefore(item, before); }
      else if (others.length) { const last = others[others.length - 1]; if (last.nextElementSibling !== item) last.after(item); }
    };
    // escuta na janela: mover o item na lista faria o navegador soltar o ponteiro
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      item.classList.remove('dragging');
      dragging = false;
      onEnd(items().map(c => c.dataset.id));
      if (pendingRender) { pendingRender = false; render(); }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });
}

// ---------- editor de opções (usado no "nova tarefa" e no menu) ----------
function optionsEditor(o, onChange, { compact = false, dated = true } = {}) {
  const weekly = () => o.repeat.type === 'weekly' || o.repeat.type === 'biweekly';
  const days = el('div', { class: 'wd-pick', hidden: !weekly() },
    WD.map((l, i) => el('button', {
      type: 'button',
      class: o.repeat.days.includes(i) ? 'on' : '',
      'aria-pressed': String(o.repeat.days.includes(i)),
      'aria-label': WD_NAME[i],
      onclick: e => {
        const ds = o.repeat.days;
        const j = ds.indexOf(i);
        if (j >= 0) ds.splice(j, 1); else ds.push(i);
        e.currentTarget.classList.toggle('on', j < 0);
        e.currentTarget.setAttribute('aria-pressed', String(j < 0));
        onChange();
      },
    }, l)));

  const beforeSel = el('label', { class: 'opt', hidden: !o.time }, 'Avisar',
    el('select', { onchange: e => { o.before = Number(e.target.value); onChange(); } },
      BEFORES.map(([v, l]) => el('option', { value: String(v), selected: o.before === v }, l))));

  const until = el('label', { class: 'opt', hidden: o.repeat.type === 'none' }, 'Até',
    el('input', {
      type: 'date', value: o.repeat.until || '',
      onchange: e => { o.repeat.until = e.target.value; onChange(); },
    }));

  const prio = el('label', { class: 'opt check' },
    el('input', { type: 'checkbox', checked: o.priority, onchange: e => { o.priority = e.target.checked; onChange(); } }),
    'Importante');

  if (!dated) return el('div', { class: 'opts' + (compact ? ' compact' : '') }, prio);

  return el('div', { class: 'opts' + (compact ? ' compact' : '') },
    el('label', { class: 'opt' }, 'Horário',
      el('input', {
        type: 'time', value: o.time,
        onchange: e => { o.time = e.target.value; beforeSel.hidden = !o.time; onChange(); },
      })),
    beforeSel,
    el('label', { class: 'opt' }, 'Repetir',
      el('select', {
        onchange: e => {
          o.repeat.type = e.target.value;
          days.hidden = !weekly();
          until.hidden = o.repeat.type === 'none';
          onChange();
        },
      }, REPEATS.map(([v, l]) => el('option', { value: v, selected: o.repeat.type === v }, l)))),
    days,
    until,
    el('div', { class: 'opt-checks' },
      prio,
      el('label', { class: 'opt check' },
        el('input', { type: 'checkbox', checked: o.carry, onchange: e => { o.carry = e.target.checked; onChange(); } }),
        'Se atrasar, passar para o dia seguinte')),
  );
}

// ---------- render ----------
function render() {
  if (dragging) { pendingRender = true; return; }
  // preserva o que está sendo digitado se um dado novo chegar (sincronização)
  const a = document.activeElement;
  const keep = a && a.dataset && a.dataset.k ? { k: a.dataset.k, v: a.value, s: a.selectionStart } : null;

  renderCalendar();
  renderDay();

  if (keep) {
    const n = document.querySelector(`[data-k="${CSS.escape(keep.k)}"]`);
    if (n) { n.value = keep.v; n.focus(); try { n.setSelectionRange(keep.s, keep.s); } catch {} }
  }
  if (refocus) {
    const n = document.querySelector(refocus);
    if (n) n.focus();
    refocus = null;
  }
}

function renderCalendar() {
  $('month-label').textContent = fmtMonth.format(new Date(viewYear, viewMonth, 1)).replace(' de ', ' ');
  const first = new Date(viewYear, viewMonth, 1);
  const today = todayKey();
  const grid = $('grid');
  grid.replaceChildren();

  for (let i = 0; i < 42; i++) {
    const d = new Date(viewYear, viewMonth, 1 - first.getDay() + i);
    const key = toKey(d);
    const items = itemsFor(tasks, key, today);
    const open = items.filter(it => !itemDone(it)).length;
    const late = items.some(it => isOverdue(it));

    const cls = ['cell'];
    if (d.getMonth() !== viewMonth) cls.push('other');
    if (key === today) cls.push('today');
    if (key === selected && !query) cls.push('selected');

    let mark = null;
    if (items.length) {
      mark = open
        ? el('span', { class: 'mark' + (late ? ' late' : ''), title: `${open} pendente(s)` }, String(open))
        : el('span', { class: 'mark done', title: 'Tudo feito' }, '✓');
    }

    grid.append(el('button', {
      class: cls.join(' '),
      'aria-label': fmtDay.format(d),
      onclick: () => { clearSearch(); goTo(key); },
    }, el('span', { class: 'num' }, String(d.getDate())), mark));
  }

  const nOpen = tasks.filter(t => !t.date && !isDone(t, NODATE)).length;
  const nd = $('nodate-btn');
  nd.textContent = nOpen ? `Sem data (${nOpen})` : 'Sem data';
  nd.classList.toggle('on', selected === NODATE && !query);
}

// Subtarefas passadas para hoje: guarda quais apareceram, para que continuem
// na tela (riscadas) depois de marcadas, em vez de sumirem na hora.
let kept = { day: null, map: new Map() };

function withKept(items) {
  if (kept.day !== selected) kept = { day: selected, map: new Map() };
  for (const it of items) {
    if (!it.subsOnly) continue;
    const k = it.task.id + '|' + it.date;
    const set = kept.map.get(k) || new Set();
    pendingSubs(it.task, it.date).forEach(s => set.add(s.id));
    kept.map.set(k, set);
  }
  for (const [k] of kept.map) {
    const [id, date] = k.split('|');
    if (items.some(it => it.task.id === id && it.date === date)) continue;
    const t = tasks.find(x => x.id === id);
    if (t && isDone(t, date)) items.push({ task: t, date, carried: true, subsOnly: true });
    else kept.map.delete(k);
  }
  for (const it of items) {
    if (it.subsOnly) it.showSubs = kept.map.get(it.task.id + '|' + it.date);
  }
  return items;
}

// Itens do dia na ordem da tela: pendentes primeiro, importantes no topo,
// depois a ordem escolhida (arrastando).
function dayItems(key) {
  return withKept(itemsFor(tasks, key)).sort((a, b) =>
    (itemDone(a) - itemDone(b)) ||
    ((b.task.priority ? 1 : 0) - (a.task.priority ? 1 : 0)) ||
    (rank(a.task) - rank(b.task)));
}

function renderDay() {
  const searching = !!query.trim();
  $('new-task').hidden = searching;
  $('tasks').hidden = searching;
  $('results').hidden = !searching;
  if (searching) return renderResults();

  $('day-label').textContent = selected === NODATE ? 'Sem data' : fmtDay.format(fromKey(selected));
  const items = dayItems(selected);
  const done = items.filter(itemDone).length;
  $('day-count').textContent = items.length ? `${done} de ${items.length} feitas` : '';
  $('empty').textContent = selected === NODATE ? 'Nenhuma tarefa sem data.' : 'Nada marcado para este dia.';
  $('empty').hidden = items.length > 0;
  $('tasks').replaceChildren(...items.map(taskEl));
}

function renderResults() {
  const q = norm(query.trim());
  const found = [];
  for (const t of tasks) {
    const sub = t.subtasks.find(s => norm(s.text).includes(q));
    const inTitle = norm(t.title).includes(q);
    const inNotes = norm(t.notes).includes(q);
    if (inTitle || sub || inNotes) found.push({ t, sub: !inTitle && sub, notes: !inTitle && !sub && inNotes });
  }
  found.sort((a, b) => (nextOccurrence(a.t) || '').localeCompare(nextOccurrence(b.t) || ''));

  $('day-label').textContent = 'Busca';
  $('day-count').textContent = found.length === 1 ? '1 tarefa' : `${found.length} tarefas`;
  $('empty').textContent = 'Nada encontrado.';
  $('empty').hidden = found.length > 0;

  $('results').replaceChildren(...found.map(({ t, sub, notes }) => {
    const key = nextOccurrence(t);
    return el('li', {},
      el('button', { type: 'button', class: 'result', onclick: () => { clearSearch(); goTo(key); } },
        el('span', { class: 'result-title' }, t.priority ? el('span', { class: 'prio-mark' }, '!') : null, t.title),
        el('span', { class: 'result-meta' },
          [shortDate(key), t.repeat.type !== 'none' && '↻ ' + repeatText(t), t.time]
            .filter(Boolean).join(' · ')),
        sub ? el('span', { class: 'result-extra' }, 'subtarefa: ' + sub.text) : null,
        notes ? el('span', { class: 'result-extra' }, 'nas notas') : null,
      ));
  }));
}

// Notas com links clicáveis.
function notesEl(text) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return el('div', { class: 'notes' }, parts.map((p, i) => (i % 2
    ? el('a', { href: p, target: '_blank', rel: 'noopener noreferrer' }, p)
    : p)));
}

function taskEl(item) {
  const { task: t, date } = item;
  const done = isDone(t, date);
  const subDone = t.subDone[date] || {};
  // só as subtarefas pendentes vieram para hoje (a tarefa já tinha sido concluída)
  const subList = item.subsOnly ? t.subtasks.filter(s => item.showSubs && item.showSubs.has(s.id)) : t.subtasks;
  const total = subList.length;
  const nDone = subList.filter(s => subDone[s.id]).length;
  const late = isOverdue(item);
  const id = `${t.id}|${date}`;
  const menuOpen = openMenu === id;
  const collapsed = !!t.collapsed;

  const meta = [
    t.time && el('span', {}, t.time),
    t.repeat.type !== 'none' && el('span', {}, '↻ ' + repeatText(t)),
    item.carried && !item.subsOnly && el('span', {}, 'de ' + shortDate(date)),
    late && el('span', { class: 'late' }, 'atrasada'),
    t.carry && !item.carried && el('span', { title: 'Se atrasar, passa para o dia seguinte' }, '→ passa p/ dia seguinte'),
  ].filter(Boolean);

  const head = el('div', { class: 'row' },
    el('span', { class: 'grip', title: 'Arraste para reordenar', 'aria-hidden': 'true' }),
    el('input', {
      type: 'checkbox', checked: done, 'aria-label': 'Concluir tarefa',
      onchange: e => setDone(t, date, e.target.checked),
    }),
    t.priority ? el('span', { class: 'prio-mark', title: 'Importante' }, '!') : null,
    el('input', {
      class: 'text', type: 'text', value: t.title, 'aria-label': 'Título da tarefa', 'data-k': 'title' + id,
      onchange: e => {
        const v = e.target.value.trim();
        if (v) { t.title = v; save(t); } else e.target.value = t.title;
      },
      onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
    }),
    total ? el('span', { class: 'progress' }, `${nDone}/${total}`) : null,
    // setinha: esconde/mostra subtarefas e nota
    (t.subtasks.length || t.notes) ? el('button', {
      type: 'button', class: 'small-btn fold' + (collapsed ? ' closed' : ''),
      'aria-label': collapsed ? 'Mostrar subtarefas e nota' : 'Esconder subtarefas e nota',
      title: collapsed ? 'Mostrar' : 'Esconder',
      'aria-expanded': String(!collapsed),
      onclick: () => { t.collapsed = !collapsed; save(t); },
    }) : null,
    el('button', {
      class: 'small-btn' + (menuOpen ? ' on' : ''), 'aria-label': 'Opções', title: 'Opções',
      'aria-expanded': String(menuOpen),
      onclick: () => { openMenu = menuOpen ? null : id; render(); },
    }, '···'),
  );

  const subs = el('ul', { class: 'subs' },
    subList.map(s => el('li', { class: 'sub' + (subDone[s.id] ? ' done' : ''), 'data-id': s.id },
      el('div', { class: 'row' },
        !item.subsOnly && subList.length > 1 ? el('span', { class: 'grip', title: 'Arraste para reordenar', 'aria-hidden': 'true' }) : null,
        el('input', {
          type: 'checkbox', checked: !!subDone[s.id], 'aria-label': 'Concluir subtarefa',
          onchange: () => toggleSub(t, date, s),
        }),
        el('input', {
          class: 'text', type: 'text', value: s.text, 'aria-label': 'Subtarefa', 'data-k': 'sub' + id + s.id,
          onchange: e => {
            const v = e.target.value.trim();
            if (v) { s.text = v; save(t); } else removeSub(t, s);
          },
          onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
        }),
        el('button', { class: 'del', 'aria-label': 'Remover subtarefa', title: 'Remover', onclick: () => removeSub(t, s) }, '×'),
      ),
    )),
    !item.subsOnly && el('li', { class: 'add-sub' },
      // formulário: o "Enter" do teclado do celular envia de forma confiável
      el('form', {
        class: 'row', autocomplete: 'off',
        onsubmit: e => {
          e.preventDefault();
          const input = e.currentTarget.querySelector('input');
          const v = input.value.trim();
          if (!v) { input.focus(); return; }
          input.value = '';
          addSub(t, date, v);
        },
      },
        el('button', { type: 'submit', class: 'plus', 'aria-label': 'Adicionar subtarefa', title: 'Adicionar subtarefa' }, '+'),
        el('input', {
          class: 'text', type: 'text', placeholder: 'subtarefa', 'data-add': id, 'data-k': 'add' + id,
          enterkeyhint: 'enter', 'aria-label': 'Nova subtarefa',
        }),
      ),
    ),
  );
  if (!item.subsOnly) sortable(subs, '.sub', ids => reorderSubs(t, ids));

  let menu = null;
  if (menuOpen) {
    const repeating = t.repeat.type !== 'none';
    const o = {
      time: t.time || '', before: t.before ?? 15, carry: !!t.carry, priority: !!t.priority,
      repeat: { days: [], until: '', ...clone(t.repeat) },
    };
    const dup = el('input', { type: 'date', value: date === NODATE ? '' : date, 'aria-label': 'Dia da cópia' });
    const notesBox = el('textarea', {
      rows: 3, value: t.notes || '', 'data-k': 'notes' + id,
      onchange: e => { t.notes = e.target.value.trim(); save(t); },
    });
    menu = el('div', { class: 'menu' },
      optionsEditor(o, () => {
        applyOpts(t, o);
        if (t.time) notify.requestPermission();
        save(t);
      }, { compact: true, dated: !!t.date }),
      el('label', { class: 'opt notes-edit' }, 'Notas', notesBox),
      el('div', { class: 'menu-row' },
        el('button', {
          type: 'button', class: 'dark-btn',
          // não tira o foco da caixa de notas antes do clique (evita redesenhar a tela no meio)
          onpointerdown: e => e.preventDefault(),
          onclick: () => { t.notes = notesBox.value.trim(); openMenu = null; save(t); render(); },
        }, 'Salvar e fechar'),
      ),
      el('div', { class: 'menu-row' },
        el('label', { class: 'opt' }, repeating ? 'Começa em' : 'Dia',
          el('input', {
            type: 'date', value: t.date || '',
            onchange: e => {
              if (!e.target.value) return;
              if (repeating) { t.date = e.target.value; save(t); } else moveTask(t, e.target.value);
            },
          })),
        !repeating && t.date && el('button', { type: 'button', class: 'plain', onclick: () => moveTask(t, null) }, 'Tirar a data'),
      ),
      el('div', { class: 'menu-row' },
        el('label', { class: 'opt' }, 'Duplicar para', dup),
        el('button', { type: 'button', class: 'plain', onclick: () => duplicateTask(t, dup.value) }, 'Duplicar'),
      ),
      el('div', { class: 'menu-row' },
        el('span', { class: 'spacer' }),
        repeating && el('button', { type: 'button', class: 'danger', onclick: () => skipDay(t, date) }, 'Excluir só este dia'),
        el('button', { type: 'button', class: 'danger', onclick: () => removeTask(t) },
          repeating ? 'Excluir todas' : 'Excluir tarefa'),
      ),
    );
  }

  return el('li', {
    class: 'task' + (done ? ' done' : '') + (item.subsOnly ? ' subs-only' : '') + (late ? ' is-late' : '') + (t.priority ? ' prio' : ''),
    'data-id': t.id,
  },
    head,
    meta.length ? el('div', { class: 'meta' }, meta) : null,
    t.notes && !menuOpen && !collapsed ? notesEl(t.notes) : null,
    collapsed ? null : subs, menu);
}

function renderNewOpts() {
  $('new-opts').replaceChildren(optionsEditor(newOpts, () => {}, { dated: selected !== NODATE }));
}

// ---------- navegação ----------
let toastTimer;
function showToast(msg, date) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  t.onclick = () => { goTo(date); t.hidden = true; };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 10000);
}

function goTo(date) {
  const wasNoDate = selected === NODATE;
  selected = date;
  if (date !== NODATE) {
    const d = fromKey(date);
    viewYear = d.getFullYear(); viewMonth = d.getMonth();
  }
  openMenu = null;
  if (wasNoDate !== (date === NODATE)) renderNewOpts();
  render();
}

function clearSearch() {
  query = '';
  $('search').value = '';
}

function updateNotifBtn() {
  const st = notify.permissionState();
  $('notif-btn').hidden = !(st === 'default' && tasks.some(t => t.time));
}

// ---------- conta (resumo da manhã e senha) ----------
function setupAccount() {
  const panel = $('account');
  const fill = () => {
    const m = notify.getMorning();
    $('morning-on').checked = m.enabled;
    $('morning-time').value = m.time;
    $('pass-msg').hidden = true;
  };
  $('user-name').onclick = () => { panel.hidden = !panel.hidden; if (!panel.hidden) fill(); };
  $('account-close').onclick = () => { panel.hidden = true; };
  const saveMorning = () => {
    notify.setMorning({ enabled: $('morning-on').checked, time: $('morning-time').value || '08:00' });
    if ($('morning-on').checked) notify.requestPermission();
  };
  $('morning-on').onchange = saveMorning;
  $('morning-time').onchange = saveMorning;
  panel.onsubmit = async e => {
    e.preventDefault();
    const msg = $('pass-msg');
    $('pass-save').disabled = true;
    try {
      await store.changePassword($('pass-old').value, $('pass-new').value);
      msg.textContent = 'Senha trocada.';
      msg.classList.remove('error');
      $('pass-old').value = ''; $('pass-new').value = '';
    } catch (ex) {
      msg.textContent = ex.message;
      msg.classList.add('error');
    } finally {
      msg.hidden = false;
      $('pass-save').disabled = false;
    }
  };
}

// ---------- login ----------
let registering = false;
function setupLogin() {
  $('login-note').hidden = store.mode !== 'local';
  $('login-toggle').onclick = () => {
    registering = !registering;
    $('login-submit').textContent = registering ? 'Criar conta' : 'Entrar';
    $('login-toggle').textContent = registering ? 'Já tenho conta' : 'Criar conta';
    $('login-pass').autocomplete = registering ? 'new-password' : 'current-password';
    $('login-error').hidden = true;
  };
  $('login-form').onsubmit = async e => {
    e.preventDefault();
    const user = cleanUser($('login-user').value);
    const pass = $('login-pass').value;
    const err = $('login-error');
    err.hidden = true;
    if (!validUser(user)) {
      err.textContent = 'Use só letras, números, ponto, hífen ou _ no usuário (sem espaços).';
      err.hidden = false;
      return;
    }
    $('login-submit').disabled = true;
    try {
      await (registering ? store.register(user, pass) : store.login(user, pass));
      $('login-pass').value = '';
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    } finally {
      $('login-submit').disabled = false;
    }
  };
}

// ---------- atalhos de teclado ----------
function setupShortcuts() {
  document.addEventListener('keydown', e => {
    if ($('app').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    const typing = e.target.closest('input, textarea, select');
    if (e.key === 'Escape') {
      if (query) { clearSearch(); render(); e.target.blur?.(); }
      else if (openMenu) { openMenu = null; render(); }
      else if (!$('account').hidden) $('account').hidden = true;
      else if (typing) e.target.blur();
      return;
    }
    if (typing) return;
    const k = e.key.toLowerCase();
    if (k === 'n') { e.preventDefault(); if (query) { clearSearch(); render(); } $('new-task-input').focus(); }
    else if (k === 't') { clearSearch(); goTo(todayKey()); }
    else if (k === 's') { clearSearch(); goTo(NODATE); }
    else if (e.key === '/') { e.preventDefault(); $('search').focus(); }
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && selected !== NODATE && !query) {
      goTo(addDays(selected, e.key === 'ArrowLeft' ? -1 : 1));
    }
  });
}

// ---------- início ----------
async function start() {
  store = await createStore();
  setupLogin();
  setupAccount();
  setupShortcuts();

  notify.init({ onTap: goTo, onToast: showToast });

  store.onAuth(user => {
    $('login').hidden = !!user;
    $('app').hidden = !user;
    if (!user) {
      tasks = [];
      openMenu = null;
      $('toast').hidden = true;
      $('account').hidden = true;
      notify.schedule([]); // cancela lembretes deste aparelho
      return;
    }
    $('user-name').textContent = user.name;
    store.subscribe(list => {
      tasks = list;
      render();
      notify.schedule(tasks);
      updateNotifBtn();
    });
  });

  $('logout').onclick = async () => {
    if (!confirm('Sair desta conta neste aparelho?')) return;
    await store.logout();
  };
  // botão "Instalar" (Edge/Chrome no computador)
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('install-btn').hidden = false; });
  window.addEventListener('appinstalled', () => { $('install-btn').hidden = true; });
  $('install-btn').onclick = async () => {
    if (!installEvt) return;
    installEvt.prompt();
    await installEvt.userChoice;
    installEvt = null;
    $('install-btn').hidden = true;
  };

  $('notif-btn').onclick = async () => { await notify.requestPermission(); updateNotifBtn(); };

  $('prev').onclick = () => { viewMonth--; if (viewMonth < 0) { viewMonth = 11; viewYear--; } renderCalendar(); };
  $('next').onclick = () => { viewMonth++; if (viewMonth > 11) { viewMonth = 0; viewYear++; } renderCalendar(); };
  $('today-btn').onclick = () => { clearSearch(); goTo(todayKey()); };
  $('nodate-btn').onclick = () => { clearSearch(); goTo(NODATE); };
  $('search').oninput = e => { query = e.target.value; openMenu = null; render(); };

  sortable($('tasks'), '.task', reorderTasks);

  renderNewOpts();
  $('new-task').onsubmit = e => {
    e.preventDefault();
    const input = $('new-task-input');
    const v = input.value.trim();
    if (!v) return;
    input.value = '';
    addTask(v);
    input.focus();
  };

  // atualiza "atrasada" e a virada do dia
  let lastDay = todayKey();
  setInterval(() => {
    if (todayKey() !== lastDay && selected === lastDay) selected = todayKey();
    lastDay = todayKey();
    if (!$('app').hidden && !document.activeElement.matches('input, select, textarea')) render();
  }, 60000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !$('app').hidden) { render(); notify.schedule(tasks); }
  });

  const web = !window.Capacitor?.isNativePlatform?.();
  if (web && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

start();
