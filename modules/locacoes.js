
import { supabase } from "../services/supabase.js";

import {
    obterEstrutura,
    obterChecklist
} from "./vistorias-estrutura.js";

// SMARTCONDO - VERSÁTIL SISTEMAS
// MÓDULO DE LOCAÇÕES - ESPAÇO GOURMET E CHURRASQUEIRA
//
// Fluxo (cada passo é conferido pelo banco, script 09):
//   1. Registrar a locação ............ Aguardando entrega
//   2. Vistoria de entrega + chave .... Em utilização
//      (passou do horário da reserva: Aguardando devolução)
//   3. Vistoria de devolução + chave .. Finalizada (com ou sem
//                                       irregularidades)
//   Antes da entrega a locação pode ser cancelada (com motivo).
//
// O inventário é o mesmo das vistorias de rotina; cada entrega
// e devolução guarda a sua própria cópia dos itens conferidos.

const ESPACOS = {
    gourmet: { nome: "Espaço Gourmet", ambientes: ["salao-gourmet"] },
    churrasqueira: { nome: "Churrasqueira", ambientes: ["churrasqueira"] },
    ambos: {
        nome: "Espaço Gourmet + Churrasqueira",
        ambientes: ["salao-gourmet", "churrasqueira"]
    }
};

const STATUS = {
    aguardando_entrega: { nome: "Aguardando entrega", classe: "selo-aguardando" },
    em_utilizacao: { nome: "Em utilização", classe: "selo-uso" },
    aguardando_devolucao: { nome: "Aguardando devolução", classe: "selo-urgente" },
    finalizada: { nome: "Finalizada sem irregularidades", classe: "selo-ok" },
    finalizada_irregular: { nome: "Finalizada com irregularidades", classe: "selo-irregular" },
    cancelada: { nome: "Cancelada", classe: "selo-cancelada" }
};

const RESULTADOS = {
    ok: "OK",
    avaria: "Avaria",
    faltando: "Faltando",
    na: "Não verificado"
};

const DUAS_HORAS = 2 * 60 * 60 * 1000;
const DOIS_DIAS = 2 * 24 * 60 * 60 * 1000;

