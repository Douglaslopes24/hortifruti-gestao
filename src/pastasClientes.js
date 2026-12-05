// Uma pasta por cliente dentro de "clientes/", com relatório em PDF e planilha CSV
// refeitos a cada venda, pagamento, fiado ou mudança no cadastro.
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { resumoCliente, contaInfo } from './regras.js';
import { R, N, fd, fdt, limpo, agora, soDigitos } from './util.js';

const nomePasta = (c) => {
  const base = limpo(c.nome || 'Cliente').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Cliente';
  const tel = soDigitos(c.tel).slice(-11);
  return (base + (tel ? ' - ' + tel : ' - ' + c.id.slice(-6))).replace(/[. ]+$/, '');
};

export class PastasClientes {
  constructor(raiz, armazem, getLoja, log) {
    this.raiz = raiz;
    this.A = armazem;
    this.getLoja = getLoja;
    this.log = log;
    this.indiceArq = path.join(raiz, '.indice.json');
    fs.mkdirSync(raiz, { recursive: true });
    try { this.indice = JSON.parse(fs.readFileSync(this.indiceArq, 'utf8')); } catch { this.indice = {}; }
    this.timers = new Map();
  }

  /** Agenda a atualização (junta várias mudanças seguidas numa só). */
  agendar(cliId) {
    if (!cliId) return;
    clearTimeout(this.timers.get(cliId));
    this.timers.set(cliId, setTimeout(() => { this.timers.delete(cliId); this.atualizar(cliId).catch((e) => this.log && this.log('Erro no relatório do cliente', e.message)); }, 1500));
  }

  todos() { for (const c of this.A.vivos('clientes')) this.agendar(c.id); }

  pastaDe(c) {
    const nova = nomePasta(c);
    const antiga = this.indice[c.id];
    const pNova = path.join(this.raiz, nova);
    if (antiga && antiga !== nova && fs.existsSync(path.join(this.raiz, antiga)) && !fs.existsSync(pNova)) {
      try { fs.renameSync(path.join(this.raiz, antiga), pNova); } catch { return path.join(this.raiz, antiga); } // pasta aberta no Explorer: tenta na próxima vez
    }
    fs.mkdirSync(pNova, { recursive: true });
    if (this.indice[c.id] !== nova) { this.indice[c.id] = nova; fs.writeFileSync(this.indiceArq, JSON.stringify(this.indice, null, 1)); }
    return pNova;
  }

  async atualizar(cliId) {
    const c = this.A.get('clientes', cliId);
    if (!c || c.excluido) return;
    const dir = this.pastaDe(c);
    const r = resumoCliente(this.A, c);
    await gravarSeguro(path.join(dir, 'relatorio.pdf'), await this.pdf(c, r));
    await gravarSeguro(path.join(dir, 'movimentacoes.csv'), this.csv(c, r));
  }

  csv(c, r) {
    const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const n = (v) => String((Math.round(v * 100) / 100).toFixed(2)).replace('.', ',');
    const L = [['Data', 'Tipo', 'Descrição', 'Valor', 'Pago', 'Restante', 'Vencimento', 'Situação', 'Dias de atraso', 'Forma'].map(q).join(';')];
    for (const v of r.vendas) L.push([fdt(v.data), 'Compra', 'Venda nº ' + v.num + (v.nf && v.nf.num ? ` (${v.nf.tipo || 'NF'} nº ${v.nf.num})` : '') + ': ' + v.itens.map((i) => `${i.nome} ${N(i.qtd)} ${i.un}`).join(', '), n(v.total), '', '', v.venc ? fd(v.venc) : '', v.st === 'cancelada' ? 'Cancelada' : 'Concluída', '', (v.pag || []).map((p) => p.forma).join(' + ')].map(q).join(';'));
    for (const { k, i } of r.contas) L.push([fdt(k.criado || k.venc), 'A prazo', k.desc, n(k.valor), n(i.pago), n(i.rest), fd(k.venc), { aberta: 'Em aberto', atrasada: 'Atrasada', paga: 'Paga', cancelada: 'Cancelada' }[i.st], i.atraso || '', ''].map(q).join(';'));
    for (const p of r.pagos) L.push([fdt(p.data), 'Pagamento', 'Referente a ' + p.desc, n(p.valor), '', '', fd(p.venc), 'Recebido', p.atraso || '', p.forma].map(q).join(';'));
    return '﻿' + L.join('\r\n') + '\r\n';
  }

