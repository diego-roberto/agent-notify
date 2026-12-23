import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import {
  stripAnsi,
  parseDeliverySummary,
  parseSummaryContent,
  StreamParser,
  formatChatResponseAsNotification,
  extractChatTitle
} from '../src/services/parser.service';

describe('Parser Service Tests', () => {
  it('strips ANSI color and control codes correctly', () => {
    const rawTerminal = '\x1b[32m<delivery_summary>\x1b[0m\r\n\x1b[1mTitle: Test ANSI\x1b[0m\r\n</delivery_summary>';
    const stripped = stripAnsi(rawTerminal);
    assert.strictEqual(stripped.includes('\x1b['), false);
    assert.ok(stripped.includes('<delivery_summary>'));
  });

  it('parses standard delivery_summary block with Sucesso', () => {
    const text = `
Algum log anterior do terminal...
<delivery_summary>
Title: Refatoração do módulo de autenticação
Status: Sucesso
- Migrado para JWT
- Arquivos: src/auth.ts
- Teste executado: npm test -> PASS
</delivery_summary>
Outro texto posterior...
    `;

    const parsed = parseDeliverySummary(text);
    assert.ok(parsed !== null);
    assert.strictEqual(parsed.title, 'Refatoração do módulo de autenticação');
    assert.strictEqual(parsed.priority, 'default');
    assert.ok(parsed.tags?.includes('white_check_mark'));
    assert.ok(parsed.message.includes('Migrado para JWT'));
  });

  it('sets urgent priority and warning tags for Bloqueado status', () => {
    const text = `
<delivery_summary>
Título: Falha na migração do banco
Status: Bloqueado
- Conexão recusada na porta 5432
- Requer verificação de credenciais
</delivery_summary>
    `;

    const parsed = parseDeliverySummary(text);
    assert.ok(parsed !== null);
    assert.strictEqual(parsed.title, 'Falha na migração do banco');
    assert.strictEqual(parsed.priority, 'urgent');
    assert.ok(parsed.tags?.includes('rotating_light'));
    assert.ok(parsed.tags?.includes('warning'));
  });

  it('sets high priority for Requer Atenção status', () => {
    const text = `
<delivery_summary>
Title: Testes com warnings
Status: Requer Atenção
- 3 deprecation warnings encontrados
</delivery_summary>
    `;

    const parsed = parseDeliverySummary(text);
    assert.ok(parsed !== null);
    assert.strictEqual(parsed.priority, 'high');
    assert.ok(parsed.tags?.includes('warning'));
  });

  it('handles fragmented stream chunks across buffer boundaries', () => {
    const parser = new StreamParser();

    // Chunk 1 has opening tag cut in half
    const chunk1 = 'Prefix text in agent output... <deliv';
    const res1 = parser.pushChunk(chunk1);
    assert.strictEqual(res1.length, 0);

    // Chunk 2 continues the tag and body
    const chunk2 = 'ery_summary>\nTitle: Chunked Stream Test\nStatus: Sucesso\n- Concluído com sucesso';
    const res2 = parser.pushChunk(chunk2);
    assert.strictEqual(res2.length, 0);

    // Chunk 3 closes the tag
    const chunk3 = '\n</delivery_summary>\nSubsequent agent output...';
    const res3 = parser.pushChunk(chunk3);
    assert.strictEqual(res3.length, 1);
    assert.strictEqual(res3[0].title, 'Chunked Stream Test');
    assert.ok(res3[0].message.includes('Concluído com sucesso'));
  });

  it('parses raw content without tags using parseSummaryContent', () => {
    const raw = `Title: Manual Alert
Status: Bloqueado
- Algum erro manual`;
    const payload = parseSummaryContent(raw);
    assert.strictEqual(payload.title, 'Manual Alert');
    assert.strictEqual(payload.priority, 'urgent');
  });

  it('parses delivery_summary from JSON-escaped string (transcript log)', () => {
    const jsonEscaped = '{"content":"<delivery_summary>\\nTitle: Transcript Delivery\\nStatus: Sucesso\\n- Linha salva em transcript.jsonl\\n</delivery_summary>"}';
    const payload = parseDeliverySummary(jsonEscaped);
    assert.ok(payload !== null);
    assert.strictEqual(payload.title, 'Transcript Delivery');
    assert.ok(payload.message.includes('Linha salva em transcript.jsonl'));
    assert.strictEqual(payload.priority, 'default');
  });

  it('correctly ignores preliminary inline mentions of <delivery_summary> in explanation text', () => {
    const mixedText = `
Texto explicativo mencionando o bloco \`<delivery_summary>\` antes de terminar.
Mais texto no meio falando sobre a tag <delivery_summary>...

---

<delivery_summary>
Title: Titulo Limpo Sem Lixo
Status: Sucesso
- Apenas o bloco real de entrega
- Sem texto explicativo previo
</delivery_summary>
`;
    const payload = parseDeliverySummary(mixedText);
    assert.ok(payload !== null);
    assert.strictEqual(payload.title, 'Titulo Limpo Sem Lixo');
    assert.ok(!payload.message.includes('Texto explicativo'));
    assert.ok(payload.message.includes('Apenas o bloco real de entrega'));
  });

  it('formats raw chat response without tags into an honest conclusion notification', () => {
    const rawChat = `### Diagnostico da Falha
Encontrei a causa raiz do problema no runtime.
O log foi ajustado e agora apenas a conclusao e enviada.`;
    const payload = formatChatResponseAsNotification(rawChat);
    assert.strictEqual(payload.title, 'Diagnostico da Falha');
    assert.ok(payload.message.includes('Encontrei a causa raiz do problema'));
    assert.strictEqual(payload.priority, 'default');
  });

  it('prioritizes explicit delivery_summary when present in chat response', () => {
    const chatWithSummary = `Tudo resolvido com sucesso!
<delivery_summary>
Title: Correcao de Watcher
Status: Sucesso
- Apenas o resumo estructurado
</delivery_summary>`;
    const payload = formatChatResponseAsNotification(chatWithSummary);
    assert.strictEqual(payload.title, 'Correcao de Watcher');
    assert.ok(payload.message.includes('Apenas o resumo estructurado'));
  });

  it('recognizes statuses without accents and with brackets', () => {
    const priorityOf = (status: string) => parseSummaryContent(`Title: X\nStatus: ${status}\n- item`).priority;
    assert.strictEqual(priorityOf('Requer Atencao'), 'high');
    assert.strictEqual(priorityOf('[Requer Atenção]'), 'high');
    assert.strictEqual(priorityOf('[Blocked]'), 'urgent');
    assert.strictEqual(priorityOf('Falhou'), 'urgent');
    assert.strictEqual(priorityOf('Sucesso'), 'default');
  });

  it('does not raise the priority of a success because of the body text', () => {
    const payload = parseSummaryContent('Title: X\nStatus: Sucesso\n- Nada mais requer atenção');
    assert.strictEqual(payload.priority, 'default');
    assert.ok(payload.tags?.includes('white_check_mark'));
  });

  it('leaves the title empty when there is none, so the sender can localize it', () => {
    assert.strictEqual(parseSummaryContent('- so um item').title, undefined);
    assert.strictEqual(extractChatTitle('- so um item'), undefined);
  });
});
