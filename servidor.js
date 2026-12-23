// Servidor do Hortifruti Gestão: roda no PC da loja e é acessado pela rede da loja (Wi-Fi)
// e, se a loja quiser, de fora pelo Tailscale.
// Inicie com "npm start" (ou iniciar.bat). Primeiro acesso: abra http://localhost:8080 no próprio PC.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Armazem, COLLS } from './src/armazem.js';
import { Seguranca, ipDe, origemDoIp, hashSenha, confereSenha } from './src/seguranca.js';
import { podeGravar, estoques, resumoCliente, PAPEIS } from './src/regras.js';
import { Impressora, cupomVenda, cupomCompra, cupomPagamento, cupomPedido, cupomTeste } from './src/impressora.js';
import { PastasClientes } from './src/pastasClientes.js';
import { WhatsApp } from './src/whatsapp.js';
import { processar, totalItens } from './src/bot.js';
import { agora, agoraSeg, hoje, addD, uid, r2, num, mesmoTelefone, formatarTelefone, soDigitos, R, limpo } from './src/util.js';

const RAIZ = path.dirname(fileURLToPath(import.meta.url));
const ARQ_CONF = process.env.HG_CONFIG || path.join(RAIZ, 'config.json');
const WIN = process.platform === 'win32';

// ---------- configuração (só quem mexe no PC altera) ----------
const PADRAO = {
  porta: 8080,
  pastaDados: './dados',
  pastaClientes: './clientes',
  pastaBackups: './backups',
  manterBackups: 30,
  permitirRedeLocal: true,
  tailscaleCmd: WIN ? 'C:\\Program Files\\Tailscale\\tailscale.exe' : 'tailscale',
  tentativasLogin: 5,
  janelaMin: 15,
  bloqueioMin: 30,
  sessaoHoras: 12,
  cadastroMinutos: 10,
  whatsapp: true,
  bipNoPC: true,
};
let conf = { ...PADRAO };
if (fs.existsSync(ARQ_CONF)) conf = { ...PADRAO, ...JSON.parse(fs.readFileSync(ARQ_CONF, 'utf8')) };
else fs.writeFileSync(ARQ_CONF, JSON.stringify(PADRAO, null, 2));
const P = (p) => path.resolve(RAIZ, p);
const DADOS = P(conf.pastaDados);
const BACKUPS = P(conf.pastaBackups);
fs.mkdirSync(path.join(DADOS, 'log'), { recursive: true });
fs.mkdirSync(BACKUPS, { recursive: true });

const A = new Armazem(DADOS);
const console_ = (...a) => console.log(new Date().toLocaleString('pt-BR'), ...a);

// ---------- histórico de atividades (um arquivo por dia) ----------
function addLog(por, acao, det) {
  const e = { em: agoraSeg(), por, acao, det: String(det || '').slice(0, 300) };
  fs.appendFile(path.join(DADOS, 'log', hoje() + '.jsonl'), JSON.stringify(e) + '\n', () => {});
  return e;
}
const logSistema = (acao, det) => { addLog('Sistema', acao, det); console_(acao, det || ''); };
function lerLog(diasAtras = 60) {
  const de = addD(hoje(), -diasAtras);
  const out = [];
  for (const f of fs.readdirSync(path.join(DADOS, 'log')).filter((f) => f.endsWith('.jsonl') && f.slice(0, 10) >= de)) {
    for (const l of fs.readFileSync(path.join(DADOS, 'log', f), 'utf8').split('\n')) { if (l) try { out.push(JSON.parse(l)); } catch { /* linha cortada */ } }
  }
  return out;
}

const SEG = new Seguranca({ dir: DADOS, armazem: A, conf, log: logSistema });
const loja = () => ({ nome: A.cfg.nome || 'Hortifruti', doc: A.cfg.doc, end: A.cfg.end, tel: A.cfg.tel, msg: A.cfg.msg });
const impConf = () => A.cfg.imp || {};
const IMP = new Impressora(impConf);
const PASTAS = new PastasClientes(P(conf.pastaClientes), A, loja, logSistema);
const WA = new WhatsApp(path.join(RAIZ, 'whatsapp-sessao'), logSistema);

// ---------- avisos ao vivo para as telas abertas (SSE) ----------
const telas = new Set(); // {res, uid, papel}
function avisar(ev, filtro) {
  const txt = `data: ${JSON.stringify(ev)}\n\n`;
  for (const t of telas) if (!filtro || filtro(t)) t.res.write(txt);
}
setInterval(() => { for (const t of telas) t.res.write(': ok\n\n'); }, 25000).unref();

const semSenha = (u) => { if (!u) return u; const { hash, salt, senha, ...r } = u; return r; };
const paraTela = (c, d) => (c === 'usuarios' ? semSenha(d) : d);

function bipNoPC(vezes = 3) {
  if (!conf.bipNoPC) return;
  if (WIN) {
    const s = Array.from({ length: vezes }, () => '[console]::beep(1400,250);Start-Sleep -m 120;[console]::beep(1800,250)').join(';');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', s], { windowsHide: true }, () => {});
  } else process.stdout.write('\x07');
}

