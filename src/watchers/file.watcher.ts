import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as vscode from 'vscode';
import { parseDeliverySummary, formatChatResponseAsNotification } from '../services/parser.service';
import { sendNtfyNotification } from '../services/ntfy.service';
import { getConfig } from '../config';
import { logInfo, logWarn, logError } from '../services/logger.service';

const MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024; // 2MB limit for summary scans

/**
 * Monitors workspace files and agent logs for <delivery_summary> tags.
 */
export class FileWatcher implements vscode.Disposable {
  private disposables: vscode.Disposable[] = [];
  private externalWatchers: fs.FSWatcher[] = [];
  private debounceTimers = new Map<string, NodeJS.Timeout>();
  private lastSeenStepPerFile = new Map<string, number>();
  private pollerIntervals: NodeJS.Timeout[] = [];

  constructor() {
    this.init();
  }

  private init(): void {
    const config = getConfig();
    if (!config.enableFileWatcher) {
      return;
    }

    const patterns = config.fileWatchPatterns;
    for (const pattern of patterns) {
      try {
        const watcher = vscode.workspace.createFileSystemWatcher(pattern);

        watcher.onDidChange((uri) => this.scheduleFileScan(uri));
        watcher.onDidCreate((uri) => this.scheduleFileScan(uri));

        this.disposables.push(watcher);
      } catch (err) {
        logError(`Erro ao criar watcher para padrao "${pattern}":`, err);
      }
    }

    // Also monitor when documents are saved in the editor
    const saveListener = vscode.workspace.onDidSaveTextDocument((doc) => {
      if (!patterns.some((pattern) => vscode.languages.match({ pattern }, doc) > 0)) {
        return;
      }
      this.scanTextContent(doc.getText(), doc.fileName);
    });
    this.disposables.push(saveListener);

    // Also monitor Antigravity IDE agent conversation transcripts
    this.initExternalAgentWatchers();
  }

  private scheduleFileScan(uri: vscode.Uri): void {
    const key = uri.toString();
    const existing = this.debounceTimers.get(key);
    if (existing) {
      clearTimeout(existing);
    }

    const timer = setTimeout(async () => {
      this.debounceTimers.delete(key);
      await this.scanFile(uri);
    }, 300);

    this.debounceTimers.set(key, timer);
  }

