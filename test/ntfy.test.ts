import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { encodeHeaderValue, splitMessageIntoParagraphChunks } from '../src/utils/http.utils';

describe('ntfy Service Header Encoding Tests', () => {
  it('leaves standard ASCII text unchanged', () => {
    const original = 'Agent Notify: Build Finished';
    assert.strictEqual(encodeHeaderValue(original), original);
  });

  it('encodes emojis (surrogate pairs > 255) using RFC 2047 base64', () => {
    const withEmoji = 'Agent Finished: 🚀 Deploy OK';
    const encoded = encodeHeaderValue(withEmoji);
    assert.ok(encoded.startsWith('=?UTF-8?B?'));
    assert.ok(encoded.endsWith('?='));

    // Headers constructor must not throw ByteString error
    assert.doesNotThrow(() => {
      new Headers({ Title: encoded });
    });

    // Decoding base64 should restore the original text
    const base64Content = encoded.slice(10, -2);
    const decoded = Buffer.from(base64Content, 'base64').toString('utf-8');
    assert.strictEqual(decoded, withEmoji);
  });

  it('encodes accented characters and prevents ByteString errors', () => {
    const text = 'Demanda Concluída com Sucesso & Atenção';
    const encoded = encodeHeaderValue(text);
    assert.ok(encoded.startsWith('=?UTF-8?B?'));

    assert.doesNotThrow(() => {
      new Headers({ Title: encoded });
    });

    const base64Content = encoded.slice(10, -2);
    const decoded = Buffer.from(base64Content, 'base64').toString('utf-8');
    assert.strictEqual(decoded, text);
  });

  it('sanitizes line breaks to prevent header injection', () => {
    const text = "Title with\r\nnewlines and 🤖 emoji";
    const encoded = encodeHeaderValue(text);
    assert.ok(!encoded.includes('\r'));
    assert.ok(!encoded.includes('\n'));

    assert.doesNotThrow(() => {
      new Headers({ Title: encoded });
    });
  });

  it('handles empty or blank values safely', () => {
    assert.strictEqual(encodeHeaderValue(''), '');
  });
});

describe('Message Splitting by Paragraph Tests', () => {
  it('does not split messages below the chunk limit', () => {
    const shortMessage = 'Mensagem curta que cabe perfeitamente em uma única notificação push.';
    const chunks = splitMessageIntoParagraphChunks(shortMessage, 100);
    assert.strictEqual(chunks.length, 1);
    assert.strictEqual(chunks[0], shortMessage);
  });

  it('splits long messages preferentially at paragraph boundaries (\\n\\n)', () => {
    const p1 = 'Primeiro parágrafo contendo informações detalhadas da tarefa.';
    const p2 = 'Segundo parágrafo explicando as decisões tomadas e os arquivos alterados.';
    const p3 = 'Terceiro parágrafo com as conclusões e status final da demanda.';
    const fullMessage = `${p1}\n\n${p2}\n\n${p3}`;

    // Max chunk limit of 90 characters
    const chunks = splitMessageIntoParagraphChunks(fullMessage, 90);
    assert.strictEqual(chunks.length, 3);
    assert.strictEqual(chunks[0], p1);
    assert.strictEqual(chunks[1], p2);
    assert.strictEqual(chunks[2], p3);
  });

  it('falls back to single newlines if paragraphs exceed limit', () => {
    const l1 = '- Item 1: Migração concluída com sucesso';
    const l2 = '- Item 2: Testes unitários passaram sem erros';
    const l3 = '- Item 3: Documentação técnica atualizada';
    const fullMessage = `${l1}\n${l2}\n${l3}`;

    const chunks = splitMessageIntoParagraphChunks(fullMessage, 60);
    assert.ok(chunks.length >= 2);
    // Neither chunk cuts in the middle of a word
    for (const chunk of chunks) {
      assert.ok(!chunk.endsWith('-'));
    }
  });

  it('preserves all information when chunks are inspected', () => {
    const paragraphs = [
      'Resumo da entrega do agente autônomo.',
      'Foram corrigidos os problemas de cabeçalhos HTTP.',
      'Também foi adicionado suporte a divisão de mensagens longas.',
      'Tudo funcionando em conformidade com o padrão ntfy.'
    ];
    const full = paragraphs.join('\n\n');
    const chunks = splitMessageIntoParagraphChunks(full, 120);
    assert.ok(chunks.length > 1);
    for (const p of paragraphs) {
      assert.ok(chunks.some(c => c.includes(p)));
    }
  });

  it('respects the ntfy limit in bytes, not characters', () => {
    const chunks = splitMessageIntoParagraphChunks('日本語テスト。\n'.repeat(1500));
    for (const chunk of chunks) {
      assert.ok(Buffer.byteLength(chunk) <= 4096);
    }
  });

  it('never splits an emoji in half when there is no natural break', () => {
    const message = '🚀'.repeat(100);
    const chunks = splitMessageIntoParagraphChunks(message, 50);
    assert.ok(chunks.length > 1);
    assert.strictEqual(chunks.join(''), message);
    for (const chunk of chunks) {
      assert.match(chunk, /^(?:🚀)+$/u);
    }
  });
});
