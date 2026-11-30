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

export const REPEAT_LABEL = { daily: 'todo dia', weekly: 'semanal', monthly: 'mensal' };

// A tarefa acontece no dia `key`?
export function occursOn(t, key) {
  if (key < t.date) return false;
  if (t.skip && t.skip[key]) return false;
  const r = t.repeat || { type: 'none' };
  if (r.type === 'none' || !r.type) return key === t.date;
  if (r.until && key > r.until) return false;
  if (r.type === 'daily') return true;
  const d = fromKey(key);
  if (r.type === 'weekly') {
    const days = r.days && r.days.length ? r.days : [fromKey(t.date).getDay()];
    return days.includes(d.getDay());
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
  if (!t.repeat || t.repeat.type === 'none') return t.date < key ? t.date : null;
  let k = addDays(key, -1);
  for (let i = 0; i < 366 && k >= t.date; i++, k = addDays(k, -1)) {
    if (occursOn(t, k)) return k;
  }
  return null;
}

export const isDone = (t, date) => !!(t.done && t.done[date]);

// Uma ocorrência atrasada que deve "passar para o dia seguinte" e aparecer hoje.
function carriedDate(t, today) {
  if (!t.carry) return null;
  if (occursOn(t, today)) return null; // hoje já tem a própria ocorrência
  const prev = prevOccurrence(t, today);
  if (!prev || isDone(t, prev) || (t.skip && t.skip[prev])) return null;
  return prev;
}

// Lista de itens { task, date, carried } que aparecem no dia `key`.
export function itemsFor(tasks, key, today = todayKey()) {
  const out = [];
  for (const t of tasks) {
    if (occursOn(t, key)) {
      // atrasada com "passar para o próximo dia": sai do dia original e vai para hoje
      if (key < today && !isDone(t, key) && carriedDate(t, today) === key) continue;
      out.push({ task: t, date: key, carried: false });
    } else if (key === today) {
      const c = carriedDate(t, today);
      if (c) out.push({ task: t, date: c, carried: true });
    }
  }
  return out;
}

// Atrasada: dia já passou, ou é hoje e o horário já passou.
export function isOverdue(item, now = new Date()) {
  if (isDone(item.task, item.date)) return false;
  const today = toKey(now);
  if (item.date < today) return true;
  if (item.date === today && item.task.time) {
    const hm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    return item.task.time < hm;
  }
  return false;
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
