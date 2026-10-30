import * as vscode from 'vscode';

export type NtfyPriority = 'min' | 'low' | 'default' | 'high' | 'urgent';

export interface AgentNtfyConfig {
  serverUrl: string;
  topic: string;
  authToken: string;
  defaultPriority: NtfyPriority;
  enableTerminalWatcher: boolean;
  enableFileWatcher: boolean;
  fileWatchPatterns: string[];
  enableWebhookServer: boolean;
  webhookPort: number;
  dedupWindowSeconds: number;
  clickActionUrl: string;
  showStatusBarItem: boolean;
}

const CONFIG_SECTION = 'agentNotify';
const LEGACY_CONFIG_SECTION = 'agentNtfy';

/**
 * Normalizes serverUrl and topic, handling cases where the user inputs a full URL into serverUrl or topic.
 */
export function normalizeServerAndTopic(rawServerUrl: string, rawTopic: string): { serverUrl: string; topic: string } {
  let server = (rawServerUrl || 'https://ntfy.sh').trim().replace(/\/+$/, '');
  let topic = (rawTopic || '').trim().replace(/^\/+|\/+$/g, '');

  // Case 1: Topic contains full URL (e.g. https://ntfy.sh/dev-agent-antigravity)
  if (topic.startsWith('http://') || topic.startsWith('https://')) {
    try {
      const parsed = new URL(topic);
      server = parsed.origin;
      topic = parsed.pathname.replace(/^\/+|\/+$/g, '');
    } catch {
      // ignore
    }
  }

  // Case 2: ServerUrl contains a pathname beyond the origin (e.g. https://ntfy.sh/dev-agent-antigravity)
  if (server.startsWith('http://') || server.startsWith('https://')) {
    try {
      const parsed = new URL(server);
      const pathPart = parsed.pathname.replace(/^\/+|\/+$/g, '');
      if (pathPart) {
        server = parsed.origin;
        if (!topic) {
          topic = pathPart;
        }
      }
    } catch {
      // ignore
    }
  }

  // Sanitize topic from square brackets or spaces
  topic = topic.replace(/[\[\]]/g, '').trim();

  return { serverUrl: server, topic };
}

/**
 * Reads and normalizes the current configuration from VS Code / IDE settings.
 */
export function getConfig(): AgentNtfyConfig {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  const legacyConfig = vscode.workspace.getConfiguration(LEGACY_CONFIG_SECTION);

  const rawServerUrl = config.get<string>('serverUrl') || legacyConfig.get<string>('serverUrl', 'https://ntfy.sh');
  const rawTopic = config.get<string>('topic') ?? legacyConfig.get<string>('topic', '');

  const { serverUrl, topic } = normalizeServerAndTopic(rawServerUrl, rawTopic);

  const authToken = (config.get<string>('authToken') ?? legacyConfig.get<string>('authToken', '')).trim();
  const defaultPriority = config.get<NtfyPriority>('defaultPriority') ?? legacyConfig.get<NtfyPriority>('defaultPriority', 'default');
  const enableTerminalWatcher = config.get<boolean>('enableTerminalWatcher') ?? legacyConfig.get<boolean>('enableTerminalWatcher', true);
  const enableFileWatcher = config.get<boolean>('enableFileWatcher') ?? legacyConfig.get<boolean>('enableFileWatcher', true);
  const fileWatchPatterns = config.get<string[]>('fileWatchPatterns') ?? legacyConfig.get<string[]>('fileWatchPatterns', [
    '**/*.md',
    '**/*.log',
    '**/.system_generated/logs/*.jsonl',
    '**/delivery_summary*'
  ]);
  const enableWebhookServer = config.get<boolean>('enableWebhookServer') ?? legacyConfig.get<boolean>('enableWebhookServer', true);
  const webhookPort = config.get<number>('webhookPort') ?? legacyConfig.get<number>('webhookPort', 45678);
  const dedupWindowSeconds = config.get<number>('dedupWindowSeconds') ?? legacyConfig.get<number>('dedupWindowSeconds', 30);
  const clickActionUrl = (config.get<string>('clickActionUrl') ?? legacyConfig.get<string>('clickActionUrl', '')).trim();
  const showStatusBarItem = config.get<boolean>('showStatusBarItem') ?? legacyConfig.get<boolean>('showStatusBarItem', true);

  return {
    serverUrl,
    topic,
    authToken,
    defaultPriority,
    enableTerminalWatcher,
    enableFileWatcher,
    fileWatchPatterns,
    enableWebhookServer,
    webhookPort,
    dedupWindowSeconds,
    clickActionUrl,
    showStatusBarItem
  };
}

/**
 * Updates the ntfy topic programmatically (e.g. from command palette or status bar).
 */
export async function updateTopic(newTopic: string, global = true): Promise<void> {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  const target = global ? vscode.ConfigurationTarget.Global : vscode.ConfigurationTarget.Workspace;

  let topicClean = newTopic.trim();
  if (topicClean.startsWith('http://') || topicClean.startsWith('https://')) {
    try {
      const parsed = new URL(topicClean);
      await config.update('serverUrl', parsed.origin, target);
      topicClean = parsed.pathname.replace(/^\/+|\/+$/g, '');
    } catch {
      // ignore
    }
  }

  topicClean = topicClean.replace(/[\[\]]/g, '').trim();
  await config.update('topic', topicClean, target);
}

/**
 * Subscribes to configuration changes affecting agentNotify settings.
 */
export function onConfigChange(callback: (config: AgentNtfyConfig) => void): vscode.Disposable {
  return vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration(CONFIG_SECTION) || e.affectsConfiguration(LEGACY_CONFIG_SECTION)) {
      callback(getConfig());
    }
  });
}
