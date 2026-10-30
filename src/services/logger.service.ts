import * as vscode from 'vscode';

let channel: vscode.OutputChannel | null = null;

export function getOutputChannel(): vscode.OutputChannel {
  if (!channel) {
    channel = vscode.window.createOutputChannel('Agent Notify');
  }
  return channel;
}

export function logInfo(message: string): void {
  const ts = new Date().toLocaleTimeString();
  const line = `[${ts}] [INFO] ${message}`;
  console.log(line);
  try {
    getOutputChannel().appendLine(line);
  } catch {
    // Ignore channel output errors
  }
}

export function logWarn(message: string, error?: unknown): void {
  const ts = new Date().toLocaleTimeString();
  const line = `[${ts}] [WARN] ${message}${error ? ` ${error}` : ''}`;
  console.warn(line);
  try {
    getOutputChannel().appendLine(line);
  } catch {
    // Ignore channel output errors
  }
}

export function logError(message: string, error?: unknown): void {
  const ts = new Date().toLocaleTimeString();
  const line = `[${ts}] [ERROR] ${message}${error ? ` ${error}` : ''}`;
  console.error(line);
  try {
    getOutputChannel().appendLine(line);
  } catch {
    // Ignore channel output errors
  }
}