// ---------- ganchos: o que acontece a cada gravação ----------
A.on('mudou', ({ c, id, doc, antes, quem }) => {
  avisar({ t: 'doc', c, id, doc: doc ? paraTela(c, doc) : null }, c === 'aparelhos' ? (t) => t.papel === 'admin' : null);
  try {
    if (c === 'vendas' && doc) {
      if (doc.cli) PASTAS.agendar(doc.cli);
      if (antes && antes.cli && antes.cli !== doc.cli) PASTAS.agendar(antes.cli);
      if (!antes && impConf().autoVenda) imprimirVenda(doc, impConf().copiasVenda || 1);
    }
    if (c === 'contas' && doc) {
      if (doc.tipo === 'receber' && doc.pessoa) PASTAS.agendar(doc.pessoa);
      const n0 = antes ? (antes.pags || []).length : 0;
      if ((doc.pags || []).length > n0 && impConf().autoPagamento) imprimirPagamento(doc, doc.pags.length - 1);
    }
    if (c === 'clientes' && doc) PASTAS.agendar(doc.id);
    if (c === 'pedidos' && doc && antes && antes.st !== doc.st && doc.jid) avisarClientePedido(doc);
  } catch (e) { console_('Erro no gancho', e.message); }
});
A.on('cfg', ({ cfg }) => avisar({ t: 'cfg', cfg }));
IMP.on('status', (s) => avisar({ t: 'impressora', s }));
WA.on('status', (s) => avisar({ t: 'whatsapp', s }, (t) => t.papel !== 'vendedor'));

const nomeCli = (id) => (id && A.get('clientes', id) ? A.get('clientes', id).nome : '');
const nomePessoa = (k) => nomeCli(k.pessoa) || (A.get('fornecedores', k.pessoa) || {}).nome || k.pessoa || '';
const col = () => Number(impConf().colunas) || 48;

function imprimirVenda(v, copias = 1) { return IMP.imprimir(cupomVenda(v, loja(), nomeCli(v.cli), col()), 'venda nº ' + v.num, copias); }
function imprimirPagamento(k, idx) {
  const p = (k.pags || [])[idx];
  if (!p) return Promise.resolve({ ok: false, msg: 'Pagamento não encontrado' });
  const pagoAte = r2((k.pags || []).slice(0, idx + 1).reduce((s, x) => s + x.valor, 0));
  return IMP.imprimir(cupomPagamento(k, p, loja(), nomePessoa(k), Math.max(0, r2(k.valor - pagoAte)), col()), 'pagamento de ' + nomePessoa(k));
}

// ---------- WhatsApp: atendimento automático de pedidos ----------
const ARQ_CONV = path.join(DADOS, 'conversas.json');
let conversas = new Map();
try { conversas = new Map(Object.entries(JSON.parse(fs.readFileSync(ARQ_CONV, 'utf8')))); } catch { /* nenhuma ainda */ }
let tConv;
const salvarConversas = () => { clearTimeout(tConv); tConv = setTimeout(() => fs.writeFile(ARQ_CONV, JSON.stringify(Object.fromEntries(conversas)), () => {}), 1000); };

const botConf = () => ({ ativo: true, aberto: true, msgFechado: '', taxaEntrega: 0, pedidoMinimo: 0, entrega: true, fiado: false, ...(A.cfg.bot || {}) });

function acharCliente(telefone) {
  if (!telefone) return null;
  return A.vivos('clientes').find((c) => c.tel && mesmoTelefone(c.tel, telefone)) || null;
}

const filas = new Map(); // uma conversa processada por vez
WA.on('mensagem', (m) => {
  const ant = filas.get(m.jid) || Promise.resolve();
  const p = ant.then(() => atender(m)).catch((e) => console_('Erro no atendimento', e.message));
  filas.set(m.jid, p);
  p.finally(() => { if (filas.get(m.jid) === p) filas.delete(m.jid); });
});

async function atender({ jid, telefone, nome, texto }) {
  const bc = botConf();
  if (!bc.ativo) return;
  const cli = acharCliente(telefone);
  const est = estoques(A);
  const pend = cli ? resumoCliente(A, cli).pend : 0;
  const ctx = {
    loja: loja().nome,
    produtos: A.vivos('produtos').filter((p) => p.ativo !== false && num(p.preco) > 0).map((p) => ({ id: p.id, nome: p.nome, un: p.un || 'un', preco: num(p.preco), estoque: (est[p.id] || {}).q || 0, ativo: true })),
    cliente: cli ? { id: cli.id, nome: cli.nome, end: cli.end || '', podeFiado: !!bc.fiado && num(cli.limite) > 0 && pend < num(cli.limite) } : null,
    aberto: bc.aberto !== false, msgFechado: bc.msgFechado, taxaEntrega: num(bc.taxaEntrega), pedidoMinimo: num(bc.pedidoMinimo), entrega: bc.entrega !== false,
  };
  const r = processar(conversas.get(jid), texto, ctx);
  conversas.set(jid, r.estado);
  salvarConversas();
  for (const txt of r.respostas) { await WA.enviar(jid, txt); await new Promise((ok) => setTimeout(ok, 400)); }
  if (r.chamarAtendente) {
    avisar({ t: 'atendente', nome: cli ? cli.nome : nome || telefone, telefone });
    bipNoPC(2);
    logSistema('Cliente pediu atendente no WhatsApp', (cli ? cli.nome : nome) + ' ' + telefone);
  }
  if (r.pedido) {
    const pd = await registrarPedido(r.pedido, { jid, telefone, nome, cli });
    await WA.enviar(jid, `✅ Pedido *nº ${pd.num}* recebido! Total estimado ${R(pd.total)}.\nVamos separar e avisamos por aqui. Obrigado!`);
  }
}

