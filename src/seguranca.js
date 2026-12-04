// Segurança: quem pode falar com o servidor, quem pode entrar e quem é bloqueado.
//
// Camadas, nesta ordem, para cada requisição:
//  1. IP bloqueado?            -> recusa sem resposta útil.
//  2. De onde vem o IP?        -> o próprio PC (127.0.0.1), a rede Tailscale (100.64.0.0/10),
//                                 a rede local da loja, ou qualquer outro lugar (bloqueio imediato).
//  3. Qual aparelho é?         -> Tailscale: identidade criptográfica do nó (tailscale whois).
//                                 Rede local: endereço MAC lido da tabela ARP do Windows.
//  4. O aparelho foi aprovado? -> só aparelhos aprovados por um administrador chegam à tela de login.
//  5. Login com senha          -> tentativas erradas bloqueiam o IP e, depois, o usuário.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { agoraSeg } from './util.js';

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function ipDe(req) {
  return String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}

/** local | tailscale | lan | externo */
export function origemDoIp(ip) {
  if (ip === '127.0.0.1' || ip === '::1') return 'local';
  const m = IPV4.exec(ip);
  if (m) {
    const [a, b] = [+m[1], +m[2]];
    if (a === 100 && b >= 64 && b <= 127) return 'tailscale';
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'lan';
    if (a === 127) return 'local';
    return 'externo';
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('fd7a:115c:a1e0:')) return 'tailscale';
  if (v6.startsWith('fe80:') || v6.startsWith('fc') || v6.startsWith('fd')) return 'lan';
  return 'externo';
}

export const normMac = (m) => String(m || '').toUpperCase().replace(/-/g, ':');
const MAC_RE = /([0-9a-f]{2}[:-]){5}[0-9a-f]{2}/i;

function rodar(cmd, args, ms = 4000) {
  return new Promise((res) => {
    execFile(cmd, args, { timeout: ms, windowsHide: true }, (err, out) => res(err ? null : String(out)));
  });
}

/** MAC de um IP da rede local, pela tabela ARP (o servidor precisa ter falado com ele). */
export async function macDoIp(ip) {
  if (process.platform === 'win32') {
    const out = await rodar('arp', ['-a', ip]);
    const linha = out && out.split(/\r?\n/).find((l) => l.trim().startsWith(ip + ' '));
    const m = linha && MAC_RE.exec(linha);
    return m ? normMac(m[0]) : null;
  }
  try {
    const t = fs.readFileSync('/proc/net/arp', 'utf8');
    const l = t.split('\n').find((x) => x.split(/\s+/)[0] === ip);
    const m = l && MAC_RE.exec(l);
    if (m && m[0] !== '00:00:00:00:00:00') return normMac(m[0]);
  } catch { /* sem /proc */ }
  const out = await rodar('arp', ['-n', ip]);
  const m = out && MAC_RE.exec(out);
  return m ? normMac(m[0]) : null;
}

/** Identidade do aparelho na rede Tailscale, pelo cliente oficial instalado no PC. */
export async function tailscaleWhois(ip, cmd) {
  const out = await rodar(cmd, ['whois', '--json', ip]);
  if (!out) return null;
  try {
    const j = JSON.parse(out);
    const n = j.Node || {};
    if (!n.StableID && !n.ID) return null;
    return {
      no: String(n.StableID || n.ID),
      nome: (n.Hostinfo && n.Hostinfo.Hostname) || n.ComputedName || String(n.Name || '').split('.')[0],
      so: (n.Hostinfo && n.Hostinfo.OS) || '',
      usuario: (j.UserProfile && j.UserProfile.LoginName) || '',
      tags: n.Tags || [],
    };
  } catch { return null; }
}

export function hashSenha(senha) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(String(senha), salt, 64, { N: 16384, r: 8, p: 1 });
  return 'scrypt$' + salt.toString('hex') + '$' + h.toString('hex');
}

export function confereSenha(senha, guardado) {
  const [alg, s, h] = String(guardado || '').split('$');
  if (alg !== 'scrypt' || !s || !h) {
    crypto.scryptSync('x', 'y', 64); // mesmo tempo de resposta quando o usuário não existe
    return false;
  }
  const calc = crypto.scryptSync(String(senha), Buffer.from(s, 'hex'), 64, { N: 16384, r: 8, p: 1 });
  const ref = Buffer.from(h, 'hex');
  return ref.length === calc.length && crypto.timingSafeEqual(ref, calc);
}

