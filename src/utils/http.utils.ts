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
 * Maximum character length per push notification chunk.
 * ntfy allows up to 4096 bytes per message before converting to an attachment.
 * Keeping chunks around 3500 chars leaves ample headroom for multi-byte UTF-8 characters and headers.
 */
export const MAX_NOTIFICATION_CHUNK_LENGTH = 3500;

/**
 * Splits a long message into multiple chunks, breaking preferentially at paragraph boundaries (\n\n),
 * then single line breaks (\n), then sentence boundaries (. / ! / ?), and lastly word spaces.
 * This guarantees notifications are divided at natural paragraph/sentence breaks without cutting words.
 */
export function splitMessageIntoParagraphChunks(
  message: string,
  maxChunkLength = MAX_NOTIFICATION_CHUNK_LENGTH
): string[] {
  if (!message || message.length <= maxChunkLength) {
    return [message || ''];
  }

  const chunks: string[] = [];
  let remaining = message.trim();

  while (remaining.length > 0) {
    if (remaining.length <= maxChunkLength) {
      chunks.push(remaining);
      break;
    }

    const candidate = remaining.slice(0, maxChunkLength);
    const minAcceptableSplit = Math.floor(maxChunkLength * 0.35);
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
      splitIndex = maxChunkLength;
    }

    const chunk = remaining.slice(0, splitIndex).trim();
    if (chunk) {
      chunks.push(chunk);
    }
    remaining = remaining.slice(splitIndex).trim();
  }

  return chunks.length > 0 ? chunks : [message];
}
