# ADR 0002: Arquitetura da fatia 1

Status: aceita · Data: 2026-12-09 · Decidida por: Beto Frega

## Contexto

A fatia 1 (docs/fatias/fatia-1.md) guarda as Rules do próprio Rulark, com escrita via MCP e aprovação na web. Diretriz do Beto: **arquitetura evolutiva**. Decidir só o que a fatia usa, deixar costuras onde a mudança já é previsível e proteger as características importantes com testes automáticos (fitness functions).

## Decisões

### 1. Armazenamento: estado com versões imutáveis
Uma tabela de Rules e uma tabela de versões. A versão aprovada nunca muda. A versão pendente é no máximo uma por Rule; alterar de novo substitui a pendente. O Delta é calculado comparando duas versões aprovadas.

Costura: os sinais externos (PR, deploy, teste) da fatia 3 entram numa tabela própria, só de acréscimo. Se a auditoria do Enterprise pedir log de eventos, ele nasce ali, sem reescrever as versões.

Alternativa descartada: log de eventos com projeções. Ele dá auditoria completa, mas exige projeções e versionamento de eventos antes do primeiro uso.

### 2. Forma da Rule: frase, exemplos e motivo
- **Frase** (obrigatória): o comportamento, checável como "o produto faz isso ou não faz".
- **Exemplos** (opcionais): lista ordenada em texto livre, na convenção Dado / Quando / Então. Não usa Gherkin estrito nem parser.
- **Motivo** (opcional): por que a regra existe, para que ninguém a "conserte".

Tudo faz parte da versão: mudar um exemplo ou o motivo gera uma versão nova.

Costura: os exemplos ganham ID próprio quando o degrau Tested passar a contar exemplos testados. O motivo de uma *mudança* pertence ao Delta (fatia 2), não à Rule.

Origem: exploração com as regras do próprio Rulark, em que só a frase deixou casos em aberto e a falta de motivo convidava a "consertos".

### 3. Workspace: fora por enquanto
Um único usuário local. Costura: todo acesso ao banco passa por um único módulo. Quando o Cloud chegar, a migração é "tudo vai para o workspace 1".

### 4. Módulos: um núcleo e adaptadores finos
O núcleo de domínio (Rule, versão, aprovar, Delta) não conhece HTTP nem MCP. O servidor MCP e a web são adaptadores finos que chamam o mesmo núcleo. Isso aplica o princípio "duas portas de escrita, mesmo peso" (Plano, seção 3) e é a costura para o editor web rico e para o CLI em Rust, via API.

### 5. Fitness functions (testes no CI desde o ticket 02)
(Mais uma, de portabilidade, na seção 6.)
- Uma versão aprovada não pode ser alterada, e o próprio banco garante isso, não só o código.
- Nenhuma ferramenta MCP aprova.
- O núcleo não importa nada dos adaptadores.
- O servidor só aceita conexões de localhost.

### 6. Portabilidade: roda local hoje, Workers ou Kubernetes depois
Na fatia 1, o ambiente é um processo Node local e o PostgreSQL via docker compose. O alvo do Cloud fica para quando o Cloud chegar. Para que trocar de alvo não exija reescrita:
- O app Hono usa só APIs web padrão (Request/Response). Cada alvo tem um ponto de entrada fino: hoje o de Node (escuta em localhost); depois o de Workers ou uma imagem para Kubernetes.
- O MCP usa o `WebStandardStreamableHTTPServerTransport` do SDK oficial, em modo sem sessão (stateless). Ele roda em Node, Workers, Deno e Bun (https://ts.sdk.modelcontextprotocol.io/v2/classes/_modelcontextprotocol_server.server_streamableHttp.WebStandardStreamableHTTPServerTransport.html).
- O banco é acessado pelo Drizzle com o driver `pg` (node-postgres), que é o caminho documentado para Workers via Hyperdrive com `nodejs_compat` (https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/drizzle-orm). Postgres.js fica de fora, porque não é suportado nessa combinação.
- Sem sistema de arquivos, sem estado em memória entre requisições, configuração injetada no app e migrações como comando separado.

Fitness functions de portabilidade (no CI desde o ticket 02):
- A suíte de testes roda duas vezes: no Node e dentro do runtime do Workers (`@cloudflare/vitest-pool-workers`), com o PostgreSQL local via Hyperdrive. Um arquivo de entrada único importa todos os testes, para pagar a preparação do runtime uma vez só.
- O CI gera o pacote para Workers (`wrangler deploy --dry-run`) e a imagem para Kubernetes (`docker build`).
- Uma regra de lint proíbe `node:*`, `fs` e `process.env` fora dos arquivos de entrada.
- Um teste faz cada requisição numa instância nova do app, o que pega estado em memória entre requisições.

## Consequências

- Quem aprovou e quando ficam em colunas explícitas da versão.
- Workspace e IDs por exemplo viram migrações futuras, cada uma num lugar só.
