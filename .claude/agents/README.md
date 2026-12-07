# Agentes do EstudoTron 3000

Subagentes do Claude Code versionados com o projeto. Cada um tem contexto próprio: recebe a sua definição e a mensagem de delegação, não a sua conversa. Por isso a delegação precisa levar objetivo, arquivos e critério de pronto.

## Quem é quem

| Agente | Responsabilidade | Quando usar | Modelo | Ferramentas | Escreve? |
|---|---|---|---|---|---|
| `software-architect` | plano técnico, impactos, divisão de tarefas | várias camadas, mudança estrutural, dependência nova | opus | Read, Glob, Grep | não |
| `ui-ux-designer` | fluxo, layout, acessibilidade, especificação visual | antes de tela nova ou mudança visual relevante | sonnet | Read, Glob, Grep | não |
| `database-specialist` | esquema, migrações, índices, integridade | qualquer mudança de tabela ou persistência | sonnet | leitura, Edit, Write, Bash, PowerShell | sim |
| `backend-specialist` | API, serviços, IA, PDF, Canvas | `backend/` | sonnet | leitura, Edit, Write, Bash, PowerShell | sim |
| `frontend-specialist` | telas, componentes, vidro, integração | `desktop/` | sonnet | leitura, Edit, Write, Bash, PowerShell, Skill | sim |
| `qa-engineer` | testes e regressões | ao terminar funcionalidade ou correção | sonnet | leitura, Edit, Write, Bash, PowerShell | só testes |
| `code-reviewer` | revisão por gravidade | alteração importante, antes de commit/push | opus | Read, Glob, Grep | não |

## Como invocar

Pelo nome, em linguagem natural:

```text
Use o agente software-architect para planejar a exportação do histórico de estudos.
Peça ao ui-ux-designer uma especificação para o Painel de Estudos em janelas estreitas.
Use o qa-engineer para testar a retomada de uma sessão de estudo depois de fechar o app.
Use o code-reviewer: o requisito era X e os arquivos alterados são A, B e C.
```

Menção direta também funciona: digite `@` e escolha o agente. Para abrir uma sessão inteira como um agente: `claude --agent code-reviewer`. Agentes novos ou editados são lidos ao iniciar a sessão.

## Delegação pelo Claude principal

O Claude escolhe o agente pela `description`. Em algumas configurações ele só cria agentes quando você pede; para não depender disso, peça:

```text
Implemente <funcionalidade> delegando aos agentes do projeto, na ordem do README de .claude/agents.
```

Ordem padrão de uma funcionalidade completa:

1. `software-architect` define plano e contratos (e `ui-ux-designer`, se houver tela).
2. `database-specialist`, se o esquema mudar.
3. `backend-specialist` e `frontend-specialist`.
4. `qa-engineer`.
5. `code-reviewer`.
6. O agente principal integra, resolve conflitos, confere os resultados e fala com você. Commit, push, instalador e reinstalação só quando você pedir.

Combinações comuns: interface + API → frontend + backend; mudança de esquema → database antes do backend; mudança estrutural → architect primeiro; mudança visual → designer antes do frontend.

## Paralelismo

**Podem rodar juntos**
- `software-architect`, `ui-ux-designer` e `code-reviewer` (não escrevem), desde que o que analisam não esteja mudando.
- `backend-specialist` e `frontend-specialist`, **somente** com o contrato da API já definido e cada um na sua pasta.

**Evitar**
- `backend-specialist` + `database-specialist`: mexem em repositórios, serviços e testes do backend.
- `qa-engineer` junto com quem ainda está implementando: testa código pela metade, e `selftest*.ts` pode ser editado pelos dois.
- `code-reviewer` durante a implementação.
- Dois agentes compilando ou rodando o `--selftest` ao mesmo tempo (mesma pasta de build e janela do Electron).
- Qualquer dupla que vá editar os mesmos arquivos, em especial `main.py`, `api.ts`, `App.tsx`, `app.css`, `selftest.ts`, `CLAUDE.md`.

## Limitações

- "Somente testes" (QA) e "não modificar fora da área" são regras escritas no prompt; o Claude Code não restringe a escrita por pasta aqui. Quem tem Bash ou PowerShell também poderia escrever por eles; o modo de permissão da sessão continua valendo.
- O `code-reviewer` não roda `git`: passe a ele os arquivos alterados ou o diff.
- `CLAUDE.md` tem trechos antigos (stack JavaFX, "tema escuro não implementado"); os agentes são avisados de que vale o código atual.
- Os testes usam IA e Canvas falsos; não provam o comportamento com os serviços reais.

## Manutenção

Mudou a arquitetura, os comandos de teste ou a identidade visual, atualize o agente correspondente e esta tabela.
