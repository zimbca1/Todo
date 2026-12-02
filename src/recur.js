// Datas como 'YYYY-MM-DD' (horário local) e lógica de repetição / atraso.

export function toKey(d) {
  return d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
}

export function fromKey(k) {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(k, n) {
  const d = fromKey(k);
  d.setDate(d.getDate() + n);
  return toKey(d);
}

export const todayKey = () => toKey(new Date());

export const REPEAT_LABEL = {
  daily: 'todo dia', weekdays: 'dias úteis', weekly: 'semanal', biweekly: 'a cada 2 semanas', monthly: 'mensal',
};

// "Dia" das tarefas sem data (lista "Sem data").
export const NODATE = 'sem-data';

// número da semana (domingo a sábado) contado de uma data fixa
function weekIndex(k) {
  const d = fromKey(k);
  const utc = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5;
  return Math.floor((utc - d.getDay() + 4) / 7); // 4: 01/01/1970 foi quinta
}

// A tarefa acontece no dia `key`?
export function occursOn(t, key) {
  if (!t.date) return key === NODATE;
  if (key === NODATE) return false;
  if (key < t.date) return false;
  if (t.skip && t.skip[key]) return false;
  const r = t.repeat || { type: 'none' };
  if (r.type === 'none' || !r.type) return key === t.date;
  if (r.until && key > r.until) return false;
  if (r.type === 'daily') return true;
  const d = fromKey(key);
  if (r.type === 'weekdays') return d.getDay() >= 1 && d.getDay() <= 5;
  if (r.type === 'weekly' || r.type === 'biweekly') {
    const days = r.days && r.days.length ? r.days : [fromKey(t.date).getDay()];
    if (!days.includes(d.getDay())) return false;
    return r.type === 'weekly' || (weekIndex(key) - weekIndex(t.date)) % 2 === 0;
  }
  if (r.type === 'monthly') {
    const startDay = fromKey(t.date).getDate();
    const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    return d.getDate() === Math.min(startDay, lastDay);
  }
  return false;
}

// Última ocorrência antes do dia `key` (procura até 1 ano para trás).
export function prevOccurrence(t, key) {
  if (!t.date) return null;
  if (!t.repeat || t.repeat.type === 'none') return t.date < key ? t.date : null;
  let k = addDays(key, -1);
  for (let i = 0; i < 366 && k >= t.date; i++, k = addDays(k, -1)) {
    if (occursOn(t, k)) return k;
  }
  return null;
}

export const isDone = (t, date) => !!(t.done && t.done[date]);

// Subtarefas ainda abertas numa ocorrência.
export function pendingSubs(t, date) {
  const m = (t.subDone && t.subDone[date]) || {};
  return t.subtasks.filter(s => !m[s.id]);
}

// Um item está feito quando a tarefa está concluída; se só as subtarefas
// foram passadas para hoje (subsOnly), quando elas estiverem todas feitas.
export function itemDone(item) {
  if (item.subsOnly) return pendingSubs(item.task, item.date).length === 0;
  return isDone(item.task, item.date);
}

// Ocorrência atrasada que deve "passar para o dia seguinte" e aparecer hoje.
// Retorna { date, subsOnly } ou null.
//  - tarefa não concluída: vai inteira, com todas as subtarefas
//  - tarefa concluída com subtarefas abertas: vão só as subtarefas abertas
function carried(t, today) {
  if (!t.carry) return null;
  if (occursOn(t, today)) return null; // hoje já tem a própria ocorrência
  const prev = prevOccurrence(t, today);
  if (!prev || (t.skip && t.skip[prev])) return null;
  if (!isDone(t, prev)) return { date: prev, subsOnly: false };
  if (pendingSubs(t, prev).length) return { date: prev, subsOnly: true };
  return null;
}

// Lista de itens { task, date, carried, subsOnly } que aparecem no dia `key`.
export function itemsFor(tasks, key, today = todayKey()) {
  const out = [];
  for (const t of tasks) {
    if (occursOn(t, key)) {
      // atrasada com "passar para o próximo dia": a tarefa sai do dia original e vai para hoje
      if (key < today) {
        const c = carried(t, today);
        if (c && c.date === key && !c.subsOnly) continue;
      }
      out.push({ task: t, date: key, carried: false, subsOnly: false });
    } else if (key === today) {
      const c = carried(t, today);
      if (c) out.push({ task: t, date: c.date, carried: true, subsOnly: c.subsOnly });
    }
  }
  return out;
}

// Atrasada: dia já passou, ou é hoje e o horário já passou.
// O que foi passado para hoje não conta como atrasado.
export function isOverdue(item, now = new Date()) {
  if (item.carried) return false;
  if (isDone(item.task, item.date)) return false;
  const today = toKey(now);
  if (item.date < today) return true;
  if (item.date === today && item.task.time) {
    const hm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    return item.task.time < hm;
  }
  return false;
}

// Próxima ocorrência a partir de `from` (para a busca levar ao dia certo).
export function nextOccurrence(t, from = todayKey()) {
  if (!t.date) return NODATE;
  if (!t.repeat || t.repeat.type === 'none') return t.date;
  let k = from < t.date ? t.date : from;
  for (let i = 0; i < 400; i++, k = addDays(k, 1)) if (occursOn(t, k)) return k;
  return prevOccurrence(t, from) || t.date;
}

// Ocorrências com horário nos próximos `days` dias (para agendar notificações).
export function upcoming(tasks, days = 14, now = new Date()) {
  const out = [];
  const start = toKey(now);
  for (let i = 0; i < days; i++) {
    const key = addDays(start, i);
    for (const t of tasks) {
      if (!t.time || !occursOn(t, key) || isDone(t, key)) continue;
      const [h, m] = t.time.split(':').map(Number);
      const at = fromKey(key);
      at.setHours(h, m, 0, 0);
      if (at > now) out.push({ task: t, date: key, at });
    }
  }
  return out;
}
