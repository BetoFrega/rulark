# 02: O Claude cria e lê uma Rule via MCP

## Ação e escopo
Servidor local com PostgreSQL e servidor MCP com as ferramentas: criar Rule (Area, frase, exemplos e motivo opcionais), listar Areas, listar Rules, ler Rule. Rule ganha RULE-ID sequencial que nunca se reutiliza. Toda Rule nova nasce como versão pendente. Sem web e sem aprovação neste ticket.

## Saída e critério de pronto
- [ ] Claude Code, configurado com o MCP local, cria uma Rule e recebe o RULE-ID.
- [ ] Ler a Rule devolve o texto e o status Pendente.
- [ ] Texto vazio, Area vazia e RULE-ID inexistente retornam erro claro.
- [ ] Reiniciar o servidor não perde dados.
- [ ] Servidor escuta só em localhost.
- [ ] Núcleo de domínio separado dos adaptadores (ADR 0002).
- [ ] Fitness functions no CI: versão aprovada imutável no banco, núcleo não importa adaptadores, servidor só em localhost, portabilidade conforme ADR 0002 seção 6 (suíte no Node e no runtime do Workers, `wrangler deploy --dry-run`, `docker build`, lint de `node:*`/`fs`/`process.env` fora das entradas, teste de instância nova por requisição).

## Validação
Testes no limite das ferramentas MCP (chamar a ferramenta, checar a resposta). Demo: no Claude Code, "crie a regra X na Area Y" e depois "leia RULE-001".

## Referências
Fatia 1 (docs/fatias/fatia-1.md), aceite 1 (parte MCP), 6 e 7. Plano seção 4 (Rule, Area) e seção 6. ADRs 0001 e 0002.

## Pré-requisitos
01 (stack decidida): satisfeito, ver docs/adr/0001-stack.md.

## Prontidão
Pronto.
