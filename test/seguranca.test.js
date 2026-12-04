import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Armazem } from '../src/armazem.js';
import { Seguranca, origemDoIp, hashSenha, confereSenha } from '../src/seguranca.js';

const conf = { permitirRedeLocal: true, tentativasLogin: 3, janelaMin: 15, bloqueioMin: 30, sessaoHoras: 12 };

function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-seg-'));
  // "tailscale" falso: responde whois com uma identidade conforme o IP.
  const fake = path.join(dir, 'tailscale');
  fs.writeFileSync(fake, '#!/bin/sh\nif [ "$3" = "100.64.0.9" ]; then exit 1; fi\necho "{\\"Node\\":{\\"StableID\\":\\"n-$3\\",\\"Hostinfo\\":{\\"Hostname\\":\\"celular\\",\\"OS\\":\\"android\\"}},\\"UserProfile\\":{\\"LoginName\\":\\"dono@x\\"}}"\n');
  fs.chmodSync(fake, 0o755);
  const A = new Armazem(path.join(dir, 'dados'));
  const S = new Seguranca({ dir: path.join(dir, 'dados'), armazem: A, conf: { ...conf, tailscaleCmd: fake } });
  return { A, S };
}
const req = (ip) => ({ socket: { remoteAddress: ip }, headers: {} });

test('classifica a origem do IP', () => {
  assert.equal(origemDoIp('127.0.0.1'), 'local');
  assert.equal(origemDoIp('100.101.5.6'), 'tailscale');
  assert.equal(origemDoIp('100.128.0.1'), 'externo');
  assert.equal(origemDoIp('192.168.0.20'), 'lan');
  assert.equal(origemDoIp('8.8.8.8'), 'externo');
  assert.equal(origemDoIp('fd7a:115c:a1e0::1'), 'tailscale');
});

test('senha com scrypt', () => {
  const h = hashSenha('abc12345');
  assert.ok(h.startsWith('scrypt$'));
  assert.equal(confereSenha('abc12345', h), true);
  assert.equal(confereSenha('errada', h), false);
  assert.equal(confereSenha('x', 'lixo'), false);
});

test('IP de fora é bloqueado na hora', async () => {
  const { S } = montar();
  const r = await S.porteiro(req('8.8.8.8'));
  assert.equal(r.ok, false);
  assert.ok(S.bloqueado('8.8.8.8'));
});

test('aparelho novo com cadastro fechado é recusado e, insistindo, bloqueado', async () => {
  const { S, A } = montar();
  for (let i = 0; i < 3; i++) assert.equal((await S.porteiro(req('100.64.0.5'))).fechado, true);
  await S.porteiro(req('100.64.0.5'));
  assert.ok(S.bloqueado('100.64.0.5'));
  assert.equal(A.vivos('aparelhos').length, 0);
});

test('cadastro aberto: aparelho fica pendente até o admin aprovar', async () => {
  const { S, A } = montar();
  S.abrirCadastro(10);
  const r = await S.porteiro(req('100.64.0.7'));
  assert.equal(r.ok, false);
  assert.ok(r.pendente);
  assert.match(r.pendente.codigo, /^\d{4}$/);
  const ap = A.vivos('aparelhos')[0];
  assert.equal(ap.status, 'pendente');
  assert.equal(ap.tsNome, 'celular');
  A.put('aparelhos', { ...ap, status: 'aprovado' });
  S.fecharCadastro();
  const ok = await S.porteiro(req('100.64.0.7'));
  assert.equal(ok.ok, true);
  A.put('aparelhos', { ...A.get('aparelhos', ap.id), status: 'bloqueado' });
  assert.equal((await S.porteiro(req('100.64.0.7'))).ok, false);
});

test('IP do Tailscale que o Tailscale não reconhece é recusado', async () => {
  const { S } = montar();
  S.abrirCadastro(10);
  const r = await S.porteiro(req('100.64.0.9'));
  assert.equal(r.ok, false);
  assert.match(r.motivo, /Tailscale/);
});

test('senhas erradas bloqueiam o IP; o PC servidor nunca é bloqueado', () => {
  const { S } = montar();
  for (let i = 0; i < 3; i++) S.falhaLogin('100.64.0.8', 'admin');
  assert.ok(S.bloqueado('100.64.0.8'));
  for (let i = 0; i < 10; i++) S.falhaLogin('127.0.0.1', 'admin');
  assert.equal(S.bloqueado('127.0.0.1'), null);
  assert.equal(S.podeTentar('127.0.0.1', 'admin').ok, false, 'usuário travado depois de muitas falhas');
});

test('bloqueio dobra a cada reincidência', () => {
  const { S } = montar();
  S.bloquear('100.64.1.1', 'teste', 30);
  const a = S.bloqueado('100.64.1.1').ate;
  S.bloquear('100.64.1.1', 'teste', 30);
  const b = S.bloqueado('100.64.1.1').ate;
  assert.ok(b - Date.now() > (a - Date.now()) * 1.8);
});

test('sessão presa ao aparelho', () => {
  const { S } = montar();
  const t = S.criarSessao('u1', 'apA', '100.64.0.2');
  assert.ok(S.sessao(t, 'apA'));
  assert.equal(S.sessao(t, 'apB'), null, 'cookie copiado para outro aparelho não vale');
  assert.equal(S.sessao(t, 'apA'), null, 'e a sessão é encerrada');
});
