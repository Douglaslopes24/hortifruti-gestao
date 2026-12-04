// Atendimento automático de pedidos pelo WhatsApp. Lógica pura (sem rede): recebe o
// estado da conversa e o texto do cliente, devolve as respostas e, ao final, o pedido.
import { semAcento, R, N, num, r2, sum } from './util.js';

const UN = { kg: 'kg', quilo: 'kg', quilos: 'kg', kilo: 'kg', kilos: 'kg', k: 'kg', g: 'g', gr: 'g', grama: 'g', gramas: 'g', un: 'un', und: 'un', unid: 'un', unidade: 'un', unidades: 'un', uni: 'un', maco: 'maço', macos: 'maço', 'maço': 'maço', 'maços': 'maço', pe: 'un', pes: 'un', caixa: 'caixa', caixas: 'caixa', cx: 'caixa' };
const RE_UN = '(kg|quilos?|kilos?|k|gr?|gramas?|un|und|unid|unidades?|uni|macos?|maços?|pes?|caixas?|cx)';
const FORMAS = ['PIX', 'Dinheiro', 'Cartão na entrega', 'Fiado'];
const SAUDA = /^(oi+|ola|ol[aá]|bom dia|boa tarde|boa noite|menu|cardapio|catalogo|produtos|lista|inicio|comecar|pedido|fazer pedido|quero pedir)\b/;

export function novoEstado() { return { etapa: 'inicio', itens: [], atualizado: Date.now() }; }

function listaProdutos(ctx) {
  return ctx.produtos.filter((p) => p.ativo !== false && p.estoque > 0).sort((a, b) => a.nome.localeCompare(b.nome));
}

function catalogo(ctx) {
  const ps = listaProdutos(ctx);
  if (!ps.length) return 'No momento estamos sem produtos disponíveis para pedido. Tente mais tarde. 🙏';
  return `*Produtos de hoje – ${ctx.loja}*\n` + ps.map((p, i) => `${i + 1}. ${p.nome} – ${R(p.preco)}/${p.un}`).join('\n') +
    '\n\nPara pedir, mande *número e quantidade*, um por linha. Exemplos:\n• 3 2  (2 do item 3)\n• tomate 1,5 kg\n• 2 maços de alface\n\nQuando terminar, envie *fechar*. Para falar com uma pessoa, envie *atendente*.';
}

function carrinho(est, ctx) {
  if (!est.itens.length) return 'Seu carrinho está vazio.';
  const L = est.itens.map((i, k) => `${k + 1}) ${N(i.qtd)} ${i.un} ${i.nome} – ${R(i.qtd * i.preco)}`);
  return '*Seu pedido até agora:*\n' + L.join('\n') + `\n*Total estimado: ${R(totalItens(est.itens))}*` +
    (est.itens.some((i) => i.un === 'kg') ? '\n(itens por kg são pesados na separação; o valor final pode variar um pouco)' : '') +
    '\n\nMande mais itens, *remover N* para tirar um item, ou *fechar* para concluir.';
}

export const totalItens = (itens) => r2(sum(itens, (i) => i.qtd * i.preco));

