# 03: Beto aprova uma Rule na web

## Ação e escopo
Web local: lista de Rules agrupada por Area com status (Pendente / Approved); página da Rule com frase, exemplos e motivo pendentes e o botão Aprovar. Aprovar torna a versão imutável. Nenhuma ferramenta MCP aprova.

## Saída e critério de pronto
- [ ] Rule criada via MCP aparece na lista como Pendente.
- [ ] Clicar Aprovar muda para Approved; ler via MCP devolve a versão aprovada.
- [ ] Aprovar uma Rule sem versão pendente não muda nada e avisa.
- [ ] Fitness function no CI: a lista de ferramentas MCP não tem nenhuma que aprove.

## Validação
Teste de ponta a ponta: criar via MCP, aprovar pela web, ler via MCP. Demo: Beto abre a lista, aprova RULE-001 e o Claude lê a versão aprovada.

## Referências
Fatia 1 (docs/fatias/fatia-1.md), aceite 1 e 2. decisão do Beto: aprovação só na web.

## Pré-requisitos
02.

## Prontidão
Bloqueado por 02.