export class Seguranca {
  constructor({ dir, armazem, conf, log }) {
    this.arq = path.join(dir, 'bloqueios.json');
    this.logArq = path.join(dir, 'seguranca.log');
    this.A = armazem;
    this.conf = conf;
    this.logAtividade = log;
    this.bloqueios = new Map(); // ip -> {ate, motivo, nivel}
    this.falhasIp = new Map(); // ip -> [tempos]
    this.falhasUsuario = new Map(); // login -> {n, ate}
    this.negadas = new Map(); // ip -> [tempos] de pedidos de aparelho não aprovado
    this.cache = new Map(); // ip -> {em, ident}
    this.sessoes = new Map(); // token -> {uid, aparelho, ultimo, ip}
    this.cadastroAte = 0;
    try {
      for (const [ip, b] of Object.entries(JSON.parse(fs.readFileSync(this.arq, 'utf8')))) this.bloqueios.set(ip, b);
    } catch { /* primeiro uso */ }
  }

  evento(tipo, ip, det) {
    const e = { em: agoraSeg(), tipo, ip, det: String(det || '').slice(0, 300) };
    fs.appendFile(this.logArq, JSON.stringify(e) + '\n', () => {});
    return e;
  }

  eventos(n = 300) {
    try {
      return fs.readFileSync(this.logArq, 'utf8').trim().split('\n').slice(-n).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse();
    } catch { return []; }
  }

  salvarBloqueios() {
    fs.writeFile(this.arq, JSON.stringify(Object.fromEntries(this.bloqueios)), () => {});
  }

  bloqueado(ip) {
    const b = this.bloqueios.get(ip);
    if (!b) return null;
    if (b.ate && b.ate < Date.now()) { this.bloqueios.delete(ip); this.salvarBloqueios(); return null; }
    return b;
  }

  bloquear(ip, motivo, minutos) {
    if (ip === '127.0.0.1' || ip === '::1') return; // nunca tranca o próprio PC
    const ant = this.bloqueios.get(ip);
    const nivel = (ant ? ant.nivel : 0) + 1;
    const min = Math.min(minutos * 2 ** (nivel - 1), 7 * 24 * 60);
    this.bloqueios.set(ip, { ate: Date.now() + min * 60000, motivo, nivel, em: agoraSeg() });
    this.salvarBloqueios();
    this.evento('bloqueio', ip, `${motivo} (${min} min)`);
  }

  desbloquear(ip) {
    this.bloqueios.delete(ip);
    this.falhasIp.delete(ip);
    this.negadas.delete(ip);
    this.salvarBloqueios();
    this.evento('desbloqueio', ip, 'manual');
  }

  /** Conta ocorrências recentes e devolve quantas houve na janela. */
  conta(mapa, chave, janelaMs) {
    const t = Date.now();
    const l = (mapa.get(chave) || []).filter((x) => t - x < janelaMs);
    l.push(t);
    mapa.set(chave, l);
    return l.length;
  }

  idAparelho(chave) {
    return 'ap' + crypto.createHash('sha256').update(chave).digest('hex').slice(0, 16);
  }

  /** Descobre quem é o aparelho. Devolve {origem, chave, id, nome, mac, ts} ou {erro}. */
  async identificar(ip) {
    const origem = origemDoIp(ip);
    if (origem === 'local') return { origem, chave: 'local', id: 'local', nome: 'PC servidor' };
    if (origem === 'externo') return { origem, erro: 'Endereço fora da rede Tailscale e da rede da loja' };
    if (origem === 'lan' && !this.conf.permitirRedeLocal) return { origem, erro: 'Acesso pela rede local desativado' };
    const c = this.cache.get(ip);
    if (c && Date.now() - c.em < 60000) return c.ident;
    let ident;
    if (origem === 'tailscale') {
      const w = await tailscaleWhois(ip, this.conf.tailscaleCmd);
      ident = w ? { origem, chave: 'ts:' + w.no, nome: w.nome, ts: w } : { origem, erro: 'Aparelho não reconhecido pelo Tailscale deste PC' };
    } else {
      const mac = await macDoIp(ip);
      ident = mac ? { origem, chave: 'mac:' + mac, nome: 'Aparelho ' + mac, mac } : { origem, erro: 'Não foi possível ler o endereço MAC' };
    }
    if (ident.chave) ident.id = this.idAparelho(ident.chave);
    this.cache.set(ip, { em: Date.now(), ident });
    return ident;
  }

  cadastroAberto() { return this.cadastroAte > Date.now(); }
  abrirCadastro(min) { this.cadastroAte = Date.now() + min * 60000; this.evento('cadastro', '-', `Cadastro de aparelhos aberto por ${min} min`); }
  fecharCadastro() { this.cadastroAte = 0; }

