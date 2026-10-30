import * as http from 'http';
import * as vscode from 'vscode';
import { parseDeliverySummary, parseSummaryContent } from '../services/parser.service';
import { sendNtfyNotification, NtfyPayload } from '../services/ntfy.service';
import { getConfig } from '../config';

/**
 * Embedded local HTTP webhook server allowing external scripts, CLI agents,
 * or git hooks to push summaries directly via curl or HTTP POST.
 */
export class WebhookWatcher implements vscode.Disposable {
  private server: http.Server | null = null;
  private currentPort = 45678;

  constructor() {
    this.startServer();
  }

  private startServer(): void {
    const config = getConfig();
    if (!config.enableWebhookServer) {
      return;
    }

    this.currentPort = config.webhookPort;
    this.server = http.createServer(async (req, res) => {
      // Allow localhost CORS
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const urlPath = req.url?.split('?')[0] || '/';

      if (req.method === 'GET' && (urlPath === '/' || urlPath === '/health')) {
        const activeConfig = getConfig();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'ok',
            service: 'agent-notify',
            serverUrl: activeConfig.serverUrl,
            topicConfigured: Boolean(activeConfig.topic),
            topic: activeConfig.topic || null
          })
        );
        return;
      }

      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        req.on('data', (chunk) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          chunks.push(buf);
          totalBytes += buf.length;
          // Protect against excessive request bodies
          if (totalBytes > 1024 * 1024) {
            req.destroy();
          }
        });

        req.on('end', async () => {
          try {
            const body = Buffer.concat(chunks).toString('utf-8');
            const activeConfig = getConfig();
            let payload: NtfyPayload | null = null;
            const contentType = req.headers['content-type'] || '';

            if (contentType.includes('application/json')) {
              try {
                const json = JSON.parse(body);
                if (json.delivery_summary || json.summary) {
                  payload = parseDeliverySummary(
                    json.delivery_summary || json.summary,
                    activeConfig.defaultPriority
                  );
                } else if (json.message || json.text) {
                  payload = {
                    title: json.title || 'Agente Finalizou Demanda',
                    message: json.message || json.text,
                    priority: json.priority || activeConfig.defaultPriority,
                    tags: Array.isArray(json.tags) ? json.tags : undefined,
                    clickUrl: json.clickUrl || json.url
                  };
                }
              } catch {
                // Not valid JSON, fallback to text parsing
              }
            }

            if (!payload) {
              // Try parsing as delivery_summary block or raw content
              if (body.includes('delivery_summary')) {
                payload = parseDeliverySummary(body, activeConfig.defaultPriority);
              } else if (body.trim().length > 0) {
                payload = parseSummaryContent(body, activeConfig.defaultPriority);
              }
            }

            if (!payload) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Nenhum resumo ou mensagem identificada no corpo.' }));
              return;
            }

            const success = await sendNtfyNotification(payload, activeConfig);

            res.writeHead(success ? 200 : 502, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                success,
                title: payload.title,
                priority: payload.priority
              })
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: msg }));
          }
        });

        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not Found' }));
    });

    this.server.on('error', (err: any) => {
      if (err.code === 'EADDRINUSE') {
        console.warn(`[agent-notify] Webhook port ${this.currentPort} em uso. O servidor webhook não pôde iniciar.`);
      } else {
        console.error('[agent-notify] Webhook server error:', err);
      }
    });

    this.server.listen(this.currentPort, '127.0.0.1', () => {
      console.log(`[agent-notify] Webhook listener ativo em http://127.0.0.1:${this.currentPort}`);
    });
  }

  public dispose(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
  }
}
