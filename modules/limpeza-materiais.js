
import { supabase } from "../services/supabase.js";

import { CATEGORIAS_MATERIAIS } from "./limpeza-estrutura.js?v=20261231j";

import { criar } from "./limpeza-registros.js?v=20261231j";

// SMARTCONDO - VERSÁTIL SISTEMAS
// LIMPEZA: CADASTRO DE MATERIAIS (script 16)

// Mesma regra do banco. A administração só consulta.
const PERFIS_EDICAO = ["administrador", "limpeza"];

// A última lista fica guardada no aparelho para consulta sem internet.
// origem: "servidor", "aparelho" ou "inicial"
export async function carregarMateriais(condominioId) {

    const chave = `smartcondo-materiais-limpeza-${condominioId}`;

    const { data, error } = await supabase
        .from("limpeza_materiais")
        .select("id, categoria, nome, unidade, ordem, ativo")
        .eq("condominio_id", condominioId)
        .order("ordem")
        .order("nome");

    if (!error) {

        try { localStorage.setItem(chave, JSON.stringify(data)); } catch { /* sem espaço */ }

        return { materiais: data, origem: "servidor", faltaScript: false };
    }

    console.warn("Materiais da limpeza:", error.message);

    const faltaScript = ["42P01", "PGRST205"].includes(error.code);

    let guardados = null;

    try { guardados = JSON.parse(localStorage.getItem(chave)); } catch { /* inválido */ }

    if (Array.isArray(guardados) && !faltaScript) {
        return { materiais: guardados, origem: "aparelho", faltaScript };
    }

    return {
        materiais: CATEGORIAS_MATERIAIS.flatMap(c =>
            c.materiais.map(m => ({ ...m, categoria: c.id, ativo: true }))),
        origem: "inicial",
        faltaScript
    };
}

// Categorias na ordem fixa, só as que têm materiais
export const agruparMateriais = materiais => CATEGORIAS_MATERIAIS
    .map(c => ({
        id: c.id,
        nome: c.nome,
        icone: c.icone,
        materiais: materiais.filter(m => m.categoria === c.id)
    }))
    .filter(c => c.materiais.length);

