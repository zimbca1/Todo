# Tarefas

App leve de tarefas com calendário e subtarefas. HTML, CSS e JS puros, sem dependências e sem build.

- Calendário mensal: cada dia mostra quantas tarefas ainda estão pendentes (✓ quando está tudo feito).
- Tarefas por dia, com subtarefas que dá para marcar.
- Marcar todas as subtarefas conclui a tarefa; marcar a tarefa conclui todas as subtarefas.
- Clique no texto para editar. Em `···` dá para mover a tarefa para outro dia ou excluir.
- Os dados ficam salvos no navegador (localStorage) e o app funciona offline.

## Rodar

Abra o `index.html` no navegador, ou sirva a pasta:

```bash
python3 -m http.server 8000
```

Servido por HTTP(S) (ex.: GitHub Pages), dá para instalar no celular pelo menu do navegador ("Adicionar à tela inicial").