/** Acha o produto pelo nome digitado (ignora acentos, plural e palavras soltas). */
export function acharProduto(txt, ps) {
  const t = semAcento(txt).replace(/\b(de|do|da|dos|das|um|uma|uns|umas)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return { p: null };
  const sing = (w) => w.replace(/(oes|aes)$/, 'ao').replace(/s$/, '');
  const tw = t.split(' ').map(sing);
  let melhor = null, nota = 0, empate = false;
  for (const p of ps) {
    const n = semAcento(p.nome);
    const nw = n.split(/[\s-]+/).map(sing);
    let s = 0;
    if (n === t) s = 100;
    else if (n.startsWith(t)) s = 80;
    else {
      const acertos = tw.filter((w) => w.length > 1 && nw.some((x) => x === w || (w.length >= 4 && x.startsWith(w)))).length;
      s = acertos ? (acertos / Math.max(tw.length, 1)) * 60 + (acertos / nw.length) * 20 : 0;
    }
    if (s > nota) { melhor = p; nota = s; empate = false; } else if (s === nota && s > 0) empate = true;
  }
  if (nota < 30) return { p: null };
  if (empate && nota < 80) return { p: null, ambiguo: true };
  return { p: melhor };
}

function converte(qtd, unDigitada, p) {
  const u = unDigitada ? UN[semAcento(unDigitada)] || UN[unDigitada] : null;
  if (u === 'g' && p.un === 'kg') return qtd / 1000;
  if (u === 'kg' && p.un === 'g') return qtd * 1000;
  return qtd;
}

/** Lê uma linha de pedido. Devolve {p, qtd} ou {erro}. */
export function lerItem(linha, ctx) {
  const ps = listaProdutos(ctx);
  const s = semAcento(linha).replace(/\s+/g, ' ').trim().replace(/^(eu )?(quero|queria|gostaria de|me ve|me manda|manda|preciso de|traz|separa|vou querer|pode mandar)\s+/, '').replace(/[.!]+$/, '');
  let m;
  // "3 2", "3 x 2", "3 - 2kg", "3"
  if ((m = new RegExp(`^(\\d{1,3})(?:\\s*[x*-]?\\s*(\\d+(?:[.,]\\d+)?)\\s*${RE_UN}?)?$`).exec(s))) {
    const p = ps[+m[1] - 1];
    if (!p) return { erro: `Não achei o item número ${m[1]} na lista.` };
    return { p, qtd: converte(m[2] ? num(m[2]) : 1, m[3], p) };
  }
  // "1,5 kg de tomate", "2 alface"
  if ((m = new RegExp(`^(\\d+(?:[.,]\\d+)?|meio|meia)\\s*${RE_UN}?\\s+(?:de\\s+)?(.+)$`).exec(s))) {
    const { p, ambiguo } = acharProduto(m[3], ps);
    if (!p) return { erro: ambiguo ? `"${m[3]}" combina com mais de um produto. Use o número da lista.` : `Não encontrei "${m[3]}". Envie *cardápio* para ver a lista.` };
    const q = /^mei/.test(m[1]) ? 0.5 : num(m[1]);
    return { p, qtd: converte(q, m[2], p) };
  }
  // "tomate 2", "tomate 1,5kg"
  if ((m = new RegExp(`^(.+?)\\s+(\\d+(?:[.,]\\d+)?)\\s*${RE_UN}?$`).exec(s))) {
    const { p, ambiguo } = acharProduto(m[1], ps);
    if (p) return { p, qtd: converte(num(m[2]), m[3], p) };
    if (ambiguo) return { erro: `"${m[1]}" combina com mais de um produto. Use o número da lista.` };
  }
  const { p, ambiguo } = acharProduto(s, ps);
  if (p) return { p, qtd: 1 };
  return { erro: ambiguo ? `"${linha}" combina com mais de um produto. Use o número da lista.` : null };
}

function addItem(est, p, qtd) {
  qtd = Math.round(qtd * 1000) / 1000;
  const ex = est.itens.find((i) => i.pid === p.id);
  if (ex) ex.qtd = Math.round((ex.qtd + qtd) * 1000) / 1000;
  else est.itens.push({ pid: p.id, nome: p.nome, un: p.un, qtd, preco: p.preco });
}

/**
 * ctx: { loja, produtos:[{id,nome,un,preco,estoque,ativo}], cliente:{id,nome,podeFiado,end}|null,
 *        aberto:bool, msgFechado, taxaEntrega, pedidoMinimo, entrega:bool }
 */
export function processar(estado, texto, ctx) {
  const est = estado && Date.now() - estado.atualizado < 3 * 3600000 ? { ...estado, itens: [...estado.itens.map((i) => ({ ...i }))] } : novoEstado();
  est.atualizado = Date.now();
  const r = [];
  const t = semAcento(texto).trim();
  const out = (pedido) => ({ estado: est, respostas: r, pedido });

  if (est.etapa === 'humano') {
    if (est.humanoAte > Date.now() && !/^(robo|pedido|cardapio|menu)$/.test(t)) return out();
    est.etapa = 'inicio';
  }
  if (!t) return out();
  if (/^(cancelar|cancela|desistir|sair)$/.test(t)) {
    Object.assign(est, novoEstado());
    r.push('Pedido cancelado. Quando quiser, é só mandar *oi*. 👋');
    return out();
  }
  if (/^(atendente|humano|pessoa|falar com (alguem|atendente|pessoa))$/.test(t)) {
    est.etapa = 'humano'; est.humanoAte = Date.now() + 2 * 3600000;
    r.push('Certo! Um atendente vai responder por aqui em instantes. Para voltar ao pedido automático, envie *pedido*.');
    return { ...out(), chamarAtendente: true };
  }
  if (!ctx.aberto) { r.push(ctx.msgFechado || 'Estamos fechados agora. Responderemos assim que abrirmos.'); return out(); }

  if (est.etapa === 'inicio') {
    est.etapa = 'carrinho';
    const nome = ctx.cliente && ctx.cliente.nome ? ', ' + ctx.cliente.nome.split(' ')[0] : '';
    r.push(`Olá${nome}! 🥬 Bem-vindo à ${ctx.loja}.`);
    r.push(catalogo(ctx));
    // A primeira mensagem já pode trazer itens: "oi, quero 2kg de tomate"
    const linhas = String(texto).replace(/^\s*\S+/, (w) => (SAUDA.test(semAcento(w)) ? '' : w)).split(/\n|;|,(?!\d)/).map((x) => x.trim()).filter(Boolean);
    if (!linhas.length) return out();
    const antes = r.length;
    const res = adicionar(linhas, est, ctx, r, out);
    if (r.length > antes && /^Não entendi/.test(r[r.length - 1])) r.pop();
    return res;
  }

  if (est.etapa === 'carrinho') {
    if (SAUDA.test(t) && t.split(' ').length <= 2) { r.push(catalogo(ctx)); return out(); }
    if (/^(ver|carrinho|meu pedido|resumo)$/.test(t)) { r.push(carrinho(est, ctx)); return out(); }
    let m;
    if ((m = /^(remover|tirar|retirar|apagar)\s+(.+)$/.exec(t))) {
      let k = -1;
      if (/^\d+$/.test(m[2])) k = +m[2] - 1;
      else { const { p } = acharProduto(m[2], est.itens.map((i) => ({ ...i, id: i.pid }))); if (p) k = est.itens.findIndex((i) => i.pid === p.id); }
      if (k < 0 || !est.itens[k]) r.push('Não achei esse item no seu pedido.');
      else { const [x] = est.itens.splice(k, 1); r.push(`Removi ${x.nome}.`); r.push(carrinho(est, ctx)); }
      return out();
    }
    if (/^(fechar|finalizar|concluir|pronto|so isso|e so|e isso|terminei|fechar pedido|ok)$/.test(t)) {
      if (!est.itens.length) { r.push('Seu pedido ainda está vazio. Mande os itens primeiro.'); return out(); }
      if (ctx.pedidoMinimo && totalItens(est.itens) < ctx.pedidoMinimo) { r.push(`O pedido mínimo é ${R(ctx.pedidoMinimo)}. Seu total está em ${R(totalItens(est.itens))}.`); return out(); }
      if (ctx.entrega) { est.etapa = 'entrega'; r.push(carrinho(est, ctx).split('\n\nMande')[0]); r.push(`Como prefere receber?\n1. Entrega${ctx.taxaEntrega ? ' (taxa ' + R(ctx.taxaEntrega) + ')' : ''}\n2. Retirar na loja`); }
      else { est.entrega = 'retirada'; return perguntaPagamento(est, ctx, r, out); }
      return out();
    }
    const linhas = String(texto).split(/\n|;|,(?!\d)/).map((x) => x.trim()).filter(Boolean);
    return adicionar(linhas, est, ctx, r, out);
  }

  if (est.etapa === 'entrega') {
    if (/^(1|entrega|entregar|delivery)$/.test(t)) {
      est.entrega = 'entrega'; est.etapa = 'endereco';
      r.push(ctx.cliente && ctx.cliente.end ? `Entregar em *${ctx.cliente.end}*?\n1. Sim\nOu mande o endereço completo.` : 'Mande o endereço completo (rua, número, bairro e ponto de referência).');
      return out();
    }
    if (/^(2|retirar|retirada|buscar|vou buscar)$/.test(t)) { est.entrega = 'retirada'; return perguntaPagamento(est, ctx, r, out); }
    r.push('Responda *1* para entrega ou *2* para retirar na loja.');
    return out();
  }

  if (est.etapa === 'endereco') {
    if (/^(1|sim|s)$/.test(t) && ctx.cliente && ctx.cliente.end) est.endereco = ctx.cliente.end;
    else if (t.length < 8) { r.push('Endereço muito curto. Mande rua, número e bairro.'); return out(); }
    else est.endereco = String(texto).trim().slice(0, 200);
    return perguntaPagamento(est, ctx, r, out);
  }

  if (est.etapa === 'pagamento') {
    const ops = formasDisponiveis(ctx);
    let i = /^\d$/.test(t) ? +t - 1 : ops.findIndex((f) => semAcento(f).startsWith(t.slice(0, 4)));
    if (!ops[i]) { r.push('Escolha uma das opções pelo número.'); return out(); }
    est.forma = ops[i];
    if (est.forma === 'Dinheiro') { est.etapa = 'troco'; r.push('Vai precisar de troco? Mande o valor que vai pagar (ex.: 50) ou *não*.'); return out(); }
    return resumoFinal(est, ctx, r, out);
  }

  if (est.etapa === 'troco') {
    if (/^(nao|n|sem troco|nao preciso)$/.test(t)) est.troco = 0;
    else { const v = num(t.replace(/[^\d,.]/g, '')); if (!(v > 0)) { r.push('Mande o valor (ex.: 50) ou *não*.'); return out(); } est.troco = v; }
    return resumoFinal(est, ctx, r, out);
  }

  if (est.etapa === 'confirmar') {
    if (/^(1|sim|s|confirmar|confirmo|ok|pode|isso)$/.test(t)) {
      const total = totalItens(est.itens) + (est.entrega === 'entrega' ? ctx.taxaEntrega || 0 : 0);
      const pedido = { itens: est.itens, total: r2(total), taxa: est.entrega === 'entrega' ? ctx.taxaEntrega || 0 : 0, entrega: est.entrega || 'retirada', endereco: est.endereco || '', forma: est.forma, troco: est.troco || 0, obs: est.obs || '' };
      Object.assign(est, novoEstado());
      return out(pedido);
    }
    if (/^(2|alterar|mudar|editar)$/.test(t)) { est.etapa = 'carrinho'; r.push(carrinho(est, ctx)); return out(); }
    if (/^(obs|observacao)[: ]/.test(t)) { est.obs = String(texto).replace(/^\s*\S+[: ]\s*/, '').slice(0, 200); return resumoFinal(est, ctx, r, out); }
    r.push('Responda *1* para confirmar, *2* para alterar ou *cancelar*.');
    return out();
  }
  r.push(catalogo(ctx));
  est.etapa = 'carrinho';
  return out();
}

function adicionar(linhas, est, ctx, r, out) {
  const ok = [], erros = [];
  for (const l of linhas.slice(0, 20)) {
    const it = lerItem(l, ctx);
    if (it.p && it.qtd > 0 && it.qtd <= 500) { addItem(est, it.p, it.qtd); ok.push(it.p.nome); }
    else if (it.erro) erros.push(it.erro);
  }
  if (!ok.length && !erros.length) { r.push('Não entendi. Mande o *número do item e a quantidade* (ex.: 3 2), ou envie *cardápio*.'); return out(); }
  if (erros.length) r.push(erros.join('\n'));
  if (ok.length) r.push(carrinho(est, ctx));
  return out();
}

function formasDisponiveis(ctx) { return FORMAS.filter((f) => f !== 'Fiado' || (ctx.cliente && ctx.cliente.podeFiado)); }

function perguntaPagamento(est, ctx, r, out) {
  est.etapa = 'pagamento';
  r.push('Como vai pagar?\n' + formasDisponiveis(ctx).map((f, i) => `${i + 1}. ${f === 'Fiado' ? 'Fiado (anotar na conta)' : f}`).join('\n'));
  return out();
}

function resumoFinal(est, ctx, r, out) {
  est.etapa = 'confirmar';
  const taxa = est.entrega === 'entrega' ? ctx.taxaEntrega || 0 : 0;
  r.push('*Confira seu pedido:*\n' + est.itens.map((i) => `• ${N(i.qtd)} ${i.un} ${i.nome} – ${R(i.qtd * i.preco)}`).join('\n') +
    (taxa ? `\n• Taxa de entrega – ${R(taxa)}` : '') + `\n*Total estimado: ${R(totalItens(est.itens) + taxa)}*\n` +
    (est.entrega === 'entrega' ? `Entrega em: ${est.endereco}\n` : 'Retirada na loja\n') + `Pagamento: ${est.forma}${est.troco ? ' (troco para ' + R(est.troco) + ')' : ''}` + (est.obs ? `\nObs.: ${est.obs}` : '') +
    '\n\n1. Confirmar\n2. Alterar itens\nPara deixar uma observação, mande *obs: seu recado*.');
  return out();
}
