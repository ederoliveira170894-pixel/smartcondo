
import { supabase } from "../services/supabase.js";

import { criar } from "./limpeza-registros.js?v=20261231l";

// SMARTCONDO - VERSÁTIL SISTEMAS
// LIMPEZA: CADASTRO DE AMBIENTES (tabela do script 14)
// Só o administrador. Limpezas já registradas guardam o nome da
// época: renomear ou desativar não muda o histórico.

const NOVO_PAVIMENTO = "novo";

const limpar = texto => texto.trim().replace(/\s+/g, " ");

const semAcento = texto => limpar(texto)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

// "Salão de Festas" → "salao-de-festas"; sem repetir os existentes
function criarId(nome, existentes) {

    const base = semAcento(nome)
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 50) || "item";

    let id = base;

    for (let n = 2; existentes.includes(id); n++) id = `${base}-${n}`;

    return id;
}

export async function montarAmbientes(modulo, vinculo, criarCategoria) {

    const elemento = id => modulo.querySelector(`#${id}`);

    const condominioId = vinculo.condominio_id;

    const lista = elemento("lista-cadastro-ambientes");
    const mensagem = elemento("mensagem-ambiente");
    const novo = elemento("btn-novo-ambiente");
    const cartao = elemento("cadastro-ambiente");
    const formulario = elemento("form-ambiente");
    const erroFormulario = elemento("erro-ambiente");
    const pavimento = elemento("ambiente-pavimento");
    const nomePavimento = elemento("ambiente-pavimento-nome");
    const nome = elemento("ambiente-nome");
    const salvar = elemento("btn-salvar-ambiente");

    let ambientes = [];
    let editando = null; // ambiente em edição; null = novo
    let gravando = false;

    const abertos = new Set(); // pavimentos abertos na tela

    function mostrarMensagem(alvo, texto, tipo = "") {

        alvo.textContent = texto;
        alvo.className = `limpeza-mensagem ${tipo}`;
    }

    const pavimentos = () => [...new Map(ambientes
        .map(a => [a.pavimento_id, a.pavimento_nome]))]
        .map(([id, texto]) => ({ id, nome: texto }));

    // GRAVAR. Lança o motivo da falha.

    async function conferir(pedido) {

        const { data, error } = await pedido.select("id");

        // Sem erro e sem linha: a regra do banco não deixou alterar
        if (!error && data?.length) return;

        console.warn("Ambiente não gravado:", error?.message || "sem permissão");

        if (!error || error.code === "42501") {
            throw new Error("Seu perfil não tem permissão para alterar os ambientes.");
        }

        if (error.code === "23505") {
            throw new Error("Esse ambiente já existe. Abra a tela de novo para atualizar a lista.");
        }

        throw new Error(error.code
            ? "O servidor não aceitou os dados."
            : "Sem internet: tente de novo quando a conexão voltar.");
    }

    const tabela = () => supabase.from("limpeza_ambientes");

    // FORMULÁRIO

    function mostrarNomePavimento() {

        // Editando: renomeia o pavimento. Novo: só para pavimento novo.
        elemento("campo-pavimento-nome").hidden =
            !editando && pavimento.value !== NOVO_PAVIMENTO;
    }

    function abrirFormulario(ambiente) {

        if (gravando) return;

        editando = ambiente;

        elemento("titulo-cadastro-ambiente").textContent =
            ambiente ? "Editar ambiente" : "Novo ambiente";

        pavimento.replaceChildren(
            ...pavimentos().map(p => new Option(p.nome, p.id)),
            new Option("+ Novo pavimento", NOVO_PAVIMENTO)
        );

        elemento("campo-pavimento").hidden = Boolean(ambiente);
        elemento("ajuda-pavimento-nome").hidden = !ambiente;

        nomePavimento.value = ambiente?.pavimento_nome || "";
        nome.value = ambiente?.ambiente_nome || "";

        mostrarNomePavimento();
        mostrarMensagem(erroFormulario, "");
        mostrarMensagem(mensagem, "");

        cartao.hidden = false;
        cartao.scrollIntoView({ block: "nearest" });
        nome.focus({ preventScroll: true });
    }

    function fecharFormulario() {

        editando = null;
        cartao.hidden = true;
    }

    pavimento.addEventListener("change", mostrarNomePavimento);

    novo.addEventListener("click", () => abrirFormulario(null));

    elemento("btn-cancelar-ambiente").addEventListener("click", () => {
        if (!gravando) fecharFormulario();
    });

    // Devolve { falha } ou os dados conferidos
    function lerFormulario() {

        const texto = limpar(nome.value);
        const textoPavimento = limpar(nomePavimento.value);

        const pavimentoNovo = !editando && pavimento.value === NOVO_PAVIMENTO;

        const pavimentoId = editando?.pavimento_id ||
            (pavimentoNovo ? null : pavimento.value);

        if ((editando || pavimentoNovo) && !textoPavimento) {
            return { falha: "Informe o nome do pavimento." };
        }

        if (!texto) return { falha: "Informe o nome do ambiente." };

        if ((editando || pavimentoNovo) && pavimentos().some(p =>
            p.id !== pavimentoId && semAcento(p.nome) === semAcento(textoPavimento))) {
            return { falha: "Já existe um pavimento com esse nome." };
        }

        if (ambientes.some(a => a.id !== editando?.id &&
            a.pavimento_id === pavimentoId &&
            semAcento(a.ambiente_nome) === semAcento(texto))) {
            return {
                falha: "Já existe um ambiente com esse nome neste pavimento. " +
                    "Procure também entre os desativados."
            };
        }

        return { texto, textoPavimento, pavimentoId };
    }

    async function incluir({ texto, textoPavimento, pavimentoId }) {

        const id = pavimentoId || criarId(textoPavimento, pavimentos().map(p => p.id));

        await conferir(tabela().insert({
            condominio_id: condominioId,
            pavimento_id: id,
            pavimento_nome: pavimentoId
                ? pavimentos().find(p => p.id === pavimentoId).nome
                : textoPavimento,
            ambiente_id: criarId(texto, ambientes
                .filter(a => a.pavimento_id === id).map(a => a.ambiente_id)),
            ambiente_nome: texto,
            ordem: Math.min(32000, Math.max(0, ...ambientes.map(a => a.ordem)) + 1)
        }));

        return id;
    }

    async function renomear({ texto, textoPavimento, pavimentoId }) {

        // O nome do pavimento vale para todos os ambientes dele
        if (textoPavimento !== editando.pavimento_nome) {
            await conferir(tabela()
                .update({ pavimento_nome: textoPavimento })
                .eq("condominio_id", condominioId)
                .eq("pavimento_id", pavimentoId));
        }

        if (texto !== editando.ambiente_nome) {
            await conferir(tabela().update({ ambiente_nome: texto }).eq("id", editando.id));
        }

        return pavimentoId;
    }

    formulario.addEventListener("submit", async evento => {

        evento.preventDefault();

        if (gravando) return;

        const dados = lerFormulario();

        if (dados.falha) {
            mostrarMensagem(erroFormulario, dados.falha, "erro");
            return;
        }

        gravando = true;
        salvar.disabled = true;

        try {

            abertos.add(await (editando ? renomear(dados) : incluir(dados)));

        } catch (error) {

            mostrarMensagem(erroFormulario, error.message, "erro");

            return;

        } finally {

            gravando = false;
            salvar.disabled = false;
        }

        const texto = editando ? "Ambiente atualizado" : "Ambiente cadastrado";

        fecharFormulario();

        await atualizar();

        mostrarMensagem(mensagem, `${texto}: ${dados.texto}.`, "sucesso");
    });

    async function alternar(a) {

        if (gravando) return;

        if (a.ativo && !confirm(`Desativar ${a.ambiente_nome}?\n\n` +
            "Ele sai do registro de limpeza, mas o histórico continua " +
            "e ele pode ser reativado.")) return;

        gravando = true;

        try {

            await conferir(tabela().update({ ativo: !a.ativo }).eq("id", a.id));

        } catch (error) {

            mostrarMensagem(mensagem, error.message, "erro");

            return;

        } finally {

            gravando = false;
        }

        if (editando?.id === a.id) fecharFormulario();

        await atualizar();

        mostrarMensagem(mensagem,
            `Ambiente ${a.ativo ? "desativado" : "reativado"}: ${a.ambiente_nome}.`,
            "sucesso");
    }

    // LISTA

    function criarLinha(a) {

        const linha = criar("div", "", "material-linha");
        linha.classList.toggle("desativado", !a.ativo);

        const titulo = criar("span", a.ambiente_nome, "material-nome");

        if (!a.ativo) titulo.append(criar("small", "Desativado", "material-situacao"));

        const acoes = criar("div", "", "material-acoes");

        const botao = (texto, acao) => {

            const b = criar("button", texto, "btn-secundario material-acao");
            b.type = "button";
            b.setAttribute("aria-label", `${texto} ${a.ambiente_nome}`);
            b.addEventListener("click", acao);

            acoes.append(b);
        };

        botao("Editar", () => abrirFormulario(a));
        botao(a.ativo ? "Desativar" : "Reativar", () => alternar(a));

        linha.append(titulo, acoes);

        return linha;
    }

    async function atualizar() {

        const { data, error } = await tabela()
            .select("id, pavimento_id, pavimento_nome, ambiente_id, ambiente_nome, ordem, ativo")
            .eq("condominio_id", condominioId)
            .order("ordem")
            .order("ambiente_nome");

        if (!modulo.isConnected) return;

        novo.hidden = Boolean(error);

        if (error) {

            console.warn("Ambientes não carregados:", error.message);

            lista.classList.remove("seletor-equipamento");

            lista.replaceChildren(criar("p",
                "Não foi possível carregar os ambientes. Verifique a internet.",
                "historico-aviso"));

            return;
        }

        ambientes = data;

        lista.classList.toggle("seletor-equipamento", ambientes.length > 0);

        if (!ambientes.length) {
            lista.replaceChildren(criar("p", "Nenhum ambiente cadastrado ainda.",
                "historico-aviso"));
            return;
        }

        const grupos = pavimentos();

        // Um pavimento só: já vem aberto
        if (grupos.length === 1) abertos.add(grupos[0].id);

        lista.replaceChildren(...grupos.map(p => {

            const doPavimento = ambientes.filter(a => a.pavimento_id === p.id);

            const { secao } = criarCategoria(
                { id: p.id, nome: p.nome, icone: "🏢", materiais: doPavimento },
                doPavimento.map(criarLinha));

            const cabecalho = secao.querySelector(".acordeao-cabecalho");

            if (abertos.has(p.id)) cabecalho.click();

            cabecalho.addEventListener("click", () =>
                cabecalho.getAttribute("aria-expanded") === "true"
                    ? abertos.add(p.id) : abertos.delete(p.id));

            return secao;
        }));
    }

    await atualizar();
}
