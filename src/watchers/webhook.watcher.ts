import * as http from 'http';
import * as vscode from 'vscode';
import { parseDeliverySummary, parseSummaryContent } from '../services/parser.service';
import { sendNtfyNotification, NtfyPayload } from '../services/ntfy.service';
import { getConfig } from '../config';
import { logInfo, logWarn, logError } from '../services/logger.service';
import { isLocalToolRequest } from '../utils/http.utils';

const MAX_BODY_BYTES = 1024 * 1024;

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
      // Web pages must not be able to reach this server: no CORS headers, and browser requests are refused
      if (!isLocalToolRequest(req.headers)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Forbidden' }));
        return;
      }

      const urlPath = req.url?.split('?')[0] || '/';

      if (req.method === 'GET' && (urlPath === '/' || urlPath === '/health')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'ok',
            service: 'agent-notify',
            // The topic works as a password, so only report whether it is set
            topicConfigured: Boolean(getConfig().topic)
          })
        );
        return;
      }

      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        req.on('data', (chunk) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalBytes += buf.length;
          // Protect against excessive request bodies
          if (totalBytes > MAX_BODY_BYTES) {
            req.destroy();
            return;
          }
          chunks.push(buf);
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
                const summary = json.delivery_summary || json.summary;
                const message = json.message || json.text;
                const clickUrl = json.clickUrl || json.url;
                if (summary) {
                  payload =
                    parseDeliverySummary(String(summary), activeConfig.defaultPriority) ??
                    parseSummaryContent(String(summary), activeConfig.defaultPriority);
                } else if (message) {
                  payload = {
                    title: json.title ? String(json.title) : undefined,
                    message: typeof message === 'string' ? message : JSON.stringify(message),
                    priority: json.priority || activeConfig.defaultPriority,
                    tags: Array.isArray(json.tags) ? json.tags : undefined,
                    clickUrl: clickUrl ? String(clickUrl) : undefined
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

            if (!activeConfig.topic) {
              // Prompts for the topic in the IDE. Not awaited: the caller must not hang until someone answers
              void sendNtfyNotification(payload, activeConfig);
              res.writeHead(503, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'ntfy topic not configured' }));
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
        logWarn(`Porta ${this.currentPort} em uso (provavelmente por outra janela da IDE). Webhook nao iniciado nesta janela.`);
      } else {
        logError('Erro no servidor webhook:', err);
      }
    });

    this.server.listen(this.currentPort, '127.0.0.1', () => {
      logInfo(`Webhook ativo em http://127.0.0.1:${this.currentPort}/notify`);
    });
  }

  public dispose(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
  }
}
