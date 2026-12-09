# ADR 0001: Stack do servidor e da web na fatia 1

Status: aceita · Data: 2026-12-09 · Decidida por: Beto Frega

## Contexto

A fatia 1 (docs/fatias/fatia-1.md) precisa, num processo local, de um servidor MCP de leitura e escrita, de uma web simples (lista de Rules, diff entre versões, botão Aprovar) e de PostgreSQL (Plano de Produto, seção 6). O objetivo é usar o Rulark para gerenciar o próprio Rulark o mais rápido possível.

Fatos considerados:
- Os SDKs oficiais do MCP em TypeScript, Python, Go, C#, Rust e Ruby estão no Tier 1 (https://modelcontextprotocol.io/docs/sdk.md). O SDK não decide a linguagem.
- Os outros projetos do Beto são em TypeScript.
- O editor web rico do MVP vai precisar de TypeScript no navegador.
- Binário único e partida instantânea pesam nas peças que rodam na máquina do dev e no CI do cliente: o CLI `rulark init` e a GitHub Action (seção 8 do plano), previstas para a fatia 3.

## Decisão

- Servidor e web em **TypeScript no Node**.
- **Hono** serve as páginas (JSX renderizado no servidor) e o endpoint MCP (Streamable HTTP) no mesmo processo, escutando só em localhost.
- **SDK oficial do MCP em TypeScript.**
- **PostgreSQL** via docker compose; **Drizzle** para schema e migrações.
- O CLI e a GitHub Action, quando chegarem, serão escritos em **Rust**.

## Alternativas consideradas

- TypeScript em tudo, incluindo o CLI: o CLI dependeria de Node instalado na máquina do dev.
- Rust no servidor (axum, SDK Rust, sqlx): o compilador ajuda a pegar erros do agente, mas o ciclo é mais lento e a web rica exigiria uma segunda linguagem ou um framework web em Rust.
- Python (FastAPI): o editor web rico exigiria JavaScript, e seriam duas linguagens.
- Go: binário único, mas a linguagem não está nos projetos do Beto e a interface rica viraria um projeto separado.

## Consequências

- O self-host público será uma imagem Node mais PostgreSQL, e não um binário único.
- O repositório terá duas linguagens a partir da fatia 3.
- Reabrir esta decisão se o self-host passar à frente do Cloud, ou se o Beto preferir revisar Rust no servidor.
