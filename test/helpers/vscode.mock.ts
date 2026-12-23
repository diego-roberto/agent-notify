import Module from 'node:module';

/**
 * Minimal in-memory stand-in for the `vscode` module, so services that depend on the
 * IDE API can run under the plain Node test runner. Import this file before them.
 */
type Scope = 'global' | 'workspace';

const settings = new Map<string, { global?: unknown; workspace?: unknown }>();

export const shownMessages: string[] = [];

export function setSetting(section: string, key: string, value: unknown, scope: Scope = 'global'): void {
  const id = `${section}.${key}`;
  settings.set(id, { ...settings.get(id), [scope]: value });
}

export function resetVscodeMock(): void {
  settings.clear();
  shownMessages.length = 0;
}

// Same defaults the manifest registers, since VS Code returns them from `get()`
const manifest = require('../../../package.json');
const properties: Record<string, { default?: unknown }> = manifest.contributes.configuration.properties;

function getConfiguration(section: string) {
  return {
    get<T>(key: string, fallback?: T): T | undefined {
      const id = `${section}.${key}`;
      const entry = settings.get(id);
      return (entry?.workspace ?? entry?.global ?? properties[id]?.default ?? fallback) as T | undefined;
    },
    inspect(key: string) {
      const id = `${section}.${key}`;
      const entry = settings.get(id);
      return {
        key: id,
        defaultValue: properties[id]?.default,
        globalValue: entry?.global,
        workspaceValue: entry?.workspace
      };
    }
  };
}

const recordMessage = (message: string) => {
  shownMessages.push(message);
  // Never settles, like a notification the user has not dismissed yet
  return new Promise<undefined>(() => undefined);
};

const vscodeMock = {
  workspace: { getConfiguration },
  window: {
    createOutputChannel: () => ({ appendLine: () => undefined }),
    setStatusBarMessage: () => undefined,
    showWarningMessage: recordMessage,
    showErrorMessage: recordMessage,
    showInformationMessage: recordMessage
  },
  commands: { executeCommand: () => undefined },
  l10n: {
    t: (message: string, ...args: unknown[]) =>
      message.replace(/\{(\d+)\}/g, (_match, index) => String(args[Number(index)]))
  }
};

const moduleInternals = Module as unknown as {
  _load: (request: string, ...rest: unknown[]) => unknown;
};
const originalLoad = moduleInternals._load;
moduleInternals._load = function (request: string, ...rest: unknown[]) {
  return request === 'vscode' ? vscodeMock : originalLoad.call(this, request, ...rest);
};
