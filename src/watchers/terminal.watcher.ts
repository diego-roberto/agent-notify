import * as vscode from 'vscode';
import { StreamParser } from '../services/parser.service';
import { sendNtfyNotification } from '../services/ntfy.service';
import { getConfig } from '../config';

/**
 * Manages monitoring of integrated terminal outputs.
 */
export class TerminalWatcher implements vscode.Disposable {
  private disposables: vscode.Disposable[] = [];
  private terminalParsers = new Map<vscode.Terminal, StreamParser>();

  constructor() {
    this.init();
  }

  private init(): void {
    const config = getConfig();
    if (!config.enableTerminalWatcher) {
      return;
    }

    try {
      // Type assertion to access onDidWriteTerminalData if present in host IDE runtime
      const windowAny = vscode.window as any;

      if (typeof windowAny.onDidWriteTerminalData === 'function') {
        const terminalListener = windowAny.onDidWriteTerminalData(
          async (event: { terminal: vscode.Terminal; data: string }) => {
            try {
              let parser = this.terminalParsers.get(event.terminal);
              if (!parser) {
                parser = new StreamParser();
                this.terminalParsers.set(event.terminal, parser);
              }

              const currentConfig = getConfig();
              const summaries = parser.pushChunk(event.data, currentConfig.defaultPriority);

              for (const payload of summaries) {
                await sendNtfyNotification(payload);
              }
            } catch (err) {
              console.error('[agent-notify] Erro ao processar dados do terminal:', err);
            }
          }
        );
        this.disposables.push(terminalListener);
      } else {
        console.log(
          '[agent-notify] onDidWriteTerminalData não disponível neste runtime. Monitoramento de arquivo e webhook ativos.'
        );
      }
    } catch {
      console.log(
        '[agent-notify] Proposed API terminalDataWriteEvent não habilitada. Monitoramento de arquivos e webhook ativos.'
      );
    }

    // Clean up parser memory when a terminal closes
    try {
      const closeListener = vscode.window.onDidCloseTerminal((terminal) => {
        this.terminalParsers.delete(terminal);
      });
      this.disposables.push(closeListener);
    } catch {
      // ignore
    }
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
    this.disposables = [];
    this.terminalParsers.clear();
  }
}