async function registrarPedido(p, { jid, telefone, nome, cli }) {
  if (!cli) {
    cli = A.put('clientes', { id: uid('k'), nome: limpo(nome || 'Cliente WhatsApp').slice(0, 60), tel: telefone ? formatarTelefone(soDigitos(telefone)) : '', limite: 0, end: p.endereco || '', obs: 'Cadastrado pelo WhatsApp', criado: agora(), hist: [{ em: agora(), por: 'WhatsApp', acao: 'criado', mud: null }] }, 'whatsapp');
    logSistema('Cliente criado pelo WhatsApp', cli.nome);
  } else if (p.endereco && !cli.end) A.put('clientes', { ...cli, end: p.endereco }, 'whatsapp');
  const numero = Math.max(0, ...A.todos('pedidos').map((x) => x.num || 0)) + 1;
  const pd = A.put('pedidos', {
    id: uid('pd'), num: numero, data: agora(), st: 'novo', origem: 'whatsapp', jid, telefone, nome: cli.nome, cli: cli.id,
    itens: p.itens.map((i) => ({ pid: i.pid, nome: i.nome, un: i.un, qtd: i.qtd, preco: i.preco })),
    total: p.total, taxa: p.taxa, entrega: p.entrega, endereco: p.endereco, forma: p.forma, troco: p.troco, obs: p.obs,
    hist: [{ em: agora(), por: 'WhatsApp', acao: 'recebido', mud: null }],
  }, 'whatsapp');
  logSistema('Pedido pelo WhatsApp', `nº ${pd.num} de ${pd.nome}: ${R(pd.total)}`);
  avisar({ t: 'pedido_novo', id: pd.id, num: pd.num, nome: pd.nome, total: pd.total });
  bipNoPC(3);
  if (impConf().autoPedido !== false) IMP.imprimir(cupomPedido(pd, loja(), col()), 'pedido nº ' + pd.num, impConf().copiasPedido || 1);
  return pd;
}

const MSG_ST = {
  separando: (p) => `🧺 Seu pedido nº ${p.num} está sendo separado.`,
  saiu: (p) => `🛵 Seu pedido nº ${p.num} saiu para entrega!`,
  pronto: (p) => `✅ Seu pedido nº ${p.num} está pronto para retirada.`,
  concluido: (p) => `Pedido nº ${p.num} concluído. Obrigado pela preferência! 🥬`,
  cancelado: (p) => `Seu pedido nº ${p.num} foi cancelado.${p.motivo ? ' Motivo: ' + p.motivo : ''} Qualquer dúvida, é só chamar.`,
};
function avisarClientePedido(p) {
  const f = MSG_ST[p.st];
  if (f && botConf().avisarStatus !== false) WA.enviar(p.jid, f(p)).catch(() => {});
}

// ---------- backups ----------
function fazerBackup(sufixo = '') {
  const nome = `backup-${hoje()}${sufixo}.json`;
  fs.writeFileSync(path.join(BACKUPS, nome), JSON.stringify({ app: 'hortifruti-gestao', em: agoraSeg(), ...A.foto() }));
  const todos = fs.readdirSync(BACKUPS).filter((f) => /^backup-.*\.json$/.test(f)).sort();
  for (const f of todos.slice(0, Math.max(0, todos.length - conf.manterBackups))) fs.unlinkSync(path.join(BACKUPS, f));
  return nome;
}
function backupDiario() { if (!fs.existsSync(path.join(BACKUPS, `backup-${hoje()}.json`))) { fazerBackup(); logSistema('Backup automático feito'); } }

/** Substitui os dados (menos usuários e aparelhos) pelos do backup. */
function restaurar(o, quem) {
  if (!o || typeof o !== 'object' || !o.c) throw new Error('Arquivo de backup inválido');
  fazerBackup('-antes-de-restaurar-' + Date.now().toString(36));
  for (const c of COLLS) {
    if (c === 'usuarios' || c === 'aparelhos') continue;
    const novos = Array.isArray(o.c[c]) ? o.c[c] : [];
    for (const d of novos) A.validar(c, d);
    for (const id of [...A.D[c].keys()]) A.gravar({ op: 'del', c, id });
    for (const d of novos) A.gravar({ op: 'put', c, doc: d });
  }
  if (o.cfg) A.gravar({ op: 'cfg', cfg: { ...A.cfg, ...o.cfg, imp: A.cfg.imp, bot: A.cfg.bot } });
  A.compactar();
  addLog(quem, 'Backup restaurado', '');
  avisar({ t: 'recarregar' });
  PASTAS.todos();
}

// ---------- servidor web ----------
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', false);

// Cabeçalhos de segurança. Os scripts da página são liberados pelo hash, não por "unsafe-inline".
const HTML = path.join(RAIZ, 'public', 'index.html');
let cspScripts = '';
function calcCSP() {
  const h = fs.readFileSync(HTML, 'utf8');
  const hashes = [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
  cspScripts = `script-src 'self' ${hashes.join(' ')}`;
}
calcCSP();
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': `default-src 'self'; ${cspScripts}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()', 'Cache-Control': 'no-store',
  });
  next();
});

// Limite geral de requisições por IP (contra enxurradas).
const porIp = new Map();
setInterval(() => porIp.clear(), 60000).unref();
app.use((req, res, next) => {
  const ip = ipDe(req);
  const n = (porIp.get(ip) || 0) + 1;
  porIp.set(ip, n);
  if (n === 1500) SEG.bloquear(ip, 'Excesso de requisições', 10);
  if (n > 1500) return res.status(429).end();
  next();
});

// Pedido que chega ao PC por um repassador (tailscale serve/funnel, proxy) parece "local".
// Isso furaria o porteiro, então é recusado.
app.use((req, res, next) => {
  const repassado = Object.keys(req.headers).some((h) => h === 'x-forwarded-for' || h === 'forwarded' || h === 'x-real-ip' || h.startsWith('tailscale-'));
  if (repassado && origemDoIp(ipDe(req)) === 'local') { SEG.evento('negado', ipDe(req), 'Acesso repassado por proxy recusado'); return res.status(403).type('text').send('Acesso por proxy não permitido. Use o IP do Tailscale deste PC.'); }
  next();
});

// Porteiro: só passa quem vem de aparelho cadastrado e aprovado.
app.use(async (req, res, next) => {
  const r = await SEG.porteiro(req);
  if (r.ok) { req.aparelho = r.aparelho; req.ip_ = r.ip; return next(); }
  if (req.path.startsWith('/api/')) return res.status(r.status).json({ erro: r.motivo, pendente: !!r.pendente });
  res.status(r.status).type('html').send(paginaPorteiro(r, /HortifrutiApp/.test(req.get('user-agent') || '')));
});

