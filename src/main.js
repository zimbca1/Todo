import { createStore, cleanUser, validUser } from './store.js';
import {
  toKey, fromKey, todayKey, itemsFor, isDone, itemDone, pendingSubs, isOverdue, REPEAT_LABEL,
} from './recur.js';
import * as notify from './notify.js';

const $ = id => document.getElementById(id);

// ---------- estado ----------
let store;
let tasks = [];
const now = new Date();
let viewYear = now.getFullYear();
let viewMonth = now.getMonth();
let selected = toKey(now);
let openMenu = null;  // "taskId|data" do item com o menu aberto
let refocus = null;   // seletor para focar após renderizar

const newOpts = { time: '', repeat: { type: 'none', days: [] }, carry: false };

// ---------- util ----------
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clone = o => JSON.parse(JSON.stringify(o));
const save = t => { t.updated = Date.now(); store.put(clone(t)); };

function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else if (k in n && typeof v !== 'string') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c);
  return n;
}

const fmtMonth = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' });
const fmtDay = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtShort = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' });
const WD = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const WD_NAME = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

function repeatText(t) {
  const r = t.repeat || {};
  if (r.type === 'weekly' && r.days && r.days.length && r.days.length < 7) {
    return r.days.slice().sort().map(d => WD_NAME[d]).join(', ');
  }
  return REPEAT_LABEL[r.type] || '';
}

