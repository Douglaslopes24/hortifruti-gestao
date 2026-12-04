// Impressão térmica ESC/POS por rede (porta 9100, padrão de Epson, Elgin, Bematech, Daruma, Tanca, Xprinter).
import net from 'node:net';
import { EventEmitter } from 'node:events';
import iconv from 'iconv-lite';
import { R, N, fdt, fd, limpo, extenso, r2, sum } from './util.js';

const ESC = 0x1b, GS = 0x1d;
// ESC t n: número da tabela de caracteres em cada modelo comum (padrão Epson).
const TABELAS = { cp850: 2, cp860: 3, cp437: 0, cp858: 19 };

/** Monta o cupom como uma lista de comandos simples e converte para bytes. */
export class Cupom {
  constructor(colunas = 48) { this.w = colunas; this.p = []; this.gr = false; }
  /** Colunas úteis agora: a letra grande ocupa o dobro da largura. */
  get larg() { return this.gr ? Math.floor(this.w / 2) : this.w; }
  /** Uma ou mais linhas de texto, quebradas na largura do papel. */
  t(s = '') { for (const l of quebrar(limpo(s), this.larg)) this.p.push({ t: l + '\n' }); return this; }
  centro(s) { this.p.push({ al: 1 }); this.t(s); this.p.push({ al: 0 }); return this; }
  negrito(on) { this.p.push({ b: on }); return this; }
  grande(on) { this.gr = !!on; this.p.push({ g: on }); return this; }
  linha(ch = '-') { return this.t(ch.repeat(this.larg)); }
  /** Texto à esquerda e valor à direita na mesma linha (quebra o texto se precisar). */
  par(a, b) {
    a = limpo(a); b = limpo(b).slice(0, this.larg - 2);
    const w = this.larg;
    const partes = quebrar(a, Math.max(4, w - b.length - 1));
    partes.forEach((l, i) => this.t(i === partes.length - 1 ? l + ' '.repeat(Math.max(1, w - l.length - b.length)) + b : l));
    return this;
  }
  quebra(s) { return this.t(s); }
  bip() { this.p.push({ bip: 1 }); return this; }
  bytes(tabela = 'cp850', bipCmd = false) {
    const out = [Buffer.from([ESC, 0x40, ESC, 0x74, TABELAS[tabela] ?? 2])];
    for (const x of this.p) {
      if (x.t !== undefined) out.push(iconv.encode(x.t, tabela));
      else if (x.al !== undefined) out.push(Buffer.from([ESC, 0x61, x.al]));
      else if (x.b !== undefined) out.push(Buffer.from([ESC, 0x45, x.b ? 1 : 0]));
      else if (x.g !== undefined) out.push(Buffer.from([GS, 0x21, x.g ? 0x11 : 0]));
      else if (x.bip && bipCmd) out.push(Buffer.from([ESC, 0x42, 3, 2])); // buzzer (Elgin/Xprinter/compatíveis)
    }
    out.push(Buffer.from([ESC, 0x64, 4, GS, 0x56, 0x42, 0])); // avança e corta
    return Buffer.concat(out);
  }
  texto() { return this.p.filter((x) => x.t !== undefined).map((x) => x.t).join(''); }
}

function quebrar(s, w) {
  const out = [];
  for (const par of String(s).split('\n')) {
    let l = '';
    for (const pal of par.split(' ')) {
      if ((l + ' ' + pal).trim().length > w) { if (l) out.push(l); l = pal.length > w ? pal.slice(0, w) : pal; }
      else l = (l + ' ' + pal).trim();
    }
    out.push(l);
  }
  return out;
}

function cabecalho(c, loja) {
  c.negrito(1).grande(1).centro(loja.nome || 'Hortifruti').grande(0).negrito(0);
  [loja.doc && 'CNPJ/CPF ' + loja.doc, loja.end, loja.tel && 'Tel. ' + loja.tel].filter(Boolean).forEach((l) => c.centro(l));
  return c.linha();
}

export function cupomVenda(v, loja, nomeCliente, colunas) {
  const c = cabecalho(new Cupom(colunas), loja);
  c.negrito(1).centro('RECIBO DE VENDA').negrito(0).centro('Venda nº ' + v.num + '   ' + fdt(v.data));
  if (v.st === 'cancelada') c.negrito(1).centro('*** VENDA CANCELADA ***').negrito(0);
  if (nomeCliente) c.t('Cliente: ' + nomeCliente);
  c.linha();
  for (const i of v.itens) {
    c.t(i.nome);
    c.par('  ' + N(i.qtd) + ' ' + i.un + ' x ' + R(i.preco), R(i.qtd * i.preco - (i.desc || 0)));
    if (i.desc) c.t('  desconto ' + R(i.desc));
  }
  c.linha().par('Subtotal', R(v.sub));
  if (v.descG) c.par('Desconto', '-' + R(v.descG));
  c.negrito(1).grande(1).par('TOTAL', R(v.total)).grande(0).negrito(0).linha();
  for (const p of v.pag || []) c.par(p.forma === 'Fiado' ? 'A prazo - venc. ' + fd(v.venc) : p.forma, R(p.valor));
  if (v.receb) c.par('Recebido em dinheiro', R(v.receb));
  if (v.troco) c.par('Troco', R(v.troco));
  if (v.obs) c.linha().quebra('Obs.: ' + v.obs);
  c.linha();
  if (loja.msg) c.centro(loja.msg);
  if (v.por) c.centro('Atendido por ' + v.por);
  return c;
}