function paginaPorteiro(r, noApp) {
  const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  let corpo;
  if (r.pendente) corpo = `<h1>Aparelho aguardando aprovação</h1><p>Peça ao administrador para aprovar este aparelho em <b>Aparelhos e segurança</b>.</p><p>Código deste aparelho:</p><p class="cod">${e(r.pendente.codigo)}</p><p class="m">${e(r.pendente.nome)}</p><p class="m">Esta página atualiza sozinha.</p>`;
  else if (r.motivo === 'bloqueado') corpo = '<h1>Acesso bloqueado</h1><p>Este endereço foi bloqueado por segurança. Fale com o administrador da loja.</p>';
  else if (r.fechado) corpo = `<h1>Aparelho não cadastrado</h1><p>Este aparelho não tem permissão de acesso.</p><p>Para cadastrar, o administrador deve clicar em <b>Abrir cadastro de aparelho</b> (Aparelhos e segurança) e você recarrega esta página em seguida.</p><p class="m">Tentativas repetidas bloqueiam este endereço.</p>`;
  else corpo = `<h1>Acesso negado</h1><p>${e(r.motivo)}</p>`;
  corpo += '<p><a class="b" href="/">Recarregar</a>' + (noApp ? ' <a class="b s" href="hgapp:config">Trocar servidor</a>' : '') + '</p>';
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${r.pendente ? '<meta http-equiv="refresh" content="6">' : ''}<title>Hortifruti Gestão</title><style>body{font-family:system-ui,sans-serif;background:#f4f8f2;color:#13201a;display:grid;place-items:center;min-height:100vh;margin:0;padding:20px;box-sizing:border-box}div{background:#fff;border:1px solid #dde7d8;border-radius:14px;padding:28px;max-width:440px;text-align:center}h1{font-size:1.3em;color:#1d7a3c}.cod{font-size:2.6em;font-weight:700;letter-spacing:.2em;margin:6px 0}.m{color:#55665b;font-size:.9em}.b{display:inline-block;margin:6px 4px 0;padding:10px 16px;border-radius:9px;background:#1d7a3c;color:#fff;text-decoration:none;font-weight:600}.b.s{background:#e8efe6;color:#13201a}</style></head><body><div>${corpo}</div></body></html>`;
}

const jsonPeq = express.json({ limit: '3mb' }), jsonGrande = express.json({ limit: '200mb' });
app.use((req, res, next) => (req.path === '/api/restaurar' ? jsonGrande : jsonPeq)(req, res, next));

// Proteção contra requisições forjadas: escrita só com cabeçalho próprio e da mesma origem.
app.use('/api', (req, res, next) => {
  if (req.method === 'GET') return next();
  if (req.get('x-hg') !== '1') return res.status(403).json({ erro: 'Requisição recusada' });
  const o = req.get('origin');
  if (o && o !== `${req.protocol}://${req.get('host')}`) return res.status(403).json({ erro: 'Origem não permitida' });
  next();
});

const cookies = (req) => Object.fromEntries((req.get('cookie') || '').split(';').map((x) => x.trim().split('=')).filter((x) => x[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const usuarios = () => A.vivos('usuarios');

function quem(req) {
  const tk = cookies(req).hg_s;
  const s = SEG.sessao(tk, req.aparelho.id);
  if (!s) return null;
  const u = A.get('usuarios', s.uid);
  if (!u || u.excluido || u.ativo === false) { SEG.encerrar(tk); return null; }
  return u;
}
const exige = (...papeis) => (req, res, next) => {
  const u = quem(req);
  if (!u) return res.status(401).json({ erro: 'Sessão expirada. Entre de novo.' });
  if (papeis.length && !papeis.includes(u.papel)) return res.status(403).json({ erro: 'Sem permissão para isso' });
  req.u = u;
  next();
};
const local = (req) => origemDoIp(req.ip_) === 'local';

app.get('/api/sessao', (req, res) => {
  const u = quem(req);
  res.json({ logado: !!u, me: semSenha(u), loja: A.cfg.nome || '', precisaSetup: usuarios().length === 0, local: local(req), aparelho: { id: req.aparelho.id, nome: req.aparelho.nome } });
});

app.post('/api/setup', (req, res) => {
  if (usuarios().length) return res.status(409).json({ erro: 'O sistema já tem usuários' });
  if (!local(req)) return res.status(403).json({ erro: 'O primeiro acesso só pode ser feito no próprio PC servidor (http://localhost:' + conf.porta + ')' });
  const { nome, login, senha, loja: nomeLoja } = req.body || {};
  if (!nome || !login || String(senha || '').length < 6) return res.status(400).json({ erro: 'Preencha nome, login e senha (mínimo 6 caracteres)' });
  const u = A.put('usuarios', { id: uid('u'), nome: String(nome).slice(0, 60), login: String(login).toLowerCase().trim().slice(0, 40), papel: 'admin', ativo: true, hash: hashSenha(String(senha)), criado: agora(), hist: [{ em: agora(), por: String(nome), acao: 'criado', mud: null }] }, 'setup');
  if (nomeLoja) A.setCfg({ ...A.cfg, nome: String(nomeLoja).slice(0, 80) });
  addLog(u.nome, 'Sistema configurado', 'Administrador criado');
  entrar(req, res, u);
});

function entrar(req, res, u) {
  const tk = SEG.criarSessao(u.id, req.aparelho.id, req.ip_);
  res.set('Set-Cookie', `hg_s=${tk}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${conf.sessaoHoras * 3600}`);
  res.json({ ok: true, me: semSenha(u) });
}

app.post('/api/login', async (req, res) => {
  const ip = req.ip_;
  const login = String((req.body || {}).login || '').toLowerCase().trim().slice(0, 40);
  const senha = String((req.body || {}).senha || '');
  const pode = SEG.podeTentar(ip, login);
  if (!pode.ok) return res.status(429).json({ erro: pode.motivo });
  await new Promise((r) => setTimeout(r, 300 + crypto.randomInt(300))); // atrasa robôs
  const u = usuarios().find((x) => x.login === login && x.ativo !== false);
  if (!u || !u.hash || !confereSenha(senha, u.hash)) {
    SEG.falhaLogin(ip, login);
    if (SEG.bloqueado(ip)) return res.status(403).json({ erro: 'Muitas tentativas erradas. Este aparelho foi bloqueado por um tempo.' });
    return res.status(401).json({ erro: 'Login ou senha incorretos' });
  }
  SEG.sucessoLogin(ip, login);
  SEG.evento('login', ip, `${u.login} em ${req.aparelho.nome}`);
  addLog(u.nome, 'Entrou no sistema', req.aparelho.nome);
  entrar(req, res, u);
});

// ----- esqueci a senha -----
// Só no próprio PC da loja, e só para quem consegue abrir os arquivos do sistema nesse PC:
// o código vai para o arquivo RECUPERAR-SENHA.txt, na pasta do sistema.
const ARQ_RECUP = path.join(RAIZ, 'RECUPERAR-SENHA.txt');
let recup = null; // {codigo, ate, tentativas}
const apagarRecup = () => { recup = null; try { fs.rmSync(ARQ_RECUP, { force: true }); } catch { /* aberto no Bloco de Notas */ } };
app.post('/api/recuperar/codigo', (req, res) => {
  if (!local(req)) return res.status(403).json({ erro: 'A senha só pode ser recuperada no próprio PC da loja.' });
  const admins = usuarios().filter((u) => u.papel === 'admin');
  if (!admins.length) return res.status(409).json({ erro: 'O sistema ainda não tem administrador' });
  recup = { codigo: String(crypto.randomInt(0, 1e6)).padStart(6, '0'), ate: Date.now() + 15 * 60000, tentativas: 0 };
  const txt = [
    'HORTIFRUTI GESTÃO - RECUPERAR SENHA', '',
    'Código: ' + recup.codigo, '',
    'Digite este código na tela "Esqueci a senha" do sistema.',
    'Vale por 15 minutos e só uma vez. Depois disso, este arquivo é apagado.', '',
    'Administradores cadastrados (login):',
    ...admins.map((u) => `  - ${u.login}  (${u.nome})${u.ativo === false ? ' - desativado' : ''}`), '',
    'Se você não pediu este código, apague este arquivo.',
  ].join('\r\n');
  fs.writeFileSync(ARQ_RECUP, '\ufeff' + txt + '\r\n');
  SEG.evento('recuperar_senha', req.ip_, 'Código de recuperação gerado');
  logSistema('Código de recuperação de senha gerado', ARQ_RECUP);
  res.json({ arquivo: ARQ_RECUP });
});
app.post('/api/recuperar', (req, res) => {
  if (!local(req)) return res.status(403).json({ erro: 'A senha só pode ser recuperada no próprio PC da loja.' });
  const { codigo, login, nova } = req.body || {};
  if (!recup || recup.ate < Date.now()) { apagarRecup(); return res.status(400).json({ erro: 'Código vencido. Peça um código novo.' }); }
  const ok = String(codigo || '').trim().length === 6 && crypto.timingSafeEqual(Buffer.from(String(codigo).trim().padEnd(6).slice(0, 6)), Buffer.from(recup.codigo));
  if (!ok) {
    if (++recup.tentativas >= 5) { apagarRecup(); return res.status(400).json({ erro: 'Código errado muitas vezes. Peça um código novo.' }); }
    return res.status(400).json({ erro: 'Código errado. Confira no arquivo RECUPERAR-SENHA.txt.' });
  }
  const l = String(login || '').toLowerCase().trim();
  const u = usuarios().find((x) => x.login === l && x.papel === 'admin');
  if (!u) return res.status(400).json({ erro: 'Login de administrador não encontrado. Os logins estão no arquivo RECUPERAR-SENHA.txt.' });
  if (String(nova || '').length < 6) return res.status(400).json({ erro: 'A nova senha precisa de pelo menos 6 caracteres' });
  apagarRecup();
  A.put('usuarios', { ...u, ativo: true, hash: hashSenha(String(nova)), hist: [...(u.hist || []), { em: agora(), por: 'PC servidor', acao: 'senha redefinida (esqueci a senha)', mud: null }].slice(-60) }, 'recuperação');
  SEG.encerrarDoUsuario(u.id);
  SEG.sucessoLogin(req.ip_, u.login);
  SEG.evento('recuperar_senha', req.ip_, 'Senha redefinida: ' + u.login);
  addLog(u.nome, 'Senha redefinida no PC servidor', 'Esqueci a senha');
  entrar(req, res, A.get('usuarios', u.id));
});

app.post('/api/logout', (req, res) => {
  const tk = cookies(req).hg_s;
  if (tk) SEG.encerrar(tk);
  res.set('Set-Cookie', 'hg_s=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0').json({ ok: true });
});

// ----- dados -----
app.get('/api/estado', exige(), (req, res) => {
  const c = {};
  for (const k of COLLS) {
    if (k === 'aparelhos' && req.u.papel !== 'admin') { c[k] = []; continue; }
    c[k] = A.todos(k).map((d) => paraTela(k, d));
  }
  res.json({ cfg: A.cfg, c, me: semSenha(req.u), wa: WA.info(), imp: IMP.status, cadastroAte: SEG.cadastroAte });
});

app.get('/api/eventos', exige(), (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  const t = { res, uid: req.u.id, papel: req.u.papel };
  telas.add(t);
  req.on('close', () => telas.delete(t));
});

const mesmo = (a, b) => { const s = (x) => JSON.stringify({ ...x, upd: 0 }); return s(a) === s(b); };

function gravarDoc(u, c, doc) {
  if (!COLLS.includes(c)) throw Object.assign(new Error('Coleção inválida'), { status: 400 });
  try { A.validar(c, doc); } catch (e) { throw Object.assign(e, { status: 400 }); }
  const ex = A.get(c, doc.id);
  if (ex && mesmo(ex, doc)) return ex; // reenvio da mesma gravação
  if (!podeGravar(u.papel, c, ex, doc)) throw Object.assign(new Error('Seu perfil não pode fazer esta alteração'), { status: 403 });
  if (!ex && (c === 'vendas' || c === 'compras') && A.todos(c).some((x) => x.num === doc.num)) doc = { ...doc, num: Math.max(0, ...A.todos(c).map((x) => x.num || 0)) + 1 };
  if (c === 'pedidos' && !ex && !doc.num) doc = { ...doc, num: Math.max(0, ...A.todos('pedidos').map((x) => x.num || 0)) + 1 };
  return A.put(c, doc, u.nome);
}

app.post('/api/doc/:c', exige(), (req, res) => res.json({ doc: paraTela(req.params.c, gravarDoc(req.u, req.params.c, req.body)) }));

app.post('/api/lote', exige(), (req, res) => {
  const ops = Array.isArray(req.body && req.body.ops) ? req.body.ops.slice(0, 2000) : [];
  const out = [];
  for (const o of ops) { try { out.push({ ok: true, doc: gravarDoc(req.u, o.c, o.doc) }); } catch (e) { out.push({ ok: false, erro: e.message }); } }
  res.json({ r: out.map((x) => ({ ok: x.ok, erro: x.erro })) });
});

app.delete('/api/doc/:c/:id', exige('admin'), (req, res) => {
  if (req.params.c === 'usuarios' || req.params.c === 'aparelhos') return res.status(403).json({ erro: 'Use a tela própria' });
  A.del(req.params.c, req.params.id, req.u.nome);
  res.json({ ok: true });
});

app.post('/api/cfg', exige('admin'), (req, res) => {
  const patch = req.body || {};
  if (typeof patch !== 'object' || Array.isArray(patch) || JSON.stringify(patch).length > 100000) return res.status(400).json({ erro: 'Configuração inválida' });
  A.setCfg({ ...A.cfg, ...patch }, req.u.nome);
  res.json({ cfg: A.cfg });
});

// Caixa pode ajustar só o saldo de caixa (fechamento); o resto da configuração é do administrador.
app.post('/api/cfg/caixa', exige('admin', 'caixa'), (req, res) => {
  const p = {};
  for (const k of ['saldoCaixa', 'saldoBanco']) if (k in (req.body || {})) p[k] = r2(num(req.body[k]));
  A.setCfg({ ...A.cfg, ...p }, req.u.nome);
  res.json({ cfg: A.cfg });
});

app.post('/api/anexo', exige(), (req, res) => {
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String((req.body || {}).data || ''));
  if (!m) return res.status(400).json({ erro: 'Imagem inválida' });
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 2_500_000) return res.status(413).json({ erro: 'Imagem grande demais' });
  const id = uid('ax').toLowerCase();
  A.salvarAnexo(id, buf);
  res.json({ id });
});
app.get('/api/anexo/:id', exige(), (req, res) => {
  const b = A.lerAnexo(req.params.id);
  if (!b) return res.status(404).end();
  res.type(b[0] === 0x89 ? 'png' : 'jpeg').send(b);
});

app.get('/api/log', exige('admin', 'caixa'), (req, res) => res.json({ itens: lerLog(60) }));
app.post('/api/log', exige(), (req, res) => { addLog(req.u.nome, String((req.body || {}).acao || '').slice(0, 80), (req.body || {}).det); res.json({ ok: true }); });

// ----- usuários -----
app.post('/api/usuarios', exige('admin'), (req, res) => {
  const b = req.body || {};
  const old = b.id ? A.get('usuarios', b.id) : null;
  const login = String(b.login || '').toLowerCase().trim().slice(0, 40);
  if (!b.nome || !login || !PAPEIS.includes(b.papel)) return res.status(400).json({ erro: 'Dados incompletos' });
  if (usuarios().some((u) => u.login === login && u.id !== b.id)) return res.status(409).json({ erro: 'Esse login já existe' });
  const n = { ...(old || { id: uid('u'), criado: agora() }), nome: String(b.nome).slice(0, 60), login, papel: b.papel, ativo: old ? b.ativo !== false : true, hist: Array.isArray(b.hist) ? b.hist.slice(-60) : old ? old.hist : [] };
  if (b.senha) { if (String(b.senha).length < 6) return res.status(400).json({ erro: 'Senha com pelo menos 6 caracteres' }); n.hash = hashSenha(String(b.senha)); }
  if (!old && !n.hash) return res.status(400).json({ erro: 'Defina uma senha' });
  if (old && old.papel === 'admin' && (n.papel !== 'admin' || !n.ativo) && usuarios().filter((u) => u.papel === 'admin' && u.ativo !== false).length < 2) return res.status(400).json({ erro: 'É preciso manter ao menos um administrador ativo' });
  A.put('usuarios', n, req.u.nome);
  if (old && (b.senha || !n.ativo || old.papel !== n.papel)) SEG.encerrarDoUsuario(n.id);
  addLog(req.u.nome, old ? 'Usuário editado' : 'Usuário criado', n.nome + ' (' + n.papel + ')');
  res.json({ doc: semSenha(n) });
});
app.post('/api/senha', exige(), (req, res) => {
  const { atual, nova } = req.body || {};
  if (!confereSenha(String(atual || ''), req.u.hash)) { SEG.falhaLogin(req.ip_, req.u.login); return res.status(400).json({ erro: 'Senha atual incorreta' }); }
  if (String(nova || '').length < 6) return res.status(400).json({ erro: 'A nova senha precisa de pelo menos 6 caracteres' });
  A.put('usuarios', { ...req.u, hash: hashSenha(String(nova)), hist: [...(req.u.hist || []), { em: agora(), por: req.u.nome, acao: 'senha alterada', mud: null }].slice(-60) }, req.u.nome);
  SEG.encerrarDoUsuario(req.u.id);
  addLog(req.u.nome, 'Senha alterada', '');
  entrar(req, res, A.get('usuarios', req.u.id));
});

// ----- aparelhos e segurança -----
app.post('/api/aparelhos/:id', exige('admin'), (req, res) => {
  const ap = A.get('aparelhos', req.params.id);
  if (!ap) return res.status(404).json({ erro: 'Aparelho não encontrado' });
  const { acao, nome } = req.body || {};
  if (acao === 'remover') { A.del('aparelhos', ap.id, req.u.nome); SEG.encerrarDoAparelho(ap.id); }
  else if (acao === 'aprovar') A.put('aparelhos', { ...ap, status: 'aprovado', aprovadoPor: req.u.nome, aprovadoEm: agoraSeg(), nome: nome ? String(nome).slice(0, 60) : ap.nome }, req.u.nome);
  else if (acao === 'bloquear') { A.put('aparelhos', { ...ap, status: 'bloqueado' }, req.u.nome); SEG.encerrarDoAparelho(ap.id); }
  else if (acao === 'renomear') A.put('aparelhos', { ...ap, nome: String(nome || ap.nome).slice(0, 60) }, req.u.nome);
  else return res.status(400).json({ erro: 'Ação inválida' });
  SEG.evento('aparelho_' + acao, ap.ip, `${ap.nome} por ${req.u.nome}`);
  addLog(req.u.nome, 'Aparelho: ' + acao, ap.nome);
  res.json({ ok: true });
});
app.post('/api/cadastro', exige('admin'), (req, res) => {
  const min = Math.min(60, Math.max(0, num((req.body || {}).min ?? conf.cadastroMinutos)));
  if (min > 0) SEG.abrirCadastro(min); else SEG.fecharCadastro();
  addLog(req.u.nome, min ? 'Cadastro de aparelhos aberto' : 'Cadastro de aparelhos fechado', min ? min + ' min' : '');
  avisar({ t: 'cadastro', ate: SEG.cadastroAte }, (t) => t.papel === 'admin');
  res.json({ ate: SEG.cadastroAte });
});
app.get('/api/seguranca', exige('admin'), (req, res) => {
  const bl = [...SEG.bloqueios.entries()].filter(([ip]) => SEG.bloqueado(ip)).map(([ip, b]) => ({ ip, ...b }));
  res.json({ eventos: SEG.eventos(300), bloqueios: bl, sessoes: [...SEG.sessoes.values()].map((s) => ({ usuario: nomeUsuario(s.uid), aparelho: (A.get('aparelhos', s.aparelho) || { nome: s.aparelho === 'local' ? 'PC servidor' : s.aparelho }).nome, ip: s.ip, ultimo: new Date(s.ultimo).toISOString() })), conf: { tentativasLogin: conf.tentativasLogin, janelaMin: conf.janelaMin, bloqueioMin: conf.bloqueioMin, sessaoHoras: conf.sessaoHoras, permitirRedeLocal: conf.permitirRedeLocal } });
});
const nomeUsuario = (id) => (A.get('usuarios', id) || {}).nome || '?';
app.post('/api/seguranca/desbloquear', exige('admin'), (req, res) => { SEG.desbloquear(String((req.body || {}).ip || '')); addLog(req.u.nome, 'IP desbloqueado', req.body.ip); res.json({ ok: true }); });

// ----- impressão -----
app.post('/api/imprimir', exige(), async (req, res) => {
  const { tipo, id, idx, copias } = req.body || {};
  let r;
  if (tipo === 'teste') r = await IMP.imprimir(cupomTeste(loja(), col()), 'teste');
  else if (tipo === 'venda') { const v = A.get('vendas', id); if (!v) return res.status(404).json({ erro: 'Venda não encontrada' }); r = await imprimirVenda(v, Math.min(3, copias || 1)); }
  else if (tipo === 'compra') { const c = A.get('compras', id); if (!c) return res.status(404).json({ erro: 'Compra não encontrada' }); r = await IMP.imprimir(cupomCompra(c, loja(), (A.get('fornecedores', c.forn) || {}).nome, col()), 'compra nº ' + c.num); }
  else if (tipo === 'pagamento') { const k = A.get('contas', id); if (!k) return res.status(404).json({ erro: 'Conta não encontrada' }); r = await imprimirPagamento(k, num(idx)); }
  else if (tipo === 'pedido') { const p = A.get('pedidos', id); if (!p) return res.status(404).json({ erro: 'Pedido não encontrado' }); r = await IMP.imprimir(cupomPedido(p, loja(), col()), 'pedido nº ' + p.num); }
  else return res.status(400).json({ erro: 'Tipo inválido' });
  res.status(r.ok ? 200 : 503).json(r.ok ? r : { erro: r.msg });
});

// ----- WhatsApp -----
app.get('/api/whatsapp', exige('admin', 'caixa'), (req, res) => res.json(WA.info()));
app.post('/api/whatsapp/:acao', exige('admin'), async (req, res) => {
  if (req.params.acao === 'sair') await WA.sair();
  else if (req.params.acao === 'ligar') { A.setCfg({ ...A.cfg, waDesligado: false }, req.u.nome); WA.parado = false; WA.iniciar(); }
  else if (req.params.acao === 'desligar') { A.setCfg({ ...A.cfg, waDesligado: true }, req.u.nome); WA.parar(); }
  else return res.status(400).json({ erro: 'Ação inválida' });
  addLog(req.u.nome, 'WhatsApp: ' + req.params.acao, '');
  res.json(WA.info());
});
app.post('/api/pedidos/:id/msg', exige('admin', 'caixa'), async (req, res) => {
  const p = A.get('pedidos', req.params.id);
  if (!p || !p.jid) return res.status(404).json({ erro: 'Pedido sem WhatsApp' });
  const txt = String((req.body || {}).texto || '').trim().slice(0, 1000);
  if (!txt) return res.status(400).json({ erro: 'Mensagem vazia' });
  await WA.enviar(p.jid, txt);
  addLog(req.u.nome, 'Mensagem ao cliente', `pedido nº ${p.num}`);
  res.json({ ok: true });
});

// ----- planilhas e backups -----
app.post('/api/xlsx', exige(), async (req, res) => {
  const { aoa, larguras } = req.body || {};
  if (!Array.isArray(aoa) || aoa.length > 50000) return res.status(400).json({ erro: 'Dados inválidos' });
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Dados');
  for (const linha of aoa) ws.addRow(Array.isArray(linha) ? linha.map((v) => (typeof v === 'number' || typeof v === 'boolean' ? v : String(v ?? '').slice(0, 32000))) : []);
  if (ws.getRow(1)) ws.getRow(1).font = { bold: true, size: 13 };
  if (aoa[2]) ws.getRow(3).font = { bold: true };
  (larguras || []).forEach((w, i) => { ws.getColumn(i + 1).width = Math.min(80, num(w) || 14); });
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(Buffer.from(await wb.xlsx.writeBuffer()));
});
app.get('/api/backup', exige('admin'), (req, res) => {
  const f = A.foto();
  delete f.c.usuarios; delete f.c.aparelhos;
  addLog(req.u.nome, 'Backup exportado', '');
  res.set('Content-Disposition', `attachment; filename="backup-hortifruti-${hoje()}.json"`).json({ app: 'hortifruti-gestao', em: agoraSeg(), ...f });
});
app.get('/api/backups', exige('admin'), (req, res) => res.json({ itens: fs.readdirSync(BACKUPS).filter((f) => /^backup-.*\.json$/.test(f)).sort().reverse().map((f) => ({ nome: f, tam: fs.statSync(path.join(BACKUPS, f)).size })) }));
app.post('/api/backups/agora', exige('admin'), (req, res) => { const n = fazerBackup('-' + Date.now().toString(36)); addLog(req.u.nome, 'Backup manual no servidor', n); res.json({ nome: n }); });
app.post('/api/backups/restaurar', exige('admin'), (req, res) => {
  const nome = String((req.body || {}).nome || '');
  if (!/^backup-[\w.-]+\.json$/.test(nome) || !fs.existsSync(path.join(BACKUPS, nome))) return res.status(404).json({ erro: 'Backup não encontrado' });
  restaurar(JSON.parse(fs.readFileSync(path.join(BACKUPS, nome), 'utf8')), req.u.nome);
  res.json({ ok: true });
});
app.post('/api/restaurar', exige('admin'), (req, res) => { restaurar(req.body, req.u.nome); res.json({ ok: true }); });
app.post('/api/pastas/atualizar', exige('admin'), (req, res) => { PASTAS.todos(); res.json({ ok: true, pasta: P(conf.pastaClientes) }); });

// ----- arquivos da tela -----
app.get('/vendor/jspdf.umd.min.js', (req, res) => res.sendFile(path.join(RAIZ, 'node_modules', 'jspdf', 'dist', 'jspdf.umd.min.js')));
app.use(express.static(path.join(RAIZ, 'public'), { index: 'index.html', etag: false }));
app.get('/api/enderecos', exige('admin'), (req, res) => res.json(enderecos()));
app.use('/api', (req, res) => res.status(404).json({ erro: 'Rota não encontrada' }));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const st = err.status || err.statusCode || 500;
  if (st >= 500) console_('Erro', req.method, req.path, err.stack || err.message);
  res.status(st).json({ erro: st >= 500 ? 'Erro interno no servidor' : err.message });
});

