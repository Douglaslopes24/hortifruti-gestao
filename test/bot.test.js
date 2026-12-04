import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processar, lerItem, acharProduto } from '../src/bot.js';

const ctx = (extra = {}) => ({
  loja: 'Hortifruti Teste', aberto: true, entrega: true, taxaEntrega: 5, pedidoMinimo: 0,
  produtos: [
    { id: 'p1', nome: 'Tomate', un: 'kg', preco: 8, estoque: 50, ativo: true },
    { id: 'p2', nome: 'Alface crespa', un: 'maço', preco: 3.5, estoque: 20, ativo: true },
    { id: 'p3', nome: 'Banana prata', un: 'kg', preco: 7, estoque: 10, ativo: true },
    { id: 'p4', nome: 'Cebola', un: 'kg', preco: 5, estoque: 0, ativo: true },
  ],
  cliente: null, ...extra,
});

function conversa(msgs, c = ctx()) {
  let est; let r;
  for (const m of msgs) { r = processar(est, m, c); est = r.estado; }
  return r;
}

test('acha produto pelo nome sem acento e no plural', () => {
  const ps = ctx().produtos;
  assert.equal(acharProduto('tomates', ps).p.id, 'p1');
  assert.equal(acharProduto('ALFACE', ps).p.id, 'p2');
  assert.equal(acharProduto('banana', ps).p.id, 'p3');
});

test('lê quantidades em vários formatos', () => {
  const c = ctx();
  const a = lerItem('1,5 kg de tomate', c); assert.equal(a.p.id, 'p1'); assert.equal(a.qtd, 1.5);
  const b = lerItem('2 alface', c); assert.equal(b.p.id, 'p2'); assert.equal(b.qtd, 2);
  const d = lerItem('500g de banana', c); assert.equal(d.p.id, 'p3'); assert.equal(d.qtd, 0.5);
  const e = lerItem('quero 3 tomate', c); assert.equal(e.p.id, 'p1'); assert.equal(e.qtd, 3);
});

test('primeira mensagem já com itens monta o carrinho', () => {
  const r = processar(undefined, 'oi, quero 2kg de tomate', ctx());
  assert.equal(r.estado.etapa, 'carrinho');
  assert.equal(r.estado.itens.length, 1);
  assert.equal(r.estado.itens[0].qtd, 2);
  assert.ok(r.respostas.some((x) => x.includes('Produtos de hoje')));
});

test('produto sem estoque não aparece no catálogo', () => {
  const r = processar(undefined, 'oi', ctx());
  assert.ok(!r.respostas.join('\n').includes('Cebola'));
});

test('pedido completo com entrega e troco', () => {
  const r = conversa(['oi', '3 2', 'alface 1', 'fechar', '1', 'Rua das Flores, 123, Centro', '2', '50', '1']);
  assert.ok(r.pedido, 'gerou pedido');
  const p = r.pedido;
  assert.equal(p.entrega, 'entrega');
  assert.equal(p.forma, 'Dinheiro');
  assert.equal(p.troco, 50);
  assert.equal(p.taxa, 5);
  assert.equal(p.itens.length, 2);
  assert.equal(p.total, 2 * 8 + 3.5 + 5);
  assert.equal(r.estado.etapa, 'inicio');
});

test('fiado só aparece para cliente liberado', () => {
  const sem = conversa(['oi', '1 1', 'fechar', '2']);
  assert.ok(!sem.respostas.join('\n').includes('Fiado'));
  const com = conversa(['oi', '1 1', 'fechar', '2'], ctx({ cliente: { id: 'k1', nome: 'Maria Silva', podeFiado: true, end: '' } }));
  assert.ok(com.respostas.join('\n').includes('Fiado'));
});

test('loja fechada responde a mensagem de fechado', () => {
  const r = processar(undefined, 'oi', ctx({ aberto: false, msgFechado: 'Fechado hoje' }));
  assert.deepEqual(r.respostas, ['Fechado hoje']);
});

test('pedir atendente pausa o robô', () => {
  const r = conversa(['oi', 'atendente']);
  assert.equal(r.chamarAtendente, true);
  const r2 = processar(r.estado, 'tem manga?', ctx());
  assert.equal(r2.respostas.length, 0);
});

test('pedido mínimo é respeitado', () => {
  const r = conversa(['oi', '2 1', 'fechar'], ctx({ pedidoMinimo: 20 }));
  assert.ok(r.respostas[0].includes('pedido mínimo'));
});

test('remover item do carrinho', () => {
  const r = conversa(['oi', '1 1', '2 1', 'remover 1']);
  assert.equal(r.estado.itens.length, 1);
  assert.equal(r.estado.itens[0].pid, 'p3'); // catálogo em ordem alfabética: 1 alface, 2 banana
});
