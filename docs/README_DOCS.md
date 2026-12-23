# Referência Técnica — Agent Notify

Resumo dos módulos e do fluxo de eventos. Para as decisões de arquitetura e os comandos de desenvolvimento, veja o [DEVELOPMENT.md](../DEVELOPMENT.md).

## O que a extensão faz

O Agent Notify é um **ouvinte passivo de conclusões de tarefas**. Ele não executa prompts nem altera arquivos do workspace. O trabalho dele é:

1. Detectar que um agente terminou, pela transcrição da IDE, por um bloco `<delivery_summary>` ou por uma chamada ao webhook.
2. Formatar a conclusão.
3. Enviar um push ao servidor **ntfy**, que o entrega no celular ou no navegador.

```mermaid
flowchart TD
    subgraph Fontes["Fontes de eventos"]
        A["Transcrições do Antigravity (~/.gemini/.../brain)"]
        B["Arquivos do workspace (*.md, *.log)"]
        C["Terminal integrado"]
        D["Scripts, git hooks e agentes CLI"]
    end

    subgraph Watchers["src/watchers"]
        W1["FileWatcher (inotify + poller de 2s)"]
        W2["TerminalWatcher (StreamParser)"]
        W3["WebhookWatcher (127.0.0.1:45678)"]
    end

    subgraph Services["src/services"]
        P["Parser<br/>título, status, prioridade e tags"]
        N["Ntfy<br/>deduplicação, divisão em partes e envio"]
    end

    NTFY["Servidor ntfy"]
    PHONE["Celular ou navegador"]

    A --> W1
    B --> W1
    C --> W2
    D --> W3
    W1 --> P
    W2 --> P
    W3 --> P
    P --> N
    N -->|HTTP POST| NTFY
    NTFY --> PHONE
```

## Serviços

### [ntfy.service.ts](../src/services/ntfy.service.ts)

- Envia um `POST` para `<serverUrl>/<tópico>` com os cabeçalhos `Title`, `Priority`, `Tags`, `Markdown`, `Click` e, se houver token, `Authorization`. O tempo limite é de 15 segundos.
- Cria um lock atômico em `.agent_notify_locks/` para que só uma janela da IDE envie cada notificação. Se nada for entregue, o lock é liberado.
- Divide mensagens acima de 3.500 bytes em partes numeradas `(1/N)`, com intervalo de 250 ms entre elas para preservar a ordem.

### [parser.service.ts](../src/services/parser.service.ts)

- `parseDeliverySummary` e `parseSummaryContent` extraem título, status, prioridade e tags de um resumo. "Bloqueado", "Erro" e "Falha" viram `urgent`, e "Requer atenção" vira `high`.
- `formatChatResponseAsNotification` usa o bloco `<delivery_summary>` da resposta, se houver. Caso contrário, envia o texto integral do chat, com o primeiro cabeçalho ou frase como título.
- `StreamParser` junta os fragmentos vindos do terminal até encontrar o fechamento do bloco.

### [logger.service.ts](../src/services/logger.service.ts)

- Registra os eventos no canal de saída **Agent Notify** da IDE.

### [http.utils.ts](../src/utils/http.utils.ts)

- Codificação de cabeçalhos (RFC 2047), normalização da URL de clique, divisão de mensagens e verificação de origem das requisições ao webhook.

## Watchers

### [file.watcher.ts](../src/watchers/file.watcher.ts)

- **Arquivos do workspace:** procura blocos `<delivery_summary>` nos arquivos que casam com `agentNotify.fileWatchPatterns`.
- **Transcrições do Antigravity:** lê `transcript_full.jsonl` (ou `transcript.jsonl`) e notifica quando surge um passo final do modelo sem ferramentas pendentes.

### [terminal.watcher.ts](../src/watchers/terminal.watcher.ts)

- Usa `onDidWriteTerminalData`, uma API proposta do VS Code. Nas IDEs que não a liberam, o monitor fica inativo e registra um aviso no canal de saída.

### [webhook.watcher.ts](../src/watchers/webhook.watcher.ts)

- `POST /notify` aceita JSON ou texto puro, com até 1 MB. `GET /health` informa se o serviço está ativo e se há tópico configurado, sem revelar o nome.
- Recusa com `403` as requisições feitas por páginas web.

| Status | Significado |
| :--- | :--- |
| `200` | Entregue ao ntfy, ou duplicata suprimida |
| `400` | Corpo sem mensagem |
| `403` | Requisição de navegador ou `Host` não local |
| `502` | O ntfy recusou o envio ou está inacessível |
| `503` | Nenhum tópico configurado |

## Perguntas frequentes

**A extensão consome tokens ou créditos de IA?** Não. Ela não usa SDK nem chave de nenhum modelo. A única conexão externa é com o servidor ntfy.

**Ela pode fazer o agente rodar de novo?** Não. Ela só lê arquivos do workspace. Os únicos arquivos que grava são os locks de deduplicação, fora do workspace.

**Preciso instruir o agente a emitir `<delivery_summary>`?** No Antigravity, não: a conclusão do chat já é capturada, e a regra só gastaria tokens a mais. Nas outras IDEs, o bloco (gravado em arquivo) e o webhook são as formas de disparar a notificação.