/** Endereços deste PC para abrir nos aparelhos: rede da loja (Wi-Fi/cabo) e Tailscale, se houver. */
export function enderecos() {
  const lan = [], ts = [];
  for (const [nome, lista] of Object.entries(os.networkInterfaces())) {
    if (/vEthernet|VirtualBox|VMware|Hyper-V|WSL|docker|Loopback/i.test(nome)) continue;
    for (const e of lista || []) {
      if (e.internal || e.family !== 'IPv4') continue;
      const o = origemDoIp(e.address);
      if (o === 'tailscale') ts.push(e.address);
      else if (o === 'lan') lan.push(e.address);
    }
  }
  const url = (ip) => `http://${ip}:${conf.porta}`;
  return { lan: lan.map(url), tailscale: ts.map(url), porta: conf.porta };
}

// ---------- partida ----------
export function iniciar() {
  const srv = app.listen(conf.porta, '0.0.0.0', () => {
    logSistema('Servidor iniciado', `porta ${conf.porta}`);
    console_(`Abra no PC: http://localhost:${conf.porta}`);
    const e = enderecos();
    for (const u of e.lan) console_('Nos aparelhos da loja (mesmo Wi-Fi): ' + u);
    for (const u of e.tailscale) console_('De fora da loja, pelo Tailscale: ' + u);
  });
  backupDiario();
  setInterval(backupDiario, 3600000).unref();
  setInterval(() => A.compactar(), 6 * 3600000).unref();
  PASTAS.todos();
  if (conf.whatsapp && !A.cfg.waDesligado) WA.iniciar();
  const fim = () => { try { A.compactar(); } catch { /* ok */ } process.exit(0); };
  process.on('SIGINT', fim);
  process.on('SIGTERM', fim);
  return srv;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) iniciar();

export { app, A, SEG, WA, IMP, conf, registrarPedido, atender, conversas, totalItens };
