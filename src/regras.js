// Regras de negócio usadas pelo servidor (as mesmas da tela): estoque, contas e permissões.
import { num, r2, sum, hoje, dias } from './util.js';

export function estoques(A) {
  const st = {};
  for (const p of A.todos('produtos')) st[p.id] = { q: num(p.estIni), cq: num(p.estIni), cv: num(p.estIni) * num(p.custo) };
  const S = (id) => st[id] || (st[id] = { q: 0, cq: 0, cv: 0 });
  for (const c of A.vivos('compras')) if (c.st !== 'cancelada') for (const i of c.itens || []) { const s = S(i.pid); s.q += i.qtd; s.cq += i.qtd; s.cv += i.qtd * i.custo; }
  for (const m of A.vivos('movest')) { const s = S(m.pid); s.q += m.qtd; if (m.qtd > 0 && m.tipo === 'entrada' && m.custo) { s.cq += m.qtd; s.cv += m.qtd * m.custo; } }
  for (const v of A.vivos('vendas')) if (v.st !== 'cancelada') for (const i of v.itens || []) S(i.pid).q -= i.qtd;
  for (const k in st) { const s = st[k]; const p = A.get('produtos', k); s.cm = s.cq > 0 ? s.cv / s.cq : num(p && p.custo); s.q = Math.round(s.q * 1000) / 1000; }
  return st;
}

export function contaInfo(k, ref = hoje()) {
  const pago = r2(sum(k.pags || [], (p) => p.valor));
  const rest = r2(k.valor - pago);
  const st = k.st === 'cancelada' ? 'cancelada' : rest <= 0.004 ? 'paga' : k.venc < ref ? 'atrasada' : 'aberta';
  // Dias de atraso: em aberto conta até hoje; paga conta até o último pagamento.
  let atraso = 0;
  if (st === 'atrasada') atraso = dias(k.venc, ref);
  else if (st === 'paga' && (k.pags || []).length) {
    const ult = k.pags.map((p) => p.data).sort().pop();
    atraso = Math.max(0, dias(k.venc, ult));
  }
  return { pago, rest: Math.max(0, rest), st, atraso };
}

export function resumoCliente(A, cli) {
  const vendas = A.vivos('vendas').filter((v) => v.cli === cli.id).sort((a, b) => (a.data < b.data ? 1 : -1));
  const ok = vendas.filter((v) => v.st !== 'cancelada');
  const contas = A.vivos('contas').filter((k) => k.tipo === 'receber' && k.pessoa === cli.id).map((k) => ({ k, i: contaInfo(k) })).sort((a, b) => (a.k.venc < b.k.venc ? 1 : -1));
  const abertas = contas.filter((x) => x.i.st === 'aberta' || x.i.st === 'atrasada');
  const pagos = contas.filter((x) => x.i.st !== 'cancelada').flatMap(({ k }) => (k.pags || []).map((p) => ({ ...p, desc: k.desc, venc: k.venc, atraso: Math.max(0, dias(k.venc, p.data)) }))).sort((a, b) => (a.data < b.data ? 1 : -1));
  const pend = sum(abertas, (x) => x.i.rest);
  const atr = sum(abertas.filter((x) => x.i.st === 'atrasada'), (x) => x.i.rest);
  return {
    vendas, ok, contas, abertas, pagos, pend, atr,
    total: sum(ok, (v) => v.total),
    vista: sum(ok, (v) => sum((v.pag || []).filter((p) => p.forma !== 'Fiado'), (p) => p.valor)),
    prazo: sum(ok, (v) => sum((v.pag || []).filter((p) => p.forma === 'Fiado'), (p) => p.valor)),
    recebido: sum(pagos, (p) => p.valor),
    maiorAtraso: Math.max(0, ...abertas.map((x) => x.i.atraso)),
    atrasoMedio: pagos.length ? sum(pagos, (p) => p.atraso) / pagos.length : 0,
    ultima: ok.length ? ok[0].data : '',
  };
}

/**
 * O que cada perfil pode gravar. O servidor confere, não só a tela.
 * novo: só pode criar registros novos (não altera nem cancela os existentes).
 */
const PERM = {
  admin: '*',
  caixa: { vendas: 'tudo', contas: 'tudo', clientes: 'tudo', lanc: 'tudo', pedidos: 'tudo', movest: 'novo' },
  vendedor: { vendas: 'novo', contas: 'fiado', clientes: 'tudo', pedidos: 'tudo' },
};

export function podeGravar(papel, c, existente, doc) {
  if (c === 'usuarios' || c === 'aparelhos') return false; // só pelas rotas próprias
  const p = PERM[papel];
  if (!p) return false;
  if (p === '*') return true;
  const r = p[c];
  if (!r) return false;
  if (r === 'tudo') return true;
  if (r === 'novo') return !existente;
  if (r === 'fiado') return !existente && doc.tipo === 'receber' && doc.orig && doc.orig.t === 'venda';
  return false;
}

export const PAPEIS = ['admin', 'caixa', 'vendedor'];
