import { resetVscodeMock, setSetting, shownMessages } from './helpers/vscode.mock';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { WebhookWatcher } from '../src/watchers/webhook.watcher';
import { clearDedupCache } from '../src/services/ntfy.service';

const TOPIC = 'topico-secreto-de-teste';

interface SentPush {
  url: string;
  headers: Record<string, string>;
  body: string;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

describe('Webhook server', () => {
  const originalFetch = globalThis.fetch;
  const originalHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  let home: string;
  let port: number;
  let watcher: WebhookWatcher;
  let sent: SentPush[];
  let ntfyStatus: number;

  // Plain http.request, because fetch does not allow setting Host
  function request(
    method: string,
    body?: unknown,
    headers: http.OutgoingHttpHeaders = {}
  ): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method,
          path: method === 'GET' ? '/health' : '/notify',
          headers: { 'Content-Type': 'application/json', ...headers },
          agent: false,
          timeout: 2000
        },
        (res) => {
          let text = '';
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }));
        }
      );
      req.on('timeout', () => req.destroy(new Error('webhook did not answer')));
      req.on('error', reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }

  before(() => {
    // Lock files live under the home directory: keep the real one out of the tests
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-notify-test-'));
    process.env.HOME = home;
    process.env.USERPROFILE = home;
  });

  after(() => {
    globalThis.fetch = originalFetch;
    for (const [name, value] of Object.entries(originalHome)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
    fs.rmSync(home, { recursive: true, force: true });
  });

  beforeEach(async () => {
    sent = [];
    ntfyStatus = 200;
    globalThis.fetch = (async (url: string, init: { headers: Record<string, string>; body: string }) => {
      sent.push({ url, headers: init.headers, body: init.body });
      return new Response('', { status: ntfyStatus });
    }) as unknown as typeof fetch;

    port = await getFreePort();
    resetVscodeMock();
    setSetting('agentNotify', 'topic', TOPIC);
    setSetting('agentNotify', 'webhookPort', port);
    watcher = new WebhookWatcher();
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

  afterEach(() => {
    watcher.dispose();
    clearDedupCache();
  });

  it('delivers a message posted by a local tool', async () => {
    const res = await request('POST', { title: 'Build', message: 'ok' });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].url, `https://ntfy.sh/${TOPIC}`);
    assert.strictEqual(sent[0].body, 'ok');
  });

  it('refuses requests made by web pages and grants no CORS access', async () => {
    const origin = { Origin: 'https://evil.example' };
    for (const res of [
      await request('GET', undefined, origin),
      await request('OPTIONS', undefined, origin),
      await request('POST', { message: 'spam' }, origin)
    ]) {
      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.headers['access-control-allow-origin'], undefined);
    }
    assert.strictEqual(sent.length, 0);
  });

  it('refuses foreign Host headers (DNS rebinding)', async () => {
    const res = await request('POST', { message: 'spam' }, { Host: `evil.example:${port}` });
    assert.strictEqual(res.status, 403);
    assert.strictEqual(sent.length, 0);
  });

  it('never discloses the topic in the health check', async () => {
    const res = await request('GET');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(JSON.parse(res.body).topicConfigured, true);
    assert.ok(!res.body.includes(TOPIC));
  });

  it('accepts a plain-text summary without delivery_summary tags', async () => {
    await request('POST', { summary: 'Tudo certo' });
    assert.strictEqual(sent[0].body, 'Tudo certo');
  });

  it('does not double-encode the click URL', async () => {
    await request('POST', { message: 'm', clickUrl: 'https://example.com/a%20b/ç' });
    assert.strictEqual(sent[0].headers.Click, 'https://example.com/a%20b/%C3%A7');
  });

  it('suppresses duplicates after a delivery, but allows retrying after a failure', async () => {
    ntfyStatus = 500;
    assert.strictEqual((await request('POST', { message: 'retry' })).status, 502);

    ntfyStatus = 200;
    assert.strictEqual((await request('POST', { message: 'retry' })).status, 200);
    assert.strictEqual(sent.length, 2);

    await request('POST', { message: 'retry' });
    assert.strictEqual(sent.length, 2);
  });

  it('answers right away when no topic is configured', async () => {
    setSetting('agentNotify', 'topic', '');
    const res = await request('POST', { message: 'm' });
    assert.strictEqual(res.status, 503);
    assert.strictEqual(sent.length, 0);
    assert.strictEqual(shownMessages.length, 1);
  });
});
