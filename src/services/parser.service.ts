import { NtfyPayload } from './ntfy.service';
import { NtfyPriority } from '../config';

/**
 * Strips ANSI terminal escape codes from raw terminal streams.
 */
export function stripAnsi(text: string): string {
  // Matches ANSI escape codes like \x1b[31m, \x1b[0m, \x1b[2K, etc.
  return text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
}

/**
 * Classifies a status regardless of accents, case or brackets ("[Requer Atenção]", "requer atencao").
 */
function classifyStatus(status: string): 'blocked' | 'attention' | 'ok' {
  const normalized = status
    .normalize('NFD')
    .replace(/[\p{M}\[\]*_`]/gu, '')
    .trim()
    .toLowerCase();

  if (/^(bloquead|blocked|fail|falh|err)/.test(normalized)) return 'blocked';
  if (/^(requer atencao|atencao|warning|needs attention|requires attention)/.test(normalized)) return 'attention';
  return 'ok';
}

/**
 * Extracts and parses a <delivery_summary> block from input text.
 */
export function parseDeliverySummary(rawText: string, defaultPriority: NtfyPriority = 'default'): NtfyPayload | null {
  if (!rawText) return null;

  let textToParse = rawText;
  if (textToParse.includes('\\n') && textToParse.includes('delivery_summary')) {
    textToParse = textToParse.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\"/g, '"');
  }

  const cleanText = stripAnsi(textToParse);
  const regex = /<delivery_summary>((?:(?!<delivery_summary>)[\s\S])*?)<\/delivery_summary>/gi;
  
  // Find all matches and take the latest one (in case multiple summaries are in buffer)
  let lastMatch: RegExpExecArray | null = null;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(cleanText)) !== null) {
    lastMatch = match;
  }

  if (!lastMatch) return null;

  const content = lastMatch[1].trim();
  if (!content) return null;

  return parseSummaryContent(content, defaultPriority);
}

/**
 * Parses the internal content of a <delivery_summary> tag.
 */
export function parseSummaryContent(content: string, defaultPriority: NtfyPriority = 'default'): NtfyPayload {
  const lines = content.split(/\r?\n/);
  let title: string | undefined; // When absent, the sender falls back to a localized title
  let detectedStatus: string | null = null;
  let explicitPriority: NtfyPriority | null = null;
  const explicitTags: string[] = [];
  const bodyLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    // Check for title in line (Title: ... or Título: ...)
    const titleMatch = line.match(/^(?:Title|Título|Titulo):\s*(.+)$/i);
    if (titleMatch && (i === 0 || !title)) {
      title = titleMatch[1].replace(/^[#\s]+/, '').trim();
      continue;
    }

    // First line markdown heading like "# Fix user login"
    if (i === 0 && line.startsWith('#')) {
      title = line.replace(/^[#\s]+/, '').trim();
      continue;
    }

    // Check for Status line
    const statusMatch = line.match(/^(?:[-*]\s+)?Status:\s*(.+)$/i);
    if (statusMatch) {
      detectedStatus = statusMatch[1];
      bodyLines.push(line);
      continue;
    }

    // Check for explicit Priority tag
    const priorityMatch = line.match(/^Priority:\s*(min|low|default|high|urgent)$/i);
    if (priorityMatch) {
      explicitPriority = priorityMatch[1].toLowerCase() as NtfyPriority;
      continue;
    }

    // Check for explicit Tags line
    const tagsMatch = line.match(/^Tags:\s*(.+)$/i);
    if (tagsMatch) {
      tagsMatch[1].split(',').forEach((t) => {
        const cleaned = t.trim();
        if (cleaned) explicitTags.push(cleaned);
      });
      continue;
    }

    bodyLines.push(lines[i]);
  }

  // Determine priority and tags based on status/content if not explicitly overridden
  let priority: NtfyPriority = explicitPriority || defaultPriority;
  const tags: string[] = explicitTags.length > 0 ? explicitTags : ['robot'];

  // Without a Status line, an explicit "requer atenção" in the text still raises the priority
  const outcome =
    detectedStatus !== null
      ? classifyStatus(detectedStatus)
      : content.toLowerCase().includes('requer atenção')
        ? 'attention'
        : 'ok';

  if (outcome === 'blocked') {
    priority = 'urgent';
    tags.unshift('rotating_light', 'warning');
  } else if (outcome === 'attention') {
    if (priority !== 'urgent') {
      priority = 'high';
    }
    tags.unshift('warning');
  } else {
    // Default success or regular conclusion
    tags.unshift('white_check_mark');
  }

  // Remove duplicate tags
  const uniqueTags = Array.from(new Set(tags));

  let messageBody = bodyLines.join('\n').trim();

  // If message body is empty because only Title was inside, fallback
  if (!messageBody) {
    messageBody = content;
  }

  // Preserve complete message content (sendNtfyNotification will split into clean parts if needed)
  return {
    title,
    message: messageBody,
    priority,
    tags: uniqueTags
  };
}

/**
 * Stream buffer accumulator for streams where chunks arrive fragmented across TCP or terminal writes.
 */
export class StreamParser {
  private buffer = '';
  private readonly maxBufferSize: number;

  constructor(maxBufferSize = 64 * 1024) {
    this.maxBufferSize = maxBufferSize;
  }

  /**
   * Appends incoming chunk and checks if one or more full summaries are closed.
   * Returns parsed summaries and drains the buffer up to the last processed tag.
   */
  public pushChunk(chunk: string, defaultPriority: NtfyPriority = 'default'): NtfyPayload[] {
    this.buffer += stripAnsi(chunk);

    const summaries: NtfyPayload[] = [];
    const closeTagRegex = /<\/delivery_summary>/gi;
    let match: RegExpExecArray | null;

    let lastEndIndex = -1;

    while ((match = closeTagRegex.exec(this.buffer)) !== null) {
      const openTagIndex = this.buffer.toLowerCase().lastIndexOf('<delivery_summary>', match.index);
      if (openTagIndex !== -1 && openTagIndex < match.index) {
        const fullBlock = this.buffer.slice(openTagIndex, match.index + match[0].length);
        const parsed = parseDeliverySummary(fullBlock, defaultPriority);
        if (parsed) {
          summaries.push(parsed);
        }
      }
      lastEndIndex = match.index + match[0].length;
    }

    if (lastEndIndex !== -1) {
      // Discard processed data
      this.buffer = this.buffer.slice(lastEndIndex);
    } else if (this.buffer.length > this.maxBufferSize) {
      // Keep only recent tail to avoid memory leaks
      this.buffer = this.buffer.slice(this.buffer.length - Math.floor(this.maxBufferSize / 2));
    }

    return summaries;
  }

  public clear(): void {
    this.buffer = '';
  }
}

/**
 * Extracts a concise, human-readable title from markdown chat conclusion text, if there is one.
 */
export function extractChatTitle(content: string): string | undefined {
  const lines = content.trim().split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Markdown heading: # Title or ## Title
    if (trimmed.startsWith('#')) {
      const heading = trimmed.replace(/^[#\s]+/, '').trim();
      if (heading.length >= 3 && heading.length <= 60) {
        return heading;
      }
    }

    // Bold title at line beginning: **Title**: ...
    const boldMatch = trimmed.match(/^\*\*([^*]+)\*\*/);
    if (boldMatch && boldMatch[1].length <= 60) {
      return boldMatch[1].trim();
    }

    // Regular introductory sentence (skip quotes, lists, code fences)
    if (!trimmed.startsWith('-') && !trimmed.startsWith('*') && !trimmed.startsWith('>') && !trimmed.startsWith('`')) {
      if (trimmed.length <= 60) {
        return trimmed;
      }
      return trimmed.slice(0, 57) + '...';
    }
  }
  return undefined;
}

/**
 * Converts a raw final chat response from the agent into a clean push notification payload.
 * If an explicit <delivery_summary> block is embedded, it will be prioritized.
 * Otherwise, the authentic chat conclusion is dispatched directly.
 */
export function formatChatResponseAsNotification(
  chatContent: string,
  defaultPriority: NtfyPriority = 'default'
): NtfyPayload {
  const summaryPayload = parseDeliverySummary(chatContent, defaultPriority);
  if (summaryPayload) {
    return summaryPayload;
  }

  const cleanText = stripAnsi(chatContent).trim();
  const title = extractChatTitle(cleanText);

  // Preserve full chat conclusion (sendNtfyNotification will split into clean parts if needed)
  return {
    title,
    message: cleanText,
    priority: defaultPriority,
    tags: ['robot', 'white_check_mark']
  };
}
