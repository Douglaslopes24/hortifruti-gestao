import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { Cupom, cupomVenda, cupomPedido, Impressora } from '../src/impressora.js';

const loja = { nome: 'Hortifruti Teste', end: 'Rua A, 1', tel: '(11) 5555-0000', msg: 'Obrigado!' };
const venda = { num: 7, data: '2026-12-04T10:30', itens: [{ nome: 'Maçã gala', un: 'kg', qtd: 1.25, preco: 11.99, desc: 0 }], sub: 14.99, descG: 0, total: 14.99, pag: [{ forma: 'Dinheiro', valor: 14.99 }], receb: 20, troco: 5.01, por: 'Ana', st: 'ok' };

test('cupom usa a tabela de acentos, inicializa e corta o papel', () => {
  const b = cupomVenda(venda, loja, 'Maria', 48).bytes('cp850');
  assert.deepEqual([...b.subarray(0, 5)], [0x1b, 0x40, 0x1b, 0x74, 2]);
  assert.ok(b.includes(Buffer.from([0x1d, 0x56, 0x42, 0])), 'tem corte');
  assert.ok(b.includes(Buffer.from([0x87])), 'ç em CP850'); // "ç" de "Maçã"
});

test('linhas não passam da largura do papel', () => {
  for (const w of [32, 48]) {
    // Conta a largura real: com letra grande cada caractere ocupa duas colunas.
    const c = cupomVenda({ ...venda, obs: 'x '.repeat(80) }, { ...loja, nome: 'Hortifruti e Sacolão Bom Preço da Família' }, 'Cliente com nome bem comprido para testar quebra', w);
    let g = false;
    for (const x of c.p) { if (x.g !== undefined) g = !!x.g; if (x.t !== undefined) assert.ok(x.t.length - 1 <= (g ? w / 2 : w), `${w}: "${x.t}"`); }
  }
});

test('bip só vai quando a impressora tem buzzer', () => {
  const pd = { num: 3, data: '2026-12-04T10:00', nome: 'João', telefone: '11999990000', entrega: 'retirada', itens: [{ nome: 'Tomate', un: 'kg', qtd: 2, preco: 8 }], total: 16, forma: 'PIX' };
  const com = cupomPedido(pd, loja, 48).bytes('cp850', true);
  const sem = cupomPedido(pd, loja, 48).bytes('cp850', false);
  assert.ok(com.includes(Buffer.from([0x1b, 0x42, 3, 2])));
  assert.ok(!sem.includes(Buffer.from([0x1b, 0x42, 3, 2])));
});

test('envia para a impressora de rede (porta 9100)', async () => {
  const recebido = [];
  const srv = net.createServer((s) => s.on('data', (d) => recebido.push(d)));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const imp = new Impressora(() => ({ ativa: true, ip: '127.0.0.1', porta: srv.address().port }));
  const r = await imp.imprimir(new Cupom().t('teste'), 'teste');
  srv.close();
  assert.equal(r.ok, true);
  assert.ok(Buffer.concat(recebido).includes(Buffer.from('teste')));
});

test('impressora desligada devolve erro sem travar a fila', async () => {
  const imp = new Impressora(() => ({ ativa: true, ip: '127.0.0.1', porta: 1 }));
  const r = await imp.imprimir(new Cupom().t('x'), 'x');
  assert.equal(r.ok, false);
  assert.match(r.msg, /recusada|respondeu/);
});
