# Fatia 1: as regras do Rulark moram no Rulark

Status: proposta (rascunho) · Decisões: tomadas com o Beto em 2026-12-09 (fatia = só o núcleo; aprovação só na web; tickets em Markdown neste repositório) · Plano: https://app.notion.com/p/43184301eab38049838fc241377f6a72 (seções 4, 6, 7)

## Resultado utilizável
Beto (PO) usa o Rulark local para guardar as regras do próprio Rulark. O Claude dele cria e altera Rules via MCP; Beto revê o diff e aprova na web; agentes de código leem a versão aprovada via MCP enquanto constroem as próximas fatias.

## Escopo
- Rule com ID estável (RULE-001…, nunca reutilizado), Area e histórico de versões. Cada versão tem frase (obrigatória), exemplos Dado/Quando/Então e motivo (opcionais); ver docs/adr/0002-arquitetura-fatia-1.md.
- Versão aprovada é imutável. Alterar uma Rule aprovada cria uma versão pendente.
- Aprovar uma versão grava o Delta em relação à aprovada anterior.
- MCP (leitura e escrita): criar Rule, alterar Rule, listar Areas e Rules, ler Rule (aprovada e pendente). Sem ferramenta de aprovação.
- Web: lista por Area com status (Pendente / Approved); página da Rule com diff pendente × aprovada, botão Aprovar e histórico de versões aprovadas.
- Local, um usuário, sem login, escutando só em localhost. Dados persistem entre reinícios (PostgreSQL, conforme seção 6 do plano).

## Fora desta fatia (adiado)
Delta para tracker e papel do ticket (fatia 2); GitHub/CI e Merged/Deployed/Tested (fatia 3); Outdated; criar/editar Rule pela web; importador Notion; login, Cloud, multi-workspace; arquivar Rule; empacotamento self-host público.

## Aceite
1. Via MCP, o Claude cria uma Rule numa Area e recebe o RULE-ID; a Rule aparece na web como Pendente.
2. Na web, Beto vê o texto pendente e clica Aprovar; a Rule passa a Approved.
3. Via MCP, o Claude altera a Rule aprovada; a versão aprovada continua igual para quem lê; a web mostra o diff e o status Pendente.
4. Beto aprova; o histórico mostra as duas versões aprovadas e o Delta entre elas.
5. Um agente lendo via MCP recebe a versão aprovada e é avisado de que existe versão pendente.
6. Nenhuma ferramenta MCP aprova; tentar alterar uma Rule inexistente ou gravar texto vazio retorna erro claro.
7. Reiniciar o servidor não perde Rules nem versões.
8. Fechamento: as Rules da fatia 2 foram escritas via MCP e aprovadas no próprio Rulark.

## Exposição
Sem flag: roda só na máquina do Beto, sem deploy. A primeira exposição a outra pessoa exige login e é decisão de fatia futura.

## Pré-requisitos
- Escolha da stack (linguagem, framework web, SDK MCP, forma de rodar o PostgreSQL): decisão do Beto via /recommend antes do ticket 1.
- Tickets: .scratch/fatia-1/issues/ (um arquivo por ticket, em ordem de dependência).
