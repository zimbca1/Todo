# Tarefas

App leve de tarefas com calendário, subtarefas, repetição, lembretes e sincronização entre celular e computador.

- **Calendário**: cada dia mostra quantas tarefas faltam. Em laranja e negrito quando tem algo atrasado; ✓ quando está tudo feito.
- **Subtarefas** marcáveis, cada uma com o próprio check. Concluir a tarefa não altera as subtarefas.
- **Horário**: o celular avisa 15 minutos antes e na hora, mesmo com o app fechado. No navegador o aviso só aparece com a página aberta.
- **Repetir**: todo dia, toda semana (escolhendo os dias) ou todo mês. Cada dia tem os próprios checks.
- **Atrasadas**: por padrão ficam em destaque no próprio dia. Com "Se atrasar, passar para o dia seguinte" marcado: se a tarefa não foi concluída, ela vai para hoje com todas as subtarefas; se foi concluída mas ainda tem subtarefas abertas, vão só as subtarefas pendentes. O que vem para hoje não fica em vermelho, só mostra de que dia veio.
- **Login**: usuário e senha sem regras (até senha de 1 caractere). Fica salvo no aparelho: não precisa entrar de novo.
- Em `···` dá para mudar horário e repetição, mover de dia ou excluir (em tarefas repetidas: só aquele dia ou todas).

## Configuração (uma vez só)

### 1. Firebase (login e sincronização, gratuito)

1. Acesse https://console.firebase.google.com e crie um projeto (pode desativar o Google Analytics).
2. **Authentication** → Vamos começar → **E-mail/senha** → Ativar → Salvar.
3. **Firestore Database** → Criar banco de dados → escolha um local (ex.: `southamerica-east1`) → modo produção.
4. Na aba **Regras** do Firestore, cole o conteúdo do arquivo `firestore.rules` e publique.
5. **Configurações do projeto** (engrenagem) → Seus apps → ícone `</>` (Web) → registre o app → copie o objeto `firebaseConfig` para `src/firebase-config.js`.

Sem esse passo o app funciona, mas só no aparelho (sem sincronizar).

### 2. App Android (APK)

O GitHub monta o APK sozinho a cada push na branch `main` (aba **Actions** → "APK Android").
Quando terminar, abra pelo celular a página **Releases** do repositório, baixe `Tarefas.apk` e instale
(o Android vai pedir para permitir "instalar apps desta fonte"). Na primeira vez, aceite as notificações.

Atualizar: baixe o APK novo e instale por cima; os dados ficam salvos na conta.

### 3. Versão web (opcional, para o computador)

Em **Settings → Pages** do repositório, em "Source" escolha **GitHub Actions**. A cada push na `main`
o site é publicado em `https://<seu-usuario>.github.io/<repositorio>/`.

## Desenvolvimento

```bash
npm install
```

```bash
npm run build      # gera www/
```

```bash
npm run dev        # recompila ao salvar e serve em http://localhost:8000
```

```bash
npm run android    # build + copia para o projeto Android (abrir android/ no Android Studio)
```

Para testar o login sem um projeto real: `npm run emulators` e, no console do navegador,
defina `window.TAREFAS_FIREBASE = { apiKey: 'x', projectId: 'demo-tarefas', emulator: '127.0.0.1' }` antes de carregar.

Estrutura: `src/main.js` (tela), `src/recur.js` (repetição e atrasos), `src/store.js` (login e dados),
`src/notify.js` (lembretes). O app Android é o mesmo código empacotado com Capacitor.

A chave `android/app/debug.keystore` é só de depuração (senha pública `android`) e serve para que cada APK
novo instale por cima do anterior.
