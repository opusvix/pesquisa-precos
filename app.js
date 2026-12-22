(() => {
'use strict';

const CFG = window.APP_CONFIG;
const NS = CFG.ns || 'controleprecos';
const DEMO = !!CFG.demo;
const SKEY = NS + '.sessao.v2';
const CKEY = NS + '.cache.v2';
const CLKEY = NS + '.colecao.v1';
const LIMITE_DISCREPANCIA = 0.30;
const DIAS_VELHO = 90;
const VERSAO = '18 · 22/12/2026';
(() => { const v = document.getElementById('versao'); if (v) v.textContent = 'Versão ' + VERSAO; })();
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const pct = v => Math.round(v * 100) + '%';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cmp = (a, b) => a.localeCompare(b, 'pt-BR', { numeric: true });
const $ = s => document.querySelector(s);

/* ---------- sessão e API (Supabase por REST) ---------- */
let sessao = DEMO ? { access_token: 'demo', refresh_token: 'demo', expires_at: 4102444800, user: { id: 'U-DEMO', email: 'demonstracao@exemplo.com' } } : lerJSON(SKEY);
function lerJSON(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
function gravarJSON(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignora */ } }
function gravarSessao(s) { sessao = s; gravarJSON(SKEY, s); }

const erroRede = () => Object.assign(new Error('Sem conexão com a internet.'), { rede: true });
async function chamar(url, opts) {
  try { return await fetch(url, opts); } catch (e) { throw erroRede(); }
}
async function authPost(caminho, corpo) {
  const r = await chamar(CFG.url + caminho, { method: 'POST', headers: { apikey: CFG.key, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error_description || j.msg || j.message || 'Erro ' + r.status), { auth: true, status: r.status });
  return j;
}
const sessaoDe = j => ({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (j.expires_in || 3600), user: { id: j.user.id, email: j.user.email } });

async function entrar(email, senha) {
  try {
    gravarSessao(sessaoDe(await authPost('/auth/v1/token?grant_type=password', { email, password: senha })));
  } catch (e) {
    if (e.auth) throw new Error('E-mail ou senha incorretos.');
    throw e;
  }
}
async function renovar() {
  if (!sessao) throw Object.assign(new Error('Sessão expirada.'), { auth: true });
  try {
    gravarSessao(sessaoDe(await authPost('/auth/v1/token?grant_type=refresh_token', { refresh_token: sessao.refresh_token })));
  } catch (e) {
    if (e.auth) { gravarSessao(null); throw Object.assign(new Error('Sua sessão expirou. Entre novamente.'), { auth: true }); }
    throw e;
  }
}
async function sair() {
  if (sessao) { try { await fetch(CFG.url + '/auth/v1/logout', { method: 'POST', headers: { apikey: CFG.key, Authorization: 'Bearer ' + sessao.access_token } }); } catch (e) { /* ignora */ } }
  gravarSessao(null); gravarJSON(CKEY, null);
  dados = vazio(); papel = null; offline = false; view = 'comparador';
  render();
}

async function trocarSenha(nova) {
  if (sessao.expires_at - Date.now() / 1000 < 60) await renovar();
  const r = await chamar(CFG.url + '/auth/v1/user', { method: 'PUT', headers: { apikey: CFG.key, Authorization: 'Bearer ' + sessao.access_token, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: nova }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (j.error_code === 'same_password') throw new Error('A nova senha deve ser diferente da atual.');
    if (j.error_code === 'weak_password') throw new Error('Senha fraca. Use pelo menos 8 caracteres, com letras e números.');
    throw new Error(j.msg || j.message || 'Erro ' + r.status);
  }
}
async function pedirRecuperacao(email) {
  const redir = location.protocol.startsWith('http') ? '?redirect_to=' + encodeURIComponent(location.origin + location.pathname) : '';
  const r = await chamar(CFG.url + '/auth/v1/recover' + redir, { method: 'POST', headers: { apikey: CFG.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    if (j.error_code === 'over_email_send_rate_limit') throw new Error('Muitos pedidos de e-mail. Aguarde um pouco e tente de novo.');
    throw new Error('Não foi possível enviar o e-mail de recuperação. Peça ao usuário chave para redefinir a sua senha.');
  }
}
async function tratarRetornoRecuperacao() {
  const h = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (h.get('error_description')) {
    history.replaceState(null, '', location.pathname + location.search);
    msgLogin = h.get('error_code') === 'otp_expired' ? 'O link de recuperação expirou. Peça um novo.' : 'Não foi possível validar o link de recuperação.';
    return false;
  }
  if (h.get('type') !== 'recovery' || !h.get('access_token')) return false;
  const tok = h.get('access_token');
  history.replaceState(null, '', location.pathname + location.search);
  const r = await chamar(CFG.url + '/auth/v1/user', { headers: { apikey: CFG.key, Authorization: 'Bearer ' + tok } });
  const u = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Não foi possível validar o link de recuperação.');
  gravarSessao({ access_token: tok, refresh_token: h.get('refresh_token'), expires_at: Math.floor(Date.now() / 1000) + Number(h.get('expires_in') || 3600), user: { id: u.id, email: u.email } });
  recuperando = true; view = 'senha';
  return true;
}

function traduzir(j, status) {
  const c = j && j.code, m = (j && j.message) || '';
  if (c === '23505') return 'Já existe um registro com esse nome.';
  if (c === '42501' || /row-level security/i.test(m)) return 'Você não tem permissão para esta ação.';
  if (c === '23514') return 'Valor inválido.';
  if (c === '23503') return 'Este registro está em uso e não pode ser removido.';
  return m || 'Erro ' + status;
}

async function rest(metodo, tabela, { query = '', corpo, retornar = false } = {}, tentou = false) {
  if (!sessao) throw Object.assign(new Error('Faça login.'), { auth: true });
  if (sessao.expires_at - Date.now() / 1000 < 60) await renovar();
  const h = { apikey: CFG.key, Authorization: 'Bearer ' + sessao.access_token, 'Accept-Profile': 'precos', 'Content-Profile': 'precos' };
  if (corpo !== undefined) h['Content-Type'] = 'application/json';
  if (retornar) h.Prefer = 'return=representation';
  const r = await chamar(`${CFG.url}/rest/v1/${tabela}${query}`, { method: metodo, headers: h, body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
  if (r.status === 401 && !tentou) { await renovar(); return rest(metodo, tabela, { query, corpo, retornar }, true); }
  if (r.status === 401) { gravarSessao(null); throw Object.assign(new Error('Sua sessão expirou. Entre novamente.'), { auth: true }); }
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(traduzir(j, r.status)); }
  return r.status === 204 ? null : r.json().catch(() => null);
}
const lista = ids => '(' + ids.map(i => '"' + String(i).replace(/"/g, '') + '"').join(',') + ')';


/* ---------- coleções e perfis de produto ---------- */
// Cada coleção tem um perfil (tipo de produto). O perfil define os nomes que aparecem na tela e as unidades de medida.
const UNID = {
  comprimido: { abr: 'cp', um: 'comprimido', pl: 'comprimidos' },
  unidade: { abr: 'un', um: 'unidade', pl: 'unidades' },
  kg: { abr: 'kg', um: 'quilo', pl: 'quilos' },
  litro: { abr: 'L', um: 'litro', pl: 'litros' },
  metro: { abr: 'm', um: 'metro', pl: 'metros' },
  m2: { abr: 'm²', um: 'metro quadrado', pl: 'metros quadrados' }
};
const unid = u => UNID[u] || UNID.unidade;
const maiuscula = t => t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
const NOTA_GERAL = 'A equivalência entre marcas e produtos é critério do usuário: confira se atende ao seu uso antes de trocar.';
const PERFIS = {
  remedios: {
    nome: 'Remédios', icone: '💊', desc: 'Farmácias: preço por comprimido, genéricos com nome original e promoções.',
    produto: 'remédio', produtos: 'remédios', emb: 'caixa', embs: 'caixas',
    variante: { rotulo: 'Dosagem', ex: '2,5', obrig: true }, unidades: ['comprimido'], similar: true,
    exNome: 'Concor', exQtd: '30', exEmb: '30, 60…', exEmbGrupo: '30 e 60', exGrupo: 'Rosuvastatina + Ezetimiba 20/10',
    exLista: 'Drogasil;Trezete;20/10;30;102,49\nDrogasil;Inilok;40;30;76,66;2;54,90',
    nota: 'A equivalência entre marcas é critério do usuário: confirme qualquer troca de medicamento com médico ou farmacêutico.'
  },
  construcao: {
    nome: 'Construção e oficina', icone: '🧱', desc: 'Cimento, tintas, vernizes, madeira, parafusos e ferramentas: preço por quilo, litro, metro ou peça.',
    produto: 'material', produtos: 'materiais', emb: 'embalagem', embs: 'embalagens',
    variante: { rotulo: 'Especificação', ex: 'CP-II', obrig: false }, unidades: ['kg', 'litro', 'metro', 'm2', 'unidade'], similar: false,
    exNome: 'Cimento Forte', exQtd: '50', exEmb: '25 kg, 50 kg…', exEmbGrupo: '25 kg e 50 kg', exGrupo: 'Cimento CP-II (todas as marcas)',
    exLista: 'Casa Forte;Cimento Forte;CP-II;50;38,90\nCasa Forte;Verniz Marítimo;Brilhante;0,9;52,00',
    nota: NOTA_GERAL
  },
  pet: {
    nome: 'Pet', icone: '🐾', desc: 'Ração, areia, petiscos e higiene: preço por quilo, litro ou unidade.',
    produto: 'produto', produtos: 'produtos', emb: 'embalagem', embs: 'embalagens',
    variante: { rotulo: 'Tipo', ex: 'Adulto', obrig: false }, unidades: ['kg', 'unidade', 'litro'], similar: false,
    exNome: 'Ração Premium', exQtd: '15', exEmb: '1 kg, 15 kg…', exEmbGrupo: '1 kg e 15 kg', exGrupo: 'Ração adulto raças médias',
    exLista: 'PetCenter;Ração Premium;Adulto;15;189,90',
    nota: NOTA_GERAL
  },
  casa: {
    nome: 'Casa, higiene e limpeza', icone: '🧴', desc: 'Fraldas, detergente, papel higiênico e afins: preço por unidade, litro ou quilo.',
    produto: 'produto', produtos: 'produtos', emb: 'embalagem', embs: 'embalagens',
    variante: { rotulo: 'Tamanho ou tipo', ex: 'M', obrig: false }, unidades: ['unidade', 'litro', 'kg'], similar: false,
    exNome: 'Fralda Conforto', exQtd: '60', exEmb: '30, 60, 120…', exEmbGrupo: '60 e 120', exGrupo: 'Fralda tamanho M',
    exLista: 'Mercado Bom;Fralda Conforto;M;60;74,90',
    nota: NOTA_GERAL
  },
  personalizado: {
    nome: 'Personalizado', icone: '✨', desc: 'Você escolhe os nomes (produto, plural, variação) e as unidades de medida.',
    produto: 'produto', produtos: 'produtos', emb: 'embalagem', embs: 'embalagens',
    variante: null, unidades: ['unidade', 'kg', 'litro', 'metro', 'm2', 'comprimido'], similar: false,
    exNome: 'Nome do produto', exQtd: '1', exEmb: '1, 5…', exEmbGrupo: '1 e 5', exGrupo: 'Produtos equivalentes',
    exLista: 'Loja A;Produto X;;1;10,00',
    nota: NOTA_GERAL
  }
};
const COL_PADRAO = { id: 'remedios', nome: 'Remédios', perfil: 'remedios', rotulos: {} };
let colecoes = [COL_PADRAO];
let colId = lerJSON(CLKEY) || COL_PADRAO.id;
function perfilDe(c) {
  const base = PERFIS[c && c.perfil] || PERFIS.personalizado;
  const r = (c && c.rotulos) || {};
  const p = { ...base };
  if (base === PERFIS.personalizado) {
    if (r.produto) p.produto = r.produto;
    p.produtos = r.produtos || (r.produto ? r.produto + 's' : base.produtos);
    p.variante = r.variante ? { rotulo: r.variante, ex: '', obrig: false } : null;
    const us = (r.unidades || []).filter(u => UNID[u]);
    if (us.length) p.unidades = us;
  }
  p.Produto = maiuscula(p.produto); p.Produtos = maiuscula(p.produtos);
  return p;
}
const colAtual = () => colecoes.find(c => c.id === colId) || colecoes[0];
const P = () => perfilDe(colAtual());
const fmtQtd = q => Number(q).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const lerQtd = t => { const n = Number(String(t).trim().replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : NaN; };
const qtdTxt = it => `${fmtQtd(it.qtd)} ${unid(it.unidade).abr}`;
const qtdLongo = it => { const u = unid(it.unidade); return `${fmtQtd(it.qtd)} ${Number(it.qtd) === 1 ? u.um : u.pl}`; };
const brlUn = v => v >= 0.1 ? brl.format(v) : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 3, maximumFractionDigits: 4 }).format(v);
const fmtUnV = (v, it) => `${brlUn(v)}/${unid(it && it.unidade).abr}`;
const nomeDose = it => it.dosagem ? `${it.nome} ${it.dosagem}` : it.nome;
const descItem = it => [it.dosagem, qtdTxt(it)].filter(Boolean).join(' · ');

/* ---------- dados ---------- */
const vazio = () => ({ lojas: [], grupos: [], itens: [], precos: [] });
let dados = vazio();   // só a coleção em uso
let tudo = vazio();    // todas as coleções
let papel = null;
let offline = false;
let view = 'comparador';
let busca = '';
let edicao = null;
let lancLoja = '';
let carregando = false;
let hist = null;
let recuperando = false;
let modoLogin = 'entrar';
let msgLogin = '';
let imp = { texto: '', linhas: null, fonte: 'site' };
const abertos = new Set();

const daColecao = x => (x.colecaoId || COL_PADRAO.id) === colId;
function fatiar() {
  if (!colecoes.some(c => c.id === colId)) colId = colecoes[0].id;
  const itens = tudo.itens.filter(daColecao), ids = new Set(itens.map(i => i.id));
  dados = { lojas: tudo.lojas.filter(daColecao), grupos: tudo.grupos.filter(daColecao), itens, precos: tudo.precos.filter(p => ids.has(p.itemId)) };
}
function aplicar(c) {
  papel = c.papel; colecoes = c.colecoes && c.colecoes.length ? c.colecoes : [COL_PADRAO]; tudo = c.dados; fatiar();
}
function trocarColecao(id) {
  colId = id; gravarJSON(CLKEY, id);
  edicao = null; busca = ''; pesqBusca = ''; painelSel = ''; lancLoja = ''; hist = null; view = view === 'historico' ? 'comparador' : view;
  fatiar(); render(); window.scrollTo(0, 0);
}
async function carregar() {
  carregando = true; render();
  try {
    const [perfil, cols, lojas, grupos, itens, precos] = await Promise.all([
      rest('GET', 'perfis', { query: `?select=papel&user_id=eq.${sessao.user.id}` }),
      rest('GET', 'colecoes', { query: '?select=*&order=criado_em' }),
      rest('GET', 'lojas', { query: '?select=*&order=nome' }),
      rest('GET', 'grupos', { query: '?select=*&order=nome' }),
      rest('GET', 'itens', { query: '?select=*&order=nome,qtd' }),
      rest('GET', 'precos_atuais', { query: '?select=*' })
    ]);
    const c = {
      papel: perfil && perfil[0] ? perfil[0].papel : null,
      colecoes: cols.map(x => ({ id: x.id, nome: x.nome, perfil: x.perfil, rotulos: x.rotulos || {} })),
      dados: {
        lojas: lojas.map(l => ({ id: l.id, nome: l.nome, colecaoId: l.colecao_id })),
        grupos: grupos.map(g => ({ id: g.id, nome: g.nome, colecaoId: g.colecao_id })),
        itens: itens.map(i => ({ id: i.id, nome: i.nome, dosagem: i.dosagem || '', qtd: Number(i.qtd), unidade: i.unidade, grupoId: i.grupo_id, colecaoId: i.colecao_id, generico: !!i.generico, nomeOriginal: i.nome_original || '' })),
        precos: precos.map(p => ({ itemId: p.item_id, lojaId: p.loja_id, valor: p.valor == null ? null : Number(p.valor), status: p.status, em: p.lancado_em, promoQtd: p.qtd_promo || null, promoValor: p.valor_promo == null ? null : Number(p.valor_promo), fonte: p.fonte || 'manual' }))
      },
      em: new Date().toISOString()
    };
    aplicar(c); offline = false; painelHist = null;
    gravarJSON(CKEY, { ...c, uid: sessao.user.id });
  } catch (e) {
    if (e.auth) { carregando = false; render(); return; }
    const cache = lerJSON(CKEY);
    if (e.rede && cache && sessao && cache.uid === sessao.user.id) { aplicar(cache); offline = cache.em; }
    else avisar(e.message, true);
  }
  carregando = false; render();
  if (papel === 'chave') { if (!tokenCap) carregarToken(false); buscarFila(); }
}

/* ---------- utilidades de comparação ---------- */
const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const etiqueta = it => it && it.generico ? ` <span class="gen" title="${esc(it.nomeOriginal ? 'Genérico de ' + it.nomeOriginal : 'Medicamento genérico')}">${esc(it.nomeOriginal ? 'Genérico de ' + it.nomeOriginal : 'Genérico')}</span>` : '';
const promoTxt = p => p && p.promoQtd ? `${p.promoQtd} por ${brl.format(p.promoValor)} cada` : '';
const chaveProduto = it => it.nome.trim().toLowerCase() + '|' + it.dosagem + '|' + it.unidade;
const lojaPorId = id => dados.lojas.find(l => l.id === id);
const rotuloItem = it => `${nomeDose(it)} · ${qtdTxt(it)}`;
const precoAtual = (itemId, lojaId) => dados.precos.find(p => p.itemId === itemId && p.lojaId === lojaId);
const dataCurta = iso => iso ? new Date(iso).toLocaleDateString('pt-BR') : '';
const diasDesde = iso => iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : 0;
const velho = p => !!p && diasDesde(p.em) > DIAS_VELHO;

function mediana(v) {
  const s = [...v].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function comparaveis() {
  const mapa = new Map();
  for (const g of dados.grupos) mapa.set('g:' + g.id, { tipo: 'grupo', id: 'g:' + g.id, nome: g.nome, itens: [] });
  for (const it of dados.itens) {
    if (it.grupoId && mapa.has('g:' + it.grupoId)) { mapa.get('g:' + it.grupoId).itens.push(it); continue; }
    const k = 'p:' + chaveProduto(it);
    if (!mapa.has(k)) mapa.set(k, { tipo: 'produto', id: k, nome: nomeDose(it), itens: [] });
    mapa.get(k).itens.push(it);
  }
  return [...mapa.values()].filter(c => c.itens.length).sort((a, b) => cmp(a.nome, b.nome));
}
function alertaPreco(it, p) {
  const ps = dados.precos.filter(x => x.itemId === it.id && x.status === 'ok' && x.valor > 0);
  if (ps.length < 3) return null;
  const r = p.valor / mediana(ps.map(o => o.valor));
  return r > 1 + LIMITE_DISCREPANCIA ? 'alto' : r < 1 - LIMITE_DISCREPANCIA ? 'baixo' : null;
}
function analisar(c) {
  const ofertas = [];
  for (const it of c.itens) {
    for (const p of dados.precos.filter(x => x.itemId === it.id && x.status === 'ok' && x.valor > 0)) {
      const loja = lojaPorId(p.lojaId);
      if (loja) ofertas.push({ item: it, loja, valor: p.valor, unit: p.valor / it.qtd, alerta: alertaPreco(it, p), em: p.em, promo: p.promoQtd ? { qtd: p.promoQtd, valor: p.promoValor, unit: p.promoValor / it.qtd } : null });
    }
  }
  ofertas.sort((a, b) => a.unit - b.unit);
  const venc = ofertas[0] || null, pior = ofertas[ofertas.length - 1] || null;
  const economia = venc && pior && pior.unit > venc.unit ? 1 - venc.unit / pior.unit : 0;
  const promos = ofertas.filter(o => o.promo).sort((a, b) => a.promo.unit - b.promo.unit);
  const melhorPromo = promos[0] && venc && promos[0].promo.unit < venc.unit ? promos[0] : null;
  return { ofertas, venc, pior, economia, melhorPromo };
}

/* ---------- telas ---------- */
function celula(it, loja, venc) {
  const p = precoAtual(it.id, loja.id);
  if (!p) return '<td class="nd">—</td>';
  const selo = velho(p) ? `<small class="vh" title="Lançado em ${esc(dataCurta(p.em))}. Confirme antes de comprar.">⏱ há ${diasDesde(p.em)} dias</small>` : '';
  if (p.status === 'sem_estoque') return `<td class="off" title="Lançado em ${esc(dataCurta(p.em))}"><span>sem estoque</span>${selo}</td>`;
  const ganhou = venc && venc.item.id === it.id && venc.loja.id === loja.id;
  const al = alertaPreco(it, p);
  const sinal = al ? ` <span title="${al === 'alto' ? 'Muito acima dos outros preços deste item' : 'Muito abaixo dos outros preços deste item'}">⚠</span>` : '';
  const promo = p.promoQtd ? `<small class="promo" title="Preço de cada ${P().emb} levando ${p.promoQtd}: ${fmtUnV(p.promoValor / it.qtd, it)}">🏷 ${esc(promoTxt(p))}</small>` : '';
  return `<td class="${ganhou ? 'win' : ''}" title="Lançado em ${esc(dataCurta(p.em))}${p.fonte === 'site' ? ' (site)' : ''}">${brl.format(p.valor)}${sinal}<small>${fmtUnV(p.valor / it.qtd, it)}</small>${promo}${selo}</td>`;
}

function cartao(c) {
  const a = analisar(c);
  let resumo;
  if (!a.venc) resumo = '<div class="sub">Sem preço disponível</div>';
  else {
    const v = a.venc;
    resumo = `<div class="venc"><span class="preco">${fmtUnV(v.unit, v.item)}</span>
      <span>${esc(v.loja.nome)} · ${esc(rotuloItem(v.item))}${etiqueta(v.item)} · ${brl.format(v.valor)} a ${P().emb}</span>
      ${a.economia > 0 ? `<span class="eco">${pct(a.economia)} mais barato que o pior preço</span>` : ''}</div>
      ${a.melhorPromo ? `<div class="promo-aviso">🏷 Levando ${a.melhorPromo.promo.qtd} ${P().embs}, ${esc(a.melhorPromo.loja.nome)} · ${esc(rotuloItem(a.melhorPromo.item))} sai por ${fmtUnV(a.melhorPromo.promo.unit, a.melhorPromo.item)} (${esc(promoTxt({ promoQtd: a.melhorPromo.promo.qtd, promoValor: a.melhorPromo.promo.valor }))}).</div>` : ''}
      ${v.alerta === 'baixo' ? '<div class="aviso">Este preço está bem abaixo dos outros do mesmo item. Confira antes de comprar.</div>' : ''}
      ${diasDesde(v.em) > DIAS_VELHO ? `<div class="aviso">Este preço foi lançado há ${diasDesde(v.em)} dias. Confirme antes de comprar.</div>` : ''}`;
  }
  const maxUnit = a.pior ? a.pior.unit : 1;
  const rank = a.ofertas.slice(0, 8).map((o, i) => `
    <div class="lin ${i === 0 ? 'w' : ''}"><span class="nm" title="${esc(o.loja.nome + ' · ' + rotuloItem(o.item))}">${esc(o.loja.nome)}<small class="sub">${esc(o.item.nome)}${etiqueta(o.item)} · ${esc(qtdTxt(o.item))}</small></span>
    <span class="trilho"><span class="barra" style="display:block;width:${Math.max(4, o.unit / maxUnit * 100)}%"></span></span>
    <span class="vl">${brlUn(o.unit)}</span></div>`).join('');
  const uc = unid(c.itens[0].unidade), pf = P();
  const itens = [...c.itens].sort((x, y) => cmp(x.nome, y.nome) || x.qtd - y.qtd);
  const tabela = `<div class="tw"><table><thead><tr><th>Item</th>${dados.lojas.map(l => `<th>${esc(l.nome)}</th>`).join('')}</tr></thead><tbody>
    ${itens.map(it => `<tr><td>${esc(nomeDose(it))}${etiqueta(it)}<small>${esc(qtdLongo(it))} · <button class="link" data-hist="${esc(it.id)}">histórico</button></small></td>${dados.lojas.map(l => celula(it, l, a.venc)).join('')}</tr>`).join('')}
    </tbody></table></div>`;
  const tag = c.tipo === 'grupo' ? 'grupo · ' + c.itens.length + ' itens' : c.itens.length + (c.itens.length > 1 ? ' embalagens' : ' embalagem');
  return `<details class="card" data-id="${esc(c.id)}"${abertos.has(c.id) ? ' open' : ''}><summary>
    <div class="tit"><strong>${esc(c.nome)}</strong><span class="tag">${esc(tag)}</span></div>${resumo}</summary>
    <div class="corpo"><h3>Ranking por preço por ${esc(uc.um)}</h3><div class="rank">${rank || '<div class="sub">Sem preços</div>'}</div>
    <h3>Preços por loja (${esc(pf.emb)} e por ${esc(uc.um)})</h3>${tabela}
    <p class="nota">⚠ marca preço mais de ${pct(LIMITE_DISCREPANCIA)} distante da mediana dos preços do mesmo item. Célula verde é o melhor preço por ${esc(uc.um)} do grupo. Passe o mouse (ou toque e segure) numa célula para ver a data do lançamento. 🏷 indica promoção do tipo "leve mais, pague menos" (preço de cada ${esc(pf.emb)} levando a quantidade indicada).</p></div></details>`;
}

function telaComparador() {
  const q = busca.trim().toLowerCase();
  const todos = comparaveis();
  const l = q ? todos.filter(c => (c.nome + ' ' + c.itens.map(i => i.nome).join(' ')).toLowerCase().includes(q)) : todos;
  return `<input class="busca" id="busca" type="search" placeholder="Buscar ${esc(P().produto)} ou grupo" value="${esc(busca)}" aria-label="Buscar">
    ${l.map(cartao).join('') || '<div class="vazio">Nada encontrado.</div>'}`;
}

/* ---------- painel ---------- */
let painelHist = null, painelCarregando = false, painelSel = '';
async function carregarPainel() {
  if (painelCarregando) return;
  painelCarregando = true;
  try { painelHist = await lerTudo('precos', 'lancado_em,id'); }
  catch (e) { painelHist = []; if (e.auth) { render(); } avisar(e.rede ? 'Sem conexão: a evolução no tempo precisa de internet.' : e.message, true); }
  painelCarregando = false; render();
}
function barraH(rotulo, sub, pctLargura, cor, valor) {
  return `<div class="lin"><span class="nm">${esc(rotulo)}${sub ? `<small class="sub">${esc(sub)}</small>` : ''}</span><span class="trilho"><span class="barra" style="display:block;width:${Math.max(2, Math.min(100, pctLargura))}%;background:${cor}"></span></span><span class="vl">${esc(valor)}</span></div>`;
}
function serieComparavel(c) {
  const idsQtd = new Map(c.itens.map(i => [i.id, i.qtd]));
  const ev = (painelHist || []).filter(r => idsQtd.has(r.item_id) && r.status === 'ok' && Number(r.valor) > 0)
    .map(r => ({ t: new Date(r.lancado_em), dia: new Date(r.lancado_em).toLocaleDateString('sv-SE'), loja: r.loja_id, item: r.item_id, un: Number(r.valor) / idsQtd.get(r.item_id) }))
    .sort((a, b) => a.t - b.t);
  const ult = new Map(), pts = [], vistos = new Set();
  const dias = [...new Set(ev.map(e => e.dia))];
  for (const d of dias) {
    const hoje = ev.filter(e => e.dia === d);
    for (const e of hoje) { if (!ult.has(e.loja)) ult.set(e.loja, new Map()); ult.get(e.loja).set(e.item, e.un); }
    const t = new Date(d + 'T12:00:00').getTime();
    for (const loja of new Set(hoje.map(e => e.loja))) pts.push({ t, v: Math.min(...ult.get(loja).values()), loja });
  }
  return pts;
}
function telaPainel() {
  const todos = comparaveis();
  if (!todos.length || !dados.lojas.length) return `<div class="vazio">Cadastre lojas e ${esc(P().produtos)} primeiro.</div>`;
  const an = todos.map(c => ({ c, a: analisar(c) })).filter(x => x.a.ofertas.length);
  const precosOk = dados.precos.filter(p => p.status === 'ok' && p.valor > 0);
  const recentes = dados.precos.filter(p => diasDesde(p.em) <= 30).length;
  const kpi = (n, t) => `<div class="kpi"><strong>${esc(n)}</strong><span>${esc(t)}</span></div>`;
  const kpis = `<div class="kpis">${kpi(todos.length, P().produtos + ' e grupos')}${kpi(dados.lojas.length, 'lojas')}${kpi(precosOk.length, 'preços ativos')}${kpi(dados.precos.length ? pct(recentes / dados.precos.length) : '—', 'atualizados em 30 dias')}</div>`;

  const vit = new Map(dados.lojas.map(l => [l.id, 0]));
  for (const x of an) if (x.a.venc) vit.set(x.a.venc.loja.id, (vit.get(x.a.venc.loja.id) || 0) + 1);
  const maxV = Math.max(1, ...vit.values());
  const venc = dados.lojas.map(l => ({ l, n: vit.get(l.id) || 0 })).sort((a, b) => b.n - a.n || cmp(a.l.nome, b.l.nome))
    .map(o => barraH(o.l.nome, '', o.n / maxV * 100, corLoja(o.l.id), `${o.n} de ${an.length}`)).join('');

  const idx = dados.lojas.map(l => {
    const r = [];
    for (const x of an) {
      const minha = x.a.ofertas.filter(o => o.loja.id === l.id);
      if (minha.length && x.a.venc) r.push(Math.min(...minha.map(o => o.unit)) / x.a.venc.unit - 1);
    }
    return { l, n: r.length, media: r.length ? r.reduce((p, q) => p + q, 0) / r.length : null };
  }).filter(o => o.n).sort((a, b) => a.media - b.media);
  const maxI = Math.max(0.01, ...idx.map(o => o.media));
  const indice = idx.map(o => barraH(o.l.nome, `compara em ${o.n} ${o.n === 1 ? 'item' : 'itens'}`, o.media / maxI * 100, corLoja(o.l.id), o.media < 0.005 ? 'o mais barato' : '+' + pct(o.media))).join('');

  const eco = an.filter(x => x.a.economia > 0).sort((a, b) => b.a.economia - a.a.economia);
  const maxE = Math.max(0.01, ...eco.map(x => x.a.economia));
  const economia = eco.map(x => barraH(x.c.nome, `${x.a.venc.loja.nome} ${fmtUnV(x.a.venc.unit, x.a.venc.item)} · pior ${fmtUnV(x.a.pior.unit, x.a.pior.item)}`, x.a.economia / maxE * 100, 'var(--pri)', pct(x.a.economia))).join('');

  if (!painelSel || !todos.some(c => c.id === painelSel)) painelSel = (eco[0] ? eco[0].c : todos[0]).id;
  const escolhido = todos.find(c => c.id === painelSel);
  const opc = todos.map(c => `<option value="${esc(c.id)}" ${c.id === painelSel ? 'selected' : ''}>${esc(c.nome)}</option>`).join('');
  let evolucao;
  if (painelHist === null) evolucao = '<div class="vazio">Carregando histórico…</div>';
  else {
    const pts = serieComparavel(escolhido);
    evolucao = graficoLinhas(pts, `Evolução do menor preço por ${unid(escolhido.itens[0].unidade).um}, por loja`, 'Sem histórico para este item.', v => fmtUnV(v, escolhido.itens[0]));
  }
  return `<h2>Painel</h2>${kpis}
    <div class="card pnl"><h3>Quem tem o melhor preço</h3><p class="nota">Em quantos ${esc(P().produtos)} e grupos cada loja é a mais barata hoje, por unidade de medida.</p><div class="rank">${venc}</div></div>
    <div class="card pnl"><h3>Quanto cada loja custa a mais</h3><p class="nota">Média de quanto o melhor preço de cada loja fica acima do melhor preço do item. Quanto menor, melhor. Só entram os itens em que a loja tem preço.</p><div class="rank">${indice || '<div class="sub">Sem dados.</div>'}</div></div>
    <div class="card pnl"><h3>Onde escolher a loja mais compensa</h3><p class="nota">Economia ao comprar no melhor preço em vez do pior, por unidade de medida.</p><div class="rank">${economia || '<div class="sub">Nenhum item com mais de uma opção de preço.</div>'}</div></div>
    <div class="card pnl"><h3>Evolução no tempo</h3><div class="campo"><label for="pnsel">${esc(P().Produto)} ou grupo</label><select id="pnsel">${opc}</select></div><p class="nota">Menor preço por unidade de medida de cada loja a cada data de pesquisa. As linhas ganham forma conforme novas pesquisas forem lançadas.</p>${evolucao}</div>`;
}

/* ---------- pesquisar hoje ---------- */
const PKEY = NS + '.pesq.v1';
const DIAS_PEDIDO = 30;
const _pq = lerJSON(PKEY) || {};
let pesqSel = new Set(_pq.sel || []);
let pesqExtra = _pq.extra || '';
let pesqCep = _pq.cep || '';
let pedidoTxt = '', pedidoMsg = '';
let pesqBusca = '';
const salvarPesq = () => gravarJSON(PKEY, { sel: [...pesqSel], extra: pesqExtra, cep: pesqCep });
function textoPedido() {
  const col = colAtual(), pf = P();
  const sel = comparaveis().filter(c => pesqSel.has(c.id));
  const extras = pesqExtra.split('\n').map(x => x.trim()).filter(Boolean);
  const bl = sel.map(c => {
    const its = [...c.itens].sort((x, y) => cmp(x.nome, y.nome) || x.qtd - y.qtd).map(it => '   - ' + nomeDose(it) + ' (' + qtdLongo(it) + ')').join('\n');
    const a = idadeComp(c);
    const idade = a.maior === null ? 'sem preço lançado' : 'preço mais antigo: há ' + a.maior + ' dias';
    return '* ' + c.nome + ' [' + idade + ']\n' + its;
  }).join('\n');
  return 'PEDIDO DE PESQUISA DE PREÇOS\n' +
    'Coleção: ' + col.nome + '\n' +
    'Data do pedido: ' + new Date().toLocaleDateString('pt-BR') + '\n' +
    (pesqCep.trim() ? 'CEP: ' + pesqCep.trim() + '\n' : '') +
    'Lojas: ' + (dados.lojas.map(l => l.nome).join(', ') || '(nenhuma)') + '\n\n' +
    'Pesquisar o preço de prateleira (sem frete e sem desconto de fidelidade) de cada ' + pf.produto.toLowerCase() + ' abaixo, em cada loja, e devolver no formato da tela Importar do app.\n\n' +
    (sel.length ? pf.Produtos + ' a atualizar:\n' + bl + '\n\n' : '') +
    (extras.length ? 'Produtos novos (não cadastrados ainda):\n' + extras.map(x => '* ' + x).join('\n') + '\n' : '');
}
function idadeComp(c) {
  let maior = null, sem = 0, total = 0;
  for (const it of c.itens) for (const l of dados.lojas) {
    total++;
    const p = precoAtual(it.id, l.id);
    if (!p) { sem++; continue; }
    const d = diasDesde(p.em);
    if (maior === null || d > maior) maior = d;
  }
  return { maior, sem, total };
}
function idadeCelula(p) {
  if (!p) return '<td class="pi nd" title="Nunca pesquisado nesta loja"><span>sem preço</span></td>';
  const d = diasDesde(p.em);
  const cls = d > DIAS_VELHO ? 'velho' : d === 0 ? 'novo' : 'ok';
  const txt = d === 0 ? 'hoje' : d === 1 ? 'ontem' : `há ${d} dias`;
  const val = p.status === 'sem_estoque' ? 'sem estoque' : brl.format(p.valor);
  return `<td class="pi ${cls}" title="Lançado em ${esc(dataCurta(p.em))}"><span>${esc(val)}</span><small>${txt}</small></td>`;
}
function telaPesquisar() {
  const todos = comparaveis();
  if (!dados.lojas.length || !todos.length) return `<div class="vazio">Cadastre lojas e ${esc(P().produtos)} primeiro.</div>`;
  const q = norm(pesqBusca);
  const lista = q ? todos.filter(c => norm(c.nome + ' ' + c.itens.map(i => i.nome).join(' ')).includes(q)) : todos;
  const linhas = lista.map(c => {
    const a = idadeComp(c);
    const info = a.maior === null ? 'nenhum preço lançado' : `mais antigo: ${a.maior === 0 ? 'hoje' : 'há ' + a.maior + ' dias'}${a.sem ? ' · ' + a.sem + ' sem preço' : ''}`;
    const alerta = a.maior === null || a.maior > DIAS_VELHO || a.sem ? ' prec' : '';
    return `<label class="psel${alerta}"><input type="checkbox" class="pck" data-id="${esc(c.id)}" ${pesqSel.has(c.id) ? 'checked' : ''}><span><strong>${esc(c.nome)}</strong><small>${esc(info)}</small></span></label>`;
  }).join('');
  const lojasOrd = dados.lojas;
  const escolhidos = todos.filter(c => pesqSel.has(c.id));
  const nVenc = todos.filter(c => { const a = idadeComp(c); return a.maior === null || a.sem || a.maior > DIAS_PEDIDO; }).length;
  const blocos = escolhidos.map(c => {
    const itens = [...c.itens].sort((x, y) => cmp(x.nome, y.nome) || x.qtd - y.qtd);
    return `<div class="card pbloco"><h3>${esc(c.nome)}</h3><div class="tw"><table><thead><tr><th>Item</th>${lojasOrd.map(l => `<th>${esc(l.nome)}</th>`).join('')}</tr></thead><tbody>
      ${itens.map(it => `<tr><td>${esc(nomeDose(it))}${etiqueta(it)}<small>${esc(qtdLongo(it))}</small></td>${lojasOrd.map(l => idadeCelula(precoAtual(it.id, l.id))).join('')}</tr>`).join('')}
      </tbody></table></div></div>`;
  }).join('');
  const lancar = escolhidos.length ? `<div class="acoes plancar"><span class="sub">Já pesquisou? Lançar preços na loja:</span>${lojasOrd.map(l => `<button class="btn" data-plancar="${esc(l.id)}">${esc(l.nome)}</button>`).join('')}</div>` : '';
  return `<h2>Pesquisar hoje</h2>
    <p class="nota">Marque um ou mais itens para pesquisar. Abaixo aparece, por loja, o preço atual e há quanto tempo ele foi lançado, para você ver o que falta conferir.</p>
    <input class="busca" id="pbusca" type="search" placeholder="Filtrar a lista de ${esc(P().produtos)}" value="${esc(pesqBusca)}" aria-label="Filtrar ${esc(P().produtos)}">
    <div class="acoes pacoes"><button class="btn" id="pvenc">Marcar os com mais de ${DIAS_PEDIDO} dias (${nVenc})</button><button class="btn" id="pantigos">Marcar os 5 mais desatualizados</button><button class="btn" id="pvis">Marcar todos da lista</button><button class="btn" id="plimpar">Limpar seleção</button><span class="sub">${escolhidos.length} selecionado${escolhidos.length === 1 ? '' : 's'}</span></div>
    <div class="card ppedido"><h3>Pedido de pesquisa</h3>
      <p class="nota">Monta um texto com o que está marcado acima e os ${esc(P().produtos)} novos que você digitar. Copie e cole na conversa com o Claude para ele pesquisar nas lojas.</p>
      <div class="campo"><label for="pextra">Adicionar ${esc(P().produto.toLowerCase())} novo (um por linha: nome, dosagem, quantidade)</label><textarea id="pextra" rows="3" placeholder="Ex.: Losartana 50 mg, 30 comprimidos">${esc(pesqExtra)}</textarea></div>
      <div class="campo"><label for="pcep">CEP para a pesquisa (opcional)</label><input id="pcep" type="text" inputmode="numeric" maxlength="9" placeholder="00000-000" value="${esc(pesqCep)}"></div>
      <div class="acoes"><button class="btn pri" id="pcopiar">Copiar pedido</button></div>
      ${pedidoMsg ? `<p class="nota" role="status">${esc(pedidoMsg)}</p>` : ''}
      ${pedidoTxt ? `<textarea id="ptexto" class="ptexto" rows="10" readonly>${esc(pedidoTxt)}</textarea>` : ''}
    </div>
    <div class="plista">${linhas || '<div class="vazio">Nada encontrado.</div>'}</div>
    ${escolhidos.length ? `<h3 class="ptit">Lista para pesquisar</h3>${blocos}${lancar}<p class="nota">Verde: lançado hoje. Vermelho: mais de ${DIAS_VELHO} dias ou sem preço. A seleção fica guardada neste aparelho.</p>` : '<div class="vazio">Nada marcado ainda.</div>'}`;
}

/* ---------- cópia de segurança ---------- */
async function lerTudo(tabela, ordem) {
  const todos = []; const passo = 1000;
  for (let ini = 0; ; ini += passo) {
    const lote = await rest('GET', tabela, { query: `?select=*&order=${ordem}&limit=${passo}&offset=${ini}` });
    todos.push(...lote); if (lote.length < passo) break;
  }
  return todos;
}
function baixarArquivo(nome, texto, tipo) {
  const url = URL.createObjectURL(new Blob([texto], { type: tipo }));
  const a = document.createElement('a'); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const carimboArquivo = () => new Date().toISOString().slice(0, 10);
async function baixarBackup(formato) {
  const b = $(formato === 'csv' ? '#bkcsv' : '#bkjson'), rot = b.textContent; b.disabled = true; b.textContent = 'Preparando…';
  const ok = await acao(async () => {
    const [colecoesB, lojas, grupos, itens, hist, perfis] = await Promise.all([
      lerTudo('colecoes', 'criado_em'), lerTudo('lojas', 'nome'), lerTudo('grupos', 'nome'), lerTudo('itens', 'nome,qtd'), lerTudo('precos', 'lancado_em,id'),
      formato === 'json' ? lerTudo('perfis', 'user_id') : Promise.resolve([])
    ]);
    if (formato === 'json') {
      baixarArquivo(`pesquisa-precos-copia-${carimboArquivo()}.json`, JSON.stringify({ gerado_em: new Date().toISOString(), colecoes: colecoesB, lojas, grupos, itens, precos: hist, perfis }, null, 1), 'application/json');
    } else {
      const C = new Map(colecoesB.map(c => [c.id, c.nome])), L = new Map(lojas.map(l => [l.id, l.nome])), I = new Map(itens.map(i => [i.id, i])), G = new Map(grupos.map(g => [g.id, g.nome]));
      const cel = v => { const t = v == null ? '' : String(v); return /[";\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
      const num = v => v == null ? '' : String(v).replace('.', ',');
      const cab = ['data', 'loja', 'produto', 'dosagem', 'qtd', 'generico', 'grupo', 'situacao', 'preco', 'preco_por_unidade', 'promo_qtd', 'promo_preco_cada', 'origem', 'unidade', 'colecao'];
      const linhas = hist.map(p => { const i = I.get(p.item_id) || {}; return [
        String(p.lancado_em || '').slice(0, 10), L.get(p.loja_id) || p.loja_id, i.nome || p.item_id, i.dosagem, i.qtd == null ? '' : String(i.qtd).replace('.', ','), i.generico ? 'sim' : '', G.get(i.grupo_id) || '',
        p.status === 'sem_estoque' ? 'sem estoque' : 'ok', num(p.valor), p.valor && i.qtd ? num(Number((p.valor / i.qtd).toFixed(4))) : '', p.qtd_promo || '', num(p.valor_promo), p.fonte === 'site' ? 'site' : 'manual', i.unidade || '', C.get(i.colecao_id) || ''
      ].map(cel).join(';'); });
      baixarArquivo(`pesquisa-precos-historico-${carimboArquivo()}.csv`, '﻿' + cab.join(';') + '\r\n' + linhas.join('\r\n') + '\r\n', 'text/csv;charset=utf-8');
    }
    return hist.length;
  });
  b.disabled = false; b.textContent = rot;
  if (ok) avisar('Cópia baixada.');
}

function telaLancar() {
  if (!dados.lojas.length) return '<div class="vazio">Nenhuma loja cadastrada ainda.</div>';
  const loja = dados.lojas.find(l => l.id === lancLoja);
  const opcoes = `<option value="">Escolha a loja…</option>` + dados.lojas.map(l => `<option value="${esc(l.id)}" ${l.id === lancLoja ? 'selected' : ''}>${esc(l.nome)}</option>`).join('');
  let corpo = '<p class="nota">Escolha a loja onde você pesquisou. Preencha só os itens que conferiu; o que ficar em branco não muda. Para confirmar que o preço continua o mesmo, digite-o de novo.</p>';
  if (loja) {
    const itens = [...dados.itens].sort((a, b) => cmp(a.nome, b.nome) || a.qtd - b.qtd);
    corpo = `<div class="card">${itens.map(it => {
      const p = precoAtual(it.id, loja.id);
      const atual = !p ? 'sem preço lançado' : p.status === 'sem_estoque' ? `sem estoque (${dataCurta(p.em)})` : `atual: ${brl.format(p.valor)} (${dataCurta(p.em)})`;
      const atualTxt = velho(p) ? atual + ' · desatualizado' : atual;
      return `<div class="lanc" data-item="${esc(it.id)}"><div><strong>${esc(it.nome)}</strong>${etiqueta(it)} <span class="sub">${esc(descItem(it))}</span><div class="atual">${esc(atualTxt)}${p && p.promoQtd ? ' · 🏷 ' + esc(promoTxt(p)) : ''}</div>
          <details class="pr"><summary>promoção (opcional)</summary><div class="dois"><input type="number" class="pq" min="2" step="1" placeholder="Leve (qtd)" aria-label="Quantidade da promoção"><input type="text" inputmode="decimal" class="pv" placeholder="R$ cada" aria-label="Preço de cada ${esc(P().emb)} na promoção"></div></details></div>
        <input type="text" class="vp" inputmode="decimal" placeholder="R$" aria-label="Preço de ${esc(rotuloItem(it))}">
        <label class="se"><input type="checkbox"> sem estoque</label></div>`;
    }).join('')}</div>
    <div class="acoes"><button class="btn pri" id="lancsalvar">Salvar preços</button></div>`;
  }
  return `<h2>Lançar preços</h2><div class="campo"><label for="lancloja">Loja</label><select id="lancloja">${opcoes}</select></div>${corpo}`;
}

const corLoja = id => {
  const i = [...dados.lojas].sort((a, b) => cmp(a.nome, b.nome)).findIndex(l => l.id === id);
  return i >= 0 && i < 8 ? `var(--s${i + 1})` : 'var(--mut)';
};
async function abrirHistorico(itemId) {
  hist = { itemId, rows: null }; view = 'historico'; render();
  try {
    hist.rows = await rest('GET', 'precos', { query: `?select=loja_id,valor,status,lancado_em&item_id=eq.${encodeURIComponent(itemId)}&order=lancado_em.asc&limit=1000` });
  } catch (e) {
    hist = null; view = 'comparador';
    if (e.auth) { render(); } avisar(e.rede ? 'Sem conexão: o histórico precisa de internet.' : e.message, true); render(); return;
  }
  render();
}
function graficoHistorico(rows) {
  const pts = rows.filter(r => r.status === 'ok' && r.valor > 0).map(r => ({ t: new Date(r.lancado_em).getTime(), v: Number(r.valor), loja: r.loja_id }));
  return graficoLinhas(pts, `Evolução do preço da ${P().emb} por loja`, 'Sem preços lançados para este item.', brl.format);
}
function graficoLinhas(pts, aria, vazio, fmtV) {
  if (!pts.length) return `<div class="vazio">${esc(vazio)}</div>`;
  const W = Math.max(320, Math.min(680, ((document.getElementById('app') || {}).clientWidth || 680) - 34)), H = 260, ml = 62 + (fmtV === brl.format ? 0 : 22), mr = 14, mt = 14, mb = 34;
  const t0 = Math.min(...pts.map(p => p.t)), t1 = Math.max(...pts.map(p => p.t));
  let v0 = Math.min(...pts.map(p => p.v)), v1 = Math.max(...pts.map(p => p.v));
  const pad = (v1 - v0) * 0.15 || v1 * 0.1; v0 = Math.max(0, v0 - pad); v1 += pad;
  const x = t => t1 === t0 ? ml + (W - ml - mr) / 2 : ml + (t - t0) / (t1 - t0) * (W - ml - mr);
  const y = v => mt + (1 - (v - v0) / (v1 - v0)) * (H - mt - mb);
  const grade = [0, 1, 2, 3].map(i => { const v = v0 + (v1 - v0) * i / 3; return `<line x1="${ml}" x2="${W - mr}" y1="${y(v)}" y2="${y(v)}" class="g-grade"/><text x="${ml - 8}" y="${y(v) + 4}" text-anchor="end" class="g-txt">${fmtV(v)}</text>`; }).join('');
  const nx = t1 === t0 ? 1 : 4;
  const fmt = t => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  const visto = new Set();
  const eixoX = Array.from({ length: nx }, (_, i) => {
    const t = nx === 1 ? t0 : t0 + (t1 - t0) * i / (nx - 1), lb = fmt(t);
    if (visto.has(lb)) return ''; visto.add(lb);
    const anc = nx === 1 ? 'middle' : i === 0 ? 'start' : i === nx - 1 ? 'end' : 'middle';
    return `<text x="${nx === 1 ? x(t) : i === 0 ? ml : i === nx - 1 ? W - mr : x(t)}" y="${H - 10}" text-anchor="${anc}" class="g-txt">${lb}</text>`;
  }).join('');
  const lojas = [...new Set(pts.map(p => p.loja))];
  const series = lojas.map(id => {
    const ps = pts.filter(p => p.loja === id), nome = (lojaPorId(id) || { nome: id }).nome, cor = corLoja(id);
    const linha = ps.length > 1 ? `<polyline fill="none" stroke="${cor}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${ps.map(p => x(p.t).toFixed(1) + ',' + y(p.v).toFixed(1)).join(' ')}"/>` : '';
    const marcas = ps.map(p => {
      const tip = `${nome} · ${fmtV(p.v)} · ${new Date(p.t).toLocaleDateString('pt-BR')}`;
      return `<g class="ponto" tabindex="0" data-tip="${esc(tip)}"><circle cx="${x(p.t).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="14" fill="transparent"/><circle cx="${x(p.t).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="5" fill="${cor}" class="g-anel"/></g>`;
    }).join('');
    return linha + marcas;
  }).join('');
  const legenda = lojas.map(id => `<span class="leg"><i style="background:${corLoja(id)}"></i>${esc((lojaPorId(id) || { nome: id }).nome)}</span>`).join('');
  const aviso = t1 === t0 ? '<p class="nota">Só há uma data de lançamento até agora. As linhas aparecem conforme novos preços forem lançados.</p>' : '';
  return `<div class="legenda">${legenda}</div><div class="grafico"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${grade}${eixoX}${series}</svg><div class="dica" id="dica" hidden></div></div>${aviso}`;
}
function telaHistorico() {
  const it = dados.itens.find(i => i.id === hist.itemId);
  const topo = `<div class="acoes" style="margin:0 0 .8rem"><button class="btn pq" id="hvoltar">← Voltar</button></div><h2>Histórico: ${it ? esc(rotuloItem(it)) : ''}</h2>`;
  if (!hist.rows) return topo + '<div class="vazio">Carregando…</div>';
  const linhas = [...hist.rows].reverse().map(r => `<tr><td>${esc(new Date(r.lancado_em).toLocaleString('pt-BR'))}</td><td>${esc((lojaPorId(r.loja_id) || { nome: r.loja_id }).nome)}</td><td>${r.status === 'ok' ? brl.format(Number(r.valor)) : 'sem estoque'}</td></tr>`).join('');
  return `${topo}<p class="nota">Preço da ${esc(P().emb)} lançado em cada loja ao longo do tempo.</p><div class="card" style="padding:1rem">${graficoHistorico(hist.rows)}</div>
    <details class="card" style="margin-top:.8rem"><summary style="padding:.8rem 1rem"><strong>Ver como tabela</strong></summary><div class="corpo"><div class="tw"><table><thead><tr><th>Lançado em</th><th>Loja</th><th>Preço</th></tr></thead><tbody>${linhas}</tbody></table></div></div></details>`;
}

function telaSenha() {
  return `<form class="login card" id="form-senha" style="padding:1.2rem"><h2>${recuperando ? 'Definir nova senha' : 'Alterar senha'}</h2>
    <div class="campo"><label for="snova">Nova senha</label><input type="password" id="snova" autocomplete="new-password" minlength="8" required></div>
    <div class="campo"><label for="sconf">Repita a nova senha</label><input type="password" id="sconf" autocomplete="new-password" minlength="8" required></div>
    <div class="acoes" style="margin-top:0"><button class="btn pri" type="submit" id="sbtn">Salvar senha</button>${recuperando ? '' : '<button class="btn" type="button" id="scancel">Cancelar</button>'}</div>
    <p class="aviso" id="serro" hidden></p><p class="nota">Use pelo menos 8 caracteres, com letras e números.</p></form>`;
}

const colVar = () => { const v = P().variante; return v ? v.rotulo : 'variação (pode ficar em branco)'; };
function interpretarImportacao(texto) {
  const out = [];
  texto.split(/\r?\n/).forEach((bruta, n) => {
    if (!bruta.trim()) return;
    const c = bruta.split(bruta.includes('\t') ? '\t' : ';').map(x => x.trim());
    if (norm(c[0]) === 'loja') return;
    const L = { n: n + 1, c };
    const loja = dados.lojas.find(l => norm(l.nome) === norm(c[0]));
    const qtd = lerQtd(c[3] || '');
    const item = dados.itens.find(i => norm(i.nome) === norm(c[1]) && norm(i.dosagem) === norm(c[2]) && Number(i.qtd) === qtd);
    if (c.length < 5) L.erro = `Faltam colunas (mínimo: loja; produto; ${colVar().toLowerCase()}; qtd; preço)`;
    else if (!loja) L.erro = `Loja "${c[0]}" não cadastrada`;
    else if (!item) L.erro = `Item "${[c[1], c[2]].filter(Boolean).join(' ')} · ${c[3]}" não cadastrado`;
    else {
      L.loja = loja; L.item = item;
      if (/^sem/i.test(c[4])) { L.status = 'sem_estoque'; L.valor = null; }
      else {
        L.status = 'ok'; L.valor = lerValor(c[4]);
        if (!(L.valor > 0) || L.valor > 100000) L.erro = `Preço inválido: "${c[4]}"`;
        else if ((c[5] || c[6])) {
          L.qp = parseInt(c[5], 10); L.vp = lerValor(c[6] || '');
          if (!(L.qp >= 2) || !(L.vp > 0) || L.vp >= L.valor) L.erro = 'Promoção inválida (quantidade 2 ou mais e preço cada menor que o normal)';
        }
      }
    }
    out.push(L);
  });
  const vistos = new Set();
  for (let k = out.length - 1; k >= 0; k--) {
    const L = out[k]; if (!L.item || !L.loja) continue;
    const chave = L.item.id + '|' + L.loja.id;
    if (vistos.has(chave)) { if (!L.erro) L.erro = 'Repetida: vale a última linha'; } else vistos.add(chave);
  }
  return out;
}

// ---- Captura de preço pelo favorito (Drogasil e Pague Menos) ----
const CAPKEY = NS + '.cap.v1';
const FAV_CODE = "(function () { var APP = '__APP__', SB = '__SB__', KEY = '__KEY__', TOKEN = '__TOKEN__'; function aviso(msg, ok) { try { var velho = document.getElementById('pesqprecos-aviso'); if (velho) velho.remove(); var d = document.createElement('div'); d.id = 'pesqprecos-aviso'; d.setAttribute('role', 'status'); d.style.cssText = 'position:fixed;top:16px;right:16px;max-width:360px;z-index:2147483647;padding:12px 16px;border-radius:8px;white-space:pre-line;font:14px/1.45 system-ui,Arial,sans-serif;color:#fff;box-shadow:0 4px 16px rgba(0,0,0,.35);background:' + (ok ? '#166534' : '#991b1b'); d.textContent = msg; document.body.appendChild(d); setTimeout(function () { if (d.parentNode) d.remove(); }, ok ? 7000 : 10000); } catch (e) { alert(msg); } } try { var host = location.hostname; var loja = /(^|\\.)drogasil\\.com\\.br$/.test(host) ? 'Drogasil' : /(^|\\.)paguemenos\\.com\\.br$/.test(host) ? 'Pague Menos' : null; if (!loja) { aviso('Abra a página de um produto da Drogasil ou da Pague Menos e clique de novo.', false); return; } var h1 = document.querySelector('h1'); var titulo = (h1 ? h1.innerText : document.title).replace(/\\s+/g, ' ').trim(); var dinheiro = function (s) { var m = String(s).replace(/\\s+/g, ' ').match(/R\\$\\s*(\\d{1,3}(?:\\.\\d{3})*,\\d{2})/); return m ? parseFloat(m[1].replace(/\\./g, '').replace(',', '.')) : null; }; var brl = function (n) { return 'R$ ' + Number(n).toFixed(2).replace('.', ','); }; var preco = null; if (loja === 'Pague Menos') { var ld = document.querySelectorAll('script[type=\"application/ld+json\"]'); for (var i = 0; i < ld.length && preco == null; i++) { try { var j = JSON.parse(ld[i].textContent); var lista = Array.isArray(j) ? j : [j]; for (var k = 0; k < lista.length; k++) { var x = lista[k]; if (x && x['@type'] === 'Product' && x.offers) { var o = x.offers; var p = o.lowPrice || o.price || (o.offers && o.offers[0] && o.offers[0].price); if (p) { preco = parseFloat(p); break; } } } } catch (e) {  } } } else { var hs = document.querySelectorAll('h2'); for (var n = 0; n < hs.length && preco == null; n++) { if (!hs[n].offsetParent || !/R\\$\\s*\\d/.test(hs[n].textContent)) continue; var anc = hs[n].parentElement, ctx = ''; for (var d = 0; d < 4 && anc; d++) { ctx = anc.innerText || ''; anc = anc.parentElement; } if (!/Leve\\s*\\+\\s*Pague|a partir de\\s*\\d+\\s*unidades?|pague\\s*R\\$/i.test(ctx)) { var pv = dinheiro(hs[n].textContent); if (pv > 0) preco = pv; } } } if (!(preco > 0)) { aviso('Não encontrei o preço nesta página. Confira se é a página de um produto. Se ele estiver sem estoque, lance na tela Importar com \"sem estoque\".', false); return; } var corpo = document.body.innerText || ''; var q = null, v = null, m; m = corpo.match(/leve\\s*(\\d+)\\s*(?:e\\s*)?pague\\s*R\\$\\s*(\\d{1,3}(?:\\.\\d{3})*,\\d{2})\\s*cada/i); if (!m) m = corpo.match(/a partir de\\s*(\\d+)\\s*unidades?,?\\s*pague\\s*R\\$\\s*(\\d{1,3}(?:\\.\\d{3})*,\\d{2})\\s*cada/i); if (m) { q = parseInt(m[1], 10); v = dinheiro('R$ ' + m[2]); } var cabeca = (document.body.innerText || '').slice(0, 4000); var cm = cabeca.match(/\\b\\d{5}-\\d{3}\\b/); var carga = { l: loja, t: titulo, p: preco, q: q, v: v, c: cm ? cm[0] : null, u: location.origin + location.pathname }; var resumo = loja + ' · ' + brl(preco) + (q && v ? ' (leve ' + q + ' a ' + brl(v) + ' cada)' : ''); var curto = titulo.length > 70 ? titulo.slice(0, 67) + '…' : titulo; var planoB = function () { aviso('Não consegui enviar direto. Abrindo o app com a captura…', false); var b64 = btoa(unescape(encodeURIComponent(JSON.stringify(carga)))); window.open(APP + '#captura=' + encodeURIComponent(b64), 'pesqprecos'); }; fetch(SB + '/rest/v1/rpc/receber_captura', { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json', 'Content-Profile': 'precos' }, body: JSON.stringify({ p_token: TOKEN, p: carga }) }).then(function (r) { return r.json().then(function (j) { return j; }, function () { return {}; }); }).then(function (j) { if (j && j.ok === true) aviso('✔ Capturado: ' + resumo + '\\n' + curto + '\\nNa fila do app: ' + j.fila + '. Abra o app (Importar) para conferir.', true); else if (j && j.erro === 'codigo') aviso('O código deste favorito não vale mais. Apague o favorito e instale de novo pela tela Importar do app.', false); else if (j && j.erro === 'fila_cheia') aviso('A fila do app está cheia (300). Abra o app, confira e descarte as capturas.', false); else if (j && j.erro === 'dados') aviso('O app recusou esta captura (dados inválidos): ' + resumo, false); else planoB(); }).catch(planoB); } catch (e) { aviso('Não foi possível capturar: ' + e.message, false); } })();";
let tokenCap = null;       // código pessoal do favorito (vem do banco, só para o usuário chave)
let capPend = false;       // chegaram capturas novas da fila e ainda não foram trazidas para a lista
let filaBusy = false;
const favUrl = () => !tokenCap ? '' : 'javascript:' + encodeURIComponent(FAV_CODE
  .replace('__APP__', () => location.origin + location.pathname.replace(/[^/]*$/, ''))
  .replace('__SB__', () => CFG.url).replace('__KEY__', () => CFG.key).replace('__TOKEN__', () => tokenCap));
let capturas = lerJSON(CAPKEY) || [];
let capNova = false;
function receberCaptura() {
  const b = new URLSearchParams(location.hash.replace(/^#/, '')).get('captura');
  if (!b) return false;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const c = JSON.parse(decodeURIComponent(escape(atob(b))));
    if (!c || !c.l || !c.t || !(Number(c.p) > 0) || Number(c.p) > 100000) return false;
    const reg = { l: String(c.l).slice(0, 40), t: String(c.t).slice(0, 200), p: Number(c.p), q: c.q ? Number(c.q) : null, v: c.v ? Number(c.v) : null, c: c.c ? String(c.c).slice(0, 9) : null, u: c.u ? String(c.u).slice(0, 200) : '', em: new Date().toISOString() };
    capturas = capturas.filter(x => !(x.l === reg.l && norm(x.t) === norm(reg.t)));
    capturas.push(reg);
    gravarJSON(CAPKEY, capturas); capNova = true;
    return true;
  } catch (e) { return false; }
}
function itemDaCaptura(c) {
  const t = norm(c.t);
  const tok = (n, s) => new RegExp('(^|[^0-9.,])' + String(n).replace('.', '[.,]') + '(?![0-9])').test(s);
  const dose = i => { const m = norm(i.dosagem).match(/\d+(?:[.,]\d+)?/); return m ? m[0].replace(',', '.') : ''; };
  const cand = dados.itens.filter(i => i.nome && t.includes(norm(i.nome)) && (!dose(i) || tok(dose(i), t)) && tok(i.qtd, t));
  cand.sort((a, b) => b.nome.length - a.nome.length);
  return cand[0] || null;
}
const fmtVirg = n => Number(n).toFixed(2).replace('.', ',');
function linhasDasCapturas() {
  return capturas.map(c => {
    const it = itemDaCaptura(c);
    const cols = it ? [c.l, it.nome, it.dosagem, String(it.qtd).replace('.', ','), fmtVirg(c.p)] : [c.l, c.t.replace(/;/g, ','), '', '', fmtVirg(c.p)];
    if (c.q && c.v) cols.push(c.q, fmtVirg(c.v));
    return cols.join(';');
  });
}
function usarCapturas() {
  if (!capturas.length) return;
  const ja = new Set(imp.texto.split(/\r?\n/).map(s => s.trim()));
  const novas = linhasDasCapturas().filter(l => !ja.has(l));
  imp.texto = [imp.texto.trim(), ...novas].filter(Boolean).join('\n');
  imp.fonte = 'site'; imp.linhas = interpretarImportacao(imp.texto); capNova = false;
}
function limparCapturas() {
  const ids = capturas.map(c => c.id).filter(Boolean);
  capturas = []; gravarJSON(CAPKEY, null); capNova = false; capPend = false;
  if (ids.length && !DEMO && sessao) rest('DELETE', 'capturas', { query: `?id=in.${lista(ids)}` }).catch(() => {});
}
async function carregarToken(novo) {
  if (DEMO || !sessao || papel !== 'chave') return;
  try { tokenCap = await rest('POST', 'rpc/token_captura', { corpo: { p_novo: !!novo } }); } catch (e) { tokenCap = null; }
  if (view === 'importar') render();
}
// Lê a fila de capturas que o favorito enviou ao banco e junta com a lista local
async function buscarFila() {
  if (DEMO || !sessao || papel !== 'chave' || filaBusy) return;
  filaBusy = true;
  try {
    const rows = (await rest('GET', 'capturas', { query: '?select=*&order=criado_em' })) || [];
    const noBanco = new Set(rows.map(r => r.id));
    const antes = capturas.length;
    capturas = capturas.filter(c => !c.id || noBanco.has(c.id));   // já consumidas em outro aparelho
    const conhecidos = new Set(capturas.map(c => c.id).filter(Boolean));
    const novas = rows.filter(r => !conhecidos.has(r.id));
    const apagar = [];
    novas.forEach(r => {
      const reg = { id: r.id, l: String(r.loja).slice(0, 40), t: String(r.titulo).slice(0, 200), p: Number(r.preco), q: r.promo_qtd ? Number(r.promo_qtd) : null, v: r.promo_valor == null ? null : Number(r.promo_valor), c: r.cep || null, u: r.url ? String(r.url).slice(0, 200) : '', em: r.criado_em };
      capturas = capturas.filter(x => { const igual = x.l === reg.l && norm(x.t) === norm(reg.t); if (igual && x.id) apagar.push(x.id); return !igual; });
      capturas.push(reg);
    });
    if (!novas.length && capturas.length === antes) return;
    gravarJSON(CAPKEY, capturas);
    if (novas.length) {
      capPend = true;
      avisar(`${novas.length} captura${novas.length > 1 ? 's' : ''} nova${novas.length > 1 ? 's' : ''} na tela Importar.`);
    }
    if (apagar.length) rest('DELETE', 'capturas', { query: `?id=in.${lista(apagar)}` }).catch(() => {});
    if (!/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '')) render();
  } catch (e) { /* tenta de novo no próximo ciclo */ }
  finally { filaBusy = false; }
}
function cartaoCapturas() {
  if (!capturas.length) return '';
  const porLoja = {}; capturas.forEach(c => { porLoja[c.l] = (porLoja[c.l] || 0) + 1; });
  const resumo = Object.entries(porLoja).map(([l, n]) => `${esc(l)}: ${n}`).join(' · ');
  const ceps = [...new Set(capturas.map(c => c.c).filter(Boolean))];
  const esperado = (pesqCep || '').replace(/\D/g, '');
  const dif = esperado ? ceps.filter(c => c.replace(/\D/g, '') !== esperado) : [];
  const aviso = dif.length ? `<p class="aviso">⚠ O CEP lido na página (${esc(dif.join(', '))}) é diferente do CEP da pesquisa (${esc(pesqCep)}). O preço pode variar com o CEP.</p>` : ceps.length ? `<p class="nota">CEP lido nas páginas: ${esc(ceps.join(', '))}.</p>` : '';
  return `<div class="card ppedido"><h3>📥 Capturas recebidas: ${capturas.length}</h3><p class="nota">${resumo}. Elas entram na lista abaixo para você conferir antes de importar.</p>${aviso}
    <div class="acoes"><button class="btn pri" id="capusar">Trazer para a lista</button><button class="btn" id="caplimpar">Descartar capturas</button></div></div>`;
}
let coletando = false;
let ultimaColeta = null;
// Pede à função "coletar" (no Supabase) que leia Pacheco, Indiana e Santa Lúcia e ponha os preços na fila
async function coletarLojas() {
  if (DEMO || !sessao || papel !== 'chave' || coletando) return;
  coletando = true; render();
  try {
    if (sessao.expires_at - Date.now() / 1000 < 60) await renovar();
    const r = await chamar(`${CFG.url}/functions/v1/coletar`, { method: 'POST', headers: { apikey: CFG.key, Authorization: 'Bearer ' + sessao.access_token, 'Content-Type': 'application/json' }, body: '{}' });
    const j = await r.json().catch(() => ({}));
    if (r.status === 404) throw new Error('A coleta automática ainda não está instalada no seu Supabase.');
    if (r.status === 403) throw new Error('Só o usuário chave pode atualizar os preços das lojas.');
    if (!r.ok || !j.ok) throw new Error('A coleta automática não respondeu. Tente de novo em alguns minutos.');
    ultimaColeta = { em: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }), enviados: j.enviados || 0, sem: j.sem_estoque || [], falhas: j.falhas || [] };
    capPend = true; filaBusy = false;
    await buscarFila();
    avisar(`Coleta pronta: ${ultimaColeta.enviados} preço(s) na lista para conferir.` + (ultimaColeta.falhas.length ? ` ${ultimaColeta.falhas.length} item(ns) com falha.` : ''), ultimaColeta.falhas.length > 0);
  } catch (e) { avisar(e.message, true); }
  finally { coletando = false; render(); }
}
function cartaoColeta() {
  if (DEMO) return `<div class="card"><h3>🔄 Atualizar preços das lojas</h3><p class="nota">Na versão completa, um botão consulta Pacheco, Indiana e Santa Lúcia e traz os preços para conferência. Não está disponível na demonstração.</p></div>`;
  const u = ultimaColeta;
  const lista = (t, a) => a.length ? `<details><summary>${t} (${a.length})</summary><ul class="nota">${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>` : '';
  const res = u ? `<p class="nota"><strong>Última coleta (${u.em}):</strong> ${u.enviados} preço(s) trazidos para conferência.</p>${lista('Sem estoque (não enviados)', u.sem)}${lista('Com falha', u.falhas)}` : '';
  return `<div class="card"><h3>🔄 Atualizar preços das lojas</h3>
    <p class="nota">Consulta agora a <strong>Pacheco, a Indiana e a Santa Lúcia</strong> (preço de 1 caixa, sem promoções "leve mais") e coloca os preços na lista abaixo para você conferir antes de importar. Drogasil e Pague Menos continuam pelo favorito.</p>
    <div class="acoes"><button class="btn pri" id="coletar" ${coletando ? 'disabled' : ''}>${coletando ? 'Consultando as lojas… (pode levar 1 minuto)' : 'Atualizar agora'}</button></div>${res}</div>`;
}
function cartaoFavorito() {
  if (DEMO) return `<details class="card"><summary style="padding:.8rem 1rem"><strong>📌 Capturar preço da Drogasil e da Pague Menos (favorito)</strong></summary><div class="corpo" style="padding:0 1rem 1rem"><p class="nota">O favorito não está disponível na demonstração. No app de verdade, ele envia o preço da loja direto para esta tela.</p></div></details>`;
  const botao = tokenCap
    ? `<p><a class="btn pri" id="favlink" href="${favUrl()}" draggable="true">📌 Capturar preço</a></p>`
    : `<p class="nota">Gerando o código do favorito…</p>`;
  return `<details class="card"><summary style="padding:.8rem 1rem"><strong>📌 Capturar preço da Drogasil e da Pague Menos (favorito)</strong></summary><div class="corpo" style="padding:0 1rem 1rem">
    <p class="nota"><strong>Instalar uma vez:</strong> mostre a barra de favoritos do navegador (no Chrome: Ctrl+Shift+B) e arraste o botão abaixo para ela. Se já havia um favorito "Capturar preço" mais antigo, apague-o antes.</p>
    ${botao}
    <p class="nota"><strong>Usar:</strong> abra a página de um produto no site da loja (com o seu CEP já escolhido) e clique no favorito. Um aviso verde aparece na própria loja e a captura vai para a fila deste app, sem abrir outra aba. Aqui, a aba Importar mostra o número de capturas e você confere antes de salvar. Cada tamanho (30, 60, 90) é uma página.</p>
    <p class="nota">O favorito só lê o que a página mostra para você e envia o preço ao seu banco, com um código pessoal que só permite <em>adicionar à fila de conferência</em>: ele não lê nem altera seus preços. Os produtos precisam estar cadastrados aqui com o mesmo nome, dosagem e quantidade.</p>
    <p class="nota">Perdeu o computador ou compartilhou o favorito sem querer? <button class="btn" id="favnovo" type="button">Gerar novo código</button> O favorito antigo para de funcionar e você instala o novo.</p></div></details>`;
}
function telaImportar() {
  let previa = '';
  if (imp.linhas) {
    const ok = imp.linhas.filter(l => !l.erro), ruins = imp.linhas.length - ok.length;
    const linhas = imp.linhas.map(L => {
      if (L.erro) return `<tr class="bad"><td>${L.n}</td><td colspan="2"><strong>✖ ${esc(L.erro)}</strong><small>${esc(L.c.join(' ; '))}</small></td></tr>`;
      const at = precoAtual(L.item.id, L.loja.id);
      const antes = at && at.status === 'ok' ? brl.format(at.valor) : at ? 'sem estoque' : '—';
      const dif = at && at.status === 'ok' && L.valor ? L.valor / at.valor - 1 : null;
      const alerta = dif != null && Math.abs(dif) > LIMITE_DISCREPANCIA ? ` <span title="Variação grande em relação ao preço atual">⚠</span>` : '';
      return `<tr><td>${L.n}</td><td>${esc(L.loja.nome)}<small>${esc(rotuloItem(L.item))}${etiqueta(L.item)}</small></td><td>${antes} → <strong>${L.valor == null ? 'sem estoque' : brl.format(L.valor)}</strong>${dif != null ? ` (${dif >= 0 ? '+' : ''}${Math.round(dif * 100)}%)` : ''}${alerta}${L.qp ? `<small class="promo">🏷 ${esc(promoTxt({ promoQtd: L.qp, promoValor: L.vp }))}</small>` : ''}</td></tr>`;
    }).join('');
    previa = `<h3>Conferência</h3><p class="nota"><strong>${ok.length}</strong> prontas para importar${ruins ? `, <strong>${ruins}</strong> com problema (serão ignoradas)` : ''}. A coluna de preço mostra o preço atual → o novo. ⚠ marca variação de mais de ${pct(LIMITE_DISCREPANCIA)}.</p>
      <div class="tw"><table class="imp"><thead><tr><th>#</th><th>Loja e item</th><th>Preço (atual → novo)</th></tr></thead><tbody>${linhas}</tbody></table></div>
      <div class="acoes"><button class="btn pri" id="iimportar" ${ok.length ? '' : 'disabled'}>Importar ${ok.length} preço${ok.length === 1 ? '' : 's'}</button></div>`;
  }
  return `<h2>Importar preços</h2>
    ${cartaoColeta()}${cartaoCapturas()}${cartaoFavorito()}
    <p class="nota">Cole uma linha por preço, com as colunas separadas por ponto e vírgula (ou copie direto de uma planilha):<br><code>loja; produto; ${esc(colVar().toLowerCase())}; qtd; preço; promo-qtd; promo-preço-cada</code><br>As duas últimas são opcionais. Use <code>sem estoque</code> no lugar do preço quando faltar. A loja e o ${esc(P().produto)} precisam já estar cadastrados. A quantidade é a da embalagem, na unidade do item (por exemplo, 0,9 para 0,9 L).</p>
    <div class="campo"><label for="itxt">Lista de preços</label><textarea id="itxt" rows="8" placeholder="${esc(P().exLista).replace(/\n/g, '&#10;')}">${esc(imp.texto)}</textarea></div>
    <div class="campo"><label for="ifonte">Origem dos preços</label><select id="ifonte"><option value="site" ${imp.fonte === 'site' ? 'selected' : ''}>Site da loja</option><option value="manual" ${imp.fonte === 'manual' ? 'selected' : ''}>Digitação / loja física</option></select></div>
    <div class="acoes"><button class="btn pri" id="iler">Conferir lista</button></div>${previa}`;
}
async function salvarImportacao() {
  const ok = imp.linhas.filter(l => !l.erro);
  if (!ok.length) return;
  const corpo = ok.map(L => ({ item_id: L.item.id, loja_id: L.loja.id, valor: L.valor, status: L.status, qtd_promo: L.qp || null, valor_promo: L.vp || null, fonte: imp.fonte, lancado_por: sessao.user.id }));
  const b = $('#iimportar'); b.disabled = true; b.textContent = 'Importando…';
  const feito = await acao(() => rest('POST', 'precos', { corpo }), `${corpo.length} preço${corpo.length === 1 ? '' : 's'} importado${corpo.length === 1 ? '' : 's'}.`);
  if (feito) { imp = { texto: '', linhas: null, fonte: imp.fonte }; limparCapturas(); view = 'comparador'; await carregar(); }
  else { b.disabled = false; b.textContent = `Importar ${ok.length} preços`; }
}

function produtosUnicos() {
  const m = new Map();
  for (const it of dados.itens) {
    const k = chaveProduto(it);
    if (!m.has(k)) m.set(k, { k, nome: it.nome, dosagem: it.dosagem, unidade: it.unidade, itens: [] });
    m.get(k).itens.push(it);
  }
  return [...m.values()].sort((a, b) => cmp(a.nome, b.nome));
}

function telaGrupos() {
  const pf = P();
  if (edicao) {
    const prods = produtosUnicos();
    const marcados = prods.filter(p => edicao.keys.has(p.k));
    const dosagens = new Set(marcados.map(p => p.dosagem)), unidades = new Set(marcados.map(p => p.unidade));
    const travada = dosagens.size ? [...dosagens][0] : null, travadaU = unidades.size ? [...unidades][0] : null;
    const rotVar = pf.variante ? pf.variante.rotulo.toLowerCase() : 'variação';
    const linhas = prods.map(p => {
      const outro = p.itens.find(i => i.grupoId && i.grupoId !== edicao.id);
      const gOutro = outro ? dados.grupos.find(g => g.id === outro.grupoId) : null;
      const marcado = edicao.keys.has(p.k);
      const difDose = travada !== null && p.dosagem !== travada, difUn = travadaU !== null && p.unidade !== travadaU;
      const bloq = !marcado && (difDose || difUn || gOutro);
      const motivo = gOutro ? ` — já está em "${esc(gOutro.nome)}"` : (bloq ? (difDose ? ` — ${esc(rotVar)} diferente` : ' — unidade diferente') : '');
      const tams = p.itens.map(i => Number(i.qtd)).sort((a, b) => a - b).map(fmtQtd).join(' e ');
      return `<label class="${bloq ? 'bloq' : ''}"><input type="checkbox" data-k="${esc(p.k)}" ${marcado ? 'checked' : ''} ${bloq ? 'disabled' : ''}>
        <span>${esc(p.nome)}${etiqueta(p.itens[0])} <span class="sub">${esc([p.dosagem, tams + ' ' + unid(p.unidade).abr].filter(Boolean).join(' · '))}${motivo}</span></span></label>`;
    }).join('');
    return `<h2>${edicao.id ? 'Editar grupo' : 'Novo grupo'}</h2>
      <div class="campo"><label for="gnome">Nome do grupo</label><input type="text" id="gnome" value="${esc(edicao.nome)}" placeholder="Ex.: ${esc(pf.exGrupo)}"></div>
      <p class="nota">Marque os itens equivalentes. Só é possível juntar itens com ${pf.variante ? 'a mesma ' + esc(rotVar) + ' e ' : ''}a mesma unidade de medida.</p>
      <div class="lista">${linhas}</div>
      <div class="acoes"><button class="btn pri" id="gsalvar">Salvar grupo</button><button class="btn" id="gcancelar">Cancelar</button></div>
      <p class="aviso" id="gerro" hidden></p>`;
  }
  const l = dados.grupos.map(g => {
    const nomes = [...new Set(dados.itens.filter(i => i.grupoId === g.id).map(i => i.nome))].join(' = ');
    return `<div class="card gl"><div><strong>${esc(g.nome)}</strong><div class="sub">${esc(nomes) || 'sem itens'}</div></div>
      <div class="acoes" style="margin:0"><button class="btn pq" data-ed="${esc(g.id)}">Editar</button><button class="btn pq perigo" data-rm="${esc(g.id)}">Excluir</button></div></div>`;
  }).join('');
  return `<h2>Grupos de ${esc(pf.produtos)} equivalentes</h2>
    <p class="nota">Itens fora de um grupo são comparados só entre suas próprias embalagens (${esc(pf.exEmbGrupo)}, por exemplo).</p>
    ${l || '<div class="vazio">Nenhum grupo ainda.</div>'}
    <div class="acoes"><button class="btn pri" id="gnovo">Novo grupo</button></div>`;
}

function telaCadastros() {
  const pf = P(), un = pf.unidades;
  const colsHtml = colecoes.map(c => {
    const p = perfilDe(c), n = tudo.itens.filter(i => (i.colecaoId || COL_PADRAO.id) === c.id).length;
    return `<div class="card gl"><div><strong>${esc(p.icone)} ${esc(c.nome)}</strong> <span class="sub">${p.nome !== c.nome ? esc(p.nome) + ' · ' : ''}${n} ${n === 1 ? 'item' : 'itens'}${c.id === colId ? ' · em uso' : ''}</span></div>
      <div class="acoes" style="margin:0"><button class="btn pq" data-rncol="${esc(c.id)}">Renomear</button><button class="btn pq perigo" data-rmcol="${esc(c.id)}">Excluir</button></div></div>`;
  }).join('');
  const tipos = Object.keys(PERFIS).map(k => `<option value="${k}">${esc(PERFIS[k].icone + ' ' + PERFIS[k].nome)}</option>`).join('');
  const checks = Object.keys(UNID).map(u => `<label class="se"><input type="checkbox" class="ncuni" value="${u}" ${['unidade', 'kg', 'litro'].includes(u) ? 'checked' : ''}> ${esc(UNID[u].pl)} (${esc(UNID[u].abr)})</label>`).join('');
  const lojas = dados.lojas.map(l => `<div class="card gl"><strong>${esc(l.nome)}</strong><button class="btn pq perigo" data-rmloja="${esc(l.id)}">Excluir</button></div>`).join('');
  const itens = [...dados.itens].sort((a, b) => cmp(a.nome, b.nome) || a.qtd - b.qtd).map(i =>
    `<div class="card gl"><div><strong>${esc(i.nome)}</strong> <span class="sub">${esc([i.dosagem, qtdLongo(i)].filter(Boolean).join(' · '))}</span>${etiqueta(i)}</div><div class="acoes" style="margin:0">${pf.similar ? `${i.generico ? `<button class="btn pq" data-orig="${esc(i.id)}">Nome original</button>` : ''}<button class="btn pq" data-gen="${esc(i.id)}">${i.generico ? 'Tirar selo genérico' : 'Marcar genérico'}</button>` : ''}<button class="btn pq perigo" data-rmitem="${esc(i.id)}">Excluir</button></div></div>`).join('');
  const colunas = 3 + (pf.variante ? 1 : 0) + (un.length > 1 ? 1 : 0) - 1;
  return `<h2>Coleções</h2>
    <p class="nota">Cada coleção é uma lista separada de lojas, produtos e preços, com os nomes e as unidades do seu tipo de produto (remédios em comprimidos, tinta em litros, ração em quilos…). Quem usa o app escolhe a coleção no topo da tela.</p>
    ${colsHtml}
    <div class="campo"><label for="ncnome">Nova coleção</label><input type="text" id="ncnome" placeholder="Ex.: Material da oficina">
      <label for="nctipo">Tipo de produto</label><select id="nctipo">${tipos}</select><p class="nota" id="ncdesc">${esc(PERFIS.remedios.desc)}</p>
      <div id="ncpers" hidden>
        <div class="dois t3"><div><label for="ncprod">Nome do produto (singular)</label><input type="text" id="ncprod" placeholder="Ex.: peça"></div>
        <div><label for="ncprods">No plural</label><input type="text" id="ncprods" placeholder="Ex.: peças"></div>
        <div><label for="ncvar">Variação (opcional)</label><input type="text" id="ncvar" placeholder="Ex.: Tamanho"></div></div>
        <p class="nota" style="margin-bottom:.3rem">Unidades de medida que podem ser usadas:</p><div class="uns">${checks}</div>
      </div>
      <div class="acoes"><button class="btn pri" id="ncadd">Criar coleção</button></div></div>
    <h2 style="margin-top:1.6rem">Lojas</h2>${lojas || '<div class="vazio">Nenhuma loja.</div>'}
    <div class="campo"><label for="nloja">Nova loja</label><div class="acoes" style="margin:0"><input type="text" id="nloja" placeholder="Nome da loja" style="flex:1"><button class="btn pri" id="addloja">Adicionar</button></div></div>
    <h2 style="margin-top:1.6rem">${esc(pf.Produtos)} (itens)</h2>
    <div class="campo"><div class="dois d${colunas + 1}"><div><label for="inome">Nome</label><input type="text" id="inome" placeholder="Ex.: ${esc(pf.exNome)}"></div>
      ${pf.variante ? `<div><label for="idose">${esc(pf.variante.rotulo)}${pf.variante.obrig ? '' : ' (opcional)'}</label><input type="text" id="idose" placeholder="${pf.variante.ex ? 'Ex.: ' + esc(pf.variante.ex) : ''}"></div>` : ''}
      <div><label for="iqtd">${un.length === 1 ? 'Qtd (' + esc(unid(un[0]).abr) + ')' : 'Quantidade'}</label><input type="text" inputmode="decimal" id="iqtd" placeholder="${esc(pf.exQtd)}"></div>
      ${un.length > 1 ? `<div><label for="iuni">Unidade</label><select id="iuni">${un.map(u => `<option value="${u}">${esc(unid(u).abr)} (${esc(unid(u).pl)})</option>`).join('')}</select></div>` : ''}
      <button class="btn pri" id="additem">Adicionar</button></div>
      ${pf.similar ? `<label class="se" style="margin-top:.5rem"><input type="checkbox" id="igen"> É um medicamento genérico (use o nome da substância, ex.: Hemifumarato de Bisoprolol)</label>
      <div style="margin-top:.5rem"><label for="iorig">Nome original, se for genérico (marca de referência)</label><input type="text" id="iorig" placeholder="Ex.: Concor"></div>` : ''}</div>
    <p class="nota">Cada embalagem (${esc(pf.exEmb)}) é um item separado. Depois de adicionar, lance os preços na aba Lançar.</p>
    ${itens || '<div class="vazio">Nenhum item.</div>'}
    <h2 style="margin-top:1.6rem">Cópia de segurança</h2>
    <p class="nota">Baixe uma cópia dos seus dados para guardar no computador. A planilha (CSV) abre no Excel e traz todo o histórico de preços de todas as coleções. A cópia completa (JSON) guarda coleções, lojas, itens, grupos e histórico, e serve para restaurar os dados se algo der errado.</p>
    <div class="acoes"><button class="btn" id="bkcsv">Baixar histórico de preços (planilha CSV)</button><button class="btn" id="bkjson">Baixar cópia completa (JSON)</button></div>`;
}

function telaLogin() {
  if (modoLogin === 'recuperar') {
    return `<form class="login card" id="form-recuperar" style="padding:1.2rem"><h2>Recuperar senha</h2>
      <div class="campo"><label for="remail">E-mail da sua conta</label><input type="email" id="remail" autocomplete="username" required></div>
      <button class="btn pri" type="submit" id="rbtn">Enviar link</button> <button class="btn" type="button" id="rvoltar">Voltar</button>
      <p class="aviso" id="rerro" hidden></p><p class="nota" style="margin-top:1rem">Você receberá um e-mail com um link para criar uma nova senha. Se o e-mail não chegar, peça ao usuário chave para redefinir.</p></form>`;
  }
  return `<form class="login card" id="form-login" style="padding:1.2rem"><h2>Entrar</h2>
    <div class="campo"><label for="lemail">E-mail</label><input type="email" id="lemail" autocomplete="username" required></div>
    <div class="campo"><label for="lsenha">Senha</label><input type="password" id="lsenha" autocomplete="current-password" required></div>
    <button class="btn pri" type="submit" id="lbtn">Entrar</button> <button class="btn" type="button" id="esqueci">Esqueci a senha</button>
    <p class="aviso" id="lerro" ${msgLogin ? '' : 'hidden'}>${esc(msgLogin)}</p>
    <p class="nota" style="margin-top:1rem">O acesso é só para a família. Se ainda não tem conta, peça ao usuário chave.</p></form>`;
}

function telaSemAcesso() {
  return `<div class="vazio"><h2>Conta sem acesso</h2>Sua conta ainda não foi liberada neste app. Peça ao usuário chave para cadastrar o e-mail <strong>${esc(sessao.user.email)}</strong>.<div class="acoes" style="justify-content:center"><button class="btn" id="tentar">Tentar de novo</button></div></div>`;
}

/* ---------- renderização ---------- */
function abasDisponiveis() {
  const a = [['comparador', 'Comparador'], ['painel', 'Painel'], ['pesquisar', 'Pesquisar'], ['lancar', 'Lançar']];
  if (papel === 'chave') a.push(['importar', 'Importar' + (capturas.length ? ` (${capturas.length})` : '')], ['grupos', 'Grupos'], ['cadastros', 'Cadastros']);
  return a;
}
function render() {
  const app = $('#app'), abas = $('#abas'), usr = $('#usuario'), faixa = $('#aviso-geral'), cb = $('#colbar');
  cb.hidden = true; cb.innerHTML = '';
  const nr = $('#nota-rodape'); if (nr) nr.textContent = papel ? P().nota : PERFIS.remedios.nota;
  if (!sessao) {
    abas.innerHTML = ''; usr.innerHTML = ''; faixa.hidden = true;
    app.innerHTML = telaLogin(); ligar(); return;
  }
  if (DEMO) usr.innerHTML = '<span class="papel">Demonstração</span><button id="reiniciar" title="Volta aos dados de exemplo">Reiniciar</button>';
  else usr.innerHTML = `<span>${esc(sessao.user.email)}</span>${papel ? `<span class="papel">${papel === 'chave' ? 'Chave' : 'Membro'}</span>` : ''}<button id="trocasenha">Senha</button><button id="sair">Sair</button>`;
  if (recuperando) { abas.innerHTML = ''; faixa.hidden = true; app.innerHTML = telaSenha(); ligar(); return; }
  faixa.hidden = !offline;
  if (offline) faixa.textContent = `Sem conexão: mostrando os dados de ${new Date(offline).toLocaleString('pt-BR')}. Lançamentos precisam de internet.`;
  if (carregando && !papel) { abas.innerHTML = ''; app.innerHTML = '<div class="vazio">Carregando…</div>'; ligar(); return; }
  if (!papel) { abas.innerHTML = ''; app.innerHTML = telaSemAcesso(); ligar(); return; }
  if (capNova && papel === 'chave' && capturas.length) { view = 'importar'; usarCapturas(); }
  if (capPend && view === 'importar' && papel === 'chave' && capturas.length) { usarCapturas(); capPend = false; }
  const disp = abasDisponiveis();
  if (!disp.some(a => a[0] === view) && !['historico', 'senha'].includes(view)) view = 'comparador';
  abas.innerHTML = disp.map(([v, t]) => `<button data-view="${v}" class="${v === view ? 'ativa' : ''}">${t}</button>`).join('');
  if (colecoes.length > 1) { cb.hidden = false; cb.innerHTML = `<label for="colsel">Coleção</label><select id="colsel">${colecoes.map(c => `<option value="${esc(c.id)}" ${c.id === colId ? 'selected' : ''}>${esc(perfilDe(c).icone)} ${esc(c.nome)}</option>`).join('')}</select><span class="sub">${esc(P().nome)}</span>`; }
  app.innerHTML = view === 'comparador' ? telaComparador() : view === 'lancar' ? telaLancar() : view === 'pesquisar' ? telaPesquisar() : view === 'painel' ? telaPainel() : view === 'grupos' ? telaGrupos() : view === 'historico' && hist ? telaHistorico() : view === 'senha' ? telaSenha() : view === 'importar' ? telaImportar() : telaCadastros();
  ligar();
  if (view === 'painel' && painelHist === null && !painelCarregando) carregarPainel();
}

let toastT;
function avisar(msg, erro) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (erro ? ' erro' : ''); t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, erro ? 6000 : 3500);
}
async function acao(fn, okMsg) {
  try { await fn(); if (okMsg) avisar(okMsg); }
  catch (e) { if (e.auth) { render(); } avisar(e.message, true); return false; }
  return true;
}

function ligar() {
  const el = s => document.querySelector(s);
  const lf = el('#form-login');
  if (lf) lf.addEventListener('submit', async ev => {
    ev.preventDefault();
    const b = el('#lbtn'), er = el('#lerro'); b.disabled = true; b.textContent = 'Entrando…'; er.hidden = true;
    try { await entrar(el('#lemail').value.trim(), el('#lsenha').value); await carregar(); }
    catch (e) { er.textContent = e.message; er.hidden = false; b.disabled = false; b.textContent = 'Entrar'; }
  });
  const sr = el('#sair'); if (sr) sr.onclick = sair;
  const cs = el('#colsel'); if (cs) cs.onchange = e => trocarColecao(e.target.value);
  const rd = el('#reiniciar'); if (rd) rd.onclick = () => location.reload();
  const ts = el('#trocasenha'); if (ts) ts.onclick = () => { view = 'senha'; render(); };
  const es = el('#esqueci'); if (es) es.onclick = () => { modoLogin = 'recuperar'; msgLogin = ''; render(); };
  const rv = el('#rvoltar'); if (rv) rv.onclick = () => { modoLogin = 'entrar'; render(); };
  const fr = el('#form-recuperar');
  if (fr) fr.addEventListener('submit', async ev => {
    ev.preventDefault();
    const b = el('#rbtn'), er = el('#rerro'); b.disabled = true; er.hidden = true;
    try { await pedirRecuperacao(el('#remail').value.trim()); er.textContent = 'Pedido enviado. Se o e-mail estiver cadastrado, o link chega em alguns minutos (olhe também o spam).'; er.hidden = false; }
    catch (e) { er.textContent = e.message; er.hidden = false; }
    b.disabled = false;
  });
  const fs = el('#form-senha');
  if (fs) fs.addEventListener('submit', async ev => {
    ev.preventDefault();
    const er = el('#serro'), n = el('#snova').value, c = el('#sconf').value; er.hidden = true;
    if (n.length < 8) { er.textContent = 'A senha precisa ter pelo menos 8 caracteres.'; er.hidden = false; return; }
    if (n !== c) { er.textContent = 'As duas senhas não são iguais.'; er.hidden = false; return; }
    const b = el('#sbtn'); b.disabled = true; b.textContent = 'Salvando…';
    try {
      await trocarSenha(n);
      const veioDoEmail = recuperando; recuperando = false; view = 'comparador';
      avisar('Senha alterada.'); if (veioDoEmail || !papel) await carregar(); else render();
    } catch (e) { er.textContent = e.message; er.hidden = false; b.disabled = false; b.textContent = 'Salvar senha'; }
  });
  const sc = el('#scancel'); if (sc) sc.onclick = () => { view = 'comparador'; render(); };
  const hv = el('#hvoltar'); if (hv) hv.onclick = () => { hist = null; view = 'comparador'; render(); };
  document.querySelectorAll('[data-hist]').forEach(b => b.onclick = ev => { ev.preventDefault(); ev.stopPropagation(); abrirHistorico(b.dataset.hist); });
  const dica = el('#dica');
  document.querySelectorAll('.ponto').forEach(g => {
    const mostrar = () => {
      const c = g.querySelector('circle:last-child').getBoundingClientRect(), box = g.closest('.grafico').getBoundingClientRect();
      dica.textContent = g.dataset.tip; dica.hidden = false;
      const lx = Math.min(Math.max(c.left - box.left + c.width / 2, 110), box.width - 110);
      dica.style.left = lx + 'px'; dica.style.top = (c.top - box.top - 8) + 'px';
    };
    g.addEventListener('mouseenter', mostrar); g.addEventListener('focus', mostrar); g.addEventListener('click', mostrar);
    g.addEventListener('mouseleave', () => { dica.hidden = true; }); g.addEventListener('blur', () => { dica.hidden = true; });
  });
  const tn = el('#tentar'); if (tn) tn.onclick = carregar;

  const bq = el('#busca');
  if (bq) bq.addEventListener('input', e => {
    busca = e.target.value; const pos = e.target.selectionStart; render();
    const n = el('#busca'); n.focus(); n.setSelectionRange(pos, pos);
  });
  document.querySelectorAll('details.card').forEach(d => d.addEventListener('toggle', () => { d.open ? abertos.add(d.dataset.id) : abertos.delete(d.dataset.id); }));

  const bkc = el('#bkcsv'); if (bkc) bkc.onclick = () => baixarBackup('csv');
  const bkj = el('#bkjson'); if (bkj) bkj.onclick = () => baixarBackup('json');

  const pn = el('#pnsel'); if (pn) pn.onchange = e => { painelSel = e.target.value; render(); };

  /* pesquisar */
  const rerender = () => { const y = window.scrollY; render(); window.scrollTo(0, y); };
  document.querySelectorAll('.pck').forEach(c => c.addEventListener('change', e => {
    e.target.checked ? pesqSel.add(e.target.dataset.id) : pesqSel.delete(e.target.dataset.id); pedidoTxt = ''; pedidoMsg = ''; salvarPesq(); rerender();
  }));
  const pb = el('#pbusca');
  if (pb) pb.addEventListener('input', e => {
    pesqBusca = e.target.value; const pos = e.target.selectionStart; render();
    const n = el('#pbusca'); n.focus(); n.setSelectionRange(pos, pos);
  });
  const pl = el('#plimpar'); if (pl) pl.onclick = () => { pesqSel.clear(); pedidoTxt = ''; pedidoMsg = ''; salvarPesq(); rerender(); };
  const pex = el('#pextra'); if (pex) pex.addEventListener('input', e => { pesqExtra = e.target.value; salvarPesq(); });
  const pcp = el('#pcep'); if (pcp) pcp.addEventListener('input', e => { pesqCep = e.target.value; salvarPesq(); });
  const pvc = el('#pvenc'); if (pvc) pvc.onclick = () => {
    pesqSel = new Set(comparaveis().filter(c => { const a = idadeComp(c); return a.maior === null || a.sem || a.maior > DIAS_PEDIDO; }).map(c => c.id));
    pedidoTxt = ''; pedidoMsg = ''; salvarPesq(); rerender();
  };
  const pcc = el('#pcopiar'); if (pcc) pcc.onclick = async () => {
    if (!pesqSel.size && !pesqExtra.trim()) { pedidoMsg = 'Marque algum item ou digite um produto novo.'; pedidoTxt = ''; rerender(); return; }
    pedidoTxt = textoPedido();
    let ok = false;
    try { await navigator.clipboard.writeText(pedidoTxt); ok = true; } catch (e) { /* cai para a caixa de texto */ }
    pedidoMsg = ok ? 'Pedido copiado. Cole na conversa com o Claude.' : 'Selecione o texto abaixo e copie.';
    rerender();
    const t = el('#ptexto'); if (t && !ok) { t.focus(); t.select(); }
  };
  const pv = el('#pvis'); if (pv) pv.onclick = () => {
    const q = norm(pesqBusca);
    comparaveis().filter(c => !q || norm(c.nome + ' ' + c.itens.map(i => i.nome).join(' ')).includes(q)).forEach(c => pesqSel.add(c.id));
    salvarPesq(); rerender();
  };
  const pa = el('#pantigos'); if (pa) pa.onclick = () => {
    const ord = comparaveis().map(c => { const a = idadeComp(c); return { c, k: (a.sem ? 100000 : 0) + (a.maior === null ? 0 : a.maior) }; }).sort((x, y) => y.k - x.k).slice(0, 5);
    pesqSel = new Set(ord.map(o => o.c.id)); pedidoTxt = ''; pedidoMsg = ''; salvarPesq(); rerender();
  };
  document.querySelectorAll('[data-plancar]').forEach(b => b.onclick = () => { lancLoja = b.dataset.plancar; view = 'lancar'; window.scrollTo(0, 0); render(); });

  /* lançar */
  const ll = el('#lancloja'); if (ll) ll.onchange = e => { lancLoja = e.target.value; render(); };
  document.querySelectorAll('.lanc').forEach(row => {
    const marca = () => row.classList.toggle('mudou', !!row.querySelector('input[type=text]').value.trim() || row.querySelector('input[type=checkbox]').checked);
    row.querySelectorAll('input').forEach(i => i.addEventListener('input', marca));
    row.querySelector('input[type=checkbox]').addEventListener('change', e => { row.querySelector('input[type=text]').disabled = e.target.checked; marca(); });
  });
  const ls = el('#lancsalvar'); if (ls) ls.onclick = salvarLancamentos;

  /* importar */
  const it_ = el('#itxt'); if (it_) it_.addEventListener('input', e => { imp.texto = e.target.value; });
  const if_ = el('#ifonte'); if (if_) if_.addEventListener('change', e => { imp.fonte = e.target.value; });
  const il = el('#iler'); if (il) il.onclick = () => { imp.linhas = imp.texto.trim() ? interpretarImportacao(imp.texto) : null; if (!imp.linhas) avisar('Cole a lista de preços primeiro.', true); render(); };
  const ii = el('#iimportar'); if (ii) ii.onclick = salvarImportacao;
  const cu = el('#capusar'); if (cu) cu.onclick = () => { usarCapturas(); render(); };
  const cl = el('#caplimpar'); if (cl) cl.onclick = () => { limparCapturas(); render(); };
  const co = el('#coletar'); if (co) co.onclick = coletarLojas;
  const fn = el('#favnovo'); if (fn) fn.onclick = async () => { if (!confirm('Gerar um novo código? O favorito atual deixa de funcionar e você precisará instalar o novo.')) return; await carregarToken(true); avisar(tokenCap ? 'Novo código gerado. Instale o favorito de novo.' : 'Não foi possível gerar o código.', !tokenCap); };
  const fl = el('#favlink'); if (fl) fl.addEventListener('click', e => { e.preventDefault(); avisar('Arraste este botão para a barra de favoritos, não clique nele aqui.', true); });

  /* grupos */
  const novo = el('#gnovo'); if (novo) novo.onclick = () => { edicao = { id: null, nome: '', keys: new Set() }; render(); };
  document.querySelectorAll('[data-ed]').forEach(b => b.onclick = () => {
    const g = dados.grupos.find(x => x.id === b.dataset.ed);
    edicao = { id: g.id, nome: g.nome, keys: new Set(dados.itens.filter(i => i.grupoId === g.id).map(chaveProduto)) }; render();
  });
  document.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => {
    const g = dados.grupos.find(x => x.id === b.dataset.rm);
    if (!confirm(`Excluir o grupo "${g.nome}"? Os itens voltam a ser comparados separadamente.`)) return;
    if (await acao(() => rest('DELETE', 'grupos', { query: `?id=eq.${encodeURIComponent(g.id)}` }), 'Grupo excluído.')) await carregar();
  });
  const gn = el('#gnome'); if (gn) gn.addEventListener('input', e => { edicao.nome = e.target.value; });
  document.querySelectorAll('.lista input[type=checkbox]').forEach(cb => cb.onchange = () => { cb.checked ? edicao.keys.add(cb.dataset.k) : edicao.keys.delete(cb.dataset.k); render(); });
  const can = el('#gcancelar'); if (can) can.onclick = () => { edicao = null; render(); };
  const sv = el('#gsalvar'); if (sv) sv.onclick = salvarGrupo;

  /* cadastros */
  const al = el('#addloja'); if (al) al.onclick = async () => {
    const nome = el('#nloja').value.trim(); if (!nome) return avisar('Digite o nome da loja.', true);
    if (await acao(() => rest('POST', 'lojas', { corpo: { nome, colecao_id: colId } }), 'Loja adicionada.')) await carregar();
  };
  document.querySelectorAll('[data-rmloja]').forEach(b => b.onclick = async () => {
    const l = lojaPorId(b.dataset.rmloja);
    if (!confirm(`Excluir a loja "${l.nome}" e TODOS os preços lançados nela? Não dá para desfazer.`)) return;
    if (await acao(() => rest('DELETE', 'lojas', { query: `?id=eq.${encodeURIComponent(l.id)}` }), 'Loja excluída.')) await carregar();
  });
  const ai = el('#additem'); if (ai) ai.onclick = async () => {
    const pf = P(), v = pf.variante;
    const nome = el('#inome').value.trim(), dosagem = el('#idose') ? el('#idose').value.trim() : '', qtd = lerQtd(el('#iqtd').value);
    const unidade = el('#iuni') ? el('#iuni').value : pf.unidades[0], gen = !!(el('#igen') && el('#igen').checked);
    if (!nome || (v && v.obrig && !dosagem) || !(qtd > 0)) return avisar(`Preencha nome, ${v && v.obrig ? v.rotulo.toLowerCase() + ' e ' : ''}quantidade.`, true);
    if (qtd > 100000) return avisar('Quantidade muito grande. Confira o valor e a unidade.', true);
    if (await acao(() => rest('POST', 'itens', { corpo: { nome, dosagem, qtd, unidade, colecao_id: colId, generico: gen, nome_original: gen ? (el('#iorig').value.trim() || null) : null } }), 'Item adicionado.')) await carregar();
  };
  document.querySelectorAll('[data-gen]').forEach(b => b.onclick = async () => {
    const i = dados.itens.find(x => x.id === b.dataset.gen);
    let corpo = { generico: false, nome_original: null };
    if (!i.generico) {
      const o = prompt('Qual é o nome original (marca) deste genérico? Deixe em branco se não quiser informar.', '');
      if (o === null) return;
      corpo = { generico: true, nome_original: o.trim() || null };
    }
    if (await acao(() => rest('PATCH', 'itens', { query: `?id=eq.${encodeURIComponent(i.id)}`, corpo }), i.generico ? 'Selo removido.' : 'Marcado como genérico.')) await carregar();
  });
  document.querySelectorAll('[data-orig]').forEach(b => b.onclick = async () => {
    const i = dados.itens.find(x => x.id === b.dataset.orig);
    const o = prompt(`Nome original (marca) de "${i.nome}":`, i.nomeOriginal || '');
    if (o === null) return;
    if (await acao(() => rest('PATCH', 'itens', { query: `?id=eq.${encodeURIComponent(i.id)}`, corpo: { nome_original: o.trim() || null } }), 'Nome original salvo.')) await carregar();
  });
  /* coleções */
  const nt = el('#nctipo');
  if (nt) nt.onchange = () => { el('#ncdesc').textContent = PERFIS[nt.value].desc; el('#ncpers').hidden = nt.value !== 'personalizado'; };
  const nca = el('#ncadd'); if (nca) nca.onclick = async () => {
    const nome = el('#ncnome').value.trim(), perfil = el('#nctipo').value;
    if (!nome) return avisar('Dê um nome à coleção.', true);
    if (colecoes.some(c => norm(c.nome) === norm(nome))) return avisar('Já existe uma coleção com esse nome.', true);
    let rotulos = {};
    if (perfil === 'personalizado') {
      const produto = el('#ncprod').value.trim(), produtos = el('#ncprods').value.trim(), variante = el('#ncvar').value.trim();
      const unidades = [...document.querySelectorAll('.ncuni:checked')].map(c => c.value);
      if (!produto || !produtos) return avisar('Informe o nome do produto no singular e no plural.', true);
      if (!unidades.length) return avisar('Marque pelo menos uma unidade de medida.', true);
      rotulos = { produto, produtos, variante: variante || null, unidades };
    }
    let novo = null;
    if (await acao(async () => { const r = await rest('POST', 'colecoes', { corpo: { nome, perfil, rotulos }, retornar: true }); novo = r && r[0]; }, 'Coleção criada.')) {
      if (novo) { colId = novo.id; gravarJSON(CLKEY, colId); view = 'cadastros'; }
      await carregar();
    }
  };
  document.querySelectorAll('[data-rncol]').forEach(b => b.onclick = async () => {
    const c = colecoes.find(x => x.id === b.dataset.rncol);
    const n = prompt('Novo nome da coleção:', c.nome); if (n === null) return;
    const nome = n.trim(); if (!nome || nome === c.nome) return;
    if (colecoes.some(x => x.id !== c.id && norm(x.nome) === norm(nome))) return avisar('Já existe uma coleção com esse nome.', true);
    if (await acao(() => rest('PATCH', 'colecoes', { query: `?id=eq.${encodeURIComponent(c.id)}`, corpo: { nome } }), 'Coleção renomeada.')) await carregar();
  });
  document.querySelectorAll('[data-rmcol]').forEach(b => b.onclick = async () => {
    const c = colecoes.find(x => x.id === b.dataset.rmcol);
    if (colecoes.length < 2) return avisar('O app precisa de pelo menos uma coleção.', true);
    const ni = tudo.itens.filter(i => (i.colecaoId || COL_PADRAO.id) === c.id), nl = tudo.lojas.filter(l => (l.colecaoId || COL_PADRAO.id) === c.id).length;
    const ids = new Set(ni.map(i => i.id)), np = tudo.precos.filter(p => ids.has(p.itemId)).length;
    if (!confirm(`Excluir a coleção "${c.nome}" com ${nl} loja${nl === 1 ? '' : 's'}, ${ni.length} ite${ni.length === 1 ? 'm' : 'ns'} e ${np} preço${np === 1 ? '' : 's'} atuais, mais todo o histórico? Não dá para desfazer.\n\nDica: baixe uma cópia completa (JSON) antes.`)) return;
    if (await acao(() => rest('DELETE', 'colecoes', { query: `?id=eq.${encodeURIComponent(c.id)}` }), 'Coleção excluída.')) { if (colId === c.id) { colId = ''; } await carregar(); }
  });
  document.querySelectorAll('[data-rmitem]').forEach(b => b.onclick = async () => {
    const i = dados.itens.find(x => x.id === b.dataset.rmitem);
    if (!confirm(`Excluir "${rotuloItem(i)}" e TODOS os preços dele? Não dá para desfazer.`)) return;
    if (await acao(() => rest('DELETE', 'itens', { query: `?id=eq.${encodeURIComponent(i.id)}` }), 'Item excluído.')) await carregar();
  });
}

function lerValor(txt) {
  let s = txt.trim().replace(/^R\$\s*/i, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

async function salvarLancamentos() {
  const linhas = [];
  for (const row of document.querySelectorAll('.lanc')) {
    const id = row.dataset.item, txt = row.querySelector('input.vp').value, se = row.querySelector('input[type=checkbox]').checked;
    const pq = row.querySelector('.pq').value.trim(), pv = row.querySelector('.pv').value.trim();
    const base = { item_id: id, loja_id: lancLoja, lancado_por: sessao.user.id, fonte: 'manual', qtd_promo: null, valor_promo: null };
    if (se) linhas.push({ ...base, valor: null, status: 'sem_estoque' });
    else if (txt.trim()) {
      const v = lerValor(txt);
      if (!(v > 0)) return avisar(`Preço inválido: "${txt}". Use números, como 101,99.`, true);
      let qp = null, vp = null;
      if (pq || pv) {
        qp = parseInt(pq, 10); vp = lerValor(pv || '');
        if (!(qp >= 2) || !(vp > 0) || vp >= v) return avisar(`Promoção inválida em "${rotuloItem(dados.itens.find(i => i.id === id))}": informe a quantidade (2 ou mais) e o preço de cada ${P().emb}, menor que o preço normal.`, true);
      }
      linhas.push({ ...base, valor: v, status: 'ok', qtd_promo: qp, valor_promo: vp });
    } else if (pq || pv) return avisar(`Há promoção preenchida sem o preço normal. Preencha também o preço da ${P().emb}.`, true);
  }
  if (!linhas.length) return avisar('Nenhum preço preenchido.', true);
  const btn = $('#lancsalvar'); btn.disabled = true; btn.textContent = 'Salvando…';
  const ok = await acao(() => rest('POST', 'precos', { corpo: linhas }), `${linhas.length} ${linhas.length > 1 ? 'preços lançados' : 'preço lançado'}.`);
  if (ok) await carregar(); else { btn.disabled = false; btn.textContent = 'Salvar preços'; }
}

async function salvarGrupo() {
  const erro = m => { const e = $('#gerro'); e.textContent = m; e.hidden = false; };
  const nome = edicao.nome.trim();
  if (!nome) return erro('Dê um nome ao grupo.');
  if (dados.grupos.some(g => g.id !== edicao.id && g.nome.toLowerCase() === nome.toLowerCase())) return erro('Já existe um grupo com esse nome.');
  if (edicao.keys.size < 2) return erro('Marque pelo menos dois itens equivalentes.');
  const sv = $('#gsalvar'); sv.disabled = true;
  const ok = await acao(async () => {
    let id = edicao.id;
    if (id) await rest('PATCH', 'grupos', { query: `?id=eq.${encodeURIComponent(id)}`, corpo: { nome } });
    else { const r = await rest('POST', 'grupos', { corpo: { nome, colecao_id: colId }, retornar: true }); id = r[0].id; }
    const selecionados = dados.itens.filter(i => edicao.keys.has(chaveProduto(i))).map(i => i.id);
    const remover = dados.itens.filter(i => i.grupoId === id && !edicao.keys.has(chaveProduto(i))).map(i => i.id);
    if (remover.length) await rest('PATCH', 'itens', { query: `?id=in.${lista(remover)}`, corpo: { grupo_id: null } });
    await rest('PATCH', 'itens', { query: `?id=in.${lista(selecionados)}`, corpo: { grupo_id: id } });
  }, 'Grupo salvo.');
  if (ok) { edicao = null; await carregar(); } else sv.disabled = false;
}

$('#abas').addEventListener('click', e => {
  const b = e.target.closest('button[data-view]'); if (!b) return;
  view = b.dataset.view; edicao = null; render();
});

if (!DEMO && 'serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});

window.addEventListener('online', () => { if (sessao && offline) carregar(); });
window.addEventListener('hashchange', () => { if (receberCaptura() && sessao) render(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') buscarFila(); });
window.addEventListener('focus', () => buscarFila());
setInterval(() => { if (document.visibilityState === 'visible') buscarFila(); }, 20000);
receberCaptura();
(async () => {
  try { if (await tratarRetornoRecuperacao()) { render(); carregar(); return; } } catch (e) { gravarSessao(null); msgLogin = e.message; }
  if (sessao) { const c = lerJSON(CKEY); if (c && c.uid === sessao.user.id) { aplicar(c); } carregar(); } else render();
})();
})();
