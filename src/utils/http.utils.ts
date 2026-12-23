/**
 * Safely encodes an HTTP header value using RFC 2047 (MIME encoded-word UTF-8 base64)
 * if it contains characters outside the standard printable ASCII range (e.g. emojis or accented characters).
 * 
 * Standard HTTP headers in the Fetch API require ByteString (char codes <= 255).
 * Non-ASCII characters (such as emojis with code units > 255) cause:
 * "TypeError: Cannot convert argument to a ByteString because the character at index X has a value of ... which is greater than 255".
 * 
 * ntfy natively supports RFC 2047 encoded headers.
 */
export function encodeHeaderValue(value: string): string {
  if (!value) {
    return value;
  }
  const sanitized = value.replace(/[\r\n]+/g, ' ').trim();
  if (/[^\x20-\x7E]/.test(sanitized)) {
    return `=?UTF-8?B?${Buffer.from(sanitized, 'utf-8').toString('base64')}?=`;
  }
  return sanitized;
}

/**
 * Normalizes a URL for the ntfy `Click` header. Unlike encodeURI, it does not re-encode
 * escapes that are already there ("%20" must not become "%2520").
 */
export function encodeClickUrl(value: string): string {
  const trimmed = value.trim();
  try {
    return new URL(trimmed).href;
  } catch {
    return encodeHeaderValue(trimmed);
  }
}

/**
 * Tells whether a request to the local webhook came from a local tool (curl, scripts, git hooks)
 * rather than from a web page open in the user's browser.
 *
 * Binding to 127.0.0.1 is not enough: any site can make the browser call localhost. Browsers always
 * send `Origin` on cross-origin POSTs, and checking `Host` stops DNS rebinding.
 */
export function isLocalToolRequest(headers: { host?: string; origin?: string }): boolean {
  if (headers.origin !== undefined) {
    return false;
  }
  const hostname = (headers.host || '').replace(/:\d+$/, '').toLowerCase();
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
}

/**
 * Maximum size in UTF-8 bytes per push notification chunk.
 * ntfy turns messages above 4096 bytes into an attachment, so the limit is on bytes, not characters.
 */
export const MAX_NOTIFICATION_CHUNK_BYTES = 3500;

/**
 * Returns how many UTF-16 units of `text` fit in `maxBytes`, never splitting a character in half.
 */
function prefixLengthWithinBytes(text: string, maxBytes: number): number {
  let bytes = 0;
  let length = 0;
  for (const char of text) {
    bytes += Buffer.byteLength(char);
    if (bytes > maxBytes && length > 0) {
      break;
    }
    length += char.length;
  }
  return length;
}

/**
 * Splits a long message into multiple chunks, breaking preferentially at paragraph boundaries (\n\n),
 * then single line breaks (\n), then sentence boundaries (. / ! / ?), and lastly word spaces.
 * This guarantees notifications are divided at natural paragraph/sentence breaks without cutting words.
 */
export function splitMessageIntoParagraphChunks(
  message: string,
  maxChunkBytes = MAX_NOTIFICATION_CHUNK_BYTES
): string[] {
  if (!message || Buffer.byteLength(message) <= maxChunkBytes) {
    return [message || ''];
  }

  const chunks: string[] = [];
  let remaining = message.trim();

  while (remaining.length > 0) {
    if (Buffer.byteLength(remaining) <= maxChunkBytes) {
      chunks.push(remaining);
      break;
    }

    const candidate = remaining.slice(0, prefixLengthWithinBytes(remaining, maxChunkBytes));
    const minAcceptableSplit = Math.floor(candidate.length * 0.35);
    let splitIndex = -1;

    // 1. Try paragraph break (\n\n)
    const lastParagraph = candidate.lastIndexOf('\n\n');
    if (lastParagraph >= minAcceptableSplit) {
      splitIndex = lastParagraph;
    }

    // 2. Try single newline (\n)
    if (splitIndex === -1) {
      const lastNewline = candidate.lastIndexOf('\n');
      if (lastNewline >= minAcceptableSplit) {
        splitIndex = lastNewline;
      }
    }

    // 3. Try sentence boundary (. / ! / ? followed by space)
    if (splitIndex === -1) {
      const sentenceMatch = candidate.match(/^[\s\S]*[.!?](?=\s)/);
      if (sentenceMatch && sentenceMatch[0].length >= minAcceptableSplit) {
        splitIndex = sentenceMatch[0].length;
      }
    }

    // 4. Try word boundary (space)
    if (splitIndex === -1) {
      const lastSpace = candidate.lastIndexOf(' ');
      if (lastSpace >= minAcceptableSplit) {
        splitIndex = lastSpace;
      }
    }

    // 5. Fallback hard cut
    if (splitIndex === -1) {
      splitIndex = candidate.length;
    }

    const chunk = remaining.slice(0, splitIndex).trim();
    if (chunk) {
      chunks.push(chunk);
    }
    remaining = remaining.slice(splitIndex).trim();
  }

  return chunks.length > 0 ? chunks : [message];
}
