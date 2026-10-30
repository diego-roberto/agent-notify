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
   - Quando o agente terminar qualquer tarefa longa, seu celular receberá a notificação com a conclusão do chat.

---

### Modos de Entrega

#### Modo 1: Conclusão Natural do Chat (Padrão)
Não requer nenhuma configuração especial no agente. Ao concluir uma instrução, a mensagem final do chat é capturada e despachada para o celular com o primeiro cabeçalho ou linha como título.

#### Modo 2: Protocolo Estruturado Opcional (`<delivery_summary>`)
Para scripts CLI, git hooks ou automações que queiram emitir um formato estruturado customizado via webhook ou terminal, o bloco é suportado de forma opcional:

```text
<delivery_summary>
Title: [Acao Realizada] em [Modulo/Arquivo]
Status: [Sucesso | Requer Atencao | Bloqueado]
- O que foi feito: 1 a 3 bullets objetivos
- Arquivos: caminhos alterados
- Teste executado: comando e resultado (ex: npm test -> PASS)
</delivery_summary>
```

---

### Comandos Disponíveis na Paleta (`Ctrl+Shift+P`)

| Comando | Descrição |
| :--- | :--- |
| **`Agent Notify: Configurar Tópico ntfy`** | Define o tópico ntfy ativo no workspace ou nas configurações globais. |
| **`Agent Notify: Enviar notificação de teste`** | Dispara um ping de teste para validar a conexão com o celular. |
| **`Agent Notify: Enviar resumo da seleção atual`** | Envia manualmente o texto selecionado no editor. |
| **`Agent Notify: Instruções e Regras de Agente`** | Abre o guia de regras do protocolo em uma aba do editor. |

---

### Diagnóstico e Logs

Para acompanhar os eventos em tempo real, abra o painel inferior da IDE, acesse a aba **Output** (Saída) e selecione **Agent Notify** no menu seletor de canais. Todos os passos, linhas de base e envios de push são registrados ali.

---

### Configurações (`settings.json`)

| Configuração | Padrão | Descrição |
| :--- | :--- | :--- |
| `agentNotify.serverUrl` | `"https://ntfy.sh"` | URL base do servidor ntfy (público ou auto-hospedado). |
| `agentNotify.topic` | `""` | Nome do tópico no ntfy. |
| `agentNotify.authToken` | `""` | Token Bearer para servidores ntfy privados com autenticação. |
| `agentNotify.defaultPriority` | `"default"` | Prioridade padrão (`min`, `low`, `default`, `high`, `urgent`). |
| `agentNotify.enableTerminalWatcher` | `true` | Monitora a saída do terminal integrado para conclusões. |
| `agentNotify.enableFileWatcher` | `true` | Monitora arquivos do workspace e transcrições de agentes da IDE. |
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
   - Whenever the agent finishes a long task, your phone rings with the actual conclusion.

---

## License & Attribution

- **Developer:** Diego Roberto
- **License:** [MIT](./LICENSE)
- For technical architecture, see [DEVELOPMENT.md](./DEVELOPMENT.md).
- For packaging and distribution, see [DISTRIBUTION.md](./DISTRIBUTION.md).
