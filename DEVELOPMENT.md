# Guia de Desenvolvimento e Arquitetura — Agent Notify

**Autor e Mantenedor:** Diego Roberto

Este documento detalha a arquitetura interna, o ciclo de vida dos eventos e o funcionamento dos monitores do Agent Notify.

---

## 1. Arquitetura Geral

O Agent Notify opera como uma ponte não-intrusiva entre os agentes de IA em execução na IDE e o serviço de push móvel ntfy.

```text
[ Agente de IA ] ──(conclui resposta)──> [ transcript.jsonl ]
                                                │
                                       (FileWatcher inotify)
                                                ▼
                                    [ Filtro de Conclusão ]
                             (Verifica step_index > baseline)
                             (type: PLANNER_RESPONSE, tool_calls: [])
                                                │
                                                ▼
                                [ formatChatResponseAsNotification ]
                             (Extrai título e mensagem original)
                                                │
                                                ▼
                                [ Cache Compartilhado em Disco ]
                               (Suprime duplicatas multi-janela)
                                                │
                                                ▼
                                      [ ntfy.sh (Push) ]
                                                │
                                                ▼
                                    [ Celular do Usuário ]
```

---

## 2. Princípios de Observação de Agentes

### 2.1 Silêncio Durante o Processamento
Enquanto um agente está executando ferramentas (leitura de arquivos, comandos de terminal, listagens de diretório ou alterações de código), os registros de transcrição possuem chamadas ativas (`tool_calls`) ou tipos como `RUN_COMMAND`, `VIEW_FILE` e `CODE_ACTION`. 

O `FileWatcher` ignora rigorosamente todas essas linhas para evitar qualquer disparo intermediário ou spam no celular.

### 2.2 Detecção de Conclusão Real
Uma etapa de conversa só é qualificada como conclusão final do agente quando preenche todos os seguintes requisitos:
1. `source === 'MODEL'`
2. `type === 'PLANNER_RESPONSE'`
3. `status === 'DONE'`
4. `!tool_calls || tool_calls.length === 0` (nenhuma ferramenta pendente de execução)
5. `typeof content === 'string' && content.trim().length > 0`

### 2.3 Linha de Base (`step_index`) e Transcrições Completas
Para garantir que mensagens do histórico anterior não sejam re-notificadas ao abrir ou recarregar a IDE:
1. Na inicialização, a extensão varre os arquivos `transcript_full.jsonl` (e `transcript.jsonl`) em `~/.gemini/antigravity-ide/brain/` e memoriza o maior `step_index` presente como linha de base.
2. O `FileWatcher` prioriza sempre o `transcript_full.jsonl`, onde a IDE armazena a resposta integral sem cortes de tokens.
3. Lê os arquivos com alinhamento de limites UTF-8 (descartando a primeira linha incompleta ao ler em offset de até 512 KB), impedindo o surgimento de caracteres corrompidos.
4. Apenas novos passos estritamente superiores à linha de base são analisados. Ao enviar o novo passo, a linha de base é atualizada imediatamente.

### 2.4 Conclusão Sem Cortes e Particionamento por Parágrafos
A função `formatChatResponseAsNotification` e o serviço push:
1. Preservam 100% da mensagem original do agente (qualquer truncamento artificial foi removido).
2. Se a resposta contiver um bloco explícito `<delivery_summary>`, ele é priorizado. Caso contrário, a mensagem nativa do chat é mantida na íntegra.
3. Se a mensagem ultrapassar 3.500 bytes em UTF-8 (o ntfy converte em anexo o que passa de 4.096 bytes), a função `splitMessageIntoParagraphChunks` particiona o conteúdo prioritariamente no início de parágrafos (`\n\n`), linhas (`\n`) ou terminações de frase. Só há corte no meio de uma palavra quando não existe nenhum ponto de quebra, e nunca no meio de um caractere.
4. As partes são despachadas sequencialmente como `Título (1/N)`, `Título (2/N)` com delay de 250ms, garantindo ordem exata no app móvel.

### 2.5 Lock Atômico de Entrega Multi-Janela (`O_CREAT | O_EXCL`)
Em ambientes com múltiplas janelas ou workspaces abertos simultaneamente na mesma máquina:
- Todas as instâncias da IDE monitoram o diretório global de transcrições do usuário.
- Para prevenir condições de corrida em que duas janelas detectam o evento no mesmo milissegundo, a função `tryAcquireDeliveryLock` utiliza a flag atômica do kernel `wx` (`O_CREAT | O_EXCL`) no diretório `.agent_notify_locks/`.
- Apenas uma única janela consegue criar o lock exclusivo; qualquer outra janela recebe `EEXIST` instantaneamente e suprime a duplicação sem disparar requisições HTTP adicionais.
- Se nenhuma parte for entregue, o lock é liberado para que uma nova tentativa não seja tratada como duplicata. Locks antigos são removidos a cada envio.

