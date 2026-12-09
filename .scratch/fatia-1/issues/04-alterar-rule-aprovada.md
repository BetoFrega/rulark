# 04: Alterar uma Rule aprovada sem perder a versão vigente

## Ação e escopo
Ferramenta MCP para alterar Rule. Em Rule aprovada, a alteração cria versão pendente e a aprovada continua valendo para quem lê. A web mostra o diff pendente × aprovada (frase, exemplos e motivo). Aprovar grava o Delta entre as duas versões aprovadas. A página da Rule mostra o histórico de versões aprovadas e os Deltas.

## Saída e critério de pronto
- [ ] Alterar RULE-001 aprovada via MCP: ler via MCP ainda devolve a aprovada, com aviso de que há versão pendente.
- [ ] A web mostra o diff e o status Pendente.
- [ ] Aprovar grava o Delta; o histórico lista as duas versões aprovadas.
- [ ] Alterar de novo uma Rule que já tem versão pendente substitui a pendente (não cria fila).

## Validação
Teste de ponta a ponta do ciclo criar → aprovar → alterar → aprovar. Demo: Beto pede ao Claude para mudar uma regra, vê o diff, aprova e abre o histórico.

## Referências
Fatia 1 (docs/fatias/fatia-1.md), aceite 3, 4 e 5. Plano seção 4 (Delta) e seção 6.

## Pré-requisitos
03.

## Prontidão
Bloqueado por 03.