export function cupomCompra(cp, loja, fornecedor, colunas) {
  const c = cabecalho(new Cupom(colunas), loja);
  c.negrito(1).centro('COMPRA DE MERCADORIAS').negrito(0).centro('Compra nº ' + cp.num + '   ' + fdt(cp.data));
  c.t('Fornecedor: ' + (fornecedor || 'não informado')).linha();
  for (const i of cp.itens) { c.t(i.nome); c.par('  ' + N(i.qtd) + ' ' + i.un + ' x ' + R(i.custo), R(i.qtd * i.custo)); }
  c.linha().negrito(1).par('TOTAL', R(cp.total)).negrito(0);
  c.par('Pago (' + cp.forma + ')', R(cp.pago));
  if (cp.total - cp.pago > 0.004) c.par('A pagar - venc. ' + fd(cp.venc), R(cp.total - cp.pago));
  return c.linha();
}

export function cupomPagamento(k, p, loja, pessoa, restante, colunas) {
  const c = cabecalho(new Cupom(colunas), loja);
  const rec = k.tipo === 'receber';
  c.negrito(1).centro(rec ? 'RECIBO DE PAGAMENTO' : 'COMPROVANTE DE PAGAMENTO').negrito(0).centro(fdt(p.data)).linha();
  c.quebra(`${rec ? 'Recebemos de' : 'Pagamos a'} ${pessoa || (rec ? 'cliente' : 'favorecido')} a quantia de ${R(p.valor)} (${extenso(p.valor)}), referente a: ${k.desc}.`);
  c.linha().negrito(1).par('Valor pago (' + p.forma + ')', R(p.valor)).negrito(0).par('Total da conta', R(k.valor)).par('Saldo restante', R(restante));
  c.linha().t('').t('').centro('_'.repeat(Math.min(32, c.w))).centro(loja.nome || '');
  return c;
}

export function cupomPedido(pd, loja, colunas) {
  const c = new Cupom(colunas);
  c.bip().negrito(1).grande(1).centro('PEDIDO WHATSAPP').centro('Nº ' + pd.num).grande(0).negrito(0).centro(fdt(pd.data)).linha();
  c.negrito(1).t(pd.nome || 'Cliente').negrito(0).t('Tel.: ' + (pd.telefone || '-'));
  c.t(pd.entrega === 'entrega' ? 'ENTREGA' : 'RETIRADA NA LOJA');
  if (pd.endereco) c.quebra('Endereço: ' + pd.endereco);
  c.linha();
  for (const i of pd.itens) { c.negrito(1).t(N(i.qtd) + ' ' + i.un + '  ' + i.nome).negrito(0); c.par('', '~' + R(i.qtd * i.preco)); }
  c.linha().negrito(1).par('TOTAL ESTIMADO', R(pd.total)).negrito(0);
  c.par('Pagamento', pd.forma + (pd.troco ? ' (troco p/ ' + R(pd.troco) + ')' : ''));
  if (pd.obs) c.quebra('Obs.: ' + pd.obs);
  c.linha().centro('Pesar e conferir antes de fechar no caixa');
  return c;
}

export function cupomTeste(loja, colunas) {
  const c = cabecalho(new Cupom(colunas), loja);
  c.negrito(1).centro('TESTE DE IMPRESSÃO').negrito(0).t('Acentos: ação, maçã, pêssego, côco, à vista').par('Alinhamento', R(1234.5)).t('1234567890'.repeat(5).slice(0, c.w)).bip();
  return c.linha();
}

/** Fila de impressão: uma de cada vez, com novas tentativas se a impressora estiver ocupada. */
export class Impressora extends EventEmitter {
  constructor(getConf) { super(); this.getConf = getConf; this.fila = []; this.rodando = false; this.status = { ok: null, msg: 'Ainda não usada' }; }

  imprimir(cupom, rotulo, copias = 1) {
    const cf = this.getConf();
    if (!cf.ativa || !cf.ip) return Promise.resolve({ ok: false, msg: 'Impressora não configurada' });
    const buf = cupom.bytes(cf.tabela || 'cp850', !!cf.bipImpressora);
    return new Promise((res) => { for (let i = 0; i < Math.max(1, copias); i++) this.fila.push({ buf, rotulo, res: i === 0 ? res : () => {}, tent: 0 }); this.proximo(); });
  }

  async proximo() {
    if (this.rodando || !this.fila.length) return;
    this.rodando = true;
    const job = this.fila[0];
    const cf = this.getConf();
    try {
      await enviar(cf.ip, cf.porta || 9100, job.buf);
      this.fila.shift();
      this.status = { ok: true, msg: 'Impresso: ' + job.rotulo, em: Date.now() };
      job.res({ ok: true });
    } catch (e) {
      job.tent++;
      if (job.tent >= 3) {
        this.fila.shift();
        this.status = { ok: false, msg: `Falha ao imprimir ${job.rotulo}: ${e.message}`, em: Date.now() };
        job.res({ ok: false, msg: this.status.msg });
      } else await new Promise((r) => setTimeout(r, 1500 * job.tent));
    }
    this.emit('status', this.status);
    this.rodando = false;
    this.proximo();
  }
}

export function enviar(host, port, buf, ms = 6000) {
  return new Promise((res, rej) => {
    const s = net.createConnection({ host, port });
    const fim = (e) => { s.destroy(); e ? rej(e) : res(); };
    s.setTimeout(ms, () => fim(new Error('a impressora não respondeu (ligada? IP certo?)')));
    s.on('error', (e) => fim(new Error(e.code === 'ECONNREFUSED' ? 'conexão recusada na porta ' + port : e.message)));
    s.on('connect', () => s.end(buf, () => setTimeout(() => fim(), 150)));
  });
}

export const totalPedido = (itens) => r2(sum(itens, (i) => i.qtd * i.preco));
