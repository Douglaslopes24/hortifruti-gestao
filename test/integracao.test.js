// Sobe o servidor de verdade numa pasta temporária, com WhatsApp e impressora falsos.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-int-'));
fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ porta: 0, pastaDados: path.join(dir, 'dados'), pastaClientes: path.join(dir, 'clientes'), pastaBackups: path.join(dir, 'backups'), whatsapp: false, bipNoPC: false }));
process.env.HG_CONFIG = path.join(dir, 'config.json');
const S = await import('../servidor.js');

let base, srv, impressora, impressos = [], enviados = [];
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

function cliente() {
  let cookie = '';
  return async (metodo, url, corpo, cab = { 'x-hg': '1' }) => {
    const r = await fetch(base + url, { method: metodo, headers: { ...cab, ...(corpo ? { 'content-type': 'application/json' } : {}), cookie }, body: corpo ? JSON.stringify(corpo) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const tipo = r.headers.get('content-type') || '';
    return { st: r.status, j: tipo.includes('json') ? await r.json() : null, buf: tipo.includes('json') ? null : Buffer.from(await r.arrayBuffer()) };
  };
}
const admin = cliente();

before(async () => {
  srv = S.app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  base = 'http://127.0.0.1:' + srv.address().port;
  impressora = net.createServer((s) => { const b = []; s.on('data', (d) => b.push(d)); s.on('end', () => impressos.push(Buffer.concat(b).toString('latin1'))); });
  await new Promise((r) => impressora.listen(0, '127.0.0.1', r));
  // WhatsApp falso: guarda o que o servidor mandaria ao cliente.
  S.WA.status = 'conectado';
  S.WA.enviar = async (jid, texto) => { enviados.push({ jid, texto }); };
});
after(() => { srv.close(); impressora.close(); setTimeout(() => process.exit(0), 300).unref(); });

test('escrita sem o cabeçalho de proteção é recusada', async () => {
  const r = await admin('POST', '/api/setup', { nome: 'X', login: 'x', senha: '123456' }, {});
  assert.equal(r.st, 403);
});

test('requisição repassada por proxy não conta como "local"', async () => {
  const r = await admin('GET', '/api/sessao', null, { 'x-forwarded-for': '8.8.8.8' });
  assert.equal(r.st, 403);
});

test('primeiro acesso cria o administrador e entra', async () => {
  const r = await admin('POST', '/api/setup', { loja: 'Hortifruti Teste', nome: 'Dono', login: 'admin', senha: 'senha-forte' });
  assert.equal(r.st, 200, JSON.stringify(r.j));
  assert.equal(r.j.me.papel, 'admin');
  assert.equal(r.j.me.hash, undefined, 'hash da senha não vai para a tela');
  const e = await admin('GET', '/api/estado');
  assert.ok(e.j.c.usuarios.every((u) => !u.hash));
});

test('configura impressora e cadastra produtos', async () => {
  let r = await admin('POST', '/api/cfg', { imp: { ativa: true, ip: '127.0.0.1', porta: impressora.address().port, colunas: 48, tabela: 'cp850', autoVenda: true, autoPedido: true } });
  assert.equal(r.st, 200);
  r = await admin('POST', '/api/doc/produtos', { id: 'p1', nome: 'Tomate', un: 'kg', preco: 8, custo: 4, estIni: 30, ativo: true });
  assert.equal(r.st, 200);
  r = await admin('POST', '/api/doc/produtos', { id: 'p2', nome: 'Alface', un: 'maço', preco: 3.5, custo: 1.2, estIni: 20, ativo: true });
  assert.equal(r.st, 200);
});

test('pedido pelo WhatsApp: robô responde, cria cliente, imprime e avisa', async () => {
  const jid = '5511988887777@s.whatsapp.net';
  for (const texto of ['oi', '1 3', 'tomate 1,5 kg', 'fechar', '2', '1', '1']) {
    S.WA.emit('mensagem', { jid, telefone: '5511988887777', nome: 'Carla Souza', texto });
    await espera(30);
  }
  // O robô espera um pouco entre uma resposta e outra, como uma pessoa.
  for (let i = 0; i < 100 && !S.A.vivos('pedidos').length; i++) await espera(100);
  await espera(300);
  const e = await admin('GET', '/api/estado');
  const pd = e.j.c.pedidos[0];
  assert.ok(pd, 'pedido criado');
  assert.equal(pd.num, 1);
  assert.equal(pd.st, 'novo');
  assert.equal(pd.forma, 'PIX');
  assert.equal(pd.entrega, 'retirada');
  assert.equal(pd.total, 3 * 3.5 + 1.5 * 8);
  const cli = e.j.c.clientes.find((c) => c.id === pd.cli);
  assert.equal(cli.nome, 'Carla Souza');
  assert.match(cli.tel, /98888-7777/);
  assert.ok(enviados.some((m) => m.texto.includes('Pedido *nº 1* recebido')));
  assert.ok(impressos.some((t) => t.includes('PEDIDO WHATSAPP')), 'pedido impresso');
});

test('mudar a situação do pedido avisa o cliente', async () => {
  const e = await admin('GET', '/api/estado');
  const pd = e.j.c.pedidos[0];
  enviados = [];
  const r = await admin('POST', '/api/doc/pedidos', { ...pd, st: 'pronto' });
  assert.equal(r.st, 200);
  await espera(50);
  assert.ok(enviados.some((m) => m.texto.includes('pronto para retirada')));
});

test('venda imprime o recibo sozinha e atualiza a pasta do cliente', async () => {
  const e = await admin('GET', '/api/estado');
  const cli = e.j.c.clientes[0];
  const v = { id: 'v1', num: 1, data: '2026-12-04T10:00', itens: [{ pid: 'p1', nome: 'Tomate', un: 'kg', qtd: 2, preco: 8, desc: 0, custo: 4 }], sub: 16, descG: 0, total: 16, pag: [{ forma: 'Fiado', valor: 16 }], cli: cli.id, venc: '2026-11-20', st: 'ok', por: 'Dono' };
  impressos = [];
  assert.equal((await admin('POST', '/api/doc/vendas', v)).st, 200);
  assert.equal((await admin('POST', '/api/doc/contas', { id: 'crv1', tipo: 'receber', desc: 'Venda nº 1 (fiado)', pessoa: cli.id, valor: 16, venc: '2026-11-20', pags: [], orig: { t: 'venda', id: 'v1' }, st: 'ok' })).st, 200);
  await espera(2500);
  assert.ok(impressos.some((t) => t.includes('RECIBO DE VENDA')));
  const pasta = fs.readdirSync(path.join(dir, 'clientes')).find((d) => d.startsWith('Carla Souza'));
  assert.ok(pasta, 'pasta do cliente criada');
  const csv = fs.readFileSync(path.join(dir, 'clientes', pasta, 'movimentacoes.csv'), 'utf8');
  assert.match(csv, /Atrasada/);
  assert.ok(fs.statSync(path.join(dir, 'clientes', pasta, 'relatorio.pdf')).size > 1000);
});

test('reenvio da mesma venda não duplica nem muda o número', async () => {
  const e = await admin('GET', '/api/estado');
  const v = e.j.c.vendas.find((x) => x.id === 'v1');
  const r = await admin('POST', '/api/doc/vendas', v);
  assert.equal(r.st, 200);
  assert.equal(r.j.doc.num, 1);
});

test('vendedor só faz o que o perfil permite', async () => {
  let r = await admin('POST', '/api/usuarios', { nome: 'Vendedor', login: 'vend', papel: 'vendedor', senha: 'vende123' });
  assert.equal(r.st, 200);
  const vend = cliente();
  r = await vend('POST', '/api/login', { login: 'vend', senha: 'vende123' });
  assert.equal(r.st, 200);
  assert.equal((await vend('POST', '/api/doc/produtos', { id: 'p1', nome: 'Tomate', un: 'kg', preco: 0.01, ativo: true })).st, 403, 'não muda preço');
  assert.equal((await vend('POST', '/api/doc/vendas', { id: 'v2', num: 1, data: '2026-12-04T11:00', itens: [], total: 0, pag: [], st: 'ok' })).st, 200, 'vende');
  const r2 = await admin('GET', '/api/estado');
  assert.equal(r2.j.c.vendas.find((x) => x.id === 'v2').num, 2, 'número repetido é corrigido pelo servidor');
  assert.equal((await vend('POST', '/api/doc/vendas', { ...r2.j.c.vendas.find((x) => x.id === 'v1'), st: 'cancelada' })).st, 403, 'não cancela');
  assert.equal((await vend('POST', '/api/cfg', { nome: 'x' })).st, 403);
  assert.equal((await vend('GET', '/api/backup')).st, 403);
  assert.equal((await vend('POST', '/api/doc/usuarios', { id: 'u9', nome: 'x', login: 'x', papel: 'admin' })).st, 403);
});

test('senha errada é recusada', async () => {
  const c = cliente();
  const r = await c('POST', '/api/login', { login: 'admin', senha: 'errada' });
  assert.equal(r.st, 401);
});

test('mostra o endereço da rede da loja e, se houver, o do Tailscale', async () => {
  const orig = os.networkInterfaces;
  os.networkInterfaces = () => ({
    'Wi-Fi': [{ address: '192.168.0.25', family: 'IPv4', internal: false }, { address: 'fe80::1', family: 'IPv6', internal: false }],
    'vEthernet (WSL)': [{ address: '172.20.0.1', family: 'IPv4', internal: false }],
    Tailscale: [{ address: '100.101.102.103', family: 'IPv4', internal: false }],
    Loopback: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
  });
  try {
    const r = await admin('GET', '/api/enderecos');
    assert.equal(r.st, 200);
    assert.deepEqual(r.j.lan, ['http://192.168.0.25:0']);
    assert.deepEqual(r.j.tailscale, ['http://100.101.102.103:0']);
  } finally { os.networkInterfaces = orig; }
  assert.equal((await cliente()('GET', '/api/enderecos')).st, 401, 'só com login');
});

test('esqueci a senha: código gravado num arquivo do PC redefine a senha do administrador', async () => {
  const arq = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'RECUPERAR-SENHA.txt');
  const pc = cliente();
  let r = await pc('POST', '/api/recuperar/codigo', {});
  assert.equal(r.st, 200);
  const txt = fs.readFileSync(arq, 'utf8');
  const codigo = /Código: (\d{6})/.exec(txt)[1];
  assert.match(txt, /- admin /, 'o arquivo lista os logins de administrador');
  r = await pc('POST', '/api/recuperar', { codigo: '000000' === codigo ? '111111' : '000000', login: 'admin', nova: 'nova-senha-1' });
  assert.equal(r.st, 400, 'código errado');
  assert.equal((await pc('POST', '/api/recuperar', { codigo, login: 'vend', nova: 'nova-senha-1' })).st, 400, 'só administrador');
  r = await pc('POST', '/api/recuperar', { codigo, login: 'admin', nova: 'nova-senha-1' });
  assert.equal(r.st, 200, JSON.stringify(r.j));
  assert.equal(r.j.me.login, 'admin');
  assert.ok(!fs.existsSync(arq), 'arquivo apagado depois de usar');
  assert.equal((await pc('POST', '/api/recuperar', { codigo, login: 'admin', nova: 'outra-senha' })).st, 400, 'código só vale uma vez');
  assert.equal((await cliente()('POST', '/api/login', { login: 'admin', senha: 'nova-senha-1' })).st, 200, 'entra com a senha nova');
  assert.equal((await cliente()('POST', '/api/login', { login: 'admin', senha: 'senha-forte' })).st, 401, 'senha antiga não vale mais');
  // A recuperação encerra as sessões antigas do administrador: entra de novo para os próximos testes.
  assert.equal((await admin('GET', '/api/estado')).st, 401);
  assert.equal((await admin('POST', '/api/login', { login: 'admin', senha: 'nova-senha-1' })).st, 200);
});

test('esqueci a senha: código errado 5 vezes invalida o código', async () => {
  const pc = cliente();
  assert.equal((await pc('POST', '/api/recuperar/codigo', {})).st, 200);
  for (let i = 0; i < 5; i++) await pc('POST', '/api/recuperar', { codigo: 'xxxxxx', login: 'admin', nova: 'nova-senha-2' });
  const arq = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'RECUPERAR-SENHA.txt');
  assert.ok(!fs.existsSync(arq));
  const r = await pc('POST', '/api/recuperar', { codigo: '123456', login: 'admin', nova: 'nova-senha-2' });
  assert.match(r.j.erro, /vencido/);
});

test('exporta planilha xlsx', async () => {
  const r = await admin('POST', '/api/xlsx', { aoa: [['Título'], [], ['A', 'B'], [1, 'x']], larguras: [10, 20] });
  assert.equal(r.st, 200);
  assert.equal(r.buf.subarray(0, 2).toString(), 'PK');
});

test('backup baixa sem usuários e restaura', async () => {
  const b = await admin('GET', '/api/backup');
  assert.equal(b.st, 200);
  assert.equal(b.j.c.usuarios, undefined);
  assert.ok(b.j.c.vendas.length >= 2);
  const sem = { ...b.j, c: { ...b.j.c, vendas: [] } };
  assert.equal((await admin('POST', '/api/restaurar', sem)).st, 200);
  let e = await admin('GET', '/api/estado');
  assert.equal(e.j.c.vendas.length, 0);
  assert.ok(e.j.c.usuarios.length >= 2, 'usuários ficam');
  assert.equal((await admin('POST', '/api/restaurar', b.j)).st, 200);
  e = await admin('GET', '/api/estado');
  assert.ok(e.j.c.vendas.length >= 2);
});