  pdf(c, r) {
    return new Promise((res, rej) => {
      const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: 'Relatório de ' + limpo(c.nome) } });
      const bufs = [];
      doc.on('data', (b) => bufs.push(b));
      doc.on('end', () => res(Buffer.concat(bufs)));
      doc.on('error', rej);
      const loja = this.getLoja();
      const W = doc.page.width - 80;
      const verde = '#1d7a3c', cinza = '#55665b', vermelho = '#cc3324';
      const T = (s) => limpo(s);
      doc.fillColor(verde).font('Helvetica-Bold').fontSize(18).text(T(loja.nome || 'Hortifruti'), 40, 40);
      doc.fillColor(cinza).font('Helvetica').fontSize(9).text(T([loja.doc && 'CNPJ/CPF ' + loja.doc, loja.end, loja.tel].filter(Boolean).join('   ')));
      doc.moveDown(0.8).fillColor('#13201a').font('Helvetica-Bold').fontSize(15).text(T('Relatório do cliente: ' + c.nome));
      doc.font('Helvetica').fontSize(10).fillColor(cinza).text(T([c.tel && 'Telefone ' + c.tel, c.end, c.limite ? 'Limite de crédito ' + R(c.limite) : 'Sem limite de crédito'].filter(Boolean).join('   ')));
      doc.text(T('Atualizado em ' + fdt(agora())));
      doc.moveDown(0.8);

      const caixas = [
        ['Total comprado', R(r.total), `${r.ok.length} compras`],
        ['Pago à vista', R(r.vista), ''],
        ['Comprado a prazo', R(r.prazo), `já pagou ${R(r.recebido)}`],
        ['Pendente', R(r.pend), r.atr ? `${R(r.atr)} atrasado` : 'nada atrasado'],
        ['Maior atraso atual', r.maiorAtraso ? r.maiorAtraso + ' dias' : 'em dia', ''],
        ['Atraso médio ao pagar', N(r.atrasoMedio, 1) + ' dias', ''],
      ];
      const bw = (W - 20) / 3, bh = 48;
      let y = doc.y;
      caixas.forEach((b, i) => {
        const x = 40 + (i % 3) * (bw + 10), yy = y + Math.floor(i / 3) * (bh + 8);
        const alerta = (i === 3 && r.atr > 0) || (i === 4 && r.maiorAtraso > 0);
        doc.roundedRect(x, yy, bw, bh, 6).fillAndStroke(alerta ? '#fde9e6' : '#f4f8f2', '#dde7d8');
        doc.fillColor(cinza).font('Helvetica').fontSize(8.5).text(T(b[0]), x + 8, yy + 6, { width: bw - 16 });
        doc.fillColor(alerta ? vermelho : '#13201a').font('Helvetica-Bold').fontSize(13).text(T(b[1]), x + 8, yy + 18, { width: bw - 16 });
        if (b[2]) doc.fillColor(cinza).font('Helvetica').fontSize(8).text(T(b[2]), x + 8, yy + 35, { width: bw - 16 });
      });
      doc.y = y + 2 * (bh + 8) + 6;

