import { commands, resetVscodeMock, setSetting, statusBarItem } from './helpers/vscode.mock';
import { after, before, describe, it } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import { activate, deactivate } from '../src/extension';
import { getConfig } from '../src/config';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Turning the extension on and off', () => {
  const originalFetch = globalThis.fetch;
  const originalHome = process.env.HOME;
  const originalProfile = process.env.USERPROFILE;
  const sent: string[] = [];
  let home: string;
  let transcript: string;
  let port: number;

  function finishChat(step: number, content: string): void {
    const entry = { step_index: step, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content };
    fs.appendFileSync(transcript, `${JSON.stringify(entry)}\n`);
  }

  function isWebhookOpen(): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = net.connect(port, '127.0.0.1');
      socket.on('connect', () => resolve(true)).on('error', () => resolve(false));
      socket.unref();
      socket.on('connect', () => socket.destroy());
    });
  }

  before(async () => {
    // The extension reads transcripts from the home directory: never point the tests at the real one
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-notify-test-'));
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    const logs = path.join(home, '.gemini', 'antigravity', 'brain', 'chat', '.system_generated', 'logs');
    fs.mkdirSync(logs, { recursive: true });
    transcript = path.join(logs, 'transcript_full.jsonl');
    finishChat(1, 'historico');

    globalThis.fetch = (async (_url: string, init: { body: string }) => {
      sent.push(init.body);
      return new Response('');
    }) as unknown as typeof fetch;

    port = await new Promise<number>((resolve) => {
      const probe = net.createServer().listen(0, '127.0.0.1', () => {
        const address = probe.address() as net.AddressInfo;
        probe.close(() => resolve(address.port));
      });
    });

    resetVscodeMock();
    setSetting('agentNotify', 'topic', 'topico-de-teste');
    setSetting('agentNotify', 'webhookPort', port);
    activate({ subscriptions: [] } as unknown as vscode.ExtensionContext);
    await wait(100);
  });

  after(() => {
    deactivate();
    globalThis.fetch = originalFetch;
    for (const [name, value] of [['HOME', originalHome], ['USERPROFILE', originalProfile]] as const) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('starts on', async () => {
    assert.strictEqual(getConfig().enabled, true);
    assert.strictEqual(await isWebhookOpen(), true);
  });

  it('monitors nothing and closes the webhook while off, but still runs explicit commands', async () => {
    await commands.get('agentNotify.toggle')?.();
    await wait(50);
    assert.strictEqual(getConfig().enabled, false);
    assert.match(statusBarItem.text, /Off/);
    assert.strictEqual(await isWebhookOpen(), false);

    finishChat(2, 'concluido com a extensao desligada');
    await wait(1200); // Longer than the 800ms debounce
    assert.deepStrictEqual(sent, []);

    await commands.get('agentNotify.testNotification')?.();
    assert.strictEqual(sent.length, 1);
  });

  it('resumes when turned back on, without sending what finished in the meantime', async () => {
    sent.length = 0;
    await commands.get('agentNotify.toggle')?.();
    await wait(50);
    assert.strictEqual(await isWebhookOpen(), true);

    finishChat(3, 'concluido com a extensao ligada');
    for (let i = 0; i < 40 && sent.length === 0; i++) {
      await wait(100);
    }
    assert.deepStrictEqual(sent, ['concluido com a extensao ligada']);
  });

  it('changes the workspace value when the workspace overrides the setting', async () => {
    setSetting('agentNotify', 'enabled', true, 'workspace');
    await commands.get('agentNotify.toggle')?.();
    assert.strictEqual(getConfig().enabled, false);
  });
});