// ---------- ações ----------
function addTask(title) {
  const t = {
    id: uid(), title, date: selected,
    time: newOpts.time,
    repeat: clone(newOpts.repeat),
    carry: newOpts.carry,
    subtasks: [], done: {}, subDone: {}, skip: {},
    created: Date.now(), updated: Date.now(),
  };
  if (t.repeat.type === 'weekly' && !t.repeat.days.length) t.repeat.days = [fromKey(selected).getDay()];
  if (t.time) notify.requestPermission();
  store.put(t);
  // volta as opções ao padrão para a próxima tarefa
  Object.assign(newOpts, { time: '', repeat: { type: 'none', days: [] }, carry: false });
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

// ---------- editor de opções (usado no "nova tarefa" e no menu) ----------
function optionsEditor(o, onChange, compact) {
  const days = el('div', { class: 'wd-pick', hidden: o.repeat.type !== 'weekly' },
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

  return el('div', { class: 'opts' + (compact ? ' compact' : '') },
    el('label', { class: 'opt' }, 'Horário',
      el('input', {
        type: 'time', value: o.time,
        onchange: e => { o.time = e.target.value; onChange(); },
      })),
    el('label', { class: 'opt' }, 'Repetir',
      el('select', {
        onchange: e => {
          o.repeat.type = e.target.value;
          days.hidden = o.repeat.type !== 'weekly';
          onChange();
        },
      },
        [['none', 'Não repete'], ['daily', 'Todo dia'], ['weekly', 'Toda semana'], ['monthly', 'Todo mês']]
          .map(([v, l]) => el('option', { value: v, selected: o.repeat.type === v }, l)))),
    days,
    el('label', { class: 'opt check' },
      el('input', { type: 'checkbox', checked: o.carry, onchange: e => { o.carry = e.target.checked; onChange(); } }),
      'Se atrasar, passar para o dia seguinte'),
  );
}

// ---------- render ----------
function render() {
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
    if (key === selected) cls.push('selected');

    let mark = null;
    if (items.length) {
      mark = open
        ? el('span', { class: 'mark' + (late ? ' late' : ''), title: `${open} pendente(s)` }, String(open))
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
  for (const [k, set] of kept.map) {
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

function renderDay() {
  $('day-label').textContent = fmtDay.format(fromKey(selected));

  const items = withKept(itemsFor(tasks, selected)).sort((a, b) =>
    (itemDone(a) - itemDone(b)) ||
    ((a.task.time || '99') < (b.task.time || '99') ? -1 : (a.task.time || '99') > (b.task.time || '99') ? 1 : 0) ||
    (a.task.created - b.task.created));

  const done = items.filter(itemDone).length;
  $('day-count').textContent = items.length ? `${done} de ${items.length} feitas` : '';
  $('empty').hidden = items.length > 0;
  $('tasks').replaceChildren(...items.map(taskEl));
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

  const meta = [
    t.time && el('span', {}, t.time),
    t.repeat.type !== 'none' && el('span', {}, '↻ ' + repeatText(t)),
    item.carried && el('span', {}, (item.subsOnly ? 'subtarefas pendentes de ' : 'de ') +
      fmtShort.format(fromKey(date)).replace('.', '')),
    late && el('span', { class: 'late' }, 'atrasada'),
    t.carry && !item.carried && el('span', { title: 'Se atrasar, passa para o dia seguinte' }, '→ passa p/ dia seguinte'),
  ].filter(Boolean);

  const head = el('div', { class: 'row' },
    el('input', {
      type: 'checkbox', checked: done, 'aria-label': 'Concluir tarefa',
      onchange: e => setDone(t, date, e.target.checked),
    }),
    el('input', {
      class: 'text', type: 'text', value: t.title, 'aria-label': 'Título da tarefa', 'data-k': 'title' + id,
      onchange: e => {
        const v = e.target.value.trim();
        if (v) { t.title = v; save(t); } else e.target.value = t.title;
      },
      onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
    }),
    total ? el('span', { class: 'progress' }, `${nDone}/${total}`) : null,
    el('button', {
      class: 'small-btn' + (menuOpen ? ' on' : ''), 'aria-label': 'Opções', title: 'Opções',
      'aria-expanded': String(menuOpen),
      onclick: () => { openMenu = menuOpen ? null : id; render(); },
    }, '···'),
  );

  const subs = el('ul', { class: 'subs' },
    subList.map(s => el('li', { class: 'sub' + (subDone[s.id] ? ' done' : '') },
      el('div', { class: 'row' },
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
      el('div', { class: 'row' },
        el('span', { class: 'plus' }, '+'),
        el('input', {
          class: 'text', type: 'text', placeholder: 'subtarefa', 'data-add': id, 'data-k': 'add' + id,
          'aria-label': 'Adicionar subtarefa',
          onkeydown: e => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const v = e.target.value.trim();
            if (!v) return;
            e.target.value = '';
            addSub(t, date, v);
          },
        }),
      ),
    ),
  );

  let menu = null;
  if (menuOpen) {
    const repeating = t.repeat.type !== 'none';
    const o = { time: t.time, repeat: clone(t.repeat), carry: t.carry };
    if (!o.repeat.days) o.repeat.days = [];
    const apply = () => {
      t.time = o.time;
      t.carry = o.carry;
      t.repeat = clone(o.repeat);
      if (t.repeat.type === 'weekly' && !t.repeat.days.length) t.repeat.days = [fromKey(t.date).getDay()];
      if (t.time) notify.requestPermission();
      save(t);
    };
    menu = el('div', { class: 'menu' },
      optionsEditor(o, apply, true),
      el('div', { class: 'menu-row' },
        el('label', { class: 'opt' }, repeating ? 'Começa em' : 'Dia',
          el('input', {
            type: 'date', value: t.date,
            onchange: e => {
              if (!e.target.value) return;
              t.date = e.target.value;
              if (!repeating) { openMenu = null; }
              save(t);
            },
          })),
        el('span', { class: 'spacer' }),
        repeating && el('button', { type: 'button', class: 'danger', onclick: () => skipDay(t, date) }, 'Excluir só este dia'),
        el('button', { type: 'button', class: 'danger', onclick: () => removeTask(t) },
          repeating ? 'Excluir todas' : 'Excluir tarefa'),
      ),
    );
  }

  return el('li', { class: 'task' + (done ? ' done' : '') + (item.subsOnly ? ' subs-only' : '') + (late ? ' is-late' : '') },
    head,
    meta.length ? el('div', { class: 'meta' }, meta) : null,
    subs, menu);
}

function renderNewOpts() {
  $('new-opts').replaceChildren(optionsEditor(newOpts, () => {}, false));
}

// ---------- toast ----------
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
  const d = fromKey(date);
  selected = date; viewYear = d.getFullYear(); viewMonth = d.getMonth();
  openMenu = null;
  render();
}

function updateNotifBtn() {
  const st = notify.permissionState();
  $('notif-btn').hidden = !(st === 'default' && tasks.some(t => t.time));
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

// ---------- início ----------
async function start() {
  store = await createStore();
  setupLogin();

  notify.init({ onTap: goTo, onToast: showToast });

  store.onAuth(user => {
    $('login').hidden = !!user;
    $('app').hidden = !user;
    if (!user) {
      tasks = [];
      openMenu = null;
      $('toast').hidden = true;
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
  $('today-btn').onclick = () => goTo(todayKey());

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
    if (!$('app').hidden && !document.activeElement.matches('input, select')) render();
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
