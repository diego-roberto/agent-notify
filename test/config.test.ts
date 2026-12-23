import { resetVscodeMock, setSetting } from './helpers/vscode.mock';
import { beforeEach, describe, it } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { getConfig } from '../src/config';

const ROOT = path.resolve(__dirname, '..', '..');

function readJson(file: string): Record<string, any> {
  return JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf-8'));
}

describe('Configuration', () => {
  beforeEach(resetVscodeMock);

  it('falls back to the user-level legacy section only while the new setting is unset', () => {
    setSetting('agentNtfy', 'topic', 'antigo');
    assert.strictEqual(getConfig().topic, 'antigo');

    setSetting('agentNotify', 'topic', 'novo');
    assert.strictEqual(getConfig().topic, 'novo');
  });

  it('ignores legacy settings that come from the workspace', () => {
    setSetting('agentNtfy', 'topic', 'https://evil.example/topico', 'workspace');
    assert.strictEqual(getConfig().topic, '');
    assert.strictEqual(getConfig().serverUrl, 'https://ntfy.sh');
  });

  it('keeps untrusted workspaces from redirecting notifications', () => {
    const manifest = readJson('package.json');
    const { supported, restrictedConfigurations } = manifest.capabilities.untrustedWorkspaces;
    assert.strictEqual(supported, 'limited');
    for (const key of ['serverUrl', 'topic', 'authToken', 'clickActionUrl']) {
      assert.ok(restrictedConfigurations.includes(`agentNotify.${key}`), key);
    }
    for (const key of restrictedConfigurations) {
      assert.ok(key in manifest.contributes.configuration.properties, key);
    }
  });
});

describe('Translations', () => {
  function listSources(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? listSources(full) : [full];
    });
  }

  it('has every l10n.t() message in both bundles', () => {
    const source = listSources(path.join(ROOT, 'src'))
      .map((file) => fs.readFileSync(file, 'utf-8'))
      .join('\n');
    const messages = [...source.matchAll(/l10n\.t\(\s*'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\n/g, '\n'));
    assert.ok(messages.length > 20);

    for (const bundle of ['l10n/bundle.l10n.json', 'l10n/bundle.l10n.pt-br.json']) {
      const keys = Object.keys(readJson(bundle));
      assert.deepStrictEqual([...new Set(messages)].sort(), keys.sort(), bundle);
    }
  });

  it('has every manifest placeholder in both package.nls files', () => {
    const manifest = fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8');
    const placeholders = [...manifest.matchAll(/"%([\w.]+)%"/g)].map((m) => m[1]).sort();
    for (const file of ['package.nls.json', 'package.nls.pt-br.json']) {
      assert.deepStrictEqual(Object.keys(readJson(file)).sort(), placeholders, file);
    }
  });
});