export async function montarMateriais(modulo, vinculo, criarCategoria) {

    const elemento = id => modulo.querySelector(`#${id}`);

    const lista = elemento("lista-cadastro-materiais");
    const mensagem = elemento("mensagem-material");
    const novo = elemento("btn-novo-material");
    const cartao = elemento("cadastro-material");
    const formulario = elemento("form-material");
    const categoria = elemento("material-categoria");
    const nome = elemento("material-nome");
    const unidade = elemento("material-unidade");
    const salvar = elemento("btn-salvar-material");
    const erroFormulario = elemento("erro-material");

    let podeEditar = false;
    let editando = null; // material em edição; null = novo
    let gravando = false;

    const abertas = new Set(); // categorias abertas na tela

    CATEGORIAS_MATERIAIS.forEach(c => categoria.append(new Option(c.nome, c.id)));

    function mostrarMensagem(alvo, texto, tipo = "") {

        alvo.textContent = texto;
        alvo.className = `limpeza-mensagem ${tipo}`;
    }

    // GRAVAR (um pedido por vez). Devolve "" ou o motivo da falha.

    async function gravar(dados, id) {

        const tabela = supabase.from("limpeza_materiais");

        const { data, error } = id
            ? await tabela.update(dados).eq("id", id).select("id")
            : await tabela.insert({ condominio_id: vinculo.condominio_id, ...dados })
                .select("id");

        // Sem erro e sem linha: a regra do banco não deixou alterar
        if (!error && data?.length) return "";

        console.warn("Material não gravado:", error?.message || "sem permissão");

        if (error?.code === "23505") {
            return "Já existe um material com esse nome. Procure também entre os desativados.";
        }

        if (!error || error.code === "42501") {
            return "Seu perfil não tem permissão para alterar os materiais.";
        }

        return error.code
            ? "O servidor não aceitou os dados."
            : "Sem internet: nada foi alterado. Tente de novo quando a conexão voltar.";
    }

    // FORMULÁRIO

    function abrirFormulario(material) {

        editando = material;

        elemento("titulo-cadastro-material").textContent =
            material ? "Editar material" : "Novo material";

        categoria.value = material?.categoria || CATEGORIAS_MATERIAIS[0].id;
        nome.value = material?.nome || "";
        unidade.value = material?.unidade || "";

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

    novo.addEventListener("click", () => abrirFormulario(null));

    elemento("btn-cancelar-material").addEventListener("click", () => {
        if (!gravando) fecharFormulario();
    });

    formulario.addEventListener("submit", async evento => {

        evento.preventDefault();

        if (gravando) return;

        const limpar = texto => texto.trim().replace(/\s+/g, " ");

        const dados = {
            categoria: categoria.value,
            nome: limpar(nome.value),
            unidade: limpar(unidade.value) || null
        };

        if (!dados.nome) {
            mostrarMensagem(erroFormulario, "Informe o nome do material.", "erro");
            nome.focus();
            return;
        }

        gravando = true;
        salvar.disabled = true;

        const falha = await gravar(dados, editando?.id);

        gravando = false;
        salvar.disabled = false;

        if (falha) {
            mostrarMensagem(erroFormulario, falha, "erro");
            return;
        }

        const texto = editando ? "Material atualizado" : "Material cadastrado";

        fecharFormulario();

        abertas.add(dados.categoria);

        await atualizar();

        mostrarMensagem(mensagem, `${texto}: ${dados.nome}.`, "sucesso");
    });

    async function alternar(material) {

        if (gravando) return;

        if (material.ativo && !confirm(`Desativar ${material.nome}?\n\n` +
            "Ele sai da lista de pedidos, mas pode ser reativado.")) return;

        gravando = true;

        const falha = await gravar({ ativo: !material.ativo }, material.id);

        gravando = false;

        if (falha) {
            mostrarMensagem(mensagem, falha, "erro");
            return;
        }

        if (editando?.id === material.id) fecharFormulario();

        await atualizar();

        mostrarMensagem(mensagem,
            `Material ${material.ativo ? "desativado" : "reativado"}: ${material.nome}.`,
            "sucesso");
    }

    // LISTA

    function criarLinha(m) {

        const linha = criar("div", "", "material-linha");
        linha.classList.toggle("desativado", !m.ativo);

        const titulo = criar("span", m.nome, "material-nome");

        titulo.append(criar("small", m.unidade || "Unidade não definida",
            m.unidade ? "material-unidade" : "material-unidade indefinida"));

        if (!m.ativo) titulo.append(criar("small", "Desativado", "material-situacao"));

        linha.append(titulo);

        if (podeEditar) {

            const botao = (texto, acao) => {

                const b = criar("button", texto, "btn-secundario material-acao");
                b.type = "button";
                b.setAttribute("aria-label", `${texto} ${m.nome}`);
                b.addEventListener("click", acao);

                return b;
            };

            const acoes = criar("div", "", "material-acoes");

            acoes.append(
                botao("Editar", () => abrirFormulario(m)),
                botao(m.ativo ? "Desativar" : "Reativar", () => alternar(m))
            );

            linha.append(acoes);
        }

        return linha;
    }

    async function atualizar() {

        const { materiais, origem, faltaScript } =
            await carregarMateriais(vinculo.condominio_id);

        if (!modulo.isConnected) return;

        podeEditar = origem === "servidor" && PERFIS_EDICAO.includes(vinculo.perfil);

        novo.hidden = !podeEditar;

        lista.replaceChildren(...agruparMateriais(materiais).map(c => {

            const { secao } = criarCategoria(c, c.materiais.map(criarLinha));

            const cabecalho = secao.querySelector(".acordeao-cabecalho");

            if (abertas.has(c.id)) cabecalho.click();

            cabecalho.addEventListener("click", () =>
                cabecalho.getAttribute("aria-expanded") === "true"
                    ? abertas.add(c.id) : abertas.delete(c.id));

            return secao;
        }));

        if (faltaScript) {
            mostrarMensagem(mensagem,
                "Cadastro indisponível: falta executar o script 16 no Supabase.", "erro");
        } else if (origem !== "servidor") {
            mostrarMensagem(mensagem,
                "Sem conexão: lista guardada neste aparelho, somente para consulta.", "aviso");
        }
    }

    await atualizar();
}