  private async scanFile(uri: vscode.Uri): Promise<void> {
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      if (stat.size > MAX_FILE_SIZE_BYTES || stat.size === 0) {
        return;
      }

      const fileBytes = await vscode.workspace.fs.readFile(uri);
      const text = new TextDecoder('utf-8').decode(fileBytes);
      await this.scanTextContent(text, uri.fsPath);
    } catch {
      // Ignore reading errors for transient or deleted files
    }
  }

  private getBrainDirs(): string[] {
    const candidates = [
      path.join(os.homedir(), '.gemini', 'antigravity', 'brain'),
      path.join(os.homedir(), '.gemini', 'antigravity-ide', 'brain')
    ];
    return candidates.filter((dir) => fs.existsSync(dir));
  }

  private resolveTranscriptPath(filePath: string): string {
    if (filePath.endsWith('transcript.jsonl')) {
      const fullPath = filePath.replace(/transcript\.jsonl$/, 'transcript_full.jsonl');
      if (fs.existsSync(fullPath)) {
        return fullPath;
      }
    }
    return filePath;
  }

  private initExternalAgentWatchers(): void {
    try {
      const brainDirs = this.getBrainDirs();
      if (brainDirs.length === 0) {
        return;
      }

      for (const brainDir of brainDirs) {
        // Initialize baseline step_index for all existing transcript files to prevent re-notifying history
        this.initializeTranscriptBaselines(brainDir);

        // Periodic poller every 2 seconds: guarantees detection even if inotify drops an event or is unavailable
        const poller = setInterval(() => {
          this.checkActiveTranscripts(brainDir);
        }, 2000);
        this.pollerIntervals.push(poller);
        this.watchBrainDir(brainDir);

        logInfo(`Monitor de transcricoes do Antigravity IDE ativo em ${brainDir}`);
      }
    } catch (err) {
      logWarn('Nao foi possivel iniciar watcher em Antigravity brainDir:', err);
    }
  }

  /**
   * Recursive inotify watcher on the brain directory. Failing here is not fatal, the poller still runs:
   * older hosts (Node < 20) have no recursive watch on Linux, and the system may run out of inotify watches.
   */
  private watchBrainDir(brainDir: string): void {
    try {
      const watcher = fs.watch(brainDir, { recursive: true }, (_eventType, filename) => {
        if (!filename || !filename.endsWith('.jsonl') || !filename.includes('transcript')) {
          return;
        }
        const fullPath = path.isAbsolute(filename) ? filename : path.join(brainDir, filename);
        this.scheduleExternalFileScan(fullPath);
      });
      // Without a listener, an 'error' event would crash the extension host
      watcher.on('error', (err) => logWarn(`Watcher de ${brainDir} falhou, seguindo so com o poller:`, err));
      this.externalWatchers.push(watcher);
    } catch (err) {
      logWarn(`fs.watch indisponivel em ${brainDir}, seguindo so com o poller:`, err);
    }
  }

  private initializeTranscriptBaselines(brainDir: string): void {
    try {
      const entries = fs.readdirSync(brainDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const fullTranscript = path.join(brainDir, entry.name, '.system_generated', 'logs', 'transcript_full.jsonl');
        const compactTranscript = path.join(brainDir, entry.name, '.system_generated', 'logs', 'transcript.jsonl');
        const transcriptPath = fs.existsSync(fullTranscript) ? fullTranscript : compactTranscript;
        if (fs.existsSync(transcriptPath)) {
          const maxStep = this.findMaxStepIndexInTranscript(transcriptPath);
          this.lastSeenStepPerFile.set(transcriptPath, maxStep);
        }
      }
    } catch {
      // Ignore directory read errors
    }
  }

  private checkActiveTranscripts(brainDir: string): void {
    try {
      const entries = fs.readdirSync(brainDir, { withFileTypes: true });
      const now = Date.now();

      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const fullTranscript = path.join(brainDir, entry.name, '.system_generated', 'logs', 'transcript_full.jsonl');
        const compactTranscript = path.join(brainDir, entry.name, '.system_generated', 'logs', 'transcript.jsonl');
        const transcriptPath = fs.existsSync(fullTranscript) ? fullTranscript : compactTranscript;
        if (!fs.existsSync(transcriptPath)) continue;

        const stat = fs.statSync(transcriptPath);
        // Only inspect files touched in the last 15 seconds
        if (now - stat.mtimeMs < 15000) {
          this.scheduleExternalFileScan(transcriptPath);
        }
      }
    } catch {
      // Ignore background check errors
    }
  }

  private findMaxStepIndexInTranscript(filePath: string): number {
    try {
      if (!fs.existsSync(filePath)) return 0;
      const stat = fs.statSync(filePath);
      if (stat.size === 0) return 0;

      const bytesToRead = Math.min(stat.size, 128 * 1024);
      const buffer = Buffer.alloc(bytesToRead);
      const fd = fs.openSync(filePath, 'r');
      try {
        fs.readSync(fd, buffer, 0, bytesToRead, stat.size - bytesToRead);
      } finally {
        fs.closeSync(fd);
      }

      let text = buffer.toString('utf-8');
      // Drop partial line at start if read from offset to preserve UTF-8 boundary
      if (stat.size > bytesToRead) {
        const firstNewline = text.indexOf('\n');
        if (firstNewline !== -1) {
          text = text.slice(firstNewline + 1);
        }
      }

      const lines = text.trim().split(/\r?\n/);
      let maxStep = 0;
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const obj = JSON.parse(lines[i]);
          if (typeof obj.step_index === 'number' && obj.step_index > maxStep) {
            maxStep = obj.step_index;
          }
        } catch {
          // Skip partial line at chunk boundary
        }
      }
      return maxStep;
    } catch {
      return 0;
    }
  }

  private scheduleExternalFileScan(rawFilePath: string): void {
    const filePath = this.resolveTranscriptPath(rawFilePath);
    const existing = this.debounceTimers.get(filePath);
    if (existing) {
      clearTimeout(existing);
    }

    const timer = setTimeout(async () => {
      this.debounceTimers.delete(filePath);
      await this.scanExternalFile(filePath);
    }, 800);

    this.debounceTimers.set(filePath, timer);
  }

  private async scanExternalFile(rawFilePath: string): Promise<void> {
    try {
      const filePath = this.resolveTranscriptPath(rawFilePath);
      if (!fs.existsSync(filePath)) return;
      const stat = fs.statSync(filePath);
      if (stat.size === 0) return;

      const bytesToRead = Math.min(stat.size, 512 * 1024);
      const buffer = Buffer.alloc(bytesToRead);
      const fd = fs.openSync(filePath, 'r');
      try {
        fs.readSync(fd, buffer, 0, bytesToRead, stat.size - bytesToRead);
      } finally {
        fs.closeSync(fd);
      }

      let text = buffer.toString('utf-8');
      // If reading from an offset inside the file, drop the incomplete first line
      // to ensure all lines start on a valid, uncorrupted UTF-8 character boundary.
      if (stat.size > bytesToRead) {
        const firstNewline = text.indexOf('\n');
        if (firstNewline !== -1) {
          text = text.slice(firstNewline + 1);
        }
      }

      const config = getConfig();

      // Handle Antigravity JSONL transcripts with strict step index progression
      if (filePath.endsWith('.jsonl') || filePath.includes('transcript')) {
        // When the full transcript shows up later, continue from the baseline of the compact one
        const compactPath = filePath.replace(/transcript_full\.jsonl$/, 'transcript.jsonl');
        const lastSeenStep =
          this.lastSeenStepPerFile.get(filePath) ?? this.lastSeenStepPerFile.get(compactPath) ?? 0;
        let maxStepFound = lastSeenStep;

        const lines = text.trim().split(/\r?\n/);
        const newCompletions: Array<{ step: number; content: string }> = [];

        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          try {
            const obj = JSON.parse(line);
            if (typeof obj.step_index === 'number') {
              if (obj.step_index > maxStepFound) {
                maxStepFound = obj.step_index;
              }

              // ONLY inspect new steps strictly greater than our last processed step
              if (obj.step_index > lastSeenStep) {
                // Check if this step is the MODEL's user-facing final chat response
                // (no tool calls, status DONE, content is a non-empty string)
                const isFinalResponse =
                  obj.source === 'MODEL' &&
                  obj.type === 'PLANNER_RESPONSE' &&
                  obj.status === 'DONE' &&
                  (!obj.tool_calls || (Array.isArray(obj.tool_calls) && obj.tool_calls.length === 0)) &&
                  typeof obj.content === 'string' &&
                  obj.content.trim().length > 0;

                if (isFinalResponse) {
                  newCompletions.push({ step: obj.step_index, content: obj.content });
                }
              }
            }
          } catch {
            // Partial JSON line at chunk boundary, ignore
          }
        }

        // Always update baseline to the highest step found
        this.lastSeenStepPerFile.set(filePath, maxStepFound);

        // If a new model final response appeared, dispatch the authentic chat conclusion
        if (newCompletions.length > 0) {
          const latest = newCompletions[newCompletions.length - 1];
          const payload = formatChatResponseAsNotification(latest.content, config.defaultPriority);
          if (payload) {
            logInfo(`Conclusao final do agente detectada no step ${latest.step} em ${filePath}: "${payload.title || ''}"`);
            await sendNtfyNotification(payload);
          }
        }

        // Never fall back to scanTextContent for JSONL transcripts
        return;
      }

      // Workspace document fallback (markdown, log files, etc.)
      await this.scanTextContent(text, filePath);
    } catch {
      // Ignore reading errors on busy files
    }
  }

  private async scanTextContent(text: string, sourceName?: string): Promise<void> {
    if (!text.includes('delivery_summary')) {
      return;
    }

    const config = getConfig();
    const payload = parseDeliverySummary(text, config.defaultPriority);
    if (payload) {
      logInfo(`Resumo interceptado em ${sourceName || 'documento'}: "${payload.title || ''}"`);
      await sendNtfyNotification(payload);
    }
  }

  public dispose(): void {
    for (const poller of this.pollerIntervals) {
      clearInterval(poller);
    }
    this.pollerIntervals = [];

    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();

    this.externalWatchers.forEach((w) => {
      try {
        w.close();
      } catch {
        // Ignore
      }
    });
    this.externalWatchers = [];

    this.disposables.forEach((d) => d.dispose());
    this.disposables = [];
  }
}
