import * as vscode from 'vscode';

export type NtfyPriority = 'min' | 'low' | 'default' | 'high' | 'urgent';

export interface AgentNtfyConfig {
  enabled: boolean;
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
 * Reads a setting, falling back to the user-level value of the old `agentNtfy` section.
 *
 * `get()` returns the manifest default for unset settings, so `inspect()` is what tells whether the user
 * set it. Legacy values from the workspace are ignored on purpose: that section is not in the manifest,
 * so Workspace Trust would not stop an untrusted repository from redirecting notifications through it.
 */
function readSetting<T>(key: string, fallback: T): T {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  const current = config.inspect<T>(key);
  const isSet =
    current?.globalValue !== undefined ||
    current?.workspaceValue !== undefined ||
    current?.workspaceFolderValue !== undefined;

  if (!isSet) {
    const legacyValue = vscode.workspace.getConfiguration(LEGACY_CONFIG_SECTION).inspect<T>(key)?.globalValue;
    if (legacyValue !== undefined) {
      return legacyValue;
    }
  }
  return config.get<T>(key, fallback);
}

/**
 * Reads and normalizes the current configuration from VS Code / IDE settings.
 */
export function getConfig(): AgentNtfyConfig {
  const enabled = readSetting('enabled', true);
  const { serverUrl, topic } = normalizeServerAndTopic(
    readSetting('serverUrl', 'https://ntfy.sh'),
    readSetting('topic', '')
  );

  const authToken = readSetting('authToken', '').trim();
  const defaultPriority = readSetting<NtfyPriority>('defaultPriority', 'default');
  const enableTerminalWatcher = readSetting('enableTerminalWatcher', true);
  const enableFileWatcher = readSetting('enableFileWatcher', true);
  const fileWatchPatterns = readSetting('fileWatchPatterns', [
    '**/*.md',
    '**/*.log',
    '**/.system_generated/logs/*.jsonl',
    '**/delivery_summary*'
  ]);
  const enableWebhookServer = readSetting('enableWebhookServer', true);
  const webhookPort = readSetting('webhookPort', 45678);
  const dedupWindowSeconds = readSetting('dedupWindowSeconds', 30);
  const clickActionUrl = readSetting('clickActionUrl', '').trim();
  const showStatusBarItem = readSetting('showStatusBarItem', true);

  return {
    enabled,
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
 * Turns the extension on or off and returns the new state. Writes to the workspace only when the
 * workspace already overrides the setting, otherwise the change would have no effect there.
 */
export async function toggleEnabled(): Promise<boolean> {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  const enabled = !getConfig().enabled;
  const target =
    config.inspect<boolean>('enabled')?.workspaceValue !== undefined
      ? vscode.ConfigurationTarget.Workspace
      : vscode.ConfigurationTarget.Global;
  await config.update('enabled', enabled, target);
  return enabled;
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
