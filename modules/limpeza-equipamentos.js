
import { supabase } from "../services/supabase.js";

import { comprimirFoto } from "./fotos-vistorias.js";

import { criar } from "./limpeza-registros.js?v=20261231k";

import { PASTA_FOTOS_LIMPEZA } from "./limpeza-fila.js?v=20261231k";

import { criarGaleria } from "./limpeza-fotos.js?v=20261231k";

// SMARTCONDO - VERSÁTIL SISTEMAS
// LIMPEZA: CONTROLE DE EQUIPAMENTOS (script 18)

const MAX_FOTOS = 4;

// Mesma regra do banco. Os demais só consultam.
const PERFIS_EDICAO = ["administrador", "limpeza"];

const SITUACOES = {
    bom: "Bom estado",
    manutencao: "Necessita manutenção",
    danificado: "Danificado",
    substituir: "Necessita substituição"
};

// "2026-12-31" → "31/12/2026" (sem passar por fuso horário)
const formatarDia = dia => dia.split("-").reverse().join("/");

function hoje() {

    const d = new Date();

    return [
        d.getFullYear(),
        String(d.getMonth() + 1).padStart(2, "0"),
        String(d.getDate()).padStart(2, "0")
    ].join("-");
}

export async function montarEquipamentos(modulo, vinculo) {

    const elemento = id => modulo.querySelector(`#${id}`);

    const condominioId = vinculo.condominio_id;

    const lista = elemento("lista-equipamentos-limpeza");
    const legenda = elemento("situacoes-equipamentos");
    const mensagem = elemento("mensagem-equipamento");
    const novo = elemento("btn-novo-equipamento-limpeza");
    const cartao = elemento("cadastro-equipamento");
    const formulario = elemento("form-equipamento");
    const erroFormulario = elemento("erro-equipamento");
    const salvar = elemento("btn-salvar-equipamento");
    const cancelar = elemento("btn-cancelar-equipamento");
    const previa = elemento("equipamento-previa");
    const avisoFotos = elemento("aviso-equipamento-fotos");
    const camera = elemento("equipamento-camera");
    const galeria = elemento("equipamento-galeria");

    const campos = {
        nome: elemento("equipamento-nome"),
        quantidade: elemento("equipamento-quantidade"),
        status: elemento("equipamento-status"),
        condicao: elemento("equipamento-condicao"),
        verificado_em: elemento("equipamento-verificado"),
        observacoes: elemento("equipamento-observacoes")
    };

    const { mostrarFotos } = criarGaleria(modulo);

    let podeEditar = false;
    let equipamentos = [];
    let filtro = null;      // situação escolhida na legenda
    let aberto = null;      // id do equipamento aberto (um por vez)
    let ocupado = false;    // gravando ou preparando foto

    // Formulário aberto: { id, existente, pasta }
    let edicao = null;

    // Fotos do formulário: { caminho, enviada, blob, url }
    let fotos = [];

    Object.entries(SITUACOES).forEach(([id, nome]) =>
        campos.status.append(new Option(nome, id)));

    function mostrarMensagem(alvo, texto, tipo = "") {

        alvo.textContent = texto;
        alvo.className = `limpeza-mensagem ${tipo}`;
    }

    // FOTOS DO FORMULÁRIO

    const liberarFoto = foto => { if (foto.blob) URL.revokeObjectURL(foto.url); };

    function atualizarFormulario() {

        previa.replaceChildren(...fotos.map((foto, i) => {

            const item = criar("figure", "", "foto-previa");

            if (foto.url) {
                const imagem = criar("img");
                imagem.src = foto.url;
                imagem.alt = `Foto ${i + 1}`;
                item.append(imagem);
            } else {
                item.append(criar("figcaption", `Foto ${i + 1}`));
            }

            const remover = criar("button", "×", "foto-remover");
            remover.type = "button";
            remover.setAttribute("aria-label", `Remover foto ${i + 1}`);

            remover.addEventListener("click", () => {

                if (ocupado) return;

                liberarFoto(foto);

                fotos = fotos.filter(f => f !== foto);

                atualizarFormulario();
            });

            item.append(remover);

            return item;
        }));

        const travar = ocupado || fotos.length >= MAX_FOTOS;

        [camera, galeria].forEach(entrada => {
            entrada.disabled = travar;
            entrada.closest(".btn-foto").classList.toggle("desativado", travar);
        });

        salvar.disabled = ocupado;
        cancelar.disabled = ocupado;

        avisoFotos.textContent = `${fotos.length} de ${MAX_FOTOS} fotos (opcional).`;
    }

    async function adicionarFotos(entrada) {

        const arquivos = [...entrada.files];

        // Permite escolher a mesma foto de novo depois
        entrada.value = "";

        if (!arquivos.length || ocupado || !edicao) return;

        const vagas = MAX_FOTOS - fotos.length;

        let falhas = 0;

        ocupado = true;
        atualizarFormulario();
        avisoFotos.textContent = "Preparando foto...";

        for (const arquivo of arquivos.slice(0, vagas)) {

            try {

                const blob = await comprimirFoto(arquivo);

                // Cada foto nova tem a própria pasta: nunca troca uma antiga
                fotos.push({
                    caminho: `${condominioId}/${crypto.randomUUID()}/1.jpg`,
                    enviada: false,
                    blob,
                    url: URL.createObjectURL(blob)
                });

            } catch (error) {

                console.warn("Foto ignorada:", error);

                falhas++;
            }
        }

        ocupado = false;
        atualizarFormulario();

        if (arquivos.length > vagas) {
            avisoFotos.textContent = `Limite de ${MAX_FOTOS} fotos: algumas não foram adicionadas.`;
        } else if (falhas) {
            avisoFotos.textContent = "Um arquivo não é uma imagem válida e foi ignorado.";
        }
    }

    camera.addEventListener("change", () => adicionarFotos(camera));
    galeria.addEventListener("change", () => adicionarFotos(galeria));

    // FORMULÁRIO

    async function abrirFormulario(equipamento) {

        if (ocupado) return;

        fotos.forEach(liberarFoto);

        const atual = edicao = {
            id: equipamento?.id || crypto.randomUUID(),
            existente: Boolean(equipamento)
        };

        elemento("titulo-cadastro-equipamento").textContent =
            equipamento ? "Editar equipamento" : "Novo equipamento";

        campos.nome.value = equipamento?.nome || "";
        campos.quantidade.value = equipamento?.quantidade || 1;
        campos.status.value = equipamento?.status || "bom";
        campos.condicao.value = equipamento?.condicao || "";
        campos.verificado_em.max = hoje();
        campos.verificado_em.value = equipamento?.verificado_em || hoje();
        campos.observacoes.value = equipamento?.observacoes || "";

        fotos = (equipamento?.fotos || [])
            .map(caminho => ({ caminho, enviada: true, blob: null, url: null }));

        mostrarMensagem(erroFormulario, "");
        mostrarMensagem(mensagem, "");
        atualizarFormulario();

        cartao.hidden = false;
        cartao.scrollIntoView({ block: "start" });
        campos.nome.focus({ preventScroll: true });

        if (!fotos.length) return;

        // Miniaturas das fotos já gravadas
        const { data } = await supabase.storage
            .from(PASTA_FOTOS_LIMPEZA)
            .createSignedUrls(fotos.map(f => f.caminho), 300);

        if (edicao !== atual || !data) return;

        data.forEach(d => {
            const foto = fotos.find(f => f.caminho === d.path);
            if (foto) foto.url = d.signedUrl || null;
        });

        previa.isConnected && !ocupado && atualizarFormulario();
    }

    function fecharFormulario() {

        fotos.forEach(liberarFoto);

        fotos = [];
        edicao = null;
        cartao.hidden = true;
    }

    novo.addEventListener("click", () => abrirFormulario(null));

    cancelar.addEventListener("click", fecharFormulario);

    elemento("btn-verificado-hoje").addEventListener("click", () => {
        campos.verificado_em.value = hoje();
    });

    function lerFormulario() {

        const texto = campo => campo.value.trim() || null;

        const dados = {
            nome: campos.nome.value.trim().replace(/\s+/g, " "),
            quantidade: Number(campos.quantidade.value),
            status: campos.status.value,
            condicao: texto(campos.condicao),
            verificado_em: campos.verificado_em.value,
            observacoes: texto(campos.observacoes),
            fotos: fotos.map(f => f.caminho)
        };

        if (!dados.nome) return { falha: "Informe o nome do equipamento." };

        if (!Number.isInteger(dados.quantidade) ||
            dados.quantidade < 1 || dados.quantidade > 999) {
            return { falha: "Informe uma quantidade de 1 a 999." };
        }

        if (!dados.verificado_em || dados.verificado_em > hoje()) {
            return { falha: "Informe a data da última verificação, até hoje." };
        }

        return { dados };
    }

    // GRAVAR. Lança o erro do Supabase.

    async function enviarFotos() {

        for (const foto of fotos.filter(f => !f.enviada)) {

            const { error } = await supabase.storage
                .from(PASTA_FOTOS_LIMPEZA)
                .upload(foto.caminho, foto.blob, {
                    contentType: "image/jpeg",
                    upsert: false,
                    cacheControl: "3600"
                });

            // Já estava lá (envio anterior sem resposta): segue
            const repetida = error &&
                (String(error.statusCode || error.status) === "409" ||
                    /exists|duplicate/i.test(error.message || ""));

            if (error && !repetida) {
                throw {
                    message: error.message,
                    code: String(error.statusCode || error.status || "")
                };
            }

            foto.enviada = true;
        }
    }

    async function alterar(id, dados) {

        const { data, error } = await supabase
            .from("limpeza_equipamentos")
            .update(dados)
            .eq("id", id)
            .select("id");

        if (error) throw error;

        // Sem erro e sem linha: a regra do banco não deixou alterar
        if (!data?.length) throw { code: "42501", message: "sem permissão" };
    }

    async function cadastrar(id, dados) {

        const { error } = await supabase
            .from("limpeza_equipamentos")
            .insert({ id, condominio_id: condominioId, ...dados });

        // Já gravado numa tentativa sem resposta: atualiza com o atual
        if (error?.code === "23505") return alterar(id, dados);

        if (error) throw error;
    }

    function motivoFalha(error) {

        console.warn("Equipamento não gravado:", error?.message);

        if (!error?.code) {
            return "Sem internet: nada foi salvo. Tente de novo quando a conexão voltar.";
        }

        return ["42501", "403"].includes(error.code)
            ? "Seu perfil não tem permissão para alterar os equipamentos."
            : "O servidor não aceitou os dados.";
    }

    formulario.addEventListener("submit", async evento => {

        evento.preventDefault();

        if (ocupado || !edicao) return;

        const { dados, falha } = lerFormulario();

        if (falha) {
            mostrarMensagem(erroFormulario, falha, "erro");
            return;
        }

        const { id, existente } = edicao;

        ocupado = true;
        atualizarFormulario();
        mostrarMensagem(erroFormulario, "Salvando...", "aviso");

        try {

            await enviarFotos();

            await (existente ? alterar(id, dados) : cadastrar(id, dados));

        } catch (error) {

            mostrarMensagem(erroFormulario, motivoFalha(error), "erro");

            return;

        } finally {

            ocupado = false;
            atualizarFormulario();
        }

        fecharFormulario();

        aberto = id;
        filtro = null;

        await atualizar();

        mostrarMensagem(mensagem,
            `Equipamento ${existente ? "atualizado" : "cadastrado"}: ${dados.nome}.`,
            "sucesso");
    });

    async function alternar(e) {

        if (ocupado) return;

        if (e.ativo && !confirm(`Desativar ${e.nome}?\n\n` +
            "Ele continua na lista, marcado como desativado, e pode ser reativado.")) return;

        ocupado = true;

        try {

            await alterar(e.id, { ativo: !e.ativo });

        } catch (error) {

            mostrarMensagem(mensagem, motivoFalha(error), "erro");

            return;

        } finally {

            ocupado = false;
        }

        if (edicao?.id === e.id) fecharFormulario();

        await atualizar();

        mostrarMensagem(mensagem,
            `Equipamento ${e.ativo ? "desativado" : "reativado"}: ${e.nome}.`, "sucesso");
    }

    // LISTA

    function criarEquipamento(e) {

        const secao = criar("article", "", "acordeao-grupo");
        secao.dataset.equipamento = e.id;
        secao.classList.toggle("desativado", !e.ativo);

        const painel = criar("div", "", "acordeao-painel limpeza-detalhes");
        painel.id = `equipamento-${e.id}`;

        const cabecalho = criar("button", "", "acordeao-cabecalho");
        cabecalho.type = "button";
        cabecalho.setAttribute("aria-controls", painel.id);

        const titulo = criar("span", "", "acordeao-titulo");
        titulo.append(
            criar("span", e.nome),
            criar("small", `Quantidade: ${e.quantidade} · ` +
                `Verificado em ${formatarDia(e.verificado_em)}`)
        );

        const seta = criar("span", "", "acordeao-seta");
        seta.setAttribute("aria-hidden", "true");

        cabecalho.append(titulo, e.ativo
            ? criar("span", SITUACOES[e.status], `equipamento-situacao ${e.status}`)
            : criar("span", "Desativado", "equipamento-situacao"), seta);

        const dados = criar("dl", "", "limpeza-dados");

        [
            ["Situação", SITUACOES[e.status]],
            ["Quantidade", String(e.quantidade)],
            ["Última verificação", formatarDia(e.verificado_em)],
            ["Condição", e.condicao || "Não informada"],
            ["Atualizado por", `${e.atualizado_por_nome || "Usuário"}, em ` +
                new Date(e.atualizado_em).toLocaleDateString("pt-BR")],
            ["Observações", e.observacoes || "Sem observações"]
        ].forEach(([nome, valor]) => {
            const par = criar("div");
            par.append(criar("dt", nome), criar("dd", valor));
            dados.append(par);
        });

        const grade = criar("div", "", "manutencao-fotos-grade");

        painel.append(dados, criar("h4", `Fotos (${e.fotos.length})`), e.fotos.length
            ? grade : criar("p", "Nenhuma foto.", "historico-aviso"));

        if (podeEditar) {

            const acoes = criar("div", "", "materiais-rodape-acoes solicitacao-acoes");

            const botao = (texto, acao) => {
                const b = criar("button", texto, "btn-secundario");
                b.type = "button";
                b.addEventListener("click", acao);
                acoes.append(b);
            };

            botao("Editar", () => abrirFormulario(e));
            botao(e.ativo ? "Desativar" : "Reativar", () => alternar(e));

            painel.append(acoes);
        }

        function abrir(mostrar) {

            painel.hidden = !mostrar;
            secao.classList.toggle("aberto", mostrar);
            cabecalho.setAttribute("aria-expanded", String(mostrar));

            if (mostrar && e.fotos.length) {
                // Fotos trocadas na edição: chave nova, links novos
                mostrarFotos({ id: e.fotos.join(), fotos: e.fotos, titulo: e.nome }, grade);
            }
        }

        abrir(e.id === aberto);

        cabecalho.addEventListener("recolher", () => abrir(false));

        cabecalho.addEventListener("click", () => {

            const mostrar = painel.hidden;

            lista.querySelector(".acordeao-cabecalho[aria-expanded=true]")
                ?.dispatchEvent(new Event("recolher"));

            aberto = mostrar ? e.id : null;

            abrir(mostrar);
        });

        secao.append(cabecalho, painel);

        return secao;
    }

    function renderizar() {

        const ativos = equipamentos.filter(e => e.ativo);

        // Legenda com a contagem: tocar filtra, tocar de novo mostra todos
        legenda.replaceChildren(...Object.entries(SITUACOES).map(([id, nome]) => {

            const total = ativos.filter(e => e.status === id).length;

            const b = criar("button", `${nome} (${total})`, id);
            b.type = "button";
            b.setAttribute("aria-pressed", String(filtro === id));

            b.addEventListener("click", () => {
                filtro = filtro === id ? null : id;
                renderizar();
                legenda.querySelector(`.${id}`).focus();
            });

            const item = criar("li");
            item.append(b);

            return item;
        }));

        // Desativados no fim da lista
        const visiveis = filtro
            ? ativos.filter(e => e.status === filtro)
            : [...ativos, ...equipamentos.filter(e => !e.ativo)];

        lista.classList.toggle("seletor-equipamento", visiveis.length > 0);

        lista.replaceChildren(...(visiveis.length
            ? visiveis.map(criarEquipamento)
            : [criar("p", equipamentos.length
                ? "Nenhum equipamento nesta situação."
                : "Nenhum equipamento cadastrado ainda.", "historico-aviso")]));
    }

    async function atualizar() {

        const { data, error } = await supabase
            .from("limpeza_equipamentos")
            .select("id, nome, quantidade, status, condicao, observacoes, fotos, " +
                "verificado_em, ativo, atualizado_em, atualizado_por_nome")
            .eq("condominio_id", condominioId)
            .order("nome")
            .order("id");

        if (!modulo.isConnected) return;

        podeEditar = !error && PERFIS_EDICAO.includes(vinculo.perfil);

        novo.hidden = !podeEditar;

        if (error) {

            console.warn("Equipamentos não carregados:", error.message);

            lista.replaceChildren(criar("p",
                ["42P01", "PGRST205"].includes(error.code)
                    ? "Controle indisponível: falta executar o script 18 no Supabase."
                    : "Não foi possível carregar os equipamentos. Verifique a internet.",
                "historico-aviso"));

            return;
        }

        equipamentos = data;

        renderizar();
    }

    await atualizar();
}
