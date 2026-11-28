# ADR 0006 — Laboratório de Código

Data: 28/11/2026 · Status: implementado no Electron e validado contra o Gemini FALSO (nenhuma chamada real).

## Auditoria (o que foi reaproveitado)

- **Contexto dos PDFs:** os slots A/B do Leitor (`WorkspaceService`) e os trechos indexados no FTS5 (`DocumentRepository.spread_chunks`, `Bm25Retriever`). Nenhum sistema de recuperação novo.
- **Envio à IA:** `build_context` (rótulos `A p.12`), `allowed_citations` + `resolve_references` (só páginas realmente enviadas), `parse_draft`/`extract_json` dos exercícios.
- **Provedor:** o mesmo dos exercícios (Gemini, chave e modelo de Configurações), com a troca automática de modelo quando sobrecarregado (`services/fallback.py`). A chave continua só no backend.
- **Persistência:** o SQLite existente, com a migração `0004_codelab.sql`.
- **Interface:** sidebar (`ScreenId`), `StatusPanel`, padrões de estado centralizado e de referências que abrem o Leitor na página.
- O gerador de exercícios tradicional não foi tocado (teste `test_traditional_exercises_are_unaffected`).

## Decisões

1. **Detecção de programação determinística** (`services/code_detection.py`): lê até 120 trechos espalhados de cada PDF pronto (o conteúdo, não o nome do arquivo) e soma sinais de sintaxe por linguagem (Python, C, C++, Java, C#, JavaScript, TypeScript, SQL, PHP, Go, Rust, Kotlin, HTML/CSS), bibliotecas (Express, FastAPI, Flask, Django, React, Spring...) e conceitos de implementação. Teoria de tecnologia sem código (redes, hardware, "ordenação é O(n log n)") não basta. Por que não perguntar à IA: é instantânea, gratuita, repetível e testável, e a disponibilidade precisa ser reavaliada sempre que os PDFs mudam. O resultado fica em cache pela combinação id+hash dos documentos. A IA recebe esse perfil (linguagens, assuntos, nível aparente, páginas com exercícios) ao gerar o desafio.
2. **Disponibilidade acompanha o Leitor:** a tela consulta `GET /codelab/status` a cada 2,5 s. Sem programação, "Gerar exercício" fica desabilitado com a explicação; um exercício já aberto continua podendo ser terminado e corrigido.
3. **Geração:** os trechos com mais "cara de código" de cada PDF (com um pouco de aleatoriedade) + perfil + linguagem escolhida (só as detectadas) + tipo sugerido (rodízio entre função, algoritmo, estrutura de dados, classe, rota/API, consulta SQL, correção de bug, integração conforme o material) + títulos recentes a evitar. JSON validado (`codelab_schema.py`): título, descrição, objetivo, linguagem (precisa ser a pedida), tecnologias, dificuldade, tipo, requisitos, restrições, exemplos de entrada/saída, uso, critérios com peso, código inicial, 3 dicas progressivas e referências válidas.
4. **Correção estruturada** (`POST /codelab/exercises/{id}/grade`): o código vai à IA com as linhas numeradas (`12| ...`), como dado (o prompt manda ignorar instruções no código e nos PDFs). Resposta: resultado por requisito e por critério (`met/partial/unmet`, todos obrigatórios), observações por linha (`error/warning/suggestion/correct`, título, explicação, sugestão), pontos positivos, erros, sugestões e explicações didáticas. **A nota é calculada pelo backend** (média ponderada dos critérios: atendido 1, parcial 0,5, não atendido 0) e não pela impressão da IA; o percentual de requisitos também. Observações em linhas que não existem são descartadas. O código é guardado exatamente como foi enviado e nunca é alterado.
5. **Solução de referência** só quando pedida (`POST .../solution`), gerada a partir do enunciado e dos critérios (sem olhar o código do aluno), guardada e mostrada num segundo editor somente leitura, lado a lado (ou um embaixo do outro em área estreita).
6. **Dicas** ficam no backend e saem uma por vez (máximo 3).
7. **Execução de código: não existe.** A correção é análise estática pela IA. Uma execução futura teria de ser isolada (processo/contêiner com limites de CPU, memória, tempo, sem rede nem acesso a arquivos e credenciais).
8. **Editor: CodeMirror 6** (pacotes oficiais `@codemirror/*`), não Monaco: o Monaco exige web workers e `eval`/blob, conflita com a CSP do app e pesa cerca de 5 MB. O CodeMirror oferece realce, numeração, indentação, parênteses, busca, histórico, atalhos e linguagens oficiais, e é modular. As marcações são uma extensão própria: fundo e barra colorida na linha, ponto na margem, dica ao passar o mouse e lista clicável que leva à linha. Elas acompanham o texto quando o aluno edita. Erros de sintaxe vêm do parser (sublinhado vermelho).
9. **CSP:** o CodeMirror injeta `<style>`. Em vez de `'unsafe-inline'`, o processo principal gera um **nonce aleatório a cada carregamento** do `index.html` (`style-src 'self' 'nonce-…'`) e o editor o informa via `EditorView.cspNonce`.

## API (todas exigem o token de sessão)

`GET /codelab/status` · `POST /codelab/exercises` (`{language?}`) · `GET /codelab/exercises` (histórico) · `GET /codelab/exercises/{id}` (retomar) · `PUT .../{id}/code` (rascunho) · `POST .../{id}/grade` · `POST .../{id}/hint` · `POST .../{id}/solution` · `DELETE .../{id}`.

## Persistência

`lab_exercise` (enunciado, dicas e quantas foram reveladas, referências, trechos enviados à IA, que permitem corrigir mesmo depois de trocar os PDFs, rascunho atual, solução, melhor nota, modelo, uso) e `lab_submission` (código exatamente como foi corrigido, correção em JSON, nota).

## Não verificado

Nada foi testado com o Gemini real. A qualidade dos desafios, a precisão das linhas apontadas e a utilidade das dicas dependem do modelo. A detecção por regras pode errar em materiais muito incomuns (por exemplo, pseudocódigo sem sintaxe reconhecível). O tema escuro não existe. A dica ao passar o mouse aparece sobre o texto da linha, não no espaço vazio depois dele, como em outros editores.

## Material Liquid Glass (skill liquid-glass-engineer, 28/11/2026)

- **Film** nas três áreas (enunciado, editor, correção), no cartão de introdução e no seletor de linguagem: desenhados pelo motor WebGL2 atrás do DOM, como os painéis do Leitor. Antes eram painéis DOM opacos que escondiam o vidro e obrigavam a imitar os botões em CSS.
- **Solid** no código (editores CodeMirror opacos), nos blocos de exemplo, nas observações e nas dicas reveladas.
- **Lens** só nas ações: "Corrigir código" (primária), "Mostrar código esperado" e "Pedir dica"; "Limpar marcações" é Film.
- **Regra do motor:** cada superfície é desenhada pelo retângulo do elemento, **sem recorte pela rolagem do painel**. Por isso nenhum vidro fica dentro de área que rola (`.lab-scroll`); a dica fica num rodapé fixo. O autoteste verifica isso.
- **Medido no `--selftest` (Electron 45 / Chromium 156, janela 1440×900 visível, GPU desta máquina, qualidade automática alta):** 11 superfícies de vidro na tela (limite 40); contraste do texto sobre o Film lido dos pixels da GPU em 10 pontos com mínimo de 15,6:1 e média de 16,0:1 (AAA ≥ 7:1); mola do botão em 45 quadros, com média de 16,67 ms e p95 de 16,8–16,9 ms; ao digitar e rolar, cerca de 38 quadros/s, que vêm da animação lenta do fundo com a janela em foco e não da digitação (o editor e a rolagem não movem superfícies de vidro).
- O teste de quadros agora conta pelo contador `frames` do motor: a lista `dts` guarda só os últimos 1200 tempos, e depois de um autoteste longo `slice(início)` voltava vazio.
