# Guia de Distribuição e Publicação — Agent Notify

**Desenvolvido por:** Diego Roberto
**Identificador / Publisher:** `diego-roberto`

Este documento contém todas as instruções técnicas para empacotamento, instalação manual (sideloading) e publicação nos marketplaces de extensões.

---

## 1. Instalação Manual (.vsix) — Antigravity, Kiro, VS Code, Cursor

O pacote `.vsix` gerado é 100% autocontido, sem dependências externas em runtime (utiliza apenas a API nativa da IDE e Node.js padrão).

### Via Linha de Comando (CLI):
```bash
code --install-extension agent-notify-0.1.0.vsix
```

### Via Interface Gráfica (GUI):
1. Abra a aba de Extensões (`Ctrl+Shift+X` ou `Cmd+Shift+X`).
2. Clique no menu de reticências (`...`) no topo do painel de extensões.
3. Selecione **"Install from VSIX..."** (Instalar a partir do VSIX...).
4. Selecione o arquivo `agent-notify-0.1.0.vsix`.

---

## 2. Publicação no Open VSX Registry (open-vsx.org)
*(Padrão para IDEs livres e forks do Code-OSS como Antigravity, Kiro, VSCodium, Gitpod e Theia)*

1. Acesse **[open-vsx.org](https://open-vsx.org/)** e faça login com sua conta Eclipse ou GitHub.
2. Vá em **Settings > Access Tokens** e gere um **Personal Access Token (PAT)**.
3. Crie ou reivindique o Namespace correspondente ao publisher:
   ```bash
   # Lê o token sem exibi-lo nem gravá-lo no histórico do shell
   read -rs OVSX_PAT && export OVSX_PAT
   npx ovsx create-namespace diego-roberto
   ```
4. Publique o pacote:
   ```bash
   npx ovsx publish agent-notify-0.1.0.vsix
   # Ou via script npm:
   npm run publish:ovsx
   ```

---

## 3. Publicação no Visual Studio Marketplace (marketplace.visualstudio.com)
*(Padrão para instalações oficiais do VS Code desktop)*

1. Acesse o **[Azure DevOps](https://dev.azure.com/)** com sua conta Microsoft.
2. Vá em **User Settings > Personal Access Tokens** e gere um token com o escopo **Marketplace > Manage**.
3. No **[Gerenciador do Visual Studio Marketplace](https://marketplace.visualstudio.com/manage)**, crie o publisher `diego-roberto`.
4. Publique via linha de comando:
   ```bash
   read -rs VSCE_PAT && export VSCE_PAT
   npx @vscode/vsce publish
   # Ou via script npm:
   npm run publish:vsce
   ```

---

## 4. Checklist Pré-Publicação

- [x] Nome do autor e mantenedor: **Diego Roberto**
- [x] Licença SPDX declarada no `package.json` e arquivo `LICENSE` presente (MIT).
- [x] Zero dependências em runtime (`dependencies: {}`).
- [x] Ícones oficiais presentes (`agent-notify.svg` e `agent-notify.png` 256x256).
- [x] Internacionalização NLS e runtime configurada para **PT-BR** e **EN-US**.
- [x] Arquivos internos de build e documentação de dev excluídos do pacote `.vsix` via `.vscodeignore`.
- [x] Testes unitários automatizados passando com 100% de sucesso (`npm test`).
- [ ] Pacote regerado e conferido antes de cada publicação: `npm run package:vsix && npx vsce ls` não deve listar `docs/`, `src/` nem arquivos locais.
