// Notificações de horário.
// - No app Android (Capacitor): agenda no sistema, toca mesmo com o app fechado.
// - No navegador: avisa enquanto a página estiver aberta.

import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { upcoming } from './recur.js';

const native = Capacitor.isNativePlatform();
const MAX = 120;          // quantas notificações deixar agendadas por vez
const BEFORE_MIN = 15;    // aviso antecipado (minutos antes do horário)

function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h) || 1;
}

function body(task) {
  if (!task.subtasks.length) return 'Está na hora.';
  return task.subtasks.map(s => '• ' + s.text).join('\n');
}

// Para cada ocorrência com horário: um aviso 15 min antes e outro na hora.
function alerts(tasks, days, now) {
  const out = [];
  for (const o of upcoming(tasks, days, new Date(now.getTime() - BEFORE_MIN * 60000 - 3 * 60000))) {
    const early = new Date(o.at.getTime() - BEFORE_MIN * 60000);
    out.push({
      ...o, at: early, kind: 'antes',
      title: `Em ${BEFORE_MIN} min: ${o.task.title}`,
      text: `Às ${o.task.time}`,
    });
    out.push({ ...o, kind: 'hora', title: o.task.title, text: body(o.task) });
  }
  return out.sort((a, b) => a.at - b.at);
}

export function permissionState() {
  if (native) return 'native';
  if (!('Notification' in window)) return 'unsupported';
  return Notification.permission; // default | granted | denied
}

export async function requestPermission() {
  if (native) {
    const p = await LocalNotifications.checkPermissions();
    if (p.display !== 'granted') await LocalNotifications.requestPermissions();
    return;
  }
  if ('Notification' in window && Notification.permission === 'default') {
    await Notification.requestPermission();
  }
}

let timer = null;
let latest = [];
let toast = () => {};

export function init({ onTap, onToast }) {
  toast = onToast;
  if (native) {
    LocalNotifications.createChannel({
      id: 'tarefas', name: 'Tarefas', description: 'Lembretes de horário', importance: 5, vibration: true,
    }).catch(() => {});
    LocalNotifications.addListener('localNotificationActionPerformed', a => {
      const d = a.notification && a.notification.extra && a.notification.extra.date;
      if (d) onTap(d);
    });
  } else {
    setInterval(checkWeb, 15000);
  }
}

// Chamar sempre que as tarefas mudarem.
export function schedule(tasks) {
  latest = tasks;
  clearTimeout(timer);
  timer = setTimeout(() => (native ? scheduleNative() : checkWeb()), 800);
}

async function scheduleNative() {
  try {
    const perm = await LocalNotifications.checkPermissions();
    const now = new Date();
    const list = alerts(latest, 14, now).filter(a => a.at > now).slice(0, MAX);
    if (perm.display === 'prompt' && list.length) await LocalNotifications.requestPermissions();

    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length) {
      await LocalNotifications.cancel({ notifications: pending.notifications.map(n => ({ id: n.id })) });
    }
    if (!list.length) return;
    await LocalNotifications.schedule({
      notifications: list.map(o => ({
        id: hash(o.task.id + o.date + o.kind),
        title: o.title,
        body: o.text,
        schedule: { at: o.at, allowWhileIdle: true },
        channelId: 'tarefas',
        extra: { date: o.date },
      })),
    });
  } catch (e) {
    console.error('notificações', e);
  }
}

// Navegador: dispara o que venceu no último minuto e ainda não foi avisado.
function checkWeb() {
  const now = new Date();
  const from = new Date(now.getTime() - 60 * 60 * 1000);
  let sent;
  try { sent = JSON.parse(localStorage.getItem('tarefas.notified')) || {}; } catch { sent = {}; }

  for (const o of alerts(latest, 2, from)) {
    if (o.at > now || now - o.at > 2 * 60 * 1000) continue;
    const key = o.task.id + o.date + o.kind;
    if (sent[key]) continue;
    sent[key] = Date.now();
    toast(o.kind === 'antes' ? `${o.title} (às ${o.task.time})` : `${o.task.time} · ${o.title}`, o.date);
    if (permissionState() === 'granted') {
      const opts = { body: o.text, icon: 'icon.svg', tag: key };
      navigator.serviceWorker?.getRegistration()
        .then(r => (r ? r.showNotification(o.title, opts) : new Notification(o.title, opts)))
        .catch(() => { try { new Notification(o.title, opts); } catch {} });
    }
  }
  // limpa registros com mais de 3 dias
  for (const k in sent) if (Date.now() - sent[k] > 3 * 864e5) delete sent[k];
  try { localStorage.setItem('tarefas.notified', JSON.stringify(sent)); } catch {}
}
