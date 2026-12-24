<div align="center">
  <img src="agent-notify.png" width="128" height="128" alt="Agent Notify Icon" />
  <h1>Agent Notify</h1>
  <p><strong>Notificações push instantâneas na conclusão de tarefas por agentes de IA via ntfy.sh</strong></p>
  <p><em>Instant push notifications for AI agent task completions via ntfy.sh</em></p>
  <p>Desenvolvido por / Developed by <strong>Diego Roberto</strong></p>
  <p>
    <a href="#português-pt-br">Português</a> •
    <a href="#english-en-us">English</a> •
    <a href="./DISTRIBUTION.md">Distribuição / Distribution</a> •
    <a href="./DEVELOPMENT.md">Desenvolvimento / Development</a>
  </p>
</div>

---

## Português (PT-BR)

### Visão Geral

O **Agent Notify** é uma extensão agnóstica para IDEs baseadas no Code-OSS (**VS Code**, **Antigravity**, **Kiro**, **Cursor**, **Windsurf**).

Ele monitora a conclusão de tarefas executadas por agentes de IA no seu ambiente de desenvolvimento e envia notificações push instantâneas diretamente para o seu celular através do **[ntfy.sh](https://ntfy.sh)** (serviço gratuito, open-source e que não requer cadastro).

### Princípios de Funcionamento

- **Silêncio total durante o processamento:** O Agent Notify nunca envia mensagens enquanto o agente está executando comandos de terminal, lendo arquivos ou gerando diffs.
- **Conclusão autêntica do chat sem cortes:** Quando o agente finaliza o turno, o texto original é despachado na íntegra. Mensagens longas são particionadas inteligentemente no início de parágrafos (`\n\n`) e enviadas em partes sequenciais ordenadas (`(1/2)`, `(2/2)`), sem nenhum truncamento de texto.
- **Suporte nativo a Emojis e Acentuação:** Codificação RFC 2047 em cabeçalhos HTTP (`Title`, `Tags`, `Actions`), garantindo fidelidade total a emojis (🤖, 🚀, 💡) e acentuações sem erros de `ByteString` ou caracteres corrompidos.
- **Compatibilidade com resumos estruturados:** Caso seu projeto utilize regras com tags `<delivery_summary>`, o bloco estruturado é identificado, priorizado e formatado automaticamente com status e tags correspondentes.
- **Prevenção atômica de duplicatas (Multi-Janela):** Mecanismo de lock atômico no sistema de arquivos (`O_CREAT | O_EXCL`) que impede disparos duplicados em tempo real, mesmo com múltiplas janelas ou workspaces da IDE abertos simultaneamente.
- **Leitura de Alta Fidelidade:** Monitora prioritariamente as transcrições completas da IDE (`transcript_full.jsonl`) com decodificação contínua e alinhamento de limites UTF-8.

### Compatibilidade por IDE

| Origem do evento | Antigravity | VS Code, Cursor, Windsurf, Kiro |
| :--- | :---: | :---: |
| Conclusão do chat, sem configurar nada | Sim | Não |
| Blocos `<delivery_summary>` em arquivos do workspace | Sim | Sim |
| Webhook local (scripts, git hooks, agentes CLI) | Sim | Sim |
| Blocos `<delivery_summary>` no terminal integrado | Depende da IDE | Depende da IDE |

A captura automática do chat lê as transcrições que o Antigravity grava em `~/.gemini/`. Nas demais IDEs, use o webhook ou os blocos `<delivery_summary>`. O monitor de terminal depende de uma API proposta do VS Code (`terminalDataWriteEvent`), que as versões estáveis não liberam para extensões publicadas. Quando ela não está disponível, o canal de saída **Agent Notify** avisa.

---

### Início Rápido (3 Passos)

1. **Instale o app ntfy no celular:**
   - [Google Play Store (Android)](https://play.google.com/store/apps/details?id=io.heckel.ntfy) ou F-Droid.
   - [App Store (iOS)](https://apps.apple.com/app/ntfy/id1625396347).
   - Abra o app, toque no botão de adicionar e assine um tópico privado e exclusivo (ex: `dev-meu-agente-privado-987`).

2. **Configure o tópico na sua IDE:**
   - Abra a Paleta de Comandos (`Ctrl+Shift+P` ou `Cmd+Shift+P`).
   - Execute **`Agent Notify: Configurar Tópico ntfy`** e insira o nome do tópico configurado.
   - Execute **`Agent Notify: Enviar notificação de teste`** para validar o recebimento imediato no celular.

3. **Trabalhe normalmente com seu agente:**
   - No Antigravity, seu celular recebe a conclusão do chat assim que o agente termina. Nas outras IDEs, veja [Compatibilidade por IDE](#compatibilidade-por-ide).

---

### Modos de Entrega

#### Modo 1: Conclusão Natural do Chat (Padrão no Antigravity)
Não requer nenhuma configuração especial no agente. Ao concluir uma instrução, a mensagem final do chat é capturada e despachada para o celular com o primeiro cabeçalho ou linha como título.

#### Modo 2: Protocolo Estruturado Opcional (`<delivery_summary>`)
Para scripts CLI, git hooks ou automações que queiram emitir um formato estruturado via webhook, arquivo do workspace ou terminal, o bloco é suportado de forma opcional:

```text
<delivery_summary>
Title: [Acao Realizada] em [Modulo/Arquivo]
Status: [Sucesso | Requer Atencao | Bloqueado]
- O que foi feito: 1 a 3 bullets objetivos
- Arquivos: caminhos alterados
- Teste executado: comando e resultado (ex: npm test -> PASS)
</delivery_summary>
```

`Bloqueado` (ou `Erro`, `Falha`) envia com prioridade `urgent`, e `Requer Atencao` com `high`. Acentos e colchetes são opcionais. As linhas `Priority:` e `Tags:` também são aceitas.

---

### Comandos Disponíveis na Paleta (`Ctrl+Shift+P`)

| Comando | Descrição |
| :--- | :--- |
| **`Agent Notify: Configurar Tópico ntfy`** | Define o tópico ntfy nas configurações do usuário. Aceita o nome ou a URL completa do tópico. |
| **`Agent Notify: Enviar notificação de teste`** | Dispara um ping de teste para validar a conexão com o celular. |
| **`Agent Notify: Enviar resumo da seleção atual`** | Envia manualmente o texto selecionado no editor. |
| **`Agent Notify: Ligar/Desligar`** | Liga ou desliga a extensão sem precisar desinstalar. Também está no menu da barra de status. |
| **`Agent Notify: Documentação e Guia de Uso`** | Abre o guia de uso em uma aba do editor. |

---

### Diagnóstico e Logs

Para acompanhar os eventos em tempo real, abra o painel inferior da IDE, acesse a aba **Output** (Saída) e selecione **Agent Notify** no menu seletor de canais. Conclusões detectadas, envios de push e erros são registrados ali.

> O log inclui o nome do seu tópico e os títulos das notificações. Remova-os antes de colar o log em uma issue pública.

---

### Configurações (`settings.json`)

| Configuração | Padrão | Descrição |
| :--- | :--- | :--- |
| `agentNotify.enabled` | `true` | Liga ou desliga a extensão. Desligada, não monitora nem envia nada sozinha, e o webhook fica fechado. |
| `agentNotify.serverUrl` | `"https://ntfy.sh"` | URL base do servidor ntfy (público ou auto-hospedado). |
| `agentNotify.topic` | `""` | Nome do tópico no ntfy. |
| `agentNotify.authToken` | `""` | Token Bearer para servidores ntfy com autenticação. Só pode ser definido nas configurações do usuário. |
| `agentNotify.defaultPriority` | `"default"` | Prioridade padrão (`min`, `low`, `default`, `high`, `urgent`). |
| `agentNotify.enableTerminalWatcher` | `true` | Monitora blocos `<delivery_summary>` no terminal integrado, nas IDEs que permitem. |
| `agentNotify.enableFileWatcher` | `true` | Monitora arquivos do workspace e transcrições de agentes da IDE. |
| `agentNotify.fileWatchPatterns` | `["**/*.md", "**/*.log", ...]` | Padrões glob dos arquivos em que blocos `<delivery_summary>` são procurados. |
| `agentNotify.enableWebhookServer` | `true` | Ativa servidor HTTP webhook local para scripts e ferramentas CLI. |
| `agentNotify.webhookPort` | `45678` | Porta do servidor webhook local (`http://127.0.0.1:45678/notify`). |
| `agentNotify.dedupWindowSeconds` | `30` | Janela em segundos para suprimir disparos repetidos. |
| `agentNotify.clickActionUrl` | `""` | URL ou deep-link aberta ao tocar na notificação no celular. |
| `agentNotify.showStatusBarItem` | `true` | Exibe indicador interativo de status na barra inferior da IDE. |

---

### Disparo via Webhook Local (cURL / Scripts CLI)

Para ferramentas de linha de comando ou git hooks (ex: Claude Code, Aider, scripts Python):

```bash
curl -X POST http://127.0.0.1:45678/notify \
  -H "Content-Type: application/json" \
  -d '{"title": "Build Finalizado", "message": "Todos os testes passaram com sucesso."}'
```

Campos aceitos: `message` (ou `text`), `title`, `priority`, `tags` (lista), `clickUrl` (ou `url`) e `summary` (texto ou bloco `<delivery_summary>`). O corpo também pode ser texto puro. O webhook responde `503` se não houver tópico configurado e `502` se o ntfy recusar o envio.

Com várias janelas da IDE abertas, só a primeira ocupa a porta do webhook e atende por todas. Se ela for fechada, recarregue outra janela para reativá-lo.

---

### Segurança e Privacidade

- **O conteúdo sai da sua máquina.** As notificações levam o texto integral da resposta do agente, que pode citar código, caminhos ou dados do projeto, para o servidor configurado em `agentNotify.serverUrl`. O padrão é o servidor público `ntfy.sh`. Para projetos confidenciais, use um [servidor ntfy próprio](https://docs.ntfy.sh/install/).
- **O tópico funciona como uma senha.** No `ntfy.sh`, quem souber o nome do tópico lê e envia mensagens nele. Use um nome longo e aleatório e não o publique. Ele aparece na barra de status: desative `agentNotify.showStatusBarItem` se for compartilhar a tela.
- **O webhook só aceita ferramentas locais.** Ele escuta apenas em `127.0.0.1` e recusa requisições feitas por páginas web. Se não usar, desative `agentNotify.enableWebhookServer`.
- **Workspaces não confiáveis não redirecionam suas notificações.** Servidor, tópico, token e monitores definidos pelo workspace são ignorados até você confiar nele.
- **Sem telemetria.** A única conexão externa é com o servidor ntfy.

---

## English (EN-US)

### Overview

**Agent Notify** is an agnostic extension for Code-OSS based IDEs (**VS Code**, **Antigravity**, **Kiro**, **Cursor**, **Windsurf**).

It monitors AI agents in your development environment and immediately dispatches push notifications to your mobile phone via **[ntfy.sh](https://ntfy.sh)** (free, open source, no account required).

### Core Principles

- **Zero spam during processing:** Agent Notify stays completely silent while the agent executes tools, runs terminal commands, or reads files.
- **Uncut authentic chat conclusions:** When the agent completes its turn, the original response is dispatched in full. Long messages are intelligently partitioned at paragraph breaks (`\n\n`) and sent as ordered sequential pushes (`(1/2)`, `(2/2)`) without any text truncation.
- **Native Emoji and Unicode support:** RFC 2047 HTTP header encoding (`Title`, `Tags`, `Actions`) prevents ByteString errors and eliminates character corruption for emojis (🤖, 🚀, 💡) and accents.
- **Structured summary support:** If your project defines `<delivery_summary>` tags, the block is detected and formatted with matching status and priority.
- **Atomic cross-window deduplication:** An OS-level atomic file lock (`O_CREAT | O_EXCL`) guarantees a single push notification without duplicates, even when multiple IDE windows or workspaces are open simultaneously.
- **High-fidelity transcript reading:** Prioritizes complete transcripts (`transcript_full.jsonl`) with proper UTF-8 character boundary alignment.

### IDE Compatibility

| Event source | Antigravity | VS Code, Cursor, Windsurf, Kiro |
| :--- | :---: | :---: |
| Chat conclusions, with no setup | Yes | No |
| `<delivery_summary>` blocks in workspace files | Yes | Yes |
| Local webhook (scripts, git hooks, CLI agents) | Yes | Yes |
| `<delivery_summary>` blocks in the integrated terminal | Depends on the IDE | Depends on the IDE |

Automatic chat capture reads the transcripts Antigravity writes under `~/.gemini/`. In other IDEs, use the webhook or `<delivery_summary>` blocks. The terminal watcher relies on a proposed VS Code API (`terminalDataWriteEvent`) that stable releases do not grant to published extensions. When it is unavailable, the **Agent Notify** output channel says so.

---

### Quick Start (3 Steps)

1. **Install the ntfy app on your phone:**
   - [Google Play Store (Android)](https://play.google.com/store/apps/details?id=io.heckel.ntfy) or F-Droid.
   - [App Store (iOS)](https://apps.apple.com/app/ntfy/id1625396347).
   - Open the app, tap add and subscribe to a private, secret topic name (e.g. `dev-my-private-topic-987`).

2. **Configure your topic in the IDE:**
   - Open the Command Palette (`Ctrl+Shift+P` or `Cmd+Shift+P`).
   - Run **`Agent Notify: Configure ntfy Topic`** and enter the topic name.
   - Run **`Agent Notify: Send test notification`** to verify your phone receives the alert.

3. **Work with your agent as usual:**
   - In Antigravity, your phone gets the chat conclusion as soon as the agent finishes. For other IDEs, see [IDE Compatibility](#ide-compatibility).

---

### Local Webhook (cURL / CLI Scripts)

```bash
curl -X POST http://127.0.0.1:45678/notify \
  -H "Content-Type: application/json" \
  -d '{"title": "Build Finished", "message": "All tests passed."}'
```

Accepted fields: `message` (or `text`), `title`, `priority`, `tags` (array), `clickUrl` (or `url`) and `summary` (text or a `<delivery_summary>` block). Plain-text bodies work too. The webhook answers `503` when no topic is configured and `502` when ntfy rejects the push.

With several IDE windows open, only the first one takes the webhook port and serves them all. If you close it, reload another window to bring the webhook back.

To pause the extension without uninstalling it, run **`Agent Notify: Turn On/Off`** or use the status bar menu.

---

### Settings (`settings.json`)

| Setting | Default | Description |
| :--- | :--- | :--- |
| `agentNotify.enabled` | `true` | Turns the extension on or off. While off, it monitors and sends nothing on its own, and the webhook is closed. |
| `agentNotify.serverUrl` | `"https://ntfy.sh"` | Base URL of the ntfy server (public or self-hosted). |
| `agentNotify.topic` | `""` | ntfy topic name. |
| `agentNotify.authToken` | `""` | Bearer token for ntfy servers with authentication. User settings only. |
| `agentNotify.defaultPriority` | `"default"` | Default priority (`min`, `low`, `default`, `high`, `urgent`). |
| `agentNotify.enableTerminalWatcher` | `true` | Watches the integrated terminal for `<delivery_summary>` blocks, where the IDE allows it. |
| `agentNotify.enableFileWatcher` | `true` | Watches workspace files and IDE agent transcripts. |
| `agentNotify.fileWatchPatterns` | `["**/*.md", "**/*.log", ...]` | Glob patterns of the files searched for `<delivery_summary>` blocks. |
| `agentNotify.enableWebhookServer` | `true` | Runs the local HTTP webhook. |
| `agentNotify.webhookPort` | `45678` | Local webhook port. |
| `agentNotify.dedupWindowSeconds` | `30` | Window, in seconds, during which repeated notifications are suppressed. |
| `agentNotify.clickActionUrl` | `""` | URL or deep link opened when the notification is tapped. |
| `agentNotify.showStatusBarItem` | `true` | Shows the status bar indicator. |

---

### Security and Privacy

- **Content leaves your machine.** Notifications carry the agent's full response, which may mention code, paths or project data, to the server set in `agentNotify.serverUrl`. The default is the public `ntfy.sh` server. For confidential projects, use a [self-hosted ntfy server](https://docs.ntfy.sh/install/).
- **The topic works as a password.** On `ntfy.sh`, anyone who knows the topic name can read and post to it. Use a long random name and do not publish it. It is shown in the status bar: turn off `agentNotify.showStatusBarItem` before sharing your screen. It is also written to the output log, so redact it before pasting logs into a public issue.
- **The webhook only accepts local tools.** It listens on `127.0.0.1` only and refuses requests made by web pages. Turn off `agentNotify.enableWebhookServer` if you do not use it.
- **Untrusted workspaces cannot redirect your notifications.** Server, topic, token and watcher settings coming from the workspace are ignored until you trust it.
- **No telemetry.** The only external connection is to the ntfy server.

---

## License & Attribution

- **Developer:** Diego Roberto
- **License:** [MIT](./LICENSE)
- For technical architecture, see [DEVELOPMENT.md](./DEVELOPMENT.md).
- For packaging and distribution, see [DISTRIBUTION.md](./DISTRIBUTION.md).