  /**
   * Decide se a requisição passa. Retorna {ok:true, aparelho} ou {ok:false, status, motivo, pendente}.
   */
  async porteiro(req) {
    const ip = ipDe(req);
    const b = this.bloqueado(ip);
    if (b) return { ok: false, status: 403, motivo: 'bloqueado', ip };
    const ident = await this.identificar(ip);
    if (ident.erro) {
      this.evento('negado', ip, ident.erro);
      // Fora da rede permitida: bloqueio imediato. Dentro: tolera alguns erros de leitura.
      if (ident.origem === 'externo' || this.conta(this.negadas, ip, 600000) > 5) this.bloquear(ip, ident.erro, 60);
      return { ok: false, status: 403, motivo: ident.erro, ip };
    }
    if (ident.origem === 'local') return { ok: true, ip, aparelho: { id: 'local', nome: 'PC servidor', status: 'aprovado', origem: 'local' } };

    let ap = this.A.get('aparelhos', ident.id);
    if (ap && ap.status === 'aprovado') {
      // Mesmo aparelho, mas o MAC/identidade precisa bater com o aprovado.
      if (ap.chave !== ident.chave) return { ok: false, status: 403, motivo: 'Identidade diferente da aprovada', ip };
      if (Date.now() - (ap.vistoMs || 0) > 600000 || ap.ip !== ip) this.A.put('aparelhos', { ...ap, ip, visto: agoraSeg(), vistoMs: Date.now() }, 'sistema');
      return { ok: true, ip, aparelho: ap };
    }
    if (ap && ap.status === 'bloqueado') {
      if (this.conta(this.negadas, ip, 600000) > 3) this.bloquear(ip, 'Aparelho bloqueado insistindo', 60);
      return { ok: false, status: 403, motivo: 'Aparelho bloqueado pelo administrador', ip };
    }
    if (!ap) {
      if (!this.cadastroAberto()) {
        this.evento('negado', ip, `Aparelho não cadastrado: ${ident.nome} (${ident.chave})`);
        if (this.conta(this.negadas, ip, 600000) > 3) this.bloquear(ip, 'Aparelho não cadastrado insistindo', 30);
        return { ok: false, status: 403, motivo: 'Aparelho não cadastrado', ip, fechado: true, nome: ident.nome };
      }
      ap = this.A.put('aparelhos', {
        id: ident.id, chave: ident.chave, origem: ident.origem, nome: ident.nome, mac: ident.mac || '',
        tsNome: ident.ts ? ident.ts.nome : '', tsUsuario: ident.ts ? ident.ts.usuario : '', tsSO: ident.ts ? ident.ts.so : '',
        ip, status: 'pendente', criado: agoraSeg(), codigo: String(crypto.randomInt(1000, 9999)),
      }, 'sistema');
      this.evento('pendente', ip, `Novo aparelho aguardando aprovação: ${ident.nome}`);
      this.logAtividade && this.logAtividade('Aparelho pediu acesso', `${ident.nome} (${ident.origem})`);
    }
    if (this.conta(this.negadas, ip, 60000) > 40) this.bloquear(ip, 'Excesso de pedidos sem aprovação', 15);
    return { ok: false, status: 403, motivo: 'Aguardando aprovação', ip, pendente: ap };
  }

  // ----- login -----
  podeTentar(ip, login) {
    const u = this.falhasUsuario.get(login);
    if (u && u.ate > Date.now()) return { ok: false, motivo: 'Usuário temporariamente bloqueado por muitas tentativas. Aguarde 15 minutos.' };
    return { ok: true };
  }

  falhaLogin(ip, login) {
    const n = this.conta(this.falhasIp, ip, this.conf.janelaMin * 60000);
    this.evento('login_falhou', ip, 'Usuário: ' + String(login).slice(0, 40));
    if (n >= this.conf.tentativasLogin) this.bloquear(ip, 'Muitas senhas erradas', this.conf.bloqueioMin);
    const u = this.falhasUsuario.get(login) || { n: 0, ate: 0 };
    u.n++;
    if (u.n >= this.conf.tentativasLogin * 2) { u.ate = Date.now() + 15 * 60000; u.n = 0; this.evento('usuario_travado', ip, login); }
    this.falhasUsuario.set(login, u);
  }

  sucessoLogin(ip, login) {
    this.falhasIp.delete(ip);
    this.falhasUsuario.delete(login);
  }

  // ----- sessões -----
  criarSessao(uid, aparelho, ip) {
    const t = crypto.randomBytes(32).toString('base64url');
    this.sessoes.set(t, { uid, aparelho, ip, ultimo: Date.now(), criado: Date.now() });
    return t;
  }

  sessao(token, aparelhoId) {
    const s = token && this.sessoes.get(token);
    if (!s) return null;
    const max = this.conf.sessaoHoras * 3600000;
    if (Date.now() - s.ultimo > max) { this.sessoes.delete(token); return null; }
    if (s.aparelho !== aparelhoId) { this.sessoes.delete(token); return null; } // cookie copiado para outro aparelho
    s.ultimo = Date.now();
    return s;
  }

  encerrar(token) { this.sessoes.delete(token); }
  encerrarDoUsuario(uid) { for (const [t, s] of this.sessoes) if (s.uid === uid) this.sessoes.delete(t); }
  encerrarDoAparelho(ap) { for (const [t, s] of this.sessoes) if (s.aparelho === ap) this.sessoes.delete(t); }
}
