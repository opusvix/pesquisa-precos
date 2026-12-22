# Pesquisa de Preços

App web (PWA) que mostra **qual loja está com o menor preço** de cada produto, comparando sempre o **preço por unidade** (por comprimido, quilo, litro, metro ou peça). Criado pela [ESG Serviços Técnicos](https://opusvix.github.io/esg/) para uso familiar, e **formatado do seu jeito**: cada *coleção* escolhe o tipo de produto (remédios, material de construção, pet, casa e limpeza ou um tipo personalizado), e o app inteiro passa a falar a língua dele, com os nomes, os campos e as unidades certos.

| | |
|---|---|
| **Demonstração** (sem login, dados fictícios) | https://opusvix.github.io/pesquisa-precos/demo/ |
| **Manual de uso** (com imagens) | https://opusvix.github.io/pesquisa-precos/manual/ |
| **App oficial** (exige login) | https://opusvix.github.io/pesquisa-precos/ |

![Comparador do Pesquisa de Preços](manual/img/comparador.webp)

*A mesma ferramenta numa coleção de material de oficina (preço por m², kg, un e L):*

![Comparador na coleção Oficina de marcenaria](manual/img/oficina.webp)

## O que o app faz

- **Coleções:** listas separadas de lojas, produtos e preços, cada uma com seu tipo de produto. Cinco tipos prontos (remédios, construção e oficina, pet, casa e limpeza, personalizado) e unidades de medida por item (comprimido, kg, litro, metro, m², unidade), com quantidades fracionadas como 0,9 L.
- **Comparador:** melhor preço por unidade de cada produto ou grupo, com ranking por loja, promoções do tipo *leve mais, pague menos* e histórico de cada item.
- **Grupos de equivalência:** reúne marca e genérico (com selo *Genérico de…* e nome original) e compara o grupo inteiro.
- **Painel:** quem vence mais, quanto cada loja custa a mais, onde a escolha da loja mais compensa e a evolução dos preços no tempo.
- **Pesquisar:** mostra o que está desatualizado e ajuda a planejar a próxima pesquisa de preços. O **Pedido de pesquisa** monta, com um toque, o texto com os itens vencidos (mais de 30 dias) e os produtos novos, pronto para copiar.
- **Lançar e Importar:** registro manual por loja ou em lote (texto com colunas separadas por `;`), com conferência antes de gravar. Na tela Importar há também o favorito **Capturar preço** (Drogasil e Pague Menos): lê o preço e a promoção da página aberta no navegador e envia para uma fila no banco (sem abrir outra aba), que aparece na aba Importar para conferência. O favorito usa um código pessoal que só permite adicionar à fila (`supabase/05_capturas.sql`); se o envio falhar, abre o app com a captura. O código-fonte do favorito está em `captura-favorito.src.js`. O botão **Atualizar agora** chama a função de borda `coletar` (código em `automacao/coletar.ts`, regra da fila em `supabase/06_coleta_lojas.sql`), que lê Pacheco, Indiana e Santa Lúcia e coloca os preços na mesma fila de conferência.
- **Cópia de segurança:** histórico em planilha (CSV, com unidade e coleção) e cópia completa (JSON).
- **Sinais de qualidade:** preço mais de 30% fora da mediana (⚠), preço com mais de 90 dias (desatualizado) e *sem estoque*.
- Instalável no computador e no celular; mostra os últimos dados quando está sem internet.

Só o **preço de prateleira** é comparado (sem frete, cupom ou fidelidade). A equivalência entre marcas é critério do usuário: confirme qualquer troca de medicamento com médico ou farmacêutico.

## Perfis

| Perfil | Pode |
|---|---|
| **Chave** | Tudo: criar coleções, importar, criar grupos, cadastrar lojas e itens, baixar cópias de segurança. |
| **Membro** | Consultar (Comparador, Painel, Pesquisar) e lançar preços. |

Cada preço lançado guarda quem lançou e quando. O histórico nunca é sobrescrito: um novo preço entra como novo registro.

## Como é feito

- HTML, CSS e JavaScript puros, **sem etapa de build**. Arquivos estáticos publicados no GitHub Pages.
- Dados e login no [Supabase](https://supabase.com) (PostgreSQL com *Row Level Security*), chamado por `fetch` direto.
- PWA: `manifest.json` e *service worker* (rede primeiro, para as atualizações chegarem logo).
- Coleções: lojas, grupos e itens pertencem a uma coleção; o *perfil* da coleção (em `app.js`) define os textos e as unidades. Trocar de coleção só filtra os dados na tela.
- Métrica central: **valor da embalagem ÷ quantidade**. O vencedor é o menor preço por unidade do grupo ou do produto.

```
index.html, app.js, styles.css, sw.js, manifest.json   app oficial (PWA)
config.js                                              endereço do banco e chave pública
demo/                                                  demonstração: mesmo app.js, dados fictícios em memória
manual/                                                manual de uso (index.html + img/)
icons/                                                 ícones do app
```

### Demonstração

`demo/index.html` carrega o mesmo `app.js` do app oficial, mas troca a conexão com o banco por uma simulação em memória (`demo/demo.js`) com produtos e lojas inventados. Nada é enviado a servidor algum: ao recarregar a página, volta ao estado de exemplo. A demonstração usa um espaço de armazenamento próprio (`precosdemo`) e nunca toca na sessão do app oficial.

## Segurança

- A chave do `config.js` é a **chave pública (publishable)** do Supabase, feita para ficar no navegador. Quem protege os dados são o login e as regras de acesso por linha (RLS) do banco.
- Nenhuma chave secreta, senha ou e-mail de usuário está neste repositório.
- Só o perfil Chave altera cadastros; membros só inserem preços em seu próprio nome.

## Publicação

Qualquer commit na branch `main` é publicado em poucos minutos pelo GitHub Pages. A cada versão, o número do cache em `sw.js`, o `?v=` no `index.html` e a constante `VERSAO` em `app.js` sobem juntos; o número aparece no rodapé do app.

## Contato

Projeto da ESG Serviços Técnicos: esgprojetos26@gmail.com.
