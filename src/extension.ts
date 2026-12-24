import * as vscode from 'vscode';
import { getConfig, updateTopic, toggleEnabled, onConfigChange } from './config';
import { sendNtfyNotification } from './services/ntfy.service';
import { parseDeliverySummary, parseSummaryContent } from './services/parser.service';
import { TerminalWatcher } from './watchers/terminal.watcher';
import { FileWatcher } from './watchers/file.watcher';
import { WebhookWatcher } from './watchers/webhook.watcher';
import { StatusBarManager } from './ui/status.bar';
import { logInfo, logError, logWarn } from './services/logger.service';

let terminalWatcher: TerminalWatcher | null = null;
let fileWatcher: FileWatcher | null = null;
let webhookWatcher: WebhookWatcher | null = null;
let statusBar: StatusBarManager | null = null;

export function activate(context: vscode.ExtensionContext) {
  logInfo('Inicializando extensao Agent Notify...');

  // Handlers for commands
  const handleTest = async () => {
    const config = getConfig();
    if (!config.topic) {
      const ask = await vscode.window.showInputBox({
        title: vscode.l10n.t('Agent Notify: Configure Topic'),
        prompt: vscode.l10n.t('Enter the ntfy topic for the test (e.g. my-private-agent-987)'),
        placeHolder: 'nome-do-topico'
      });
      if (!ask) return;
      await updateTopic(ask);
    }

    const success = await sendNtfyNotification(
      {
        title: vscode.l10n.t('Agent Notify: Integration Test'),
        message: vscode.l10n.t(
          'The ntfy channel is successfully connected to your development environment! Ready to receive task completion notifications.'
        ),
        tags: ['tada', 'robot', 'white_check_mark'],
        priority: 'default'
      },
      undefined,
      true // bypass deduplication for explicit test
    );

    if (success) {
      vscode.window.showInformationMessage(
        vscode.l10n.t('Agent Notify: Test notification sent successfully to "{0}"!', getConfig().topic)
      );
    }
  };

  const handleSetTopic = async () => {
    const current = getConfig().topic;
    const input = await vscode.window.showInputBox({
      title: vscode.l10n.t('Agent Notify: Configure ntfy Topic'),
      prompt: vscode.l10n.t('Type your ntfy topic name (use a private/secret name to prevent public access):'),
      value: current,
      placeHolder: 'ex: dev-antigravity-9382b'
    });

    if (input !== undefined) {
      await updateTopic(input);
      vscode.window.showInformationMessage(
        vscode.l10n.t('Agent Notify: ntfy topic updated to "{0}"', getConfig().topic)
      );
      statusBar?.update(getConfig());
    }
  };

  const handleToggle = async () => {
    const enabled = await toggleEnabled();
    vscode.window.showInformationMessage(
      enabled
        ? vscode.l10n.t('Agent Notify: Turned on.')
        : vscode.l10n.t('Agent Notify: Turned off. Nothing is monitored or sent until you turn it back on.')
    );
  };

  const handleManualSummary = async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showWarningMessage(vscode.l10n.t('Agent Notify: No active editor with selected text.'));
      return;
    }

    const selectedText = editor.document.getText(editor.selection) || editor.document.getText();
    if (!selectedText.trim()) {
      vscode.window.showWarningMessage(vscode.l10n.t('Agent Notify: No text selected to send.'));
      return;
    }

    const config = getConfig();
    let payload = parseDeliverySummary(selectedText, config.defaultPriority);
    if (!payload) {
      payload = parseSummaryContent(selectedText, config.defaultPriority);
    }

    const sent = await sendNtfyNotification(payload, config, true);
    if (sent) {
      vscode.window.showInformationMessage(
        vscode.l10n.t('Agent Notify: Summary "{0}" sent successfully!', payload.title || vscode.l10n.t('Agent Finished Task'))
      );
    }
  };

  const handleOpenDocs = async () => {
    const isPortuguese = (vscode.env.language || '').toLowerCase().startsWith('pt');
    const docContent = isPortuguese
      ? `# Agent Notify: Funcionamento Nativo e Zero-Config

O **Agent Notify** opera de forma automática e transparente com os agentes de IA do seu ambiente de desenvolvimento.

## 1. Conclusão Nativa do Chat (Padrão)
Você **não precisa configurar nenhuma regra adicional** no seu agente (.cursorrules, .clinerules ou prompts customizados).

- Quando o agente conclui o processamento e responde no chat, o **Agent Notify** intercepta a conclusão autêntica através do monitor de transcrições da IDE.
- O título da notificação é extraído automaticamente do primeiro cabeçalho ou frase de destaque da resposta.
- O corpo da notificação traz a resposta gerada pelo próprio modelo no chat.
- Não há desperdício de créditos ou tokens gerando resumos duplicados sobre a conclusão.

## 2. Disparo via Webhook Local (Scripts CLI e Hooks)
Para ferramentas de linha de comando ou scripts externos (ex: Aider, Claude Code, cURL, git hooks), você pode enviar notificações diretamente para o webhook local:

\`\`\`bash
curl -X POST http://127.0.0.1:45678/notify \\
  -H "Content-Type: application/json" \\
  -d '{"title": "Build Finalizado", "message": "Testes unitarios passaram com sucesso."}'
\`\`\`

## 3. Suporte a Resumos Estruturados (<delivery_summary>)
Caso utilize integrações ou scripts que emitam blocos \`<delivery_summary>\`, o Agent Notify continuará reconhecendo o formato para compatibilidade:

\`\`\`text
<delivery_summary>
Title: Tarefa Concluída em Módulo
Status: Sucesso
- O que foi feito: detalhes objetivos
</delivery_summary>
\`\`\`
`
      : `# Agent Notify: Native & Zero-Config Delivery

**Agent Notify** works automatically and transparently with AI agents in your development environment.

## 1. Native Chat Completion (Default)
You **do not need any extra agent rules** (.cursorrules, .clinerules, or custom prompts).

- When the agent finishes processing and replies in chat, **Agent Notify** captures the authentic conclusion directly from the IDE transcript.
- The notification title is extracted automatically from the first heading or bold line of the response.
- The notification body contains the natural conclusion created by the model in the chat itself.
- Zero extra credit or token consumption generating redundant summaries.

## 2. Local Webhook Dispatch (CLI Scripts and Hooks)
For command-line tools or external scripts (e.g. Aider, Claude Code, cURL, git hooks), you can send notifications directly to the local webhook:

\`\`\`bash
curl -X POST http://127.0.0.1:45678/notify \\
  -H "Content-Type: application/json" \\
  -d '{"title": "Build Finished", "message": "Unit tests passed successfully."}'
\`\`\`

## 3. Structured Summary Support (<delivery_summary>)
If you have custom scripts or terminal integrations emitting \`<delivery_summary>\` blocks, Agent Notify maintains full backwards compatibility to parse and format them:

\`\`\`text
<delivery_summary>
Title: Task Completed in Module
Status: Success
- What was done: concise details
</delivery_summary>
\`\`\`
`;
    const doc = await vscode.workspace.openTextDocument({
      content: docContent,
      language: 'markdown'
    });
    await vscode.window.showTextDocument(doc);
  };

  // Register primary commands
  context.subscriptions.push(
    vscode.commands.registerCommand('agentNotify.testNotification', handleTest),
    vscode.commands.registerCommand('agentNotify.setTopic', handleSetTopic),
    vscode.commands.registerCommand('agentNotify.toggle', handleToggle),
    vscode.commands.registerCommand('agentNotify.sendManualSummary', handleManualSummary),
    vscode.commands.registerCommand('agentNotify.openDocumentation', handleOpenDocs)
  );

  // Register legacy command aliases for seamless backwards compatibility
  context.subscriptions.push(
    vscode.commands.registerCommand('agentNtfy.testNotification', handleTest),
    vscode.commands.registerCommand('agentNtfy.setTopic', handleSetTopic),
    vscode.commands.registerCommand('agentNtfy.sendManualSummary', handleManualSummary),
    vscode.commands.registerCommand('agentNtfy.openDocumentation', handleOpenDocs)
  );

  // 1. Status Bar
  try {
    statusBar = new StatusBarManager();
    context.subscriptions.push(statusBar);
  } catch (err) {
    logError('Erro ao inicializar status bar:', err);
  }

  // 2. Watchers (recreated on every settings change, so they are disposed through a single entry)
  context.subscriptions.push({ dispose: disposeWatchers });
  initWatchers();

  // 3. React to settings changes dynamically
  const configSub = onConfigChange((newConfig) => {
    statusBar?.update(newConfig);
    disposeWatchers();
    initWatchers();
  });
  context.subscriptions.push(configSub);
}

function initWatchers(): void {
  if (!getConfig().enabled) {
    logInfo('Agent Notify desligado (agentNotify.enabled = false). Nada sera monitorado.');
    return;
  }

  try {
    terminalWatcher = new TerminalWatcher();
  } catch (err) {
    logWarn('Terminal watcher indisponivel:', err);
  }

  try {
    fileWatcher = new FileWatcher();
  } catch (err) {
    logError('Erro ao inicializar file watcher:', err);
  }

  try {
    webhookWatcher = new WebhookWatcher();
  } catch (err) {
    logError('Erro ao inicializar webhook watcher:', err);
  }
}

function disposeWatchers(): void {
  terminalWatcher?.dispose();
  fileWatcher?.dispose();
  webhookWatcher?.dispose();
  terminalWatcher = null;
  fileWatcher = null;
  webhookWatcher = null;
}

export function deactivate() {
  disposeWatchers();
  statusBar?.dispose();
  statusBar = null;
  console.log('[agent-notify] Extensão desativada.');
}