// Identificador único (também funciona fora de https)
function gerarId() {

    if (typeof crypto.randomUUID === "function") return crypto.randomUUID();

    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map(x => x.toString(16).padStart(2, "0")).join("");

    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-` +
        `${h.slice(16, 20)}-${h.slice(20)}`;
}

// Status mostrado na tela: em uso depois do horário = aguardando devolução
export function statusEfetivo(l, agora = Date.now()) {

    if (l.status === "em_utilizacao" && new Date(l.reserva_fim).getTime() < agora) {
        return "aguardando_devolucao";
    }

    return l.status;
}

// Itens com problema novo na devolução (mesma regra do banco)
export function problemasNovos(entrega, devolucao) {

    const naEntrega = new Set(
        (entrega || [])
            .filter(i => i.status === "irregular")
            .map(i => `${i.ambiente}|${i.id}|${i.tipo || ""}`)
    );

    return (devolucao || []).filter(i =>
        i.status === "irregular" &&
        !naEntrega.has(`${i.ambiente}|${i.id}|${i.tipo || ""}`)
    );
}

const apenasDigitos = texto => String(texto || "").replace(/\D/g, "");

function formatarTelefone(digitos) {

    const d = apenasDigitos(digitos);

    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;

    return d;
}

// Número para o link do WhatsApp (DDI 55 quando faltar)
const numeroWhatsapp = digitos => {

    const d = apenasDigitos(digitos);

    return d.length <= 11 ? `55${d}` : d;
};

function mensagemErro(error) {

    const texto = String(error?.message || "");

    if (error?.code === "42P01" || error?.code === "PGRST205" ||
        error?.code === "PGRST202") {
        return "Locações ainda não ativadas: rode o script 09 no Supabase.";
    }

    if (error?.code === "23P01") {
        return "Já existe uma locação deste espaço nesse horário.";
    }

    if (error?.code === "42501" || texto.includes("LOCACAO_SEM_PERMISSAO")) {
        return "Sem permissão para esta ação.";
    }

    if (texto.includes("LOCACAO_ETAPA_INVALIDA")) {
        return "Esta locação mudou de etapa em outro aparelho. A lista foi atualizada.";
    }

    if (!navigator.onLine || !error?.code) {
        return "Sem conexão com a internet. Os dados continuam na tela: tente de novo.";
    }

    return `Não foi possível salvar (código ${error.code}).`;
}

export async function iniciarLocacoes(vinculo) {

    const modulo = document.getElementById("modulo-locacoes");

    if (!modulo || !vinculo?.condominio_id) return;

    const condominioId = vinculo.condominio_id;
    const nomeCondominio = vinculo.condominios?.nome || "";

    // Registram: administrador e zelador. Administração só consulta.
    // (as mesmas regras são aplicadas no banco)
    const podeRegistrar = ["administrador", "zelador"].includes(vinculo.perfil);

    const elemento = id => modulo.querySelector(`#${id}`);

    const formatarData = valor =>
        new Date(valor).toLocaleString("pt-BR", {
            dateStyle: "short",
            timeStyle: "short"
        });

    function periodo(l) {

        const inicio = new Date(l.reserva_inicio);
        const fim = new Date(l.reserva_fim);

        const horaFim = fim.toLocaleTimeString("pt-BR", {
            hour: "2-digit", minute: "2-digit"
        });

        return inicio.toDateString() === fim.toDateString()
            ? `${formatarData(inicio)} às ${horaFim}`
            : `${formatarData(inicio)} até ${formatarData(fim)}`;
    }

    function criarTexto(tag, texto, classe) {

        const el = document.createElement(tag);

        el.textContent = texto;

        if (classe) el.className = classe;

        return el;
    }

    function criarBotao(texto, classe, acao) {

        const botao = criarTexto("button", texto, classe);

        botao.type = "button";
        botao.addEventListener("click", acao);

        return botao;
    }

    // INVENTÁRIO (o mesmo das vistorias de rotina)

    const estrutura = await obterEstrutura(condominioId);

    const ambientes = new Map(
        estrutura.flatMap(andar => andar.ambientes.map(a => [a.id, { ...a, andar }]))
    );

    // DADOS

    let locacoes = [];
    let erroCarregamento = null;

    async function carregarLocacoes() {

        const { data, error } = await supabase
            .from("locacoes")
            .select("*")
            .eq("condominio_id", condominioId)
            .order("reserva_inicio", { ascending: false })
            .limit(500);

        if (error) {
            console.error("Erro ao carregar locações:", error);
            erroCarregamento = mensagemErro(error);
            locacoes = [];
            return;
        }

        erroCarregamento = null;
        locacoes = data || [];
    }

    // AVISO NO TOPO

    const aviso = elemento("aviso-locacao");

    function mostrarAviso(texto, tipo, extra) {

        aviso.className = `aviso-vistoria aviso-${tipo}`;
        aviso.replaceChildren(criarTexto("p", texto));

        if (extra) aviso.append(extra);

        aviso.hidden = false;
        aviso.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }

    // WHATSAPP DO MORADOR (manual: abre a conversa com o texto pronto)

    function linhasItens(itens, titulo) {

        const problemas = (itens || []).filter(i => i.status === "irregular");

        if (!problemas.length) return [`${titulo}: tudo OK.`];

        return [
            `${titulo}:`,
            ...problemas.map(i =>
                `- ${i.item} (${RESULTADOS[i.tipo] || "Irregular"})${i.obs ? `: ${i.obs}` : ""}`)
        ];
    }

    function criarLinkMorador(l) {

        const espaco = ESPACOS[l.espaco]?.nome || l.espaco;

        const linhas = [
            "*SmartCondo - Locação de área de lazer*",
            "",
            `*${espaco}*`,
            `Morador: ${l.morador_nome} (unidade ${l.unidade})`,
            `Reserva: ${periodo(l)}`
        ];

        if (l.entrega_em) {
            linhas.push("", `Entrega da chave: ${formatarData(l.entrega_em)}`,
                ...linhasItens(l.entrega_itens, "Conferência na entrega"));
            if (l.entrega_obs) linhas.push(`Obs.: ${l.entrega_obs}`);
        }

        if (l.devolucao_em) {

            const novos = problemasNovos(l.entrega_itens, l.devolucao_itens);

            linhas.push("", `Devolução da chave: ${formatarData(l.devolucao_em)}`);

            if (novos.length) {
                linhas.push("Problemas novos na devolução:",
                    ...novos.map(i => `- ${i.item} (${RESULTADOS[i.tipo] || "Irregular"})` +
                        `${i.obs ? `: ${i.obs}` : ""}`));
            } else {
                linhas.push("Devolução sem irregularidades.");
            }

            if (l.devolucao_obs) linhas.push(`Obs.: ${l.devolucao_obs}`);
        }

        const link = criarTexto("a", "WhatsApp do morador", "btn-whatsapp");

        link.href = `https://wa.me/${numeroWhatsapp(l.telefone)}` +
            `?text=${encodeURIComponent(linhas.join("\n"))}`;
        link.target = "_blank";
        link.rel = "noopener noreferrer";

        return link;
    }

    // INDICADORES

    function atualizarIndicadores() {

        const agora = Date.now();
        const contar = s => locacoes.filter(l => statusEfetivo(l, agora) === s).length;

        const erro = Boolean(erroCarregamento);
        const valor = n => (erro ? "—" : String(n));

        elemento("ind-aguardando-entrega").textContent = valor(contar("aguardando_entrega"));
        elemento("ind-em-utilizacao").textContent = valor(contar("em_utilizacao"));
        elemento("ind-aguardando-devolucao").textContent = valor(contar("aguardando_devolucao"));

        const sem = contar("finalizada");
        const com = contar("finalizada_irregular");

        elemento("ind-finalizadas").textContent = valor(sem + com);
        elemento("ind-finalizadas-detalhe").textContent = erro
            ? "Sem e com irregularidades"
            : `${sem} sem e ${com} com irregularidades`;
    }

    // CARTÃO DE UMA LOCAÇÃO

    function resumoItens(itens) {

        const problemas = (itens || []).filter(i => i.status === "irregular").length;
        const naoVerificados = (itens || []).filter(i => i.status === "na").length;

        const partes = [problemas
            ? `${problemas} ${problemas === 1 ? "item com problema" : "itens com problema"}`
            : "tudo OK"];

        if (naoVerificados) {
            partes.push(`${naoVerificados} não ${naoVerificados === 1 ? "verificado" : "verificados"}`);
        }

        return partes.join(", ");
    }

    // Comparação entrega × devolução, item a item
    function criarDetalhes(l) {

        const bloco = document.createElement("div");
        bloco.className = "locacao-detalhes";

        const devolucao = new Map(
            (l.devolucao_itens || []).map(i => [`${i.ambiente}|${i.id}`, i])
        );

        const novos = new Set(
            problemasNovos(l.entrega_itens, l.devolucao_itens)
                .map(i => `${i.ambiente}|${i.id}`)
        );

        const situacao = i => !i ? "—"
            : i.status === "irregular"
                ? `${RESULTADOS[i.tipo] || "Irregular"}${i.obs ? `: ${i.obs}` : ""}`
                : RESULTADOS[i.status] || i.status;

        const tabela = document.createElement("table");
        tabela.className = "tabela-comparacao";

        const cabecalho = tabela.createTHead().insertRow();
        ["Item", "Entrega", "Devolução"].forEach(t => {
            const th = document.createElement("th");
            th.textContent = t;
            cabecalho.append(th);
        });

        const corpo = tabela.createTBody();

        let ambienteAtual = null;

        (l.entrega_itens || []).forEach(i => {

            if (i.ambiente !== ambienteAtual && ESPACOS[l.espaco]?.ambientes.length > 1) {

                ambienteAtual = i.ambiente;

                const linha = corpo.insertRow();
                const celula = linha.insertCell();

                celula.colSpan = 3;
                celula.className = "linha-ambiente";
                celula.textContent = ambientes.get(i.ambiente)?.nome || i.ambiente;
            }

            const chave = `${i.ambiente}|${i.id}`;
            const linha = corpo.insertRow();

            if (novos.has(chave)) linha.className = "linha-problema-novo";

            linha.insertCell().textContent = i.qtd ? `${i.item} (${i.qtd})` : i.item;
            linha.insertCell().textContent = situacao(i);
            linha.insertCell().textContent = l.devolucao_itens
                ? situacao(devolucao.get(chave)) : "—";
        });

        bloco.append(tabela);

        if (novos.size) {
            bloco.append(criarTexto("p",
                "Linhas destacadas: problema novo encontrado na devolução.",
                "registro-obs"));
        }

        return bloco;
    }

    function criarCartao(l) {

        const status = statusEfetivo(l);
        const info = STATUS[status] || { nome: status, classe: "selo" };

        const card = document.createElement("article");
        card.className = `vistoria-registro locacao-card status-${status}`;
        card.dataset.locacao = l.id;

        const topo = document.createElement("div");
        topo.className = "registro-topo";

        const titulo = document.createElement("div");
        titulo.append(
            criarTexto("strong", ESPACOS[l.espaco]?.nome || l.espaco),
            criarTexto("small", periodo(l))
        );

        topo.append(titulo, criarTexto("span", info.nome, `selo ${info.classe}`));
        card.append(topo);

        card.append(
            criarTexto("p", `Morador: ${l.morador_nome} · Unidade ${l.unidade}`, "locacao-linha"),
            criarTexto("p", `Telefone: ${formatarTelefone(l.telefone)}`, "locacao-linha")
        );

        if (l.observacao) card.append(criarTexto("p", `Obs.: ${l.observacao}`, "registro-obs"));

        card.append(criarTexto("small",
            `Registrada por ${l.criado_por_nome} em ${formatarData(l.criado_em)}`,
            "locacao-meta"));

        if (l.entrega_em) {
            card.append(criarTexto("p",
                `Entrega: ${formatarData(l.entrega_em)} por ${l.entrega_por_nome} · ` +
                resumoItens(l.entrega_itens), "locacao-etapa"));
        }

        if (l.devolucao_em) {

            const novos = l.irregularidades ||
                problemasNovos(l.entrega_itens, l.devolucao_itens).length;

            card.append(criarTexto("p",
                `Devolução: ${formatarData(l.devolucao_em)} por ${l.devolucao_por_nome} · ` +
                (novos
                    ? `${novos} ${novos === 1 ? "problema novo" : "problemas novos"}`
                    : "sem problemas novos"),
                novos ? "locacao-etapa etapa-problema" : "locacao-etapa"));

            if (l.chamado_id) {
                card.append(criarTexto("p", "Manutenção aberta em Manutenções", "registro-chamado"));
            }
        }

        if (l.status === "cancelada") {
            card.append(criarTexto("p",
                `Cancelada em ${formatarData(l.cancelado_em)} por ${l.cancelado_por_nome || "—"}` +
                `. Motivo: ${l.cancelado_motivo || "—"}`, "registro-obs"));
        }

        // AÇÕES

        const acoes = document.createElement("div");
        acoes.className = "registro-acoes";

        if (podeRegistrar && l.status === "aguardando_entrega") {

            acoes.append(
                criarBotao("Vistoria de entrega", "btn-primario btn-entrega",
                    () => abrirVistoria(l, "entrega")),
                criarBotao("Cancelar locação", "btn-secundario btn-cancelar-locacao",
                    evento => cancelarLocacao(l, evento.currentTarget))
            );
        }

        if (podeRegistrar && l.status === "em_utilizacao") {
            acoes.append(criarBotao("Vistoria de devolução", "btn-primario btn-devolucao",
                () => abrirVistoria(l, "devolucao")));
        }

        if (l.entrega_itens) {

            const detalhes = criarDetalhes(l);
            detalhes.hidden = true;

            const ver = criarBotao("Ver itens conferidos", "btn-secundario btn-ver-itens", () => {
                detalhes.hidden = !detalhes.hidden;
                ver.textContent = detalhes.hidden ? "Ver itens conferidos" : "Ocultar itens";
                ver.setAttribute("aria-expanded", String(!detalhes.hidden));
            });

            ver.setAttribute("aria-expanded", "false");

            acoes.append(ver,
                criarBotao("Imprimir termo", "btn-secundario btn-imprimir",
                    () => imprimirTermo(l)));

            if (podeRegistrar) acoes.append(criarLinkMorador(l));

            card.append(acoes, detalhes);

        } else if (acoes.childElementCount) {

            card.append(acoes);
        }

        return card;
    }

    // LISTAS

    function estadoVazio(icone, titulo, texto) {

        const div = document.createElement("div");
        div.className = "estado-vazio";
        div.append(criarTexto("span", icone), criarTexto("h3", titulo));
        if (texto) div.append(criarTexto("p", texto));

        return div;
    }

    function renderizar() {

        atualizarIndicadores();

        const listaAtivas = elemento("lista-locacoes-ativas");
        const listaHistorico = elemento("lista-locacoes-historico");

        if (erroCarregamento) {
            listaAtivas.replaceChildren(criarTexto("p", erroCarregamento, "mensagem-erro"));
            listaHistorico.replaceChildren();
            elemento("contador-historico-locacoes").textContent = "";
            return;
        }

        const ativas = locacoes
            .filter(l => ["aguardando_entrega", "em_utilizacao"].includes(l.status))
            .sort((a, b) => new Date(a.reserva_inicio) - new Date(b.reserva_inicio));

        const historico = locacoes
            .filter(l => !["aguardando_entrega", "em_utilizacao"].includes(l.status))
            .sort((a, b) => new Date(b.reserva_inicio) - new Date(a.reserva_inicio));

        listaAtivas.replaceChildren(...(ativas.length
            ? ativas.map(criarCartao)
            : [estadoVazio("⇄", "Nenhuma reserva em andamento",
                podeRegistrar ? "Toque em “+ Nova locação” para registrar." : "")]));

        listaHistorico.replaceChildren(...(historico.length
            ? historico.map(criarCartao)
            : [criarTexto("p", "Nenhuma locação finalizada ou cancelada.", "registro-obs")]));

        elemento("contador-historico-locacoes").textContent =
            `${historico.length} ${historico.length === 1 ? "registro" : "registros"}`;
    }

    async function recarregar() {

        await carregarLocacoes();

        if (modulo.isConnected) renderizar();
    }

    // NOVA LOCAÇÃO

    const dialogoNova = elemento("dialogo-nova-locacao");
    const formNova = elemento("form-nova-locacao");
    const mensagemNova = elemento("mensagem-nova-locacao");
    const botaoSalvarNova = elemento("btn-salvar-nova-locacao");

    let idLocalNova = null;

    // Valor para <input type="datetime-local"> no horário do aparelho
    const paraCampo = data => {
        const d = new Date(data.getTime() - data.getTimezoneOffset() * 60000);
        return d.toISOString().slice(0, 16);
    };

    function abrirNovaLocacao() {

        if (!podeRegistrar) return;

        formNova.reset();
        mensagemNova.textContent = "";
        idLocalNova = gerarId();

        const inicio = new Date();
        inicio.setMinutes(0, 0, 0);
        inicio.setHours(inicio.getHours() + 1);

        elemento("locacao-inicio").value = paraCampo(inicio);
        elemento("locacao-fim").value = paraCampo(new Date(inicio.getTime() + 4 * 60 * 60 * 1000));

        botaoSalvarNova.disabled = false;
        dialogoNova.showModal();
    }

    function fecharNovaLocacao() {

        if (dialogoNova.open) dialogoNova.close();
    }

    elemento("btn-nova-locacao").addEventListener("click", abrirNovaLocacao);
    elemento("btn-fechar-nova-locacao").addEventListener("click", fecharNovaLocacao);
    elemento("btn-cancelar-nova-locacao").addEventListener("click", fecharNovaLocacao);

    function erroNova(texto, campo) {

        mensagemNova.textContent = texto;
        campo?.focus();
    }

    formNova.addEventListener("submit", async evento => {

        evento.preventDefault();

        if (!podeRegistrar || botaoSalvarNova.disabled) return;

        const espaco = formNova.querySelector('input[name="espaco"]:checked')?.value;
        const morador = elemento("locacao-morador").value.trim();
        const unidade = elemento("locacao-unidade").value.trim();
        const telefone = apenasDigitos(elemento("locacao-telefone").value);
        const inicioTexto = elemento("locacao-inicio").value;
        const fimTexto = elemento("locacao-fim").value;

        if (!espaco) return erroNova("Escolha o espaço.",
            formNova.querySelector('input[name="espaco"]'));

        if (morador.length < 2) return erroNova("Informe o nome do morador.",
            elemento("locacao-morador"));

        if (!unidade) return erroNova("Informe o apartamento / unidade.",
            elemento("locacao-unidade"));

        if (telefone.length < 10 || telefone.length > 13) {
            return erroNova("Telefone inválido: informe com DDD (10 ou 11 números).",
                elemento("locacao-telefone"));
        }

        const inicio = new Date(inicioTexto);
        const fim = new Date(fimTexto);

        if (!inicioTexto || Number.isNaN(inicio.getTime())) {
            return erroNova("Informe o início da reserva.", elemento("locacao-inicio"));
        }

        if (!fimTexto || Number.isNaN(fim.getTime())) {
            return erroNova("Informe o término da reserva.", elemento("locacao-fim"));
        }

        if (fim <= inicio) {
            return erroNova("O término precisa ser depois do início.", elemento("locacao-fim"));
        }

        if (fim - inicio > DOIS_DIAS) {
            return erroNova("A reserva pode durar no máximo 2 dias.", elemento("locacao-fim"));
        }

        if (fim.getTime() < Date.now() - DUAS_HORAS) {
            return erroNova("Esta reserva já terminou. Confira a data.", elemento("locacao-inicio"));
        }

        botaoSalvarNova.disabled = true;
        botaoSalvarNova.textContent = "Registrando...";
        mensagemNova.textContent = "";

        const { error } = await supabase.from("locacoes").insert({
            condominio_id: condominioId,
            id_local: idLocalNova,
            espaco,
            morador_nome: morador,
            unidade,
            telefone,
            reserva_inicio: inicio.toISOString(),
            reserva_fim: fim.toISOString(),
            observacao: elemento("locacao-observacao").value.trim() || null
        });

        botaoSalvarNova.textContent = "Registrar locação";

        // 23505 = já gravada (envio repetido)
        if (error && error.code !== "23505") {

            // Conflito de horário é uma recusa esperada, não uma falha
            if (error.code !== "23P01") console.error("Erro ao registrar locação:", error);

            botaoSalvarNova.disabled = false;
            mensagemNova.textContent = mensagemErro(error);

            return;
        }

        fecharNovaLocacao();

        await recarregar();

        mostrarAviso(
            `Locação registrada: ${ESPACOS[espaco].nome}, ${morador} (unidade ${unidade}). ` +
            "Próximo passo: vistoria de entrega com o morador.",
            "sucesso"
        );
    });

    // CANCELAR (antes da entrega)

    async function cancelarLocacao(l, botao) {

        const motivo = (prompt(
            `Cancelar a locação de ${l.morador_nome}?\n\nInforme o motivo:`
        ) || "").trim();

        if (!motivo) return;

        if (motivo.length < 3) {
            alert("Escreva um motivo com pelo menos 3 letras.");
            return;
        }

        botao.disabled = true;

        const { error } = await supabase.rpc("cancelar_locacao", {
            p_locacao: l.id,
            p_motivo: motivo.slice(0, 500)
        });

        if (error) {

            console.error("Erro ao cancelar locação:", error);

            if (botao.isConnected) botao.disabled = false;

            mostrarAviso(mensagemErro(error), "erro");

            await recarregar();

            return;
        }

        await recarregar();

        mostrarAviso("Locação cancelada. O horário ficou livre.", "info");
    }

    // VISTORIA DE ENTREGA / DEVOLUÇÃO

    const dialogoVistoria = elemento("dialogo-vistoria-locacao");
    const formVistoria = elemento("form-vistoria-locacao");
    const areaItens = elemento("itens-vistoria-locacao");
    const mensagemVistoria = elemento("mensagem-vistoria-locacao");
    const botaoSalvarVistoria = elemento("btn-salvar-vistoria-locacao");
    const confirmaChave = elemento("confirma-chave-locacao");
    const blocoIrregular = elemento("locacao-irregular");

    // { locacao, modo, itens: [{ ambiente, item }], chamadoCriado }
    let vistoriaAtual = null;
    let contadorCampos = 0;

    function situacaoNaEntrega(l, ambiente, id) {

        const i = (l.entrega_itens || []).find(e => e.ambiente === ambiente && e.id === id);

        if (!i) return null;

        return i.status === "irregular"
            ? `Na entrega: ${RESULTADOS[i.tipo] || "Irregular"}${i.obs ? ` (${i.obs})` : ""}`
            : `Na entrega: ${RESULTADOS[i.status] || i.status}`;
    }

    function criarItem(l, modo, ambienteId, item) {

        const indice = contadorCampos++;

        const li = document.createElement("li");
        li.className = "check-item";
        li.dataset.ambiente = ambienteId;
        li.dataset.item = item.id;
        li.dataset.indice = indice;

        const grupo = document.createElement("fieldset");
        grupo.append(criarTexto("legend", item.nome));

        const info = document.createElement("div");
        info.className = "check-info";

        if (item.qtd) info.append(criarTexto("small", `Qtd.: ${item.qtd}`, "check-qtd"));
        if (item.verificar) info.append(criarTexto("small", item.verificar));

        if (modo === "devolucao") {
            const naEntrega = situacaoNaEntrega(l, ambienteId, item.id);
            if (naEntrega) info.append(criarTexto("small", naEntrega, "na-entrega"));
        }

        const valores = ["ok", "avaria", ...(item.faltando ? ["faltando"] : []), "na"];

        const opcoes = document.createElement("div");
        opcoes.className = `check-opcoes opcoes-${valores.length}`;

        valores.forEach(valor => {

            const label = document.createElement("label");
            label.className = `opcao-${valor}`;

            const radio = document.createElement("input");
            radio.type = "radio";
            radio.name = `loc-item-${indice}`;
            radio.value = valor;

            label.append(radio, criarTexto("span", RESULTADOS[valor]));
            opcoes.append(label);
        });

        const detalhes = document.createElement("div");
        detalhes.className = "check-detalhes";
        detalhes.hidden = true;

        const obs = document.createElement("textarea");
        obs.className = "check-obs";
        obs.rows = 2;
        obs.maxLength = 300;
        obs.setAttribute("aria-label", `Observação: ${item.nome}`);

        detalhes.append(obs);

        grupo.append(info, opcoes, detalhes);

        grupo.addEventListener("change", () => {

            const valor = li.querySelector(".check-opcoes input:checked")?.value || "";

            li.classList.toggle("marcado", Boolean(valor));
            detalhes.hidden = valor !== "avaria" && valor !== "faltando";
            obs.placeholder = valor === "faltando"
                ? "O que está faltando? (ex.: 1 cadeira)"
                : "Descreva a avaria";

            atualizarBlocoIrregular();
        });

        li.append(grupo);

        return li;
    }

    function abrirVistoria(l, modo) {

        if (!podeRegistrar) return;

        const espaco = ESPACOS[l.espaco];

        vistoriaAtual = { locacao: l, modo, itens: [], chamadoCriado: null };
        contadorCampos = 0;

        formVistoria.reset();
        mensagemVistoria.textContent = "";

        const entrega = modo === "entrega";

        elemento("titulo-vistoria-locacao").textContent =
            entrega ? "Vistoria de entrega" : "Vistoria de devolução";

        elemento("subtitulo-vistoria-locacao").textContent =
            `${espaco.nome} · ${l.morador_nome} (unidade ${l.unidade}) · ${periodo(l)}`;

        elemento("ajuda-vistoria-locacao").textContent = entrega
            ? "Faça a conferência junto com o morador antes de entregar a chave. " +
              "Data, hora e responsável são gravados automaticamente."
            : "Confira com o morador na devolução. Cada item mostra como estava na " +
              "entrega: o que piorou é registrado como problema novo da locação.";

        elemento("texto-chave-locacao").textContent = entrega
            ? "Chave entregue ao morador"
            : "Chave devolvida pelo morador";

        botaoSalvarVistoria.textContent = entrega ? "Confirmar entrega" : "Confirmar devolução";

        const secoes = espaco.ambientes.map(ambienteId => {

            const ambiente = ambientes.get(ambienteId);

            const secao = document.createElement("section");
            secao.className = "secao-ambiente";

            secao.append(criarTexto("h3", ambiente?.nome || ambienteId));

            if (ambiente?.detalhe) secao.append(criarTexto("p", ambiente.detalhe, "registro-obs"));

            const lista = document.createElement("ol");
            lista.className = "checklist";

            obterChecklist(ambiente || { itens: [] }).forEach(item => {
                vistoriaAtual.itens.push({ ambiente: ambienteId, item });
                lista.append(criarItem(l, modo, ambienteId, item));
            });

            secao.append(lista);

            return secao;
        });

        areaItens.replaceChildren(...secoes);

        blocoIrregular.hidden = true;
        botaoSalvarVistoria.disabled = false;

        dialogoVistoria.showModal();
        dialogoVistoria.querySelector(".dialogo-corpo").scrollTop = 0;
    }

    function lerRespostas() {

        return [...areaItens.querySelectorAll(".check-item")].map(li => ({
            li,
            ...vistoriaAtual.itens[li.dataset.indice],
            valor: li.querySelector(".check-opcoes input:checked")?.value || null,
            obs: li.querySelector(".check-obs").value.trim()
        }));
    }

    function montarItens(respostas) {

        return respostas.map(({ ambiente, item, valor, obs }) => {

            const registro = { ambiente, id: item.id, item: item.nome };

            if (item.qtd) registro.qtd = item.qtd;
            if (item.categoria) registro.categoria = item.categoria;

            if (valor === "ok" || valor === "na") {
                registro.status = valor;
            } else {
                registro.status = "irregular";
                registro.tipo = valor;
                registro.obs = obs;
            }

            return registro;
        });
    }

    // Na devolução: mostra a opção de manutenção se houver avaria nova
    function atualizarBlocoIrregular() {

        if (!vistoriaAtual || vistoriaAtual.modo !== "devolucao") {
            blocoIrregular.hidden = true;
            return;
        }

        const novos = problemasNovos(
            vistoriaAtual.locacao.entrega_itens,
            montarItens(lerRespostas().filter(r => r.valor))
        );

        blocoIrregular.hidden = novos.length === 0;

        elemento("linha-chamado-locacao").hidden = !novos.some(i => i.tipo === "avaria");
    }

    function fecharVistoria(perguntar) {

        const respondeu = vistoriaAtual && lerRespostas().some(r => r.valor);

        if (perguntar && respondeu && !confirm("Sair sem salvar esta vistoria?")) return;

        vistoriaAtual = null;

        if (dialogoVistoria.open) dialogoVistoria.close();
    }

    elemento("btn-fechar-vistoria-locacao").addEventListener("click", () => fecharVistoria(true));
    elemento("btn-cancelar-vistoria-locacao").addEventListener("click", () => fecharVistoria(true));

    dialogoVistoria.addEventListener("cancel", evento => {
        evento.preventDefault();
        fecharVistoria(true);
    });

    dialogoNova.addEventListener("cancel", evento => {
        evento.preventDefault();
        fecharNovaLocacao();
    });

    elemento("btn-todos-ok-locacao").addEventListener("click", () => {

        areaItens.querySelectorAll(".check-item").forEach(li => {

            if (!li.querySelector(".check-opcoes input:checked")) {
                li.querySelector('.check-opcoes input[value="ok"]').checked = true;
                li.classList.add("marcado");
            }
        });

        atualizarBlocoIrregular();
    });

    function erroVistoria(texto, alvo) {

        mensagemVistoria.textContent = texto;

        if (alvo) {
            alvo.scrollIntoView({ block: "center", behavior: "smooth" });
            alvo.focus?.({ preventScroll: true });
        }
    }

    // Manutenção com as avarias novas da devolução
    function montarChamado(l, avarias, observacao) {

        const espaco = ESPACOS[l.espaco].nome;

        const categorias = new Set(avarias.map(i => i.categoria || "civil"));

        const linhas = [
            `Avarias encontradas na devolução da locação (${formatarData(new Date())}):`,
            `Morador: ${l.morador_nome} - unidade ${l.unidade}`,
            "",
            ...avarias.map(i => `- ${i.item}${i.obs ? `: ${i.obs}` : ""}`)
        ];

        if (observacao) linhas.push("", `Observação: ${observacao}`);

        return {
            condominio_id: condominioId,
            titulo: `Locação: avaria em ${espaco}`.slice(0, 150),
            local: `34º andar - ${espaco}`.slice(0, 150),
            categoria: categorias.size === 1 ? [...categorias][0] : "civil",
            prioridade: "alta",
            status: "pendente",
            descricao: linhas.join("\n").slice(0, 5000)
        };
    }

    formVistoria.addEventListener("submit", async evento => {

        evento.preventDefault();

        if (!vistoriaAtual || !podeRegistrar || botaoSalvarVistoria.disabled) return;

        const { locacao: l, modo } = vistoriaAtual;
        const respostas = lerRespostas();

        const semResposta = respostas.find(r => !r.valor);

        if (semResposta) {
            return erroVistoria(`Marque o item: ${semResposta.item.nome}`, semResposta.li);
        }

        const semDescricao = respostas.find(
            r => (r.valor === "avaria" || r.valor === "faltando") && !r.obs);

        if (semDescricao) {
            return erroVistoria("Descreva cada avaria ou item faltando.",
                semDescricao.li.querySelector(".check-obs"));
        }

        if (!confirmaChave.checked) {
            return erroVistoria(modo === "entrega"
                ? "Confirme que a chave foi entregue ao morador."
                : "Confirme que a chave foi devolvida.", confirmaChave);
        }

        const itens = montarItens(respostas);
        const observacao = elemento("obs-vistoria-locacao").value.trim() || null;

        botaoSalvarVistoria.disabled = true;
        mensagemVistoria.textContent = "";

        let resultado;

        if (modo === "entrega") {

            resultado = await supabase.rpc("registrar_entrega_locacao", {
                p_locacao: l.id,
                p_itens: itens,
                p_obs: observacao
            });

        } else {

            const avariasNovas = problemasNovos(l.entrega_itens, itens)
                .filter(i => i.tipo === "avaria");

            // Manutenção (uma vez só, mesmo se a confirmação for repetida)
            if (avariasNovas.length && elemento("locacao-abrir-chamado").checked &&
                !vistoriaAtual.chamadoCriado) {

                const { data, error } = await supabase
                    .from("chamados")
                    .insert(montarChamado(l, avariasNovas, observacao))
                    .select("id")
                    .single();

                if (error) {

                    console.error("Erro ao abrir manutenção:", error);

                    botaoSalvarVistoria.disabled = false;

                    return erroVistoria(!navigator.onLine || !error.code
                        ? mensagemErro(error)
                        : "A manutenção não pôde ser aberta. Desmarque a opção para " +
                          "registrar a devolução sem ela, ou tente de novo.");
                }

                vistoriaAtual.chamadoCriado = data.id;
            }

            resultado = await supabase.rpc("registrar_devolucao_locacao", {
                p_locacao: l.id,
                p_itens: itens,
                p_obs: observacao,
                p_chamado: vistoriaAtual.chamadoCriado
            });
        }

        if (resultado.error) {

            console.error("Erro ao registrar vistoria da locação:", resultado.error);

            botaoSalvarVistoria.disabled = false;

            const texto = mensagemErro(resultado.error);

            // Mudou de etapa em outro aparelho: fecha e atualiza
            if (String(resultado.error.message || "").includes("LOCACAO_ETAPA_INVALIDA")) {
                fecharVistoria(false);
                await recarregar();
                mostrarAviso(texto, "alerta");
                return;
            }

            return erroVistoria(texto);
        }

        const chamadoCriado = vistoriaAtual.chamadoCriado;

        fecharVistoria(false);

        await recarregar();

        const atualizada = locacoes.find(x => x.id === l.id) || l;

        if (modo === "entrega") {

            mostrarAviso(
                `Entrega registrada: ${ESPACOS[l.espaco].nome} com ${l.morador_nome}. ` +
                `Conferência: ${resumoItens(itens)}. Imprima o termo para as assinaturas.`,
                "sucesso",
                criarLinkMorador(atualizada)
            );

        } else {

            const novos = problemasNovos(l.entrega_itens, itens).length;

            mostrarAviso(
                novos
                    ? `Devolução registrada com ${novos} ${novos === 1
                        ? "problema novo" : "problemas novos"}.` +
                      (chamadoCriado || atualizada.chamado_id
                          ? " Manutenção aberta em Manutenções." : "")
                    : "Devolução registrada sem problemas novos. Locação finalizada.",
                novos ? "alerta" : "sucesso",
                criarLinkMorador(atualizada)
            );
        }
    });

    // TERMO PARA IMPRESSÃO (assinaturas do morador e do zelador)

    function imprimirTermo(l) {

        const termo = elemento("termo-impressao");
        const espaco = ESPACOS[l.espaco].nome;

        const bloco = document.createElement("div");

        bloco.append(
            criarTexto("h1", "Termo de entrega e devolução de área de lazer"),
            criarTexto("p", [nomeCondominio, espaco].filter(Boolean).join(" · "), "termo-sub")
        );

        const dados = document.createElement("dl");

        [
            ["Morador responsável", l.morador_nome],
            ["Unidade", l.unidade],
            ["Telefone", formatarTelefone(l.telefone)],
            ["Reserva", periodo(l)],
            ["Entrega da chave", l.entrega_em
                ? `${formatarData(l.entrega_em)} (${l.entrega_por_nome})` : "—"],
            ["Devolução da chave", l.devolucao_em
                ? `${formatarData(l.devolucao_em)} (${l.devolucao_por_nome})` : "—"]
        ].forEach(([rotulo, valor]) => {
            dados.append(criarTexto("dt", rotulo), criarTexto("dd", valor));
        });

        bloco.append(dados, criarDetalhes(l));

        if (l.entrega_obs) bloco.append(criarTexto("p", `Obs. da entrega: ${l.entrega_obs}`));
        if (l.devolucao_obs) bloco.append(criarTexto("p", `Obs. da devolução: ${l.devolucao_obs}`));

        bloco.append(criarTexto("p",
            "Declaro que recebi o espaço nas condições descritas acima e que estou " +
            "ciente do regulamento do condomínio, inclusive quanto aos horários e à " +
            "responsabilidade por danos durante a locação.", "termo-declaracao"));

        const assinaturas = document.createElement("div");
        assinaturas.className = "termo-assinaturas";

        ["Morador responsável", "Zelador / responsável pela entrega"].forEach(quem => {
            const linha = document.createElement("div");
            linha.append(criarTexto("span", ""), criarTexto("p", quem));
            assinaturas.append(linha);
        });

        bloco.append(assinaturas,
            criarTexto("small", `Emitido pelo SmartCondo em ${formatarData(new Date())}`));

        termo.replaceChildren(bloco);

        document.body.classList.add("imprimindo-termo");

        const limpar = () => {
            document.body.classList.remove("imprimindo-termo");
            window.removeEventListener("afterprint", limpar);
        };

        window.addEventListener("afterprint", limpar);

        window.print();
    }

    // INICIALIZAÇÃO

    if (podeRegistrar) {
        elemento("btn-nova-locacao").hidden = false;
    } else {
        elemento("locacoes-intro").textContent =
            "Somente consulta: as locações são registradas pelo zelador e pelo administrador.";
    }

    await recarregar();
}