### 2.6 Codificação RFC 2047 em Cabeçalhos HTTP (Emojis e Acentuação)
- O padrão Fetch da WHATWG restringe valores de cabeçalhos ao tipo `ByteString` (caracteres <= 255).
- A função `encodeHeaderValue` codifica qualquer cabeçalho com caracteres fora da faixa ASCII (`Title`, `Tags`, `Actions`) utilizando o formato MIME RFC 2047 Base64 (`=?UTF-8?B?...?=`).
- O servidor do ntfy decodifica nativamente para UTF-8, garantindo integridade visual para emojis (🤖, 🚀, 💡, 🔔) e caracteres acentuados.

### 2.7 Limites de Confiança
- **Webhook:** escutar em `127.0.0.1` não basta, porque qualquer site aberto no navegador consegue chamar `localhost`. `isLocalToolRequest` recusa requisições com `Origin` (navegadores) ou com `Host` que não seja local (DNS rebinding). Não adicione cabeçalhos CORS nem devolva o tópico nas respostas.
- **Workspace Trust:** as configurações que definem para onde e o que é enviado estão em `restrictedConfigurations` no `package.json`. Inclua ali qualquer configuração nova desse tipo.
- **Seção legada `agentNtfy`:** só o valor de usuário é lido, porque o Workspace Trust não cobre configurações fora do manifesto.

---

## 3. Estrutura dos Arquivos de Código

```text
agent-notify/
├── src/
│   ├── extension.ts             # Ponto de entrada e registro de comandos
│   ├── config.ts                # Normalização de URL, tópico e leitura de configurações
│   ├── services/
│   │   ├── parser.service.ts    # Extração de tags, títulos e formatação de chat
│   │   ├── ntfy.service.ts      # Cliente HTTP, lock atômico e disparo sequencial
│   │   └── logger.service.ts    # Canal de saída dedicado no painel Output da IDE
│   ├── utils/
│   │   └── http.utils.ts        # Encoder RFC 2047 e divisor de parágrafos
│   ├── watchers/
│   │   ├── file.watcher.ts      # Monitor de transcripts e documentos com inotify e poller
│   │   ├── terminal.watcher.ts  # Parser de stream para terminais integrados
│   │   └── webhook.watcher.ts   # Servidor HTTP local (porta 45678) para scripts externos
│   └── ui/
│       └── status.bar.ts        # Item interativo na barra de status da IDE
├── test/
│   ├── helpers/vscode.mock.ts   # Substituto do módulo vscode para rodar fora da IDE
│   ├── config.test.ts           # Configurações, Workspace Trust e traduções
│   ├── extension.test.ts        # Ligar e desligar a extensão ativada
│   ├── ntfy.test.ts             # Testes de codificação RFC 2047 e quebra por parágrafos
│   ├── parser.test.ts           # Testes do parser de resumos e de respostas do chat
│   └── webhook.test.ts          # Servidor webhook de ponta a ponta, com ntfy simulado
├── docs/
│   └── README_DOCS.md           # Referência técnica dos módulos e fluxo de eventos
├── agent-notify.svg             # Ícone vetorial oficial
├── agent-notify.png             # Ícone oficial rasterizado em 256x256
├── package.nls.json             # Internacionalização do manifesto em inglês
├── package.nls.pt-br.json       # Internacionalização do manifesto em português
├── package.json
└── tsconfig.json
```

---

## 4. Comandos de Desenvolvimento e Testes

```bash
# Instalar dependências
npm install

# Compilar TypeScript
npm run compile

# Executar suite completa de testes unitários
npm test

# Gerar pacote minificado de produção
npm run package

# Empacotar arquivo VSIX para instalação local
npm run package:vsix
```

---

## 5. Como Observar e Depurar o Tópico em Tempo Real

Durante o desenvolvimento, você pode inspecionar diretamente as mensagens entregues no servidor ntfy utilizando curl ou python:

```bash
# Consultar mensagens recebidas nos últimos 10 minutos
curl -s "https://ntfy.sh/<seu-topico>/json?poll=1&since=10m" | jq .
```

No painel inferior da IDE, acesse **Output** (Saída) e selecione **Agent Notify** para acompanhar o log de eventos do `FileWatcher` e do `ntfyService`.
