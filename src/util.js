// Funções pequenas usadas por vários módulos do servidor.
import crypto from 'node:crypto';

export const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
export const hoje = () => ymd(new Date());
export const agora = () => {
  const d = new Date();
  return ymd(d) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
};
export const agoraSeg = () => agora() + ':' + pad(new Date().getSeconds());
export const pd = (s) => {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const addD = (s, n) => {
  const d = pd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
};
/** Dias entre duas datas (AAAA-MM-DD...), b - a. */
export const dias = (a, b) => Math.round((pd(b) - pd(a)) / 864e5);
export const fd = (s) => (s ? String(s).slice(8, 10) + '/' + String(s).slice(5, 7) + '/' + String(s).slice(0, 4) : '');
export const fdt = (s) => (s ? fd(s) + (String(s).length > 10 ? ' ' + String(s).slice(11, 16) : '') : '');
export const num = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  v = String(v ?? '').trim().replace(/\s|R\$/g, '');
  if (v.includes(',')) v = v.replace(/\./g, '').replace(',', '.');
  const x = parseFloat(v);
  return Number.isFinite(x) ? x : 0;
};
export const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
export const sum = (a, f) => a.reduce((s, x) => s + (f ? f(x) : x), 0);
/** Texto simples, sem espaços especiais (impressora e PDF usam tabelas de 8 bits). */
export const limpo = (s) => String(s ?? '').replace(/[  ]/g, ' ').replace(/[–—]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
export const R = (n) => limpo((Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
export const N = (n, d = 3) => limpo((Number(n) || 0).toLocaleString('pt-BR', { maximumFractionDigits: d }));
export const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const uid = (p) => p + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
export const soDigitos = (s) => String(s ?? '').replace(/\D/g, '');
/** Compara telefones pelos últimos 10 dígitos (DDD + número, ignora 55 e o 9 extra). */
export const mesmoTelefone = (a, b) => {
  const x = soDigitos(a), y = soDigitos(b);
  if (x.length < 8 || y.length < 8) return false;
  const k = (t) => { t = t.replace(/^55(?=\d{10,11}$)/, ''); return t.length === 11 ? t.slice(0, 2) + t.slice(3) : t.slice(-10); };
  return k(x) === k(y);
};
export const formatarTelefone = (d) => {
  d = soDigitos(d).replace(/^55(?=\d{10,11}$)/, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return d;
};

export function extenso(v) {
  const u = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
  const d = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
  const c = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
  const a9 = (n) => {
    if (n === 100) return 'cem';
    const p = [], C = Math.floor(n / 100), r = n % 100;
    if (C) p.push(c[C]);
    if (r) { if (r < 20) p.push(u[r]); else { const D = Math.floor(r / 10), U = r % 10; p.push(d[D] + (U ? ' e ' + u[U] : '')); } }
    return p.join(' e ');
  };
  const inte = (n) => {
    const mi = Math.floor(n / 1e6), mil = Math.floor((n % 1e6) / 1000), r = n % 1000, ps = [];
    if (mi) ps.push(mi === 1 ? 'um milhão' : a9(mi) + ' milhões');
    if (mil) ps.push(mil === 1 ? 'mil' : a9(mil) + ' mil');
    if (r) ps.push(a9(r));
    return ps.map((p, i) => (i === 0 ? p : (i === ps.length - 1 && r && (r < 100 || r % 100 === 0) ? ' e ' : ' ') + p)).join('');
  };
  const ct = Math.round(v * 100), RR = Math.floor(ct / 100), CC = ct % 100;
  let o = '';
  if (RR) o = inte(RR) + (RR === 1 ? ' real' : RR % 1e6 === 0 ? ' de reais' : ' reais');
  if (CC) o += (o ? ' e ' : '') + a9(CC) + (CC === 1 ? ' centavo' : ' centavos');
  return o || 'zero real';
}
