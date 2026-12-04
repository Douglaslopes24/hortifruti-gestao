// Conexão com o WhatsApp do celular da loja, pelo mesmo método do WhatsApp Web (QR Code).
// A sessão fica na pasta "whatsapp-sessao" deste PC. Quem tiver essa pasta tem o WhatsApp
// da loja: ela não vai para o GitHub nem para o backup.
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import QRCode from 'qrcode';

export class WhatsApp extends EventEmitter {
  constructor(dirSessao, log) {
    super();
    this.dir = dirSessao;
    this.log = log || (() => {});
    this.status = 'desligado';
    this.qr = null;
    this.sock = null;
    this.numero = '';
    this.porChat = new Map(); // limite de mensagens por conversa
    this.tentativas = 0;
  }

  info() { return { status: this.status, qr: this.qr, numero: this.numero }; }

  setStatus(s, extra) { this.status = s; if (extra) Object.assign(this, extra); this.emit('status', this.info()); }

  async iniciar() {
    if (this.sock || this.iniciando) return;
    this.iniciando = true;
    try {
      const B = await import('@whiskeysockets/baileys');
      const makeWASocket = B.default || B.makeWASocket;
      const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, Browsers } = B;
      const pino = (await import('pino')).default;
      fs.mkdirSync(this.dir, { recursive: true });
      const { state, saveCreds } = await useMultiFileAuthState(this.dir);
      let version;
      try { ({ version } = await fetchLatestBaileysVersion()); } catch { /* usa a versão embutida */ }
      this.setStatus('conectando');
      const sock = makeWASocket({
        auth: state, version, logger: pino({ level: 'silent' }),
        browser: Browsers ? Browsers.windows('Hortifruti Gestão') : ['Hortifruti Gestão', 'Chrome', '1.0'],
        markOnlineOnConnect: false, syncFullHistory: false,
      });
      this.sock = sock;
      sock.ev.on('creds.update', saveCreds);
      sock.ev.on('connection.update', async (u) => {
        if (u.qr) this.setStatus('aguardando_qr', { qr: await QRCode.toDataURL(u.qr, { margin: 1, width: 300 }) });
        if (u.connection === 'open') {
          this.tentativas = 0;
          this.setStatus('conectado', { qr: null, numero: String(sock.user && sock.user.id || '').split(':')[0].split('@')[0] });
          this.log('WhatsApp conectado', this.numero);
        }
        if (u.connection === 'close') {
          const code = u.lastDisconnect && u.lastDisconnect.error && u.lastDisconnect.error.output && u.lastDisconnect.error.output.statusCode;
          this.sock = null;
          if (code === DisconnectReason.loggedOut) {
            fs.rmSync(this.dir, { recursive: true, force: true });
            this.setStatus('desconectado', { qr: null, numero: '' });
            this.log('WhatsApp desconectado', 'Sessão encerrada no celular. Leia o QR Code de novo.');
            setTimeout(() => this.iniciar(), 2000);
          } else if (!this.parado) {
            this.tentativas++;
            this.setStatus('reconectando');
            setTimeout(() => this.iniciar(), Math.min(60000, 2000 * this.tentativas));
          }
        }
      });
      sock.ev.on('messages.upsert', ({ messages, type }) => {
        if (type !== 'notify') return;
        for (const m of messages) this.recebida(m).catch((e) => this.log('Erro na mensagem do WhatsApp', e.message));
      });
    } catch (e) {
      this.setStatus('erro', { erro: e.message });
      this.log('Erro ao iniciar WhatsApp', e.message);
      this.sock = null;
      if (!this.parado) setTimeout(() => this.iniciar(), 30000);
    } finally { this.iniciando = false; }
  }

  async recebida(m) {
    if (!m.message || m.key.fromMe) return;
    const jid = m.key.remoteJid || '';
    if (!/@(s\.whatsapp\.net|lid)$/.test(jid)) return; // ignora grupos, status e canais
    const msg = m.message.ephemeralMessage ? m.message.ephemeralMessage.message : m.message;
    const texto = msg.conversation || (msg.extendedTextMessage && msg.extendedTextMessage.text) || (msg.buttonsResponseMessage && msg.buttonsResponseMessage.selectedDisplayText) || '';
    if (!texto) return;
    // Proteção contra spam: até 15 mensagens por minuto por conversa.
    const t = Date.now();
    const l = (this.porChat.get(jid) || []).filter((x) => t - x < 60000);
    l.push(t);
    this.porChat.set(jid, l);
    if (l.length > 15) return;
    // Em conversas com endereço "@lid", o número real vem em remoteJidAlt/senderPn.
    const alt = m.key.remoteJidAlt || m.key.senderPn || '';
    const telefone = (jid.endsWith('@s.whatsapp.net') ? jid : alt).split('@')[0].split(':')[0];
    this.emit('mensagem', { jid, telefone, nome: m.pushName || '', texto: String(texto).slice(0, 2000) });
  }

  async enviar(jid, texto) {
    if (!this.sock || this.status !== 'conectado') throw new Error('WhatsApp não está conectado');
    await this.sock.sendMessage(jid, { text: texto });
  }

  async sair() {
    this.parado = true;
    try { if (this.sock) await this.sock.logout(); } catch { /* já caiu */ }
    this.sock = null;
    fs.rmSync(this.dir, { recursive: true, force: true });
    this.setStatus('desconectado', { qr: null, numero: '' });
    this.parado = false;
    setTimeout(() => this.iniciar(), 1500);
  }

  parar() { this.parado = true; try { this.sock && this.sock.end(undefined); } catch { /* ok */ } this.sock = null; this.setStatus('desligado', { qr: null }); }
}
