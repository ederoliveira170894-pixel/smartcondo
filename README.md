# SmartCondo

Sistema web para registrar vistorias, acompanhar serviços de empresas
terceirizadas e dar continuidade aos chamados na troca de plantão.

Tecnologias: HTML, CSS, JavaScript e Supabase (supabase-js 2.121.0, versão fixa).

## Perfis

| Perfil          | Ver | Abrir chamado       | Editar / status / concluir | Registrar no histórico |
|-----------------|-----|---------------------|----------------------------|------------------------|
| `administrador` | sim | sim                 | sim (+ equipamentos)       | sim, com mudança de status |
| `zelador`       | sim | sim                 | sim                        | sim, com mudança de status |
| `administracao` | sim | não                 | não                        | só comentário          |
| `limpeza`       | sim | sim (só "Pendente") | não                        | não                    |

Registros do histórico não podem ser editados nem apagados. Chamados não
são excluídos. Para tirar alguém da equipe, desative o vínculo
(`membros.ativo = false`); não exclua a conta, porque o histórico guarda
quem fez cada registro.

## Configuração do banco (uma vez só)

No Supabase, em **SQL Editor**:

1. Rode `database/00_diagnostico.sql` (só leitura) e compare as colunas
   **resultado** e **esperado**. Ele mostra o que já existe.
2. `database/seguranca.sql`: condomínios e membros (pule se as tabelas já existem).
3. `database/02_chamados.sql`: perfis, equipamentos, chamados e histórico.
   Antes, o diagnóstico não pode mostrar perfis `sindico` ou `oficial_manutencao`.
4. Crie as contas em **Authentication > Users > Add user**
   (marque **Auto Confirm User**).
5. `database/03_dados_iniciais.sql`: preencha o nome do condomínio **exatamente
   como aparece no diagnóstico** e os e-mails e nomes da equipe.
6. Rode o `00_diagnostico.sql` de novo: tudo deve bater com "esperado".

Se o diagnóstico mostrar a tabela antiga `manutencoes`, não apague nada:
avise antes para decidir se os dados serão migrados.

## Configuração do Auth no Supabase

Em **Authentication**:

- **Sign In / Providers > Email**: desative **Allow new users to sign up**.
  Só o administrador cria contas.
- **URL Configuration**:
  - **Site URL**: o endereço onde o sistema roda (ex.: `http://127.0.0.1:5500`
    no Live Server; depois, o endereço de hospedagem).
  - **Redirect URLs**: adicione `http://127.0.0.1:5500/pages/recuperar-senha.html`
    (e o equivalente na hospedagem). Sem isso, a recuperação de senha não funciona.

## Rodar no computador

Os arquivos usam módulos JavaScript, então **não abrem com dois cliques**
(`file://`). Use um servidor local:

1. No VS Code, instale a extensão **Live Server**.
2. Clique com o botão direito em `index.html` > **Open with Live Server**.

## Roteiro de teste

**Básico**
- [ ] Login com a conta de administrador; o painel mostra o nome do condomínio
- [ ] Manutenções > **+ Nova manutenção** com equipamento > salvar
- [ ] **Histórico** do chamado mostra "Chamado aberto" com seu nome
- [ ] Registrar atualização com "Alterar para: Aguardando peça"
- [ ] Editar campos; concluir; filtrar por equipamento; pesquisar sem acento
- [ ] Recuperar senha: solicitar, abrir o link e trocar a senha
- [ ] Abrir de novo o mesmo link: deve aparecer "expirou ou já foi usado"
- [ ] Testar no celular (F12 > modo celular) e sair do sistema

**Permissões (testes negativos)**
- [ ] Conta **administracao**: botão "Nova manutenção" desabilitado; no histórico
      só aparece "Adicionar comentário", sem mudança de status
- [ ] Conta **limpeza**: abre chamado com status travado em Pendente; não vê
      Editar, Concluir nem o formulário do histórico
- [ ] Sem login: abrir `pages/painel.html` direto volta para o login
- [ ] No diagnóstico: "Tabelas acessíveis sem login" = nenhuma e
      "pode alterar chamados.status direto" = não
