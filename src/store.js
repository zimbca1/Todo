// Camada de dados. Usa Firebase (login + sincronização) quando configurado;
// sem configuração, funciona só neste aparelho (modo local).

import { firebaseConfig } from './firebase-config.js';

// O Firebase exige e-mail e senha de 6+ caracteres. Para aceitar qualquer
// usuário/senha, convertemos aqui: "joao" -> "joao@tarefas.example.com",
// senha "1" -> "tarefas:1".
const toEmail = u => `${u}@tarefas.example.com`;
const toPass = p => `tarefas:${p}`;

export function cleanUser(u) {
  return (u || '').trim().toLowerCase();
}
export function validUser(u) {
  return /^[a-z0-9._-]{1,40}$/.test(u);
}

export async function createStore() {
  const config = globalThis.TAREFAS_FIREBASE || firebaseConfig;
  return config && config.apiKey ? firebaseStore(config) : localStore();
}

// ---------------- Firebase ----------------
async function firebaseStore(config) {
  const [{ initializeApp }, A, F] = await Promise.all([
    import('firebase/app'),
    import('firebase/auth'),
    import('firebase/firestore'),
  ]);

  const app = initializeApp(config);
  const auth = A.initializeAuth(app, {
    persistence: [A.indexedDBLocalPersistence, A.browserLocalPersistence],
  });
  const db = F.initializeFirestore(app, {
    localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }),
  });
  if (config.emulator) {
    A.connectAuthEmulator(auth, `http://${config.emulator}:9099`, { disableWarnings: true });
    F.connectFirestoreEmulator(db, config.emulator, 8080);
  }

  let unsub = null;
  const col = () => F.collection(db, 'users', auth.currentUser.uid, 'tasks');

  const errMsg = e => {
    const c = e && e.code || '';
    if (c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found'))
      return 'Usuário ou senha incorretos.';
    if (c.includes('email-already-in-use')) return 'Esse usuário já existe.';
    if (c.includes('network')) return 'Sem conexão com a internet.';
    if (c.includes('too-many-requests')) return 'Muitas tentativas. Espere um pouco.';
    return 'Erro: ' + (c || e.message);
  };

  return {
    mode: 'firebase',
    onAuth(cb) {
      A.onAuthStateChanged(auth, u => cb(u ? { name: (u.email || '').split('@')[0] } : null));
    },
    async login(user, pass) {
      try { await A.signInWithEmailAndPassword(auth, toEmail(user), toPass(pass)); }
      catch (e) { throw new Error(errMsg(e)); }
    },
    async register(user, pass) {
      try { await A.createUserWithEmailAndPassword(auth, toEmail(user), toPass(pass)); }
      catch (e) { throw new Error(errMsg(e)); }
    },
    async logout() {
      if (unsub) { unsub(); unsub = null; }
      await A.signOut(auth);
    },
    async changePassword(oldPass, newPass) {
      const u = auth.currentUser;
      try {
        await A.reauthenticateWithCredential(u, A.EmailAuthProvider.credential(u.email, toPass(oldPass)));
      } catch (e) {
        const c = e && e.code || '';
        if (c.includes('invalid-credential') || c.includes('wrong-password')) throw new Error('Senha atual incorreta.');
        throw new Error(errMsg(e));
      }
      try { await A.updatePassword(u, toPass(newPass)); }
      catch (e) { throw new Error(errMsg(e)); }
    },
    subscribe(cb) {
      if (unsub) unsub();
      unsub = F.onSnapshot(col(), snap => cb(snap.docs.map(d => d.data())), err => console.error(err));
    },
    put(task) {
      F.setDoc(F.doc(col(), task.id), task).catch(err => console.error(err));
    },
    remove(id) {
      F.deleteDoc(F.doc(col(), id)).catch(err => console.error(err));
    },
  };
}

// ---------------- Local (sem sincronização) ----------------
function localStore() {
  const get = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const set = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

  let current = get('tarefas.session', null);
  let authCb = () => {};
  let dataCb = null;
  const key = () => `tarefas.tasks.${current}`;
  const emit = () => dataCb && dataCb(get(key(), []));

  // migra dados da primeira versão (sem login)
  const legacy = get('tarefas.v1', null);

  window.addEventListener('storage', e => { if (current && e.key === key()) emit(); });

  return {
    mode: 'local',
    onAuth(cb) { authCb = cb; cb(current ? { name: current } : null); },
    async login(user, pass) {
      const users = get('tarefas.users', {});
      if (!(user in users) || users[user] !== pass) throw new Error('Usuário ou senha incorretos.');
      current = user; set('tarefas.session', user); authCb({ name: user });
    },
    async register(user, pass) {
      const users = get('tarefas.users', {});
      if (user in users) throw new Error('Esse usuário já existe.');
      users[user] = pass; set('tarefas.users', users);
      if (legacy) {
        set(`tarefas.tasks.${user}`, legacy.map(upgradeLegacy));
        localStorage.removeItem('tarefas.v1');
      }
      current = user; set('tarefas.session', user); authCb({ name: user });
    },
    async changePassword(oldPass, newPass) {
      const users = get('tarefas.users', {});
      if (users[current] !== oldPass) throw new Error('Senha atual incorreta.');
      users[current] = newPass; set('tarefas.users', users);
    },
    async logout() {
      current = null; dataCb = null; localStorage.removeItem('tarefas.session'); authCb(null);
    },
    subscribe(cb) { dataCb = cb; emit(); },
    put(task) {
      const list = get(key(), []);
      const i = list.findIndex(t => t.id === task.id);
      if (i >= 0) list[i] = task; else list.push(task);
      set(key(), list); emit();
    },
    remove(id) { set(key(), get(key(), []).filter(t => t.id !== id)); emit(); },
  };
}

function upgradeLegacy(t) {
  const subDone = {};
  if (t.subtasks.some(s => s.done)) {
    subDone[t.date] = Object.fromEntries(t.subtasks.filter(s => s.done).map(s => [s.id, true]));
  }
  return {
    id: t.id, title: t.title, date: t.date, time: '', repeat: { type: 'none' }, carry: false,
    subtasks: t.subtasks.map(s => ({ id: s.id, text: s.text })),
    done: t.done ? { [t.date]: true } : {}, subDone, skip: {}, created: t.created,
  };
}
