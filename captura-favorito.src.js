(function () {
  var APP = '__APP__', SB = '__SB__', KEY = '__KEY__', TOKEN = '__TOKEN__';
  function aviso(msg, ok) {
    try {
      var velho = document.getElementById('pesqprecos-aviso'); if (velho) velho.remove();
      var d = document.createElement('div'); d.id = 'pesqprecos-aviso'; d.setAttribute('role', 'status');
      d.style.cssText = 'position:fixed;top:16px;right:16px;max-width:360px;z-index:2147483647;padding:12px 16px;border-radius:8px;white-space:pre-line;font:14px/1.45 system-ui,Arial,sans-serif;color:#fff;box-shadow:0 4px 16px rgba(0,0,0,.35);background:' + (ok ? '#166534' : '#991b1b');
      d.textContent = msg; document.body.appendChild(d);
      setTimeout(function () { if (d.parentNode) d.remove(); }, ok ? 7000 : 10000);
    } catch (e) { alert(msg); }
  }
  try {
    var host = location.hostname;
    var loja = /(^|\.)drogasil\.com\.br$/.test(host) ? 'Drogasil' : /(^|\.)paguemenos\.com\.br$/.test(host) ? 'Pague Menos' : null;
    if (!loja) { aviso('Abra a página de um produto da Drogasil ou da Pague Menos e clique de novo.', false); return; }
    var h1 = document.querySelector('h1');
    var titulo = (h1 ? h1.innerText : document.title).replace(/\s+/g, ' ').trim();
    var dinheiro = function (s) {
      var m = String(s).replace(/\s+/g, ' ').match(/R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2})/);
      return m ? parseFloat(m[1].replace(/\./g, '').replace(',', '.')) : null;
    };
    var brl = function (n) { return 'R$ ' + Number(n).toFixed(2).replace('.', ','); };
    var preco = null;
    if (loja === 'Pague Menos') {
      var ld = document.querySelectorAll('script[type="application/ld+json"]');
      for (var i = 0; i < ld.length && preco == null; i++) {
        try {
          var j = JSON.parse(ld[i].textContent);
          var lista = Array.isArray(j) ? j : [j];
          for (var k = 0; k < lista.length; k++) {
            var x = lista[k];
            if (x && x['@type'] === 'Product' && x.offers) {
              var o = x.offers;
              var p = o.lowPrice || o.price || (o.offers && o.offers[0] && o.offers[0].price);
              if (p) { preco = parseFloat(p); break; }
            }
          }
        } catch (e) { /* tenta o próximo */ }
      }
    } else {
      var hs = document.querySelectorAll('h2');
      for (var n = 0; n < hs.length && preco == null; n++) {
        if (!hs[n].offsetParent || !/R\$\s*\d/.test(hs[n].textContent)) continue;
        var anc = hs[n].parentElement, ctx = '';
        for (var d = 0; d < 4 && anc; d++) { ctx = anc.innerText || ''; anc = anc.parentElement; }
        /* O preço atual é o primeiro h2 com R$ fora do bloco de promoção por quantidade
           ("Leve + Pague", "A partir de N unidades"). Algumas páginas trazem o rótulo
           "Oferta Drogasil" e outras não (só "R$ lista / 18% / R$ atual"). */
        if (!/Leve\s*\+\s*Pague|a partir de\s*\d+\s*unidades?|pague\s*R\$/i.test(ctx)) {
          var pv = dinheiro(hs[n].textContent);
          if (pv > 0) preco = pv;
        }
      }
    }
    if (!(preco > 0)) { aviso('Não encontrei o preço nesta página. Confira se é a página de um produto. Se ele estiver sem estoque, lance na tela Importar com "sem estoque".', false); return; }
    var corpo = document.body.innerText || '';
    var q = null, v = null, m;
    m = corpo.match(/leve\s*(\d+)\s*(?:e\s*)?pague\s*R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2})\s*cada/i);
    if (!m) m = corpo.match(/a partir de\s*(\d+)\s*unidades?,?\s*pague\s*R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2})\s*cada/i);
    if (m) { q = parseInt(m[1], 10); v = dinheiro('R$ ' + m[2]); }
    var cabeca = (document.body.innerText || '').slice(0, 4000);
    var cm = cabeca.match(/\b\d{5}-\d{3}\b/);
    var carga = { l: loja, t: titulo, p: preco, q: q, v: v, c: cm ? cm[0] : null, u: location.origin + location.pathname };
    var resumo = loja + ' · ' + brl(preco) + (q && v ? ' (leve ' + q + ' a ' + brl(v) + ' cada)' : '');
    var curto = titulo.length > 70 ? titulo.slice(0, 67) + '…' : titulo;
    /* Plano B: se o envio direto falhar (rede, bloqueio da página), abre o app com a captura. */
    var planoB = function () {
      aviso('Não consegui enviar direto. Abrindo o app com a captura…', false);
      var b64 = btoa(unescape(encodeURIComponent(JSON.stringify(carga))));
      window.open(APP + '#captura=' + encodeURIComponent(b64), 'pesqprecos');
    };
    fetch(SB + '/rest/v1/rpc/receber_captura', {
      method: 'POST',
      headers: { apikey: KEY, 'Content-Type': 'application/json', 'Content-Profile': 'precos' },
      body: JSON.stringify({ p_token: TOKEN, p: carga })
    }).then(function (r) {
      return r.json().then(function (j) { return j; }, function () { return {}; });
    }).then(function (j) {
      if (j && j.ok === true) aviso('✔ Capturado: ' + resumo + '\n' + curto + '\nNa fila do app: ' + j.fila + '. Abra o app (Importar) para conferir.', true);
      else if (j && j.erro === 'codigo') aviso('O código deste favorito não vale mais. Apague o favorito e instale de novo pela tela Importar do app.', false);
      else if (j && j.erro === 'fila_cheia') aviso('A fila do app está cheia (300). Abra o app, confira e descarte as capturas.', false);
      else if (j && j.erro === 'dados') aviso('O app recusou esta captura (dados inválidos): ' + resumo, false);
      else planoB();
    }).catch(planoB);
  } catch (e) { aviso('Não foi possível capturar: ' + e.message, false); }
})();
