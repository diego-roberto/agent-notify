import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as vscode from 'vscode';
import { getConfig, AgentNtfyConfig, NtfyPriority } from '../config';
import { logInfo, logWarn, logError } from './logger.service';
import { encodeClickUrl, encodeHeaderValue, splitMessageIntoParagraphChunks } from '../utils/http.utils';

const REQUEST_TIMEOUT_MS = 15_000;
const STALE_LOCK_MIN_AGE_MS = 10 * 60 * 1000;

export interface NtfyAction {
  action: 'view' | 'http' | 'broadcast';
  label: string;
  url?: string;
  clear?: boolean;
}

export interface NtfyPayload {
  title?: string;
  message: string;
  priority?: NtfyPriority | string;
  tags?: string[];
  clickUrl?: string;
  actions?: NtfyAction[];
}

// In-memory cache for deduplication: hash -> timestamp in ms
const recentDeliveriesCache = new Map<string, number>();

/**
 * Generates a fast deduplication key for a payload.
 */
function getPayloadKey(payload: NtfyPayload): string {
  const normTitle = (payload.title || '').trim().toLowerCase();
  const normBody = (payload.message || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  return `${normTitle}:::${normBody}`;
}

/**
 * Resolves the shared cache directory across Antigravity variants.
 */
function getSharedCacheDir(): string {
  const candidates = [
    path.join(os.homedir(), '.gemini', 'antigravity'),
    path.join(os.homedir(), '.gemini', 'antigravity-ide'),
    os.homedir()
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) {
      return dir;
    }
  }
  return os.tmpdir();
}

function getLocksDir(): string {
  return path.join(getSharedCacheDir(), '.agent_notify_locks');
}

function getLockFile(key: string): string {
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 32);
  return path.join(getLocksDir(), `${hash}.lock`);
}

/**
 * Drops expired entries, which would otherwise pile up in memory and on disk (one per notification).
 */
function pruneExpiredLocks(now: number, windowMs: number): void {
  for (const [key, timestamp] of recentDeliveriesCache) {
    if (now - timestamp >= windowMs) {
      recentDeliveriesCache.delete(key);
    }
  }

  // Other windows may use a longer dedup window, so only remove files that are clearly old
  const maxAgeMs = Math.max(windowMs, STALE_LOCK_MIN_AGE_MS);
  try {
    const locksDir = getLocksDir();
    for (const file of fs.readdirSync(locksDir)) {
      const lockFile = path.join(locksDir, file);
      try {
        if (now - fs.statSync(lockFile).mtimeMs > maxAgeMs) {
          fs.unlinkSync(lockFile);
        }
      } catch {
        // Another window may have removed it already
      }
    }
  } catch {
    // Directory does not exist yet
  }
}

/**
 * Gives the lock back when nothing was delivered, so that a retry is not mistaken for a duplicate.
 */
function releaseDeliveryLock(key: string): void {
  recentDeliveriesCache.delete(key);
  try {
    fs.unlinkSync(getLockFile(key));
  } catch {
    // ignore
  }
}

/**
 * Atomically checks and acquires a delivery lock for a notification across all running IDE windows.
 * Uses atomic OS-level file creation (O_CREAT | O_EXCL) to guarantee that even if multiple windows
 * fire concurrently at the exact same millisecond, only ONE window succeeds in acquiring the lock.
 */
function tryAcquireDeliveryLock(key: string, windowSeconds: number): boolean {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;

  pruneExpiredLocks(now, windowMs);

  // 1. Check in-memory cache first
  const memoryTimestamp = recentDeliveriesCache.get(key);
  if (memoryTimestamp && now - memoryTimestamp < windowMs) {
    return false;
  }

  const locksDir = getLocksDir();
  if (!fs.existsSync(locksDir)) {
    try {
      fs.mkdirSync(locksDir, { recursive: true });
    } catch {
      // ignore
    }
  }

  const lockFile = getLockFile(key);

  // 2. Check if lock file exists and is still within the dedup window
  try {
    if (fs.existsSync(lockFile)) {
      const stat = fs.statSync(lockFile);
      if (now - stat.mtimeMs < windowMs) {
        recentDeliveriesCache.set(key, stat.mtimeMs);
        return false;
      }
      // Stale lock beyond window, remove it
      fs.unlinkSync(lockFile);
    }
  } catch {
    // Ignore stat/unlink errors
  }

  // 3. Atomically create the lock file using exclusive flag 'wx' (O_CREAT | O_EXCL)
  try {
    const fd = fs.openSync(lockFile, 'wx');
    fs.writeSync(fd, String(now));
    fs.closeSync(fd);
    recentDeliveriesCache.set(key, now);
    return true; // Lock successfully acquired!
  } catch (err: any) {
    if (err.code === 'EEXIST') {
      // Another IDE window claimed this exact notification at the exact same moment
      recentDeliveriesCache.set(key, now);
      return false;
    }
    // Filesystem error fallback: allow send
    return true;
  }
}

/**
 * Clears deduplication cache manually.
 */
