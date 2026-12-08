/* Central Rebanho — área de Representação (De Heus e outras representadas).
   Só para ADMIN. Lê XML de NF-e e a planilha de comissão da De Heus no navegador,
   guarda tudo na planilha privada do Apps Script e calcula conciliação e divisão entre RCAs.
   Não contém dados de clientes: tudo vem da planilha privada. */
(function () {
  'use strict';
  if (typeof openModule !== 'function' || typeof showModules !== 'function') return;

  const REP = { data: null, tab: 'resumo', ocp: '', month: '', busy: false };
  const qs = (s, el) => (el || document).querySelector(s);
  const qsa = (s, el) => Array.from((el || document).querySelectorAll(s));
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const num = v => { const n = Number(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? n : 0; };
  const r2 = v => Math.round(v * 100) / 100;
  const brl = v => (num(v) < 0 ? '-' : '') + 'R$ ' + Math.abs(num(v)).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pct = v => num(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%';
  const dbr = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s)) ? String(s).split('-').reverse().join('/') : String(s || '');
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  const linhaOf = cat => String(cat || '').split('_')[0].toUpperCase();
  const nfKey = s => String(s || '').replace(/\D/g, '').replace(/^0+/, '');
  const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const monthLabel = m => /^\d{4}-\d{2}$/.test(m) ? MONTHS[+m.slice(5) - 1] + '/' + m.slice(0, 4) : (m || 'sem mês');
  const addMonths = (d, k) => { const x = new Date(d.getFullYear(), d.getMonth() + k, 1); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0'); };
  const todayIso = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const daysBetween = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
  const excelDate = v => { if (v == null || v === '') return ''; if (/^\d{4}-\d{2}-\d{2}/.test(String(v))) return String(v).slice(0, 10); const n = Number(v); if (!isFinite(n) || n < 20000) return ''; const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000); return d.toISOString().slice(0, 10); };
  const call = (op, extra) => api('/api/representation', { method: 'POST', body: JSON.stringify(Object.assign({ op }, extra || {})) });

  /* ───────── leitura de arquivos no navegador ───────── */
  async function unzip(buf) {
    const dv = new DataView(buf); let e = buf.byteLength - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('Arquivo não é uma planilha Excel (.xlsx) válida.');
    const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); const files = {};
    for (let i = 0; i < n; i++) {
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nl));
      const lnl = dv.getUint16(off + 26, true), lel = dv.getUint16(off + 28, true);
      files[name] = { method, data: new Uint8Array(buf, off + 30 + lnl + lel, csize) }; p += 46 + nl + el + cl;
    }
    return files;
  }
  async function zipText(f) {
    if (!f) return '';
    if (f.method === 0) return new TextDecoder().decode(f.data);
    if (typeof DecompressionStream !== 'function') throw new Error('Este navegador não consegue abrir planilhas. Use o Chrome ou o Edge atualizados.');
    return await new Response(new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  }
  const xmlDecode = s => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  async function readXlsx(file) {
    const z = await unzip(await file.arrayBuffer());
    const ss = [...(await zipText(z['xl/sharedStrings.xml'])).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => xmlDecode([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join('')));
    const wb = await zipText(z['xl/workbook.xml']), rels = await zipText(z['xl/_rels/workbook.xml.rels']);
    const relList = [...rels.matchAll(/<Relationship [^>]*>/g)].map(x => x[0]);
    const sheets = [];
    for (const m of wb.matchAll(/<sheet [^>]*>/g)) {
      const name = xmlDecode((m[0].match(/name="([^"]*)"/) || [])[1] || ''), rid = (m[0].match(/r:id="([^"]*)"/) || [])[1];
      const rel = relList.find(x => x.includes('Id="' + rid + '"')); if (!rel) continue;
      const target = 'xl/' + rel.match(/Target="([^"]+)"/)[1].replace(/^\/?xl\//, '');
      const xml = await zipText(z[target]); const rows = [];
      for (const r of xml.matchAll(/<row [^>]*>([\s\S]*?)<\/row>/g)) {
        const row = {};
        for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          const t = (c[2].match(/t="(\w+)"/) || [])[1]; let v = ((c[3] || '').match(/<v>([\s\S]*?)<\/v>/) || [])[1];
          if (t === 's') v = ss[+v]; else if (t === 'inlineStr') v = xmlDecode(((c[3] || '').match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1] || ''); else if (v != null) v = xmlDecode(v);
          if (v != null) row[c[1]] = v;
        }
        rows.push(row);
      }
      sheets.push({ name, rows });
    }
    return sheets;
  }
  async function parseDeHeus(file) {
    const sheets = await readXlsx(file);
    let sheet = null, head = -1, cols = {};
    for (const s of sheets) {
      for (let i = 0; i < Math.min(s.rows.length, 30); i++) {
        const map = {}; Object.entries(s.rows[i]).forEach(([k, v]) => { map[norm(v)] = k; });
        if (map['FATURA'] && map['COMISSAO REPRESENTANTE']) { sheet = s; head = i; cols = map; break; }
      }
      if (sheet) break;
    }
    if (!sheet) throw new Error('Não encontrei a aba de relatório (com as colunas "Fatura" e "Comissão Representante") nesta planilha.');
    const g = (row, name) => row[cols[norm(name)]];
    const lines = [];
    sheet.rows.slice(head + 1).forEach(row => {
      const fatura = nfKey(g(row, 'Fatura')); if (!fatura) return;
      lines.push({ fatura, emissao: excelDate(g(row, 'Data')), conta: g(row, 'Conta') || '', cliente: g(row, 'Nome') || '', valor_fatura: num(g(row, 'Valor da fatura')),
        pagamento: excelDate(g(row, 'Data Pagamento')), vencimento: excelDate(g(row, 'Data Vencimento')), valor_pago: num(g(row, 'Valor Pago Fatura')),
        item: g(row, 'Número do item') || '', produto: g(row, 'Item') || '', categoria: g(row, 'Categoria de venda') || '', valor_item: num(g(row, 'Valor Item')),
        comissao: num(g(row, 'Comissão Representante')), pct: num(g(row, '% Comissão do rep.vendas')), ocp: g(row, 'Ordem de compra') || '' });
    });
    let ocp = (lines.find(l => /OCP-\d+/i.test(l.ocp)) || {}).ocp || '';
    if (!ocp) for (const s of sheets) for (const row of s.rows) for (const v of Object.values(row)) { const m = String(v).match(/OCP-\d+/i); if (m && !ocp) ocp = m[0]; }
    if (!ocp) { const m = file.name.match(/OCP-\d+/i); if (m) ocp = m[0]; }
    const pagos = lines.map(l => l.pagamento).filter(Boolean).sort();
    return { ocp: String(ocp).toUpperCase(), representada: 'De Heus', arquivo: file.name, periodo: pagos.length ? dbr(pagos[0]) + ' a ' + dbr(pagos[pagos.length - 1]) : '', lines };
  }
  async function parseNFe(file) {
    const text = await file.text();
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error(file.name + ': XML inválido.');
    const one = (el, tag) => { const x = (el || doc).getElementsByTagName(tag)[0]; return x ? x.textContent.trim() : ''; };
    const inf = doc.getElementsByTagName('infNFe')[0]; if (!inf) throw new Error(file.name + ': não é um XML de NF-e.');
    const ide = inf.getElementsByTagName('ide')[0], emit = inf.getElementsByTagName('emit')[0], dest = inf.getElementsByTagName('dest')[0];
    const chave = (inf.getAttribute('Id') || '').replace(/\D/g, '') || one(doc, 'chNFe');
    const dups = Array.from(inf.getElementsByTagName('dup')).map((d, i) => ({ parcela: one(d, 'nDup') || String(i + 1), vencimento: one(d, 'dVenc').slice(0, 10), valor: num(one(d, 'vDup')) }));
    const emissao = (one(ide, 'dhEmi') || one(ide, 'dEmi')).slice(0, 10), valor = num(one(inf.getElementsByTagName('ICMSTot')[0], 'vNF'));
    if (!dups.length && emissao) dups.push({ parcela: '1', vencimento: emissao, valor, semDuplicata: true });
    return { chave, numero: nfKey(one(ide, 'nNF')), serie: one(ide, 'serie'), emissao, emitente_cnpj: one(emit, 'CNPJ'), emitente: one(emit, 'xNome'),
      cliente_doc: one(dest, 'CNPJ') || one(dest, 'CPF'), cliente: one(dest, 'xNome'), valor, parcelas: dups, arquivo: file.name };
  }

  /* ───────── cálculos ───────── */
  function cadastroFor(cliente, categoria) {
    const rows = (REP.data.cadastro || []), c = norm(cliente), lin = linhaOf(categoria);
    const same = rows.filter(r => { const rc = norm(r.cliente); return rc && (rc === c || c.startsWith(rc) || rc.startsWith(c)); });
    const specific = same.filter(r => String(r.linha || '*').toUpperCase() === lin);
    return specific.length ? specific : same.filter(r => !r.linha || r.linha === '*');
  }
  function linesOf(ocp) { return (REP.data.linhas || []).filter(l => String(l.ocp) === String(ocp)); }
  function parcelsOfLines(lines) {
    const m = new Map();
    lines.forEach(l => {
      const k = l.fatura + '|' + l.vencimento + '|' + r2(num(l.valor_pago));
      if (!m.has(k)) m.set(k, { fatura: String(l.fatura), cliente: l.cliente, emissao: l.emissao, vencimento: l.vencimento, pagamento: l.pagamento, valor_fatura: num(l.valor_fatura), valor_pago: num(l.valor_pago), comissao: 0, ocp: l.ocp });
      m.get(k).comissao += num(l.comissao);
    });
    return Array.from(m.values());
  }
  function conciliation(ocp) {
    const notes = new Map((REP.data.notas || []).map(n => [nfKey(n.numero), n]));
    const parcels = REP.data.parcelas || [];
    return parcelsOfLines(linesOf(ocp)).map(p => {
      const note = notes.get(nfKey(p.fatura));
      let status = 'ok', msg = 'Confere';
      if (p.valor_pago < 0 || p.valor_fatura < 0) { status = 'info'; msg = 'Devolução / estorno'; }
      else if (!note) { status = 'warn'; msg = 'NF ainda não enviada'; }
      else {
        const ps = parcels.filter(x => nfKey(x.nf) === nfKey(p.fatura));
        const byDate = ps.find(x => Math.abs(daysBetween(x.vencimento, p.vencimento)) <= 5);
        const close = x => Math.abs(num(x.valor) - p.valor_pago) <= Math.max(1, num(x.valor) * 0.002);
        if (Math.abs(num(note.valor) - p.valor_fatura) > Math.max(1, p.valor_fatura * 0.01)) { status = 'bad'; msg = 'Valor da NF diferente (XML ' + brl(note.valor) + ')'; }
        else if (byDate && close(byDate)) { status = 'ok'; msg = 'Confere · parcela ' + byDate.parcela + ' de ' + ps.length; }
        else if (byDate) { status = 'bad'; msg = 'Valor da parcela diferente (XML ' + brl(byDate.valor) + ')'; }
        else if (ps.find(close)) { status = 'warn'; msg = 'Valor confere, vencimento diferente'; }
        else { status = 'bad'; msg = 'Parcela não prevista no XML'; }
      }
      return Object.assign(p, { status, msg });
    }).sort((a, b) => ({ bad: 0, warn: 1, info: 2, ok: 3 }[a.status] - { bad: 0, warn: 1, info: 2, ok: 3 }[b.status]) || a.fatura.localeCompare(b.fatura));
  }
  function paidMap() {
    const m = new Map();
    (REP.data.linhas || []).forEach(l => { const k = nfKey(l.fatura); const o = m.get(k) || { pago: 0, com: 0, venc: new Map() }; const key = l.vencimento + '|' + r2(num(l.valor_pago)); if (!o.venc.has(key)) { o.venc.set(key, { vencimento: l.vencimento, valor: num(l.valor_pago), ocp: l.ocp }); o.pago += num(l.valor_pago); } o.com += num(l.comissao); m.set(k, o); });
    return m;
  }
  function openParcels() {
    const paid = paidMap(), today = todayIso(), out = [];
    // Período coberto pelos relatórios enviados (datas de pagamento): só cobra parcela vencida dentro dele.
    const pays = (REP.data.linhas || []).map(l => String(l.pagamento || '')).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort();
    const cover = pays.length ? { ini: pays[0].slice(0, 8) + '01', fim: pays[pays.length - 1] } : null;
    const clientPct = new Map(); (REP.data.linhas || []).forEach(l => { const k = norm(l.cliente); const o = clientPct.get(k) || { c: 0, v: 0, seen: new Set() }; o.c += num(l.comissao); const key = l.fatura + '|' + l.vencimento + '|' + l.valor_pago; if (!o.seen.has(key)) { o.seen.add(key); o.v += num(l.valor_pago); } clientPct.set(k, o); });
    (REP.data.notas || []).forEach(n => {
      const ps = (REP.data.parcelas || []).filter(p => String(p.chave) === String(n.chave)), info = paid.get(nfKey(n.numero));
      const rate = info && info.pago > 0 ? info.com / info.pago : (clientPct.get(norm(n.cliente)) && clientPct.get(norm(n.cliente)).v > 0 ? clientPct.get(norm(n.cliente)).c / clientPct.get(norm(n.cliente)).v : null);
      ps.forEach(p => {
        const hit = info && Array.from(info.venc.values()).find(v => Math.abs(daysBetween(v.vencimento, p.vencimento)) <= 5 && Math.abs(v.valor - num(p.valor)) <= Math.max(1, num(p.valor) * 0.002));
        if (hit) return;
        let situacao = 'A vencer', alerta = false;
        if (!cover) situacao = p.vencimento < today ? 'Vencida (nenhum relatório enviado para conferir)' : 'A vencer';
        else if (p.vencimento < cover.ini) situacao = 'Anterior aos relatórios enviados';
        else if (p.vencimento > cover.fim) situacao = p.vencimento < today ? 'Aguardando o próximo relatório' : 'A vencer';
        else { situacao = 'Vencida, sem pagamento nos relatórios'; alerta = true; }
        out.push({ nf: n.numero, cliente: n.cliente, emissao: n.emissao, parcela: p.parcela + '/' + ps.length, vencimento: p.vencimento, valor: num(p.valor), situacao, alerta, comissao: rate == null ? null : num(p.valor) * rate });
      });
    });
    return out.sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  }
  function division(month) {
    const reps = (REP.data.relatorios || []).filter(r => String(r.pagamento_rca) === month);
    const people = new Map(), semRca = new Map(), reprs = new Set();
    // Soma a base de comissão por pessoa/representada/percentual e só no fim aplica o % e arredonda (como na planilha do Guilherme).
    const get = pessoa => { const o = people.get(pessoa) || { pessoa, por: {}, bases: {}, total: 0 }; people.set(pessoa, o); return o; };
    const addBase = (pessoa, repr, base, p) => { reprs.add(repr); const o = get(pessoa), k = repr + '|' + p; o.bases[k] = (o.bases[k] || 0) + base; };
    const add = (pessoa, repr, v) => { reprs.add(repr); const o = get(pessoa); o.por[repr] = (o.por[repr] || 0) + v; };
    reps.forEach(rep => {
      const repr = rep.representada || 'De Heus';
      linesOf(rep.ocp).forEach(l => {
        const rows = cadastroFor(l.cliente, l.categoria), c = num(l.comissao);
        if (!rows.length) { const k = l.cliente + ' [' + (linhaOf(l.categoria) || '—') + ']'; semRca.set(k, (semRca.get(k) || 0) + c); return; }
        rows.forEach(r => {
          if (r.rca && num(r.pct_rca)) addBase(r.rca, repr, c, num(r.pct_rca));
          if (r.supervisor && num(r.pct_supervisor)) addBase(r.supervisor, repr, c, num(r.pct_supervisor));
        });
      });
    });
    (REP.data.outras || []).filter(o => String(o.pagamento_rca) === month).forEach(o => add(o.pessoa, o.representada, num(o.valor)));
    people.forEach(o => {
      Object.entries(o.bases).forEach(([k, base]) => { const [repr, p] = [k.slice(0, k.lastIndexOf('|')), num(k.slice(k.lastIndexOf('|') + 1))]; o.por[repr] = (o.por[repr] || 0) + Math.round(base * p + 1e-7) / 100; });
      Object.keys(o.por).forEach(r => { o.por[r] = r2(o.por[r]); }); o.total = r2(Object.values(o.por).reduce((s, v) => s + v, 0));
    });
    return { reps, people: Array.from(people.values()).sort((a, b) => b.total - a.total), semRca: Array.from(semRca.entries()).sort((a, b) => b[1] - a[1]), reprs: Array.from(reprs) };
  }

  /* ───────── tela ───────── */
  function css() {
    if (qs('#repStyle')) return;
    const s = document.createElement('style'); s.id = 'repStyle';
    s.textContent = `.rep-wrap{display:grid;gap:16px}.rep-tabs{display:flex;gap:6px;flex-wrap:wrap}.rep-tabs button{border:1px solid #d5deea;background:#fff;border-radius:999px;padding:7px 14px;font:600 13px inherit;cursor:pointer;color:#26405f}.rep-tabs button.on{background:#14325c;color:#fff;border-color:#14325c}
.rep-card{background:#fff;border:1px solid #dfe6f0;border-radius:14px;padding:18px}.rep-card h3{margin:0 0 4px;font-size:16px;color:#14325c}.rep-card p.rep-sub{margin:0 0 12px;color:#6d7e95;font-size:13px}
.rep-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px}.rep-kpi{border:1px solid #e3e9f2;border-radius:12px;padding:12px 14px}.rep-kpi small{display:block;color:#6d7e95;font-size:11px;text-transform:uppercase;letter-spacing:.03em}.rep-kpi b{font-size:20px;color:#14325c}
.rep-table{width:100%;border-collapse:collapse;font-size:13px}.rep-table th{position:sticky;top:0;background:#f3f6fa;text-align:left;padding:8px;border-bottom:1px solid #dfe6f0;color:#40536d;white-space:nowrap}.rep-table td{padding:7px 8px;border-bottom:1px solid #eef2f7;vertical-align:top}.rep-table td.n,.rep-table th.n{text-align:right;white-space:nowrap}.rep-table tfoot td{font-weight:700;background:#f8fafc}
.rep-scroll{max-height:560px;overflow:auto;border:1px solid #eef2f7;border-radius:10px}.rep-tag{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600}.rep-ok{background:#e3f4e8;color:#1d6b38}.rep-warn{background:#fff3d6;color:#7a5600}.rep-bad{background:#fde4e1;color:#9a2318}.rep-info{background:#e8eef8;color:#2c4a77}
.rep-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.rep-row label{font-size:13px;color:#40536d;display:flex;gap:6px;align-items:center}.rep-row select,.rep-row input,.rep-table input,.rep-table select{border:1px solid #cfd9e6;border-radius:8px;padding:6px 8px;font:inherit;font-size:13px;background:#fff}.rep-table input{width:100%;box-sizing:border-box}.rep-table input.rep-num{max-width:80px;text-align:right}
.rep-drop{border:2px dashed #b9c8dc;border-radius:14px;padding:18px;text-align:center;color:#40536d;cursor:pointer;background:#f8fafd}.rep-drop.over{background:#eaf1fb;border-color:#14325c}.rep-drop b{color:#14325c}.rep-msg{font-size:13px;margin-top:8px}.rep-note{font-size:12px;color:#6d7e95;margin-top:8px}`;
    document.head.append(s);
  }
  function setBusy(on, text) { REP.busy = on; const b = qs('#repBusy'); if (b) { b.hidden = !on; b.textContent = text || 'Processando…'; } qsa('.rep-wrap button, .rep-wrap input, .rep-wrap select').forEach(x => { if (x.dataset.keep !== '1') x.disabled = on; }); }
  function msg(text, kind) { const m = qs('#repMsg'); if (m) { m.className = 'rep-msg rep-tag rep-' + (kind || 'info'); m.textContent = text; m.hidden = !text; } }
  function table(headers, rows, foot) {
    return `<div class="rep-scroll"><table class="rep-table"><thead><tr>${headers.map(x => `<th class="${x.n ? 'n' : ''}">${h(x.t || x)}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${headers.length}" style="color:#6d7e95">Nada para mostrar.</td></tr>`}</tbody>${foot ? `<tfoot><tr>${foot}</tr></tfoot>` : ''}</table></div>`;
  }
  function copyTsv(rows) { const t = rows.map(r => r.map(v => typeof v === 'number' ? String(r2(v)).replace('.', ',') : String(v == null ? '' : v)).join('\t')).join('\n'); navigator.clipboard?.writeText(t).then(() => msg('Tabela copiada. É só colar no Excel.', 'ok'), () => msg('Não consegui copiar automaticamente.', 'warn')); }

  async function load() {
    setBusy(true, 'Carregando dados da representação…');
    try { REP.data = await call('load'); }
    catch (e) { qs('#content').innerHTML = `<div class="panel">Não foi possível abrir a Representação: ${h(e.message)}</div>`; return false; }
    finally { setBusy(false); }
    const reps = (REP.data.relatorios || []).slice().sort((a, b) => String(b.enviado_em).localeCompare(String(a.enviado_em)));
    if (!REP.ocp || !reps.find(r => r.ocp === REP.ocp)) REP.ocp = reps[0] ? reps[0].ocp : '';
    const months = Array.from(new Set(reps.map(r => r.pagamento_rca).filter(Boolean).concat((REP.data.outras || []).map(o => o.pagamento_rca)))).sort();
    if (!REP.month) REP.month = months.includes(addMonths(new Date(), 0)) ? addMonths(new Date(), 0) : (months[months.length - 1] || addMonths(new Date(), 1));
    return true;
  }
  async function render() {
    css();
    const c = qs('#content'); if (!c) return;
    if (!REP.data) { c.innerHTML = '<div class="panel">Carregando…</div>'; if (!(await load())) return; }
    const tabs = [['resumo', 'Divisão para RCAs'], ['conciliacao', 'Conferência do relatório'], ['parcelas', 'Parcelas a receber'], ['notas', 'Notas fiscais'], ['cadastro', 'Cadastro de clientes']];
    c.innerHTML = `<div class="rep-wrap"><div class="rep-card"><h3>Representação · De Heus</h3><p class="rep-sub">Suba os XMLs das notas assim que chegarem e o relatório de comissão da De Heus todo mês. O sistema confere as parcelas e calcula a parte de cada RCA e supervisor.</p>
      <div class="rep-row" style="align-items:stretch"><div class="rep-drop" id="repDropXml" style="flex:1"><b>Notas fiscais (XML)</b><br><small>Arraste aqui ou clique para escolher. Pode mandar várias de uma vez.</small><input type="file" id="repXml" accept=".xml,text/xml" multiple hidden></div>
      <div class="rep-drop" id="repDropRel" style="flex:1"><b>Relatório de comissão De Heus (.xlsx)</b><br><small>A planilha que a De Heus manda, com a aba "Relatorio".</small><input type="file" id="repRel" accept=".xlsx" hidden></div></div>
      <div id="repBusy" class="rep-msg rep-tag rep-info" hidden></div><div id="repMsg" class="rep-msg" hidden></div>
      <p class="rep-note">Os dados ficam numa planilha privada no Google Drive${REP.data.spreadsheetUrl ? ` (<a href="${h(REP.data.spreadsheetUrl)}" target="_blank" rel="noopener">abrir planilha</a>)` : ''}. Só administradores veem esta área.</p></div>
      <div class="rep-tabs">${tabs.map(t => `<button data-tab="${t[0]}" class="${REP.tab === t[0] ? 'on' : ''}">${t[1]}</button>`).join('')}</div><div id="repBody"></div></div>`;
    qsa('.rep-tabs button').forEach(b => b.onclick = () => { REP.tab = b.dataset.tab; render(); });
    bindDrop('#repDropXml', '#repXml', uploadXml); bindDrop('#repDropRel', '#repRel', uploadReport);
    const body = qs('#repBody');
    ({ resumo: renderResumo, conciliacao: renderConc, parcelas: renderParcelas, notas: renderNotas, cadastro: renderCadastro })[REP.tab](body);
  }
  function bindDrop(zoneSel, inputSel, fn) {
    const z = qs(zoneSel), i = qs(inputSel); if (!z || !i) return;
    z.onclick = () => { if (!REP.busy) i.click(); };
    i.onchange = () => { if (i.files.length) fn(Array.from(i.files)); i.value = ''; };
    z.ondragover = e => { e.preventDefault(); z.classList.add('over'); }; z.ondragleave = () => z.classList.remove('over');
    z.ondrop = e => { e.preventDefault(); z.classList.remove('over'); if (!REP.busy && e.dataTransfer.files.length) fn(Array.from(e.dataTransfer.files)); };
  }
  async function uploadXml(files) {
    setBusy(true, 'Lendo ' + files.length + ' arquivo(s)…'); const notes = [], errors = [];
    for (const f of files) { try { notes.push(await parseNFe(f)); } catch (e) { errors.push(e.message); } }
    try {
      if (!notes.length) throw new Error(errors[0] || 'Nenhuma nota válida.');
      const r = await call('saveNotes', { notes });
      REP.data = null; await load(); REP.tab = 'notas'; await render();
      msg(`${r.added} nota(s) nova(s) e ${r.updated} atualizada(s).` + (errors.length ? ` ${errors.length} arquivo(s) com problema: ${errors.slice(0, 3).join('; ')}` : ''), errors.length ? 'warn' : 'ok');
    } catch (e) { setBusy(false); msg(e.message, 'bad'); }
  }
  async function uploadReport(files) {
    setBusy(true, 'Lendo o relatório…');
    try {
      const rep = await parseDeHeus(files[0]);
      if (!rep.ocp) rep.ocp = (prompt('Não encontrei a ordem de compra (OCP) no arquivo. Digite o número (ex.: OCP-364507):') || '').trim().toUpperCase();
      if (!rep.ocp) throw new Error('Envio cancelado: falta a ordem de compra.');
      const exists = (REP.data.relatorios || []).find(r => r.ocp === rep.ocp);
      const sug = exists && exists.pagamento_rca ? exists.pagamento_rca : addMonths(new Date(), 1);
      const mes = (prompt(`Relatório ${rep.ocp} com ${rep.lines.length} linhas.\nEm que mês ele será pago aos RCAs? (formato AAAA-MM)\nObs.: o relatório de outubro foi pago aos RCAs em dezembro.`, sug) || '').trim();
      if (!/^\d{4}-\d{2}$/.test(mes)) throw new Error('Envio cancelado: mês de pagamento inválido.');
      if (exists && !confirm(`O relatório ${rep.ocp} já foi enviado antes. Substituir pelo arquivo novo?`)) throw new Error('Envio cancelado.');
      rep.pagamento_rca = mes;
      const r = await call('saveReport', { report: rep });
      REP.data = null; REP.ocp = r.ocp; REP.month = mes; await load(); REP.tab = 'conciliacao'; await render();
      msg(`Relatório ${r.ocp} salvo: ${r.linhas} linhas, comissão total ${brl(r.total)}.`, 'ok');
    } catch (e) { setBusy(false); msg(e.message, 'bad'); }
  }

  function reportSelect(id) {
    const reps = (REP.data.relatorios || []).slice().sort((a, b) => String(b.enviado_em).localeCompare(String(a.enviado_em)));
    return `<label>Relatório <select id="${id}">${reps.map(r => `<option value="${h(r.ocp)}" ${r.ocp === REP.ocp ? 'selected' : ''}>${h(r.ocp)} · pago aos RCAs em ${h(monthLabel(r.pagamento_rca))}</option>`).join('') || '<option value="">nenhum enviado</option>'}</select></label>`;
  }
  function renderResumo(body) {
    const months = Array.from(new Set((REP.data.relatorios || []).map(r => r.pagamento_rca).filter(Boolean).concat((REP.data.outras || []).map(o => o.pagamento_rca)).concat([REP.month]))).sort();
    const d = division(REP.month), reprs = d.reprs;
    const totalGeral = d.people.reduce((s, p) => s + p.total, 0), totalSem = d.semRca.reduce((s, x) => s + x[1], 0), totalRel = d.reps.reduce((s, r) => s + num(r.total_comissao), 0);
    const rows = d.people.map(p => `<tr><td>${h(p.pessoa)}</td>${reprs.map(r => `<td class="n">${p.por[r] ? brl(p.por[r]) : '-'}</td>`).join('')}<td class="n"><b>${brl(p.total)}</b></td></tr>`);
    const outras = (REP.data.outras || []).filter(o => String(o.pagamento_rca) === REP.month);
    const names = Array.from(new Set((REP.data.rcas || []).map(r => r.name).concat((REP.data.rcas || []).map(r => r.supervisor)).concat((REP.data.cadastro || []).map(r => r.rca)).concat((REP.data.cadastro || []).map(r => r.supervisor)).filter(Boolean))).sort();
    body.innerHTML = `<div class="rep-card"><div class="rep-row" style="justify-content:space-between"><div><h3>Divisão para RCAs e supervisores</h3><p class="rep-sub">Soma dos relatórios marcados para pagamento no mês escolhido + valores digitados das outras representadas.</p></div>
      <label>Pagamento aos RCAs em <select id="repMonth">${months.map(m => `<option value="${m}" ${m === REP.month ? 'selected' : ''}>${monthLabel(m)}</option>`).join('')}</select></label></div>
      <div class="rep-kpis"><div class="rep-kpi"><small>Relatórios no mês</small><b>${d.reps.length}</b><div class="rep-note">${d.reps.map(r => h(r.ocp)).join(', ') || 'nenhum'}</div></div><div class="rep-kpi"><small>Comissão recebida (De Heus)</small><b>${brl(totalRel)}</b></div><div class="rep-kpi"><small>Total a repassar</small><b>${brl(totalGeral)}</b></div><div class="rep-kpi"><small>Clientes sem RCA</small><b>${brl(totalSem)}</b><div class="rep-note">comissão De Heus sem dono no cadastro</div></div></div>
      <div style="margin-top:14px">${table([{ t: 'Pessoa' }].concat(reprs.map(r => ({ t: r, n: 1 }))).concat([{ t: 'Comissão Representação', n: 1 }]), rows, `<td>Total</td>${reprs.map(r => `<td class="n">${brl(d.people.reduce((s, p) => s + (p.por[r] || 0), 0))}</td>`).join('')}<td class="n">${brl(totalGeral)}</td>`)}</div>
      <div class="rep-row" style="margin-top:10px"><button class="btn ghost" id="repCopyDiv">Copiar para o Excel</button></div></div>
      <div class="rep-card"><h3>Outras representadas (valores digitados)</h3><p class="rep-sub">Vetanco, DeLaval, Farenzena, Danbred… Digite o valor que cada pessoa recebe em ${h(monthLabel(REP.month))}.</p>
      <datalist id="repNames">${names.map(n => `<option value="${h(n)}">`).join('')}</datalist><datalist id="repReprs">${['Vetanco', 'DeLaval', 'Farenzena', 'Danbred'].map(n => `<option value="${n}">`).join('')}</datalist>
      ${table(['Pessoa', 'Representada', { t: 'Valor (R$)', n: 1 }, 'Observação', ''], outras.concat([{}]).map(o => `<tr><td><input list="repNames" data-f="pessoa" value="${h(o.pessoa || '')}"></td><td><input list="repReprs" data-f="representada" value="${h(o.representada || '')}"></td><td><input class="rep-num" data-f="valor" value="${o.valor != null && o.valor !== '' ? String(num(o.valor)).replace('.', ',') : ''}"></td><td><input data-f="observacao" value="${h(o.observacao || '')}"></td><td><button class="btn ghost rep-del">×</button></td></tr>`), null).replace('rep-scroll', 'rep-scroll" id="repOutras')}
      <div class="rep-row" style="margin-top:10px"><button class="btn ghost" id="repAddOutra">+ Linha</button><button class="btn" id="repSaveOutras">Salvar valores de ${h(monthLabel(REP.month))}</button></div></div>
      ${d.semRca.length ? `<div class="rep-card"><h3>Comissão De Heus sem RCA no cadastro</h3><p class="rep-sub">Esses clientes não estão ligados a nenhum RCA. Se algum deve gerar comissão, cadastre na aba "Cadastro de clientes".</p>${table(['Cliente [linha]', { t: 'Comissão De Heus', n: 1 }], d.semRca.map(x => `<tr><td>${h(x[0])}</td><td class="n">${brl(x[1])}</td></tr>`), `<td>Total</td><td class="n">${brl(totalSem)}</td>`)}</div>` : ''}`;
    qs('#repMonth').onchange = e => { REP.month = e.target.value; render(); };
    qs('#repCopyDiv').onclick = () => copyTsv([['Pessoa'].concat(reprs).concat(['Comissão Representação'])].concat(d.people.map(p => [p.pessoa].concat(reprs.map(r => p.por[r] || 0)).concat([p.total]))));
    const tbody = qs('#repOutras tbody');
    const bindDel = () => qsa('.rep-del', tbody).forEach(b => b.onclick = () => b.closest('tr').remove()); bindDel();
    qs('#repAddOutra').onclick = () => { tbody.insertAdjacentHTML('beforeend', `<tr><td><input list="repNames" data-f="pessoa"></td><td><input list="repReprs" data-f="representada"></td><td><input class="rep-num" data-f="valor"></td><td><input data-f="observacao"></td><td><button class="btn ghost rep-del">×</button></td></tr>`); bindDel(); };
    qs('#repSaveOutras').onclick = async () => {
      const rows = qsa('tr', tbody).map(tr => { const o = {}; qsa('input', tr).forEach(i => o[i.dataset.f] = i.value.trim()); o.valor = num(String(o.valor || '').replace(/\./g, '').replace(',', '.')); return o; }).filter(o => o.pessoa && o.representada && o.valor);
      setBusy(true, 'Salvando…'); try { await call('saveOutras', { pagamento_rca: REP.month, rows }); REP.data = null; await load(); await render(); msg('Valores salvos.', 'ok'); } catch (e) { setBusy(false); msg(e.message, 'bad'); }
    };
  }
  function renderConc(body) {
    if (!REP.ocp) { body.innerHTML = '<div class="rep-card">Nenhum relatório enviado ainda. Suba a planilha da De Heus no quadro acima.</div>'; return; }
    const rep = (REP.data.relatorios || []).find(r => r.ocp === REP.ocp) || {}, rows = conciliation(REP.ocp);
    const cnt = k => rows.filter(r => r.status === k).length, total = rows.reduce((s, r) => s + r.comissao, 0);
    const mm = Array.from(new Set([addMonths(new Date(), -1), addMonths(new Date(), 0), addMonths(new Date(), 1), addMonths(new Date(), 2), rep.pagamento_rca].filter(Boolean))).sort();
    body.innerHTML = `<div class="rep-card"><div class="rep-row" style="justify-content:space-between"><div><h3>Conferência do relatório</h3><p class="rep-sub">Cada parcela paga no relatório da De Heus comparada com o XML da nota.</p></div><div class="rep-row">${reportSelect('repOcp')}
      <label>Pagar aos RCAs em <select id="repPayMonth">${mm.map(m => `<option value="${m}" ${m === rep.pagamento_rca ? 'selected' : ''}>${monthLabel(m)}</option>`).join('')}</select></label><button class="btn ghost" id="repDelRep">Remover relatório</button></div></div>
      <div class="rep-kpis"><div class="rep-kpi"><small>Comissão do relatório</small><b>${brl(total)}</b><div class="rep-note">${h(rep.periodo || '')} · ${num(rep.linhas)} linhas</div></div><div class="rep-kpi"><small>Parcelas que conferem</small><b>${cnt('ok')}</b></div><div class="rep-kpi"><small>NF não enviada / a revisar</small><b>${cnt('warn')}</b></div><div class="rep-kpi"><small>Divergências</small><b>${cnt('bad')}</b></div></div>
      <div style="margin-top:14px">${table(['NF', 'Cliente', 'Emissão', { t: 'Valor NF', n: 1 }, 'Vencimento', 'Pagamento', { t: 'Valor pago', n: 1 }, { t: 'Comissão', n: 1 }, 'Situação'], rows.map(r => `<tr><td>${h(r.fatura)}</td><td>${h(r.cliente)}</td><td>${dbr(r.emissao)}</td><td class="n">${brl(r.valor_fatura)}</td><td>${dbr(r.vencimento)}</td><td>${dbr(r.pagamento)}</td><td class="n">${brl(r.valor_pago)}</td><td class="n">${brl(r.comissao)}</td><td><span class="rep-tag rep-${r.status}">${h(r.msg)}</span></td></tr>`), `<td colspan="7">Total</td><td class="n">${brl(total)}</td><td></td>`)}</div>
      <div class="rep-row" style="margin-top:10px"><button class="btn ghost" id="repCopyConc">Copiar para o Excel</button></div></div>`;
    qs('#repOcp').onchange = e => { REP.ocp = e.target.value; render(); };
    qs('#repPayMonth').onchange = async e => { setBusy(true, 'Salvando…'); try { await call('setReportMonth', { ocp: REP.ocp, pagamento_rca: e.target.value }); REP.data = null; await load(); await render(); msg('Mês de pagamento atualizado.', 'ok'); } catch (er) { setBusy(false); msg(er.message, 'bad'); } };
    qs('#repDelRep').onclick = async () => { if (!confirm('Remover o relatório ' + REP.ocp + '? As notas fiscais continuam salvas.')) return; setBusy(true, 'Removendo…'); try { await call('deleteReport', { ocp: REP.ocp }); REP.data = null; REP.ocp = ''; await load(); await render(); msg('Relatório removido.', 'ok'); } catch (er) { setBusy(false); msg(er.message, 'bad'); } };
    qs('#repCopyConc').onclick = () => copyTsv([['NF', 'Cliente', 'Emissão', 'Valor NF', 'Vencimento', 'Pagamento', 'Valor pago', 'Comissão', 'Situação']].concat(rows.map(r => [r.fatura, r.cliente, dbr(r.emissao), r.valor_fatura, dbr(r.vencimento), dbr(r.pagamento), r.valor_pago, r.comissao, r.msg])));
  }
  function renderParcelas(body) {
    const rows = openParcels(), venc = rows.filter(r => r.alerta), fut = rows.filter(r => r.situacao === 'A vencer' || r.situacao === 'Aguardando o próximo relatório'), ant = rows.filter(r => r.situacao === 'Anterior aos relatórios enviados');
    const sum = (a, k) => a.reduce((s, r) => s + (num(r[k]) || 0), 0);
    const byMonth = new Map(); fut.forEach(r => { const m = r.vencimento.slice(0, 7); const o = byMonth.get(m) || { v: 0, c: 0, n: 0 }; o.v += r.valor; o.c += r.comissao || 0; o.n++; byMonth.set(m, o); });
    body.innerHTML = `<div class="rep-card"><h3>Parcelas a receber</h3><p class="rep-sub">Parcelas dos XMLs que ainda não apareceram pagas em nenhum relatório. A comissão é estimada com o percentual que a nota (ou o cliente) já teve.</p>
      <div class="rep-kpis"><div class="rep-kpi"><small>A vencer</small><b>${brl(sum(fut, 'valor'))}</b><div class="rep-note">${fut.length} parcelas · comissão est. ${brl(sum(fut, 'comissao'))}</div></div><div class="rep-kpi"><small>Vencidas sem pagamento</small><b>${brl(sum(venc, 'valor'))}</b><div class="rep-note">${venc.length} parcelas no período dos relatórios · confira com a De Heus</div></div><div class="rep-kpi"><small>Anteriores aos relatórios</small><b>${brl(sum(ant, 'valor'))}</b><div class="rep-note">${ant.length} parcelas · suba os relatórios antigos para conferir</div></div></div>
      ${byMonth.size ? `<div style="margin-top:14px">${table(['Mês de vencimento', { t: 'Parcelas', n: 1 }, { t: 'Valor', n: 1 }, { t: 'Comissão estimada', n: 1 }], Array.from(byMonth.entries()).sort().map(([m, o]) => `<tr><td>${monthLabel(m)}</td><td class="n">${o.n}</td><td class="n">${brl(o.v)}</td><td class="n">${brl(o.c)}</td></tr>`))}</div>` : ''}
      <div style="margin-top:14px">${table(['NF', 'Cliente', 'Parcela', 'Vencimento', { t: 'Valor', n: 1 }, { t: 'Comissão est.', n: 1 }, 'Situação'], rows.map(r => `<tr><td>${h(r.nf)}</td><td>${h(r.cliente)}</td><td>${h(r.parcela)}</td><td>${dbr(r.vencimento)}</td><td class="n">${brl(r.valor)}</td><td class="n">${r.comissao == null ? '—' : brl(r.comissao)}</td><td><span class="rep-tag rep-${r.alerta ? 'bad' : (r.situacao === 'Anterior aos relatórios enviados' ? 'warn' : 'info')}">${h(r.situacao)}</span></td></tr>`))}</div>
      <div class="rep-row" style="margin-top:10px"><button class="btn ghost" id="repCopyParc">Copiar para o Excel</button></div></div>`;
    qs('#repCopyParc').onclick = () => copyTsv([['NF', 'Cliente', 'Parcela', 'Vencimento', 'Valor', 'Comissão estimada', 'Situação']].concat(rows.map(r => [r.nf, r.cliente, r.parcela, dbr(r.vencimento), r.valor, r.comissao == null ? '' : r.comissao, r.situacao])));
  }
  function renderNotas(body) {
    const paid = paidMap(), notes = (REP.data.notas || []).slice().sort((a, b) => String(b.emissao).localeCompare(String(a.emissao)));
    body.innerHTML = `<div class="rep-card"><h3>Notas fiscais enviadas</h3><p class="rep-sub">${notes.length} nota(s). Para corrigir uma nota, é só enviar o XML de novo: ele substitui o anterior.</p>
      ${table(['NF', 'Emissão', 'Cliente', 'Emitente', { t: 'Valor', n: 1 }, { t: 'Parcelas', n: 1 }, { t: 'Já pago (relatórios)', n: 1 }, { t: 'Comissão recebida', n: 1 }, ''], notes.map(n => { const p = paid.get(nfKey(n.numero)); return `<tr><td>${h(n.numero)}</td><td>${dbr(n.emissao)}</td><td>${h(n.cliente)}</td><td>${h(n.emitente)}</td><td class="n">${brl(n.valor)}</td><td class="n">${h(n.parcelas)}</td><td class="n">${p ? brl(p.pago) : '-'}</td><td class="n">${p ? brl(p.com) : '-'}</td><td><button class="btn ghost rep-del-nf" data-k="${h(n.chave)}" title="Remover nota">×</button></td></tr>`; }))}</div>`;
    qsa('.rep-del-nf', body).forEach(b => b.onclick = async () => { if (!confirm('Remover esta nota e as parcelas dela?')) return; setBusy(true, 'Removendo…'); try { await call('deleteNote', { chave: b.dataset.k }); REP.data = null; await load(); await render(); } catch (e) { setBusy(false); msg(e.message, 'bad'); } });
  }
  function renderCadastro(body) {
    const rows = (REP.data.cadastro || []).slice();
    const seen = new Map(); (REP.data.linhas || []).forEach(l => { const k = l.cliente + '|' + linhaOf(l.categoria); seen.set(k, (seen.get(k) || 0) + num(l.comissao)); });
    const missing = Array.from(seen.entries()).filter(([k]) => { const [c, lin] = k.split('|'); return !cadastroFor(c, lin + '_').length; }).sort((a, b) => b[1] - a[1]);
    const names = Array.from(new Set((REP.data.rcas || []).map(r => r.name).concat((REP.data.rcas || []).map(r => r.supervisor)).concat(rows.map(r => r.rca)).concat(rows.map(r => r.supervisor)).filter(Boolean))).sort();
    const clients = Array.from(new Set((REP.data.linhas || []).map(l => l.cliente).concat((REP.data.notas || []).map(n => n.cliente)).filter(Boolean))).sort();
    const line = r => `<tr><td><input list="repCli" data-f="cliente" value="${h(r.cliente || '')}"></td><td><input data-f="linha" value="${h(r.linha || '*')}" style="max-width:70px"></td><td><input list="repNames2" data-f="rca" value="${h(r.rca || '')}"></td><td><input class="rep-num" data-f="pct_rca" value="${r.pct_rca != null && r.pct_rca !== '' ? h(String(num(r.pct_rca)).replace('.', ',')) : '25'}"></td><td><input list="repNames2" data-f="supervisor" value="${h(r.supervisor || '')}"></td><td><input class="rep-num" data-f="pct_supervisor" value="${r.pct_supervisor != null && r.pct_supervisor !== '' ? h(String(num(r.pct_supervisor)).replace('.', ',')) : ''}"></td><td><input data-f="observacao" value="${h(r.observacao || '')}"></td><td><button class="btn ghost rep-del">×</button></td></tr>`;
    body.innerHTML = `<div class="rep-card"><h3>Cadastro: cliente + linha → RCA e supervisor</h3><p class="rep-sub">Regra usada na divisão. <b>Linha</b> é o começo da "Categoria de venda" do relatório (SUI = suínos, RUM = ruminantes…); use <b>*</b> para todas as linhas. Quando o cliente tem uma linha específica cadastrada, ela vale no lugar do "*". Se o mesmo cliente e linha tiverem mais de um RCA, todos recebem.</p>
      <datalist id="repNames2">${names.map(n => `<option value="${h(n)}">`).join('')}</datalist><datalist id="repCli">${clients.map(n => `<option value="${h(n)}">`).join('')}</datalist>
      <div id="repCad">${table(['Cliente (como vem no relatório)', 'Linha', 'RCA', { t: '% RCA', n: 1 }, 'Supervisor', { t: '% Superv.', n: 1 }, 'Observação', ''], rows.map(line))}</div>
      <div class="rep-row" style="margin-top:10px"><button class="btn ghost" id="repAddCad">+ Linha</button><button class="btn" id="repSaveCad">Salvar cadastro</button></div></div>
      ${missing.length ? `<div class="rep-card"><h3>Clientes dos relatórios sem cadastro</h3><p class="rep-sub">Clique em "Adicionar" para levar o cliente para o cadastro acima e escolher o RCA.</p>${table(['Cliente', 'Linha', { t: 'Comissão De Heus (todos os relatórios)', n: 1 }, ''], missing.map(([k, v]) => { const [c, lin] = k.split('|'); return `<tr><td>${h(c)}</td><td>${h(lin || '—')}</td><td class="n">${brl(v)}</td><td><button class="btn ghost rep-addmiss" data-c="${h(c)}" data-l="${h(lin || '*')}">Adicionar</button></td></tr>`; }))}</div>` : ''}`;
    const tbody = qs('#repCad tbody'); const empty = tbody.querySelector('td[colspan]'); if (empty) empty.parentElement.remove();
    const bindDel = () => qsa('.rep-del', tbody).forEach(b => b.onclick = () => b.closest('tr').remove()); bindDel();
    qs('#repAddCad').onclick = () => { tbody.insertAdjacentHTML('beforeend', line({})); bindDel(); };
    qsa('.rep-addmiss', body).forEach(b => b.onclick = () => { tbody.insertAdjacentHTML('beforeend', line({ cliente: b.dataset.c, linha: b.dataset.l })); bindDel(); b.closest('tr').remove(); tbody.lastElementChild.querySelector('[data-f=rca]').focus(); });
    qs('#repSaveCad').onclick = async () => {
      const out = qsa('tr', tbody).map(tr => { const o = {}; qsa('input', tr).forEach(i => o[i.dataset.f] = i.value.trim()); o.pct_rca = num(String(o.pct_rca || '').replace(',', '.')); o.pct_supervisor = num(String(o.pct_supervisor || '').replace(',', '.')); o.linha = (o.linha || '*').toUpperCase(); return o; }).filter(o => o.cliente);
      setBusy(true, 'Salvando cadastro…'); try { await call('saveCadastro', { rows: out }); REP.data = null; await load(); await render(); msg('Cadastro salvo.', 'ok'); } catch (e) { setBusy(false); msg(e.message, 'bad'); }
    };
  }

  /* ───────── encaixe no menu inicial (sem alterar o resto do sistema) ───────── */
  const baseShow = showModules, baseOpen = openModule;
  // O arquivo pode chegar depois que a tela de áreas já foi montada: o cartão entra também nesse caso.
  function addCard() {
    try {
      if (state.user && state.user.perfil === 'ADMIN' && !qs('#openRepresentation') && qs('.module-cards')) {
        qs('.module-cards').insertAdjacentHTML('beforeend', `<button class="module-card admin-module" id="openRepresentation"><span class="module-card-icon">${moduleIcon('M4 7h16v12H4zM8 7V4h8v3M4 12h16M12 11v3')}</span><small>COMISSÕES DE REPRESENTAÇÃO</small><h2>Representação</h2><p>Notas da De Heus, conferência das comissões, parcelas a receber e divisão entre RCAs.</p><span class="module-card-link">Abrir Representação →</span></button>`);
        qs('#openRepresentation').onclick = () => openModule('representation');
      }
    } catch (e) { console.warn('Representação: cartão não inserido.', e); }
  }
  showModules = function () { const r = baseShow.apply(this, arguments); addCard(); return r; };
  if (state.module === 'hub') addCard();
  // Login concluído depois que o arquivo chegou também passa pelo showModules acima.
  openModule = async function (which) {
    if (which !== 'representation') return baseOpen.apply(this, arguments);
    if (!state.user || state.user.perfil !== 'ADMIN') { alert('Seu usuário não tem acesso a esta área.'); return; }
    await baseOpen.call(this, 'administration');
    state.page = 'representation';
    document.title = 'Rebanho · Representação';
    const set = (sel, t) => { const el = qs(sel); if (el) el.textContent = t; };
    set('#pageTitle', 'Representação'); set('#pageSubtitle', 'Comissões De Heus e outras representadas'); set('#activeMenuLabel', 'Representação');
    REP.data = null; REP.tab = 'resumo';
    await render();
  };
})();
