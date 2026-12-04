// Armazenamento em disco: uma foto completa (base.json) + um diário de alterações
// (diario.jsonl) gravado com fsync a cada operação. Se o PC desligar no meio de uma
// gravação, no máximo a última linha incompleta é descartada ao reiniciar.
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';

export const COLLS = ['produtos', 'vendas', 'compras', 'movest', 'lanc', 'contas', 'clientes', 'fornecedores', 'usuarios', 'fixas', 'pedidos', 'aparelhos'];
const ID_OK = /^[A-Za-z0-9_.:@+~-]{1,120}$/;

export class Armazem extends EventEmitter {
  constructor(dir) {
    super();
    this.dir = dir;
    this.anexosDir = path.join(dir, 'anexos');
    fs.mkdirSync(this.anexosDir, { recursive: true });
    this.D = Object.fromEntries(COLLS.map((c) => [c, new Map()]));
    this.cfg = {};
    this.base = path.join(dir, 'base.json');
    this.diario = path.join(dir, 'diario.jsonl');
    this.ops = 0;
    this.carregar();
    this.compactar();
  }

  carregar() {
    if (fs.existsSync(this.base)) {
      const o = JSON.parse(fs.readFileSync(this.base, 'utf8'));
      this.cfg = o.cfg || {};
      for (const c of COLLS) for (const d of o.c?.[c] || []) this.D[c].set(d.id, d);
    }
    if (fs.existsSync(this.diario)) {
      const linhas = fs.readFileSync(this.diario, 'utf8').split('\n');
      for (const l of linhas) {
        if (!l.trim()) continue;
        let op;
        try { op = JSON.parse(l); } catch { continue; } // linha cortada por queda de energia
        this.aplicar(op);
      }
    }
  }

  aplicar(op) {
    if (op.op === 'put' && this.D[op.c]) this.D[op.c].set(op.doc.id, op.doc);
    else if (op.op === 'del' && this.D[op.c]) this.D[op.c].delete(op.id);
    else if (op.op === 'cfg') this.cfg = op.cfg;
  }

  gravar(op) {
    if (!this.fd) this.fd = fs.openSync(this.diario, 'a');
    fs.writeSync(this.fd, JSON.stringify(op) + '\n');
    fs.fsyncSync(this.fd);
    this.aplicar(op);
    if (++this.ops >= 3000) this.compactar();
  }

  compactar() {
    const tmp = this.base + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.foto()));
    const fd = fs.openSync(tmp, 'r+');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fs.renameSync(tmp, this.base);
    if (this.fd) { fs.closeSync(this.fd); this.fd = null; }
    fs.writeFileSync(this.diario, '');
    this.ops = 0;
  }

  foto() {
    return { cfg: this.cfg, c: Object.fromEntries(COLLS.map((c) => [c, [...this.D[c].values()]])) };
  }

  validar(c, doc) {
    if (!this.D[c]) throw new Error('Coleção inválida: ' + c);
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('Registro inválido');
    if (!ID_OK.test(String(doc.id || ''))) throw new Error('Identificador inválido');
    if (JSON.stringify(doc).length > 300_000) throw new Error('Registro grande demais');
  }

  get(c, id) { return this.D[c]?.get(id); }
  todos(c) { return [...this.D[c].values()]; }
  vivos(c) { return this.todos(c).filter((x) => !x.excluido); }

  put(c, doc, quem) {
    this.validar(c, doc);
    const antes = this.D[c].get(doc.id);
    doc = { ...doc, upd: Date.now() };
    this.gravar({ op: 'put', c, doc });
    this.emit('mudou', { c, id: doc.id, doc, antes, quem });
    return doc;
  }

  del(c, id, quem) {
    if (!this.D[c]?.has(id)) return;
    const antes = this.D[c].get(id);
    this.gravar({ op: 'del', c, id });
    this.emit('mudou', { c, id, doc: null, antes, quem });
  }

  setCfg(cfg, quem) {
    this.gravar({ op: 'cfg', cfg });
    this.emit('cfg', { cfg, quem });
  }

  salvarAnexo(id, buf) {
    if (!/^ax[a-z0-9]+$/.test(id)) throw new Error('Anexo inválido');
    fs.writeFileSync(path.join(this.anexosDir, id + '.jpg'), buf);
  }

  lerAnexo(id) {
    if (!/^ax[a-z0-9]+$/.test(id)) return null;
    const f = path.join(this.anexosDir, id + '.jpg');
    return fs.existsSync(f) ? fs.readFileSync(f) : null;
  }
}