export function clearDedupCache(): void {
  recentDeliveriesCache.clear();
  const locksDir = getLocksDir();
  try {
    if (fs.existsSync(locksDir)) {
      const files = fs.readdirSync(locksDir);
      for (const file of files) {
        try {
          fs.unlinkSync(path.join(locksDir, file));
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
}

/**
 * Sends a single HTTP request to ntfy.
 */
async function sendSingleNtfyRequest(
  payload: NtfyPayload,
  config: AgentNtfyConfig,
  resolvedTitle: string
): Promise<boolean> {
  const serverUrl = config.serverUrl;
  const topic = config.topic;
  const authToken = config.authToken;
  const defaultPriority = config.defaultPriority;

  const title = resolvedTitle.replace(/[\r\n]+/g, ' ').trim();
  const priority = payload.priority || defaultPriority;
  const tags = payload.tags && payload.tags.length > 0 ? payload.tags : ['robot', 'white_check_mark'];

  const headers: Record<string, string> = {
    'Title': encodeHeaderValue(title),
    'Priority': String(priority),
    'Tags': encodeHeaderValue(tags.join(',')),
    'Markdown': 'yes',
    'Content-Type': 'text/plain; charset=utf-8'
  };

  const clickUrl = payload.clickUrl || config.clickActionUrl;
  if (clickUrl) {
    headers['Click'] = encodeClickUrl(clickUrl);
  }

  if (payload.actions && payload.actions.length > 0) {
    const actionStrings = payload.actions.map((act) => {
      const parts = [act.action, act.label, act.url || ''];
      if (act.clear) {
        parts.push('clear=true');
      }
      return parts.join(', ');
    });
    headers['Actions'] = encodeHeaderValue(actionStrings.join('; '));
  }

  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }

  const targetUrl = `${serverUrl}/${encodeURIComponent(topic)}`;

  try {
    logInfo(`Disparando notificacao push para: ${targetUrl} (Titulo: "${title}")`);
    const response = await fetch(targetUrl, {
      method: 'POST',
      body: payload.message,
      headers,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status} ${response.statusText}${errText ? `: ${errText}` : ''}`);
    }

    logInfo(`Notificacao entregue com sucesso via ntfy (200 OK) para "${topic}"`);
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logError(`Falha ao enviar push para ${targetUrl}:`, message);
    vscode.window.showErrorMessage(
      vscode.l10n.t('Agent Notify - Failed to send push ({0}): {1}', targetUrl, message)
    );
    return false;
  }
}

/**
 * Dispatches a push notification to the configured ntfy topic.
 * Long messages exceeding MAX_NOTIFICATION_CHUNK_BYTES are automatically split at paragraph
 * or sentence boundaries and delivered sequentially as numbered parts (e.g. "Title (1/2)").
 */
export async function sendNtfyNotification(
  payload: NtfyPayload,
  customConfig?: AgentNtfyConfig,
  force = false
): Promise<boolean> {
  const config = customConfig || getConfig();
  const topic = config.topic;

  if (!topic) {
    const configTopicBtn = vscode.l10n.t('Configure Topic');
    const laterBtn = vscode.l10n.t('Later');
    const action = await vscode.window.showWarningMessage(
      vscode.l10n.t('Agent Notify: No topic configured. Would you like to set the topic now?'),
      configTopicBtn,
      laterBtn
    );
    if (action === configTopicBtn) {
      vscode.commands.executeCommand('agentNotify.setTopic');
    }
    return false;
  }

  const key = getPayloadKey(payload);

  // Atomic cross-window check & claim: guarantees only ONE IDE window dispatches even in concurrent races
  const useLock = !force && config.dedupWindowSeconds > 0;
  if (useLock) {
    if (!tryAcquireDeliveryLock(key, config.dedupWindowSeconds)) {
      logInfo(`Notificacao duplicada suprimida por lock entre janelas (janela: ${config.dedupWindowSeconds}s): "${payload.title || ''}"`);
      return true;
    }
  }

  const rawTitle = payload.title || vscode.l10n.t('Agent Finished Task');
  const baseTitle = rawTitle.replace(/[\r\n]+/g, ' ').trim();

  const chunks = splitMessageIntoParagraphChunks(payload.message);
  if (chunks.length > 1) {
    logInfo(
      `Dividindo mensagem longa (${payload.message.length} caracteres) em ${chunks.length} partes por quebra de paragrafo.`
    );
  }

  let deliveredCount = 0;
  for (let i = 0; i < chunks.length; i++) {
    const partTitle = chunks.length > 1 ? `${baseTitle} (${i + 1}/${chunks.length})` : baseTitle;
    if (await sendSingleNtfyRequest({ ...payload, message: chunks[i] }, config, partTitle)) {
      deliveredCount++;
    }

    // Delay 250ms between parts to guarantee delivery order on ntfy mobile apps
    if (i < chunks.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  if (deliveredCount === 0) {
    if (useLock) {
      releaseDeliveryLock(key);
    }
    return false;
  }

  vscode.window.setStatusBarMessage(
    chunks.length > 1
      ? `$(broadcast) Agent Notify: ${vscode.l10n.t('{0} ({1} parts)', baseTitle, chunks.length)}`
      : `$(broadcast) Agent Notify: ${baseTitle}`,
    4000
  );
  return deliveredCount === chunks.length;
}
