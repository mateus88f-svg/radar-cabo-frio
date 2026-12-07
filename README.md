# Radar Cabo Frio ✈ (página web)

Página que busca e **monitora** voos saindo de **Cabo Frio (CFB)** para o mundo, com conexão em
**São Paulo** (GRU, CGH ou VCP), **misturando companhias**, mostrando tudo **em pontos** (LATAM Pass, Smiles, Azul)
e avisando quando aparece preço **abaixo do normal**.

Não precisa instalar nada no seu computador. São três peças, todas grátis no GitHub:

| Peça | Onde roda | O que faz |
|---|---|---|
| **A página** (`index.html`, `app.js`, `lib/`) | GitHub Pages, abre no PC e no celular | Oportunidades, busca, resgates, monitor e ajustes |
| **O robô** (`robo/`, `.github/workflows/`) | GitHub Actions | A cada 6h busca os preços (SerpApi), grava o histórico em `data/` e manda alertas no Telegram. Também faz as buscas pedidas pela página |
| **O botão nos favoritos** (`captura.js`) | No seu navegador, no site do programa | Lê os resgates em pontos que a LATAM, a Smiles ou a Azul mostram para você e manda para o Radar |

Sem chave da SerpApi, tudo funciona em **modo demonstração** (preços simulados, com aviso amarelo em todas as telas).

## Publicar (uma vez, ~15 min)

1. **Crie o repositório**: em https://github.com/new, nome `radar-cabo-frio`, **Public** (o GitHub Pages grátis exige
   repositório público; nele ficam só preços e a sua lista de destinos, nada pessoal). Não marque README nem .gitignore.
2. **Envie os arquivos** desta pasta para o repositório (`git push`).
3. **Ligue o site**: Settings → Pages → *Deploy from a branch* → `main` / `/ (root)` → Save.
   Em 1 a 2 minutos o site fica em `https://SEU-USUARIO.github.io/radar-cabo-frio/`.
4. **Ligue o robô**: aba Actions → habilite os workflows → `monitor` → *Run workflow*. Ele grava os primeiros dados.
5. **Segredos** (Settings → Secrets and variables → Actions → *New repository secret*):

   | Segredo | Para quê |
   |---|---|
   | `SERPAPI_KEY` | Preços reais do Google Flights via [SerpApi](https://serpapi.com/google-flights-api). Sem ela: modo demonstração |
   | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Alertas no Telegram (crie um bot com o @BotFather) |
   | `WEBHOOK_URL` | Opcional: POST JSON a cada oportunidade (Zapier, Make, n8n…) |

6. **Token para a página gravar** (opcional, mas libera tudo): https://github.com/settings/personal-access-tokens/new →
   *Fine-grained*, acesso **só ao repositório radar-cabo-frio**, permissões **Contents: Read and write** e
   **Actions: Read and write**. Cole o token na página, em **Ajustes → Conexão com o GitHub**. Ele fica só naquele navegador.

Com o token, a página: vigia/remove destinos, salva ajustes, faz **busca na hora** (o robô responde em ~1 min),
aciona o robô (**Varrer agora**) e salva as capturas de resgates no repositório. Sem o token, a página só mostra os dados.

## Como funciona

### Montagem das viagens
O trecho Cabo Frio ⇄ Guarulhos é da LATAM (E195-E2), **seg, qui, sex e dom**: CFB 19:40 → GRU 21:00 e GRU 17:50 → CFB 19:00
(dez/2026). Para cada data entram dois tipos de viagem:

| Tipo | O que é | Risco |
|---|---|---|
| **Bilhete único** | ex.: LATAM CFB–GRU–LIS num bilhete só | a companhia garante a conexão |
| **Autoconexão** | 2 bilhetes: CFB→GRU (LATAM) + {GRU, CGH ou VCP}→destino em **qualquer companhia** | você retira a bagagem e faz check-in de novo |

Na autoconexão só entram combinações com tempo realista: desembarque + bagagem (30 min) + deslocamento entre aeroportos
(GRU↔CGH 1h30, GRU↔VCP 1h50, CGH↔VCP 2h) + antecedência (nacional 1h30, internacional 2h30). Conexões de até 28h
(pernoite em SP). Tudo ajustável em **Ajustes**.

### Tudo em pontos
Cada trecho pode ser pago em dinheiro ou em pontos. Com o **valor do milheiro** de cada programa, a página escolhe trecho a
trecho a forma mais barata, mostra quanto cada resgate rende por milheiro e, sem resgate, a equivalência em pontos.

### Oportunidade
Preço da viagem inteira bem abaixo da **referência da rota** (histórico do robô + faixa típica do Google + referência inicial):
bom ≥ 12%, ótimo ≥ 22%, imperdível ≥ 35%, e "menor preço já visto". Alerta quando passa do seu limite (padrão 20%),
quando fica abaixo do **teto** do destino, ou quando surge um resgate excelente.

### Resgates: o método da Seats.aero, alimentado por você
`data/premios.json` guarda a disponibilidade por **programa + rota + data**, com resumo por cabine (menor preço "saver",
maior "raw", taxas, assentos) e as viagens voo a voo. Um item vale 3h. Os pontos entram no voo certo da busca pelo número do voo.

Quem alimenta o cache é o **botão nos favoritos** (aba Resgates):
1. arraste **✈ Radar: capturar** para a barra de favoritos;
2. na tabela da aba Resgates, clique em **consultar ↗** numa data: abre a busca em pontos no site do programa;
3. clique no favorito, refaça a busca se preciso, e depois em **Enviar ao Radar** → **Salvar no Radar**.

O favorito só **observa** as respostas que o site já entregou para a sua página. Ele não faz requisições, não lê cookies
nem dados de login, e não envia nada a ninguém além da página do Radar.

> Os termos de uso da LATAM, Smiles e Azul costumam proibir automação. O favorito não automatiza nada (você faz a busca),
> mas o coletor automático (próxima etapa) sim. Para uso pessoal o risco é menor; para produto comercial, consulte um advogado.

## Custos de API
Uma busca de ida para uma data usa até 8 consultas à SerpApi (o trecho CFB→GRU é compartilhado e fica 3h em cache).
O robô padrão (12 destinos, 1 data por destino a cada 6h) usa ~340 consultas por dia. Ajuste em `config.json`:
`monitorDatesPerTick`, `maxApiCallsPerDay` (o monitor para em 80% e deixa o resto para as suas buscas). A frequência
fica no `cron` de `.github/workflows/monitor.yml`.

## Arquivos
```
index.html, app.js, style.css  a página
gh.js                          leitura/gravação no repositório pela API do GitHub
captura.js                     código do botão nos favoritos
config.json                    destinos vigiados, ajustes e parâmetros do robô
lib/                           motor (roda na página e no robô): itinerary, points, deals, search, monitor, awards, sites
robo/                          monitor.mjs, buscar.mjs, notify.mjs, commit.sh
data/                          painel, histórico, alertas, resgates, buscas (gravados pelo robô e pela página)
test/                          testes do motor: npm test (Node) ou abra test/index.html
```

## Limitações
- **Autoconexão não é protegida**: se o 1º voo atrasar, a companhia do 2º trecho não tem obrigação de remarcar.
- O GitHub Actions pode atrasar o agendamento em alguns minutos (às vezes mais em horários de pico).
- O GitHub Pages leva ~1 min para publicar dados novos; com o token a página lê direto do repositório.
- **Ida e volta** são buscadas separadamente.
