// Pesquisa de Preços — função "coletar" (Supabase Edge Function)
// Lê o preço de prateleira de 1 caixa em Pacheco, Indiana e Santa Lúcia (sites VTEX) e coloca
// os resultados na FILA de capturas do usuário Chave. NADA é gravado em preços: o usuário confere
// na aba Importar antes de salvar. Só o usuário Chave consegue chamar (a função pede o código
// pessoal dele ao banco usando o login de quem chamou).

const SB = "https://qaxnujoiwrvevkvxguqr.supabase.co";
const KEY = "sb_publishable_CdelIJGqvKFfKDYUXY-SCw_Nsy-crLS";   // chave pública (publishable)

const LOJAS: Record<string, { nome: string; base: string }> = {
  pacheco: { nome: "Pacheco", base: "https://www.drogariaspacheco.com.br" },
  indiana: { nome: "Indiana", base: "https://www.farmaciaindiana.com.br" },
  santalucia: { nome: "Santa Lúcia", base: "https://www.santaluciadrogarias.com.br" },
};

// [produto, dosagem, quantidade, sku Pacheco, sku Indiana, sku Santa Lúcia]  (null = a loja não vende)
const MAPA: Array<[string, string, number, string | null, string | null, string | null]> = [
  ["Trezete", "20/10", 30, "702234", "134207", "1053538"],
  ["Trezete", "20/10", 60, "826456", "178349", "1072456"],
  ["Rosucor EZE", "20/10", 30, "865591", null, "1073324"],
  ["Zinpass EZE", "20/10", 30, "723258", "145853", "1056514"],
  ["Coledue R", "20/10", 30, "805475", "172448", "1068211"],
  ["Runner EZE", "20/10", 30, "848980", "179362", "1082028"],
  ["Runner EZE", "20/10", 60, "846660", "179363", "1082029"],
  ["Concor", "2,5", 30, "579483", "88754", "1025913"],
  ["Hemifumarato de Bisoprolol", "2,5", 30, "341045", "163816", "1016650"],
  ["Naprix", "5", 30, null, "13594", "1000684"],
  ["Naprix", "5", 90, "725293", "146605", "1057770"],
  ["Nesina MET", "12,5/850", 60, "575623", "86596", "1026904"],
  ["Inilok", "40", 30, "694827", "131579", "1049409"],
  ["Inilok", "40", 60, "694835", "131576", "1049358"],
  ["Inilok", "40", 90, "732834", "153813", "1061404"],
  ["Pamelor", "25", 30, "105759", "17152", "255071"],
  ["Pamelor", "25", 60, "759473", "160510", "1061629"],
  ["Cloridrato de Nortriptilina", "25", 30, "169951", "20598", "1066224"]
];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...CORS, "content-type": "application/json" } });

async function buscar(url: string, tentativas = 2): Promise<any> {
  let erro: unknown;
  for (let i = 0; i < tentativas; i++) {
    try {
      const r = await fetch(url, { headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (compatible; PesquisaPrecos/1.0)" }, signal: AbortSignal.timeout(15000) });
      if (!r.ok && r.status !== 206) throw new Error("HTTP " + r.status);
      return await r.json();
    } catch (e) { erro = e; }
  }
  throw erro;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return resp({ ok: false, erro: "metodo" }, 405);

  // 1) Quem chamou é o usuário Chave? (token_captura só responde ao Chave logado)
  const auth = req.headers.get("Authorization") || "";
  const rt = await fetch(`${SB}/rest/v1/rpc/token_captura`, {
    method: "POST",
    headers: { apikey: KEY, Authorization: auth, "Content-Type": "application/json", "Content-Profile": "precos" },
    body: JSON.stringify({ p_novo: false }),
  });
  if (!rt.ok) return resp({ ok: false, erro: "permissao" }, 403);
  const token = await rt.json();
  if (typeof token !== "string" || token.length !== 64) return resp({ ok: false, erro: "permissao" }, 403);

  // 2) Monta as tarefas (produto x loja)
  type Tarefa = { loja: string; produto: string; dosagem: string; qtd: number; sku: string };
  const tarefas: Tarefa[] = [];
  const chaves = Object.keys(LOJAS);
  for (const [produto, dosagem, qtd, ...skus] of MAPA) {
    skus.forEach((sku, i) => { if (sku) tarefas.push({ loja: chaves[i], produto, dosagem, qtd, sku }); });
  }

  const enviados: string[] = [], semEstoque: string[] = [], falhas: string[] = [];
  const rotulo = (t: Tarefa) => `${LOJAS[t.loja].nome}: ${t.produto} ${t.dosagem} x${t.qtd}`;

  async function processar(t: Tarefa) {
    try {
      const L = LOJAS[t.loja];
      const lista = await buscar(`${L.base}/api/catalog_system/pub/products/search?fq=skuId:${t.sku}`);
      const prod = Array.isArray(lista) ? lista[0] : null;
      const item = prod && prod.items.find((i: any) => String(i.itemId) === t.sku);
      const oferta = item && item.sellers && item.sellers[0] && item.sellers[0].commertialOffer;
      if (!oferta) { falhas.push(rotulo(t) + " (produto não encontrado)"); return; }
      if (!(oferta.AvailableQuantity > 0)) { semEstoque.push(rotulo(t)); return; }
      const preco = Number(oferta.Price);
      if (!(preco > 0 && preco < 100000)) { falhas.push(rotulo(t) + " (preço inválido)"); return; }
      const carga = {
        l: L.nome,
        t: `${t.produto} ${t.dosagem} mg ${t.qtd} comprimidos`,
        p: Math.round(preco * 100) / 100, q: null, v: null, c: null,
        u: `${L.base}/${prod.linkText}/p`,
      };
      const r = await fetch(`${SB}/rest/v1/rpc/receber_captura`, {
        method: "POST",
        headers: { apikey: KEY, "Content-Type": "application/json", "Content-Profile": "precos" },
        body: JSON.stringify({ p_token: token, p: carga }),
      });
      const j = await r.json().catch(() => ({}));
      if (j && j.ok === true) enviados.push(rotulo(t));
      else falhas.push(rotulo(t) + " (" + ((j && j.erro) || "erro ao enviar") + ")");
    } catch (e) {
      falhas.push(rotulo(t) + " (" + String(e instanceof Error ? e.message : e) + ")");
    }
  }

  // 3) Executa com até 5 consultas ao mesmo tempo
  let prox = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (prox < tarefas.length) await processar(tarefas[prox++]);
  }));

  return resp({ ok: true, consultados: tarefas.length, enviados: enviados.length, sem_estoque: semEstoque, falhas });
});
