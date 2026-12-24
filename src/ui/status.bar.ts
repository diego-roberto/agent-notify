import * as vscode from 'vscode';
import { getConfig, updateTopic, AgentNtfyConfig } from '../config';
import { sendNtfyNotification, clearDedupCache } from '../services/ntfy.service';

/**
 * Manages the Status Bar indicator and quick-action menu.
 */
export class StatusBarManager implements vscode.Disposable {
  private statusBarItem: vscode.StatusBarItem;
  private disposables: vscode.Disposable[] = [];

  constructor() {
    this.statusBarItem = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      100
    );
    this.statusBarItem.command = 'agentNotify.statusMenu';
    this.update(getConfig());
    this.disposables.push(this.statusBarItem);

    try {
      const menuCmd = vscode.commands.registerCommand('agentNotify.statusMenu', () => this.showMenu());
      this.disposables.push(menuCmd);
    } catch {
      // Command already registered
    }
  }

  public update(config: AgentNtfyConfig): void {
    if (!config.showStatusBarItem) {
      this.statusBarItem.hide();
      return;
    }

    if (!config.enabled) {
      this.statusBarItem.text = `$(bell-slash) ${vscode.l10n.t('notify: Off')}`;
      this.statusBarItem.tooltip = vscode.l10n.t('Agent Notify: Turned off. Click for options.');
      this.statusBarItem.color = undefined;
    } else if (config.topic) {
      this.statusBarItem.text = `$(bell) notify:${config.topic}`;
      this.statusBarItem.tooltip = vscode.l10n.t(
        'Agent Notify: Connected to topic "{0}" at {1}\nClick for options.',
        config.topic,
        config.serverUrl
      );
      this.statusBarItem.color = undefined;
    } else {
      this.statusBarItem.text = `$(bell-slash) ${vscode.l10n.t('notify: Configure')}`;
      this.statusBarItem.tooltip = vscode.l10n.t('Agent Notify: Topic not configured. Click to set up.');
      this.statusBarItem.color = new vscode.ThemeColor('errorForeground');
    }

    this.statusBarItem.show();
  }

  public async showMenu(): Promise<void> {
    const config = getConfig();

    const toggleLabel = config.enabled
      ? `$(bell-slash) ${vscode.l10n.t('Turn off')}`
      : `$(bell) ${vscode.l10n.t('Turn on')}`;
    const testLabel = `$(send) ${vscode.l10n.t('Send test notification')}`;
    const topicLabel = `$(gear) ${vscode.l10n.t('Configure ntfy topic')}`;
    const clearCacheLabel = `$(trash) ${vscode.l10n.t('Clear deduplication cache')}`;
    const viewRulesLabel = `$(book) ${vscode.l10n.t('View documentation')}`;

    const items: vscode.QuickPickItem[] = [
      {
        label: toggleLabel,
        description: config.enabled
          ? vscode.l10n.t('Stops monitoring and closes the webhook')
          : vscode.l10n.t('Resumes monitoring and the webhook')
      },
      {
        label: testLabel,
        description: vscode.l10n.t('Triggers a ping to "{0}"', config.topic || vscode.l10n.t('not set'))
      },
      {
        label: topicLabel,
        description: vscode.l10n.t('Current topic: {0}', config.topic || vscode.l10n.t('(not configured)'))
      },
      {
        label: clearCacheLabel,
        description: vscode.l10n.t('Allows immediately resending the same summary')
      },
      {
        label: viewRulesLabel,
        description: vscode.l10n.t('Displays extension documentation and usage')
      }
    ];

    const selected = await vscode.window.showQuickPick(items, {
      placeHolder: vscode.l10n.t('Agent Notify - Quick Management')
    });

    if (!selected) return;

    if (selected.label === toggleLabel) {
      vscode.commands.executeCommand('agentNotify.toggle');
    } else if (selected.label === testLabel) {
      vscode.commands.executeCommand('agentNotify.testNotification');
    } else if (selected.label === topicLabel) {
      vscode.commands.executeCommand('agentNotify.setTopic');
    } else if (selected.label === clearCacheLabel) {
      clearDedupCache();
      vscode.window.showInformationMessage(vscode.l10n.t('Agent Notify: Deduplication cache cleared.'));
    } else if (selected.label === viewRulesLabel) {
      vscode.commands.executeCommand('agentNotify.openDocumentation');
    }
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