      const tabela = (titulo, cols, linhas, vazio) => {
        if (doc.y > doc.page.height - 120) doc.addPage();
        doc.x = 40;
        doc.moveDown(0.6).fillColor('#13201a').font('Helvetica-Bold').fontSize(12).text(T(titulo), 40);
        doc.moveDown(0.3);
        if (!linhas.length) { doc.font('Helvetica').fontSize(9.5).fillColor(cinza).text(T(vazio), 40); return; }
        const sw = cols.reduce((s, c) => s + c[1], 0);
        const ws = cols.map((c) => (c[1] / sw) * W);
        const linha = (vals, bold, cor) => {
          if (doc.y > doc.page.height - 60) { doc.addPage(); linha(cols.map((c) => c[0]), true); }
          const y0 = doc.y; let x = 40, h = 0;
          doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
          vals.forEach((v, i) => { const o = { width: ws[i] - 4, align: cols[i][2] ? 'right' : 'left' }; h = Math.max(h, doc.heightOfString(T(v), o)); });
          vals.forEach((v, i) => { doc.fillColor(Array.isArray(cor) ? cor[i] || '#13201a' : cor || '#13201a').text(T(v), x + 2, y0, { width: ws[i] - 4, align: cols[i][2] ? 'right' : 'left' }); x += ws[i]; });
          doc.y = y0 + h + 4;
          doc.moveTo(40, doc.y - 2).lineTo(40 + W, doc.y - 2).strokeColor('#dde7d8').lineWidth(0.5).stroke();
        };
        linha(cols.map((c) => c[0]), true);
        linhas.forEach((l) => linha(l.v, false, l.cor));
      };

      const ST = { aberta: 'Em aberto', atrasada: 'Atrasada', paga: 'Paga', cancelada: 'Cancelada' };
      tabela('Compras a prazo (fiado) e situação', [['Descrição', 3], ['Vencimento', 1.3], ['Valor', 1.2, 1], ['Pago', 1.2, 1], ['Restante', 1.2, 1], ['Situação', 1.2], ['Atraso', 1, 1]],
        r.contas.map(({ k, i }) => ({ v: [k.desc, fd(k.venc), R(k.valor), R(i.pago), R(i.rest), ST[i.st], i.atraso ? i.atraso + ' dias' : '-'], cor: i.st === 'atrasada' ? vermelho : null })), 'Nenhuma compra a prazo.');
      tabela('Pagamentos recebidos', [['Data', 1.4], ['Referente a', 3], ['Forma', 1.4], ['Pago com atraso', 1.3, 1], ['Valor', 1.2, 1]],
        r.pagos.map((p) => ({ v: [fdt(p.data), p.desc, p.forma, p.atraso ? p.atraso + ' dias' : 'em dia', R(p.valor)] })), 'Nenhum pagamento de fiado registrado.');
      tabela('Histórico de compras', [['Data', 1.4], ['Nº', 0.6, 1], ['Produtos', 4], ['Pagamento', 1.6], ['Total', 1.2, 1]],
        r.vendas.map((v) => ({ v: [fdt(v.data), String(v.num) + (v.nf && v.nf.num ? '\nNF ' + v.nf.num : ''), v.itens.map((i) => `${i.nome} ${N(i.qtd)} ${i.un}`).join(', '), v.st === 'cancelada' ? 'CANCELADA' : (v.pag || []).map((p) => (p.forma === 'Fiado' ? 'A prazo' : p.forma)).join(' + '), R(v.total)], cor: v.st === 'cancelada' ? cinza : null })), 'Nenhuma compra ainda.');
      doc.end();
    });
  }
}

/** Grava em arquivo temporário e troca. Se o PDF estiver aberto no Windows, salva ao lado. */
async function gravarSeguro(arq, dados) {
  const tmp = arq + '.tmp';
  await fs.promises.writeFile(tmp, dados);
  try { await fs.promises.rename(tmp, arq); }
  catch {
    const alt = arq.replace(/(\.\w+)$/, ' (atualizado)$1');
    try { await fs.promises.rename(tmp, alt); } catch { await fs.promises.unlink(tmp).catch(() => {}); }
  }
}

export { contaInfo };
