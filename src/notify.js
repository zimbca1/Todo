// Notificações de horário.
// - No app Android (Capacitor): agenda no sistema, toca mesmo com o app fechado.
// - No navegador: avisa enquanto a página estiver aberta.

import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { upcoming } from './recur.js';

const native = Capacitor.isNativePlatform();
const MAX = 60; // quantas notificações deixar agendadas por vez

function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h) || 1;
}

function body(task) {
  if (!task.subtasks.length) return 'Está na hora.';
  return task.subtasks.map(s => '• ' + s.text).join('\n');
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
    const list = upcoming(latest).slice(0, MAX);
    if (perm.display === 'prompt' && list.length) await LocalNotifications.requestPermissions();

    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length) {
      await LocalNotifications.cancel({ notifications: pending.notifications.map(n => ({ id: n.id })) });
    }
    if (!list.length) return;
    await LocalNotifications.schedule({
      notifications: list.map(o => ({
        id: hash(o.task.id + o.date),
        title: o.task.title,
        body: body(o.task),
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

  for (const o of upcoming(latest, 2, from)) {
    if (o.at > now || now - o.at > 2 * 60 * 1000) continue;
    const key = o.task.id + o.date;
    if (sent[key]) continue;
    sent[key] = Date.now();
    toast(`${o.task.time} · ${o.task.title}`, o.date);
    if (permissionState() === 'granted') {
      const opts = { body: body(o.task), icon: 'icon.svg', tag: key };
      navigator.serviceWorker?.getRegistration()
        .then(r => (r ? r.showNotification(o.task.title, opts) : new Notification(o.task.title, opts)))
        .catch(() => { try { new Notification(o.task.title, opts); } catch {} });
    }
  }
  // limpa registros com mais de 3 dias
  for (const k in sent) if (Date.now() - sent[k] > 3 * 864e5) delete sent[k];
  try { localStorage.setItem('tarefas.notified', JSON.stringify(sent)); } catch {}
}
