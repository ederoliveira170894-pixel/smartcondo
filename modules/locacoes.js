
import { supabase } from "../services/supabase.js";

import {
    obterEstrutura,
    obterChecklist
} from "./vistorias-estrutura.js";

import {
    VALORES,
    LIMITE_ANUAL,
    formatarReais,
    regraDoDia,
    avisosHorario,
    menosDe24h,
    prazoDevolucao,
    prazoListaConvidados,
    inicioSugerido
} from "./regras-locacao.js";

import {
    VERSAO_REGULAMENTO,
    REGRAS,
    DECLARACAO,
    RESUMO_WHATSAPP,
    ITENS_ENCERRAMENTO
} from "./regulamento-locacao.js";

import {
    iniciarCancelamentos,
    mensagemErroCancelamento,
    textoTaxa
} from "./locacoes-cancelamento.js?v=20261231m";

// SMARTCONDO - VERSÁTIL SISTEMAS
// MÓDULO DE LOCAÇÕES - ESPAÇO GOURMET E CHURRASQUEIRA
//
// Fluxo (cada passo é conferido pelo banco, script 09):
//   1. Registrar a locação ............ Aguardando entrega
//   2. Vistoria de entrega + chave .... Em utilização
//      (passou do horário da reserva: Aguardando devolução;
//       passou das 08h00 seguintes: Devolução atrasada)
//   3. Vistoria de devolução + chave .. Finalizada (com ou sem
//                                       irregularidades)
//   Antes da entrega pode ser solicitado o cancelamento: só vale
//   depois de autorizado (locacoes-cancelamento.js, script 23).
//
// O inventário é o mesmo das vistorias de rotina; cada entrega
// e devolução guarda a sua própria cópia dos itens conferidos.
// A devolução confere também o encerramento (regras 2.14 a 2.21).
// Regras do termo de responsabilidade: regras-locacao.js e
// regulamento-locacao.js.

const ESPACOS = {
    gourmet: { nome: "Espaço Gourmet", ambientes: ["salao-gourmet"] },
    churrasqueira: { nome: "Churrasqueira", ambientes: ["churrasqueira"] },
    ambos: {
        nome: "Espaço Gourmet + Churrasqueira",
        ambientes: ["salao-gourmet", "churrasqueira"]
    }
};

const STATUS = {
    aguardando_entrega: { nome: "Reservado · aguardando entrega", classe: "selo-aguardando" },
    cancelamento_solicitado: { nome: "Cancelamento solicitado", classe: "selo-irregular" },
    em_utilizacao: { nome: "Em utilização", classe: "selo-uso" },
    aguardando_devolucao: { nome: "Aguardando devolução", classe: "selo-urgente" },
    devolucao_atrasada: { nome: "Devolução atrasada", classe: "selo-irregular" },
    finalizada: { nome: "Concluído sem irregularidades", classe: "selo-ok" },
    finalizada_irregular: { nome: "Concluído com irregularidades", classe: "selo-irregular" },
    cancelada: { nome: "Cancelado", classe: "selo-cancelada" }
};

const RESULTADOS = {
    ok: "OK",
    avaria: "Avaria",
    faltando: "Faltando",
    nao_cumprido: "Não cumprido",
    na: "Não verificado"
};

// Conferência do encerramento, só na devolução (regulamento)
const ENCERRAMENTO = {
    id: "encerramento",
    nome: "Encerramento do evento (regulamento)",
    detalhe: "Regras 2.14 a 2.21 do termo de responsabilidade",
    itens: ITENS_ENCERRAMENTO.map(i => ({ ...i, resultados: ["ok", "nao_cumprido", "na"] }))
};

const ATIVAS = ["aguardando_entrega", "em_utilizacao"];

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

// Status mostrado na tela: em uso depois do horário = aguardando
// devolução; depois das 08h00 seguintes = devolução atrasada
export function statusEfetivo(l, agora = Date.now()) {

    if (l.status === "em_utilizacao" && new Date(l.reserva_fim).getTime() < agora) {

        return prazoDevolucao(l.reserva_fim).getTime() < agora
            ? "devolucao_atrasada"
            : "aguardando_devolucao";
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

    // Campo ou função do script 10 ainda não criados
    if (error?.code === "PGRST204" || error?.code === "42703" ||
        (error?.code === "PGRST202" && texto.includes("registrar_lista_convidados"))) {
        return "Regras do termo ainda não ativadas: rode o script 10 no Supabase.";
    }

    if (error?.code === "42P01" || error?.code === "PGRST205" ||
        error?.code === "PGRST202") {
        return "Locações ainda não ativadas: rode o script 09 no Supabase.";
    }

    if (error?.code === "23P01") {
        return "Já existe uma locação deste espaço nesse horário.";
    }

    if (texto.includes("LOCACAO_CANCELAMENTO_")) return mensagemErroCancelamento(error);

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

    ambientes.set(ENCERRAMENTO.id, ENCERRAMENTO);

    const textoValor = l => l.valor != null ? formatarReais(l.valor) : "—";

    const ehAtiva = l => ATIVAS.includes(l.status);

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

    // CANCELAMENTO COM AUTORIZAÇÃO

    const cancelamentos = iniciarCancelamentos({
        modulo, vinculo, gerarId, periodo, formatarData,
        criarTexto, criarBotao, mostrarAviso, recarregar,
        nomesEspacos: Object.fromEntries(
            Object.entries(ESPACOS).map(([id, e]) => [id, e.nome]))
    });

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

        if (l.valor != null) linhas.push(`Valor da utilização: ${textoValor(l)} (boleto do condomínio)`);

        if (!l.devolucao_em) {
            linhas.push(`Devolução da chave até: ${formatarData(prazoDevolucao(l.reserva_fim))}`);
        }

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

        // Antes da devolução: lembrete das principais regras
        if (!l.devolucao_em) {
            linhas.push("", "*Principais regras:*", ...RESUMO_WHATSAPP.map(r => `- ${r}`));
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
        const pedidos = locacoes.filter(l => cancelamentos.pendente(l)).length;

        elemento("ind-aguardando-entrega-detalhe").textContent = !erro && pedidos
            ? `${pedidos} com cancelamento solicitado`
            : "Reservas sem entrega da chave";

        elemento("ind-em-utilizacao").textContent = valor(contar("em_utilizacao"));
        const atrasadas = contar("devolucao_atrasada");

        elemento("ind-aguardando-devolucao").textContent =
            valor(contar("aguardando_devolucao") + atrasadas);
        elemento("ind-aguardando-devolucao-detalhe").textContent = !erro && atrasadas
            ? `${atrasadas} ${atrasadas === 1 ? "atrasada" : "atrasadas"} (prazo: 08h00)`
            : "Devolução da chave até 08h00";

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

        // Itens conferidos só na devolução (encerramento do evento)
        const naEntrega = new Set((l.entrega_itens || []).map(i => `${i.ambiente}|${i.id}`));
        const soDevolucao = (l.devolucao_itens || [])
            .filter(i => !naEntrega.has(`${i.ambiente}|${i.id}`));

        soDevolucao.forEach((i, posicao) => {

            if (posicao === 0 || i.ambiente !== soDevolucao[posicao - 1].ambiente) {

                const celula = corpo.insertRow().insertCell();

                celula.colSpan = 3;
                celula.className = "linha-ambiente";
                celula.textContent = ambientes.get(i.ambiente)?.nome || i.ambiente;
            }

            const linha = corpo.insertRow();

            if (novos.has(`${i.ambiente}|${i.id}`)) linha.className = "linha-problema-novo";

            linha.insertCell().textContent = i.item;
            linha.insertCell().textContent = "—";
            linha.insertCell().textContent = situacao(i);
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

        const pedidoPendente = cancelamentos.pendente(l);
        const status = pedidoPendente ? "cancelamento_solicitado" : statusEfetivo(l);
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

        // Dados do termo (locações registradas depois do script 10)
        const dadosTermo = [];

        if (l.valor != null) dadosTermo.push(`Valor: ${textoValor(l)}`);
        if (l.tipo_morador) {
            dadosTermo.push(l.tipo_morador === "inquilino"
                ? "Inquilino (contrato acima de 90 dias)" : "Proprietário morador");
        }
        if (l.solicitado_por) dadosTermo.push(`Solicitado por: ${l.solicitado_por}`);

        if (dadosTermo.length) card.append(criarTexto("p", dadosTermo.join(" · "), "locacao-linha"));

        if (l.observacao) card.append(criarTexto("p", `Obs.: ${l.observacao}`, "registro-obs"));

        const avisosRegistro = [
            l.fora_do_horario && "fora do horário permitido",
            l.sem_antecedencia && "menos de 24h de antecedência",
            l.acima_limite_anual && `acima de ${LIMITE_ANUAL} reservas no ano`
        ].filter(Boolean);

        if (avisosRegistro.length) {
            card.append(criarTexto("p",
                `⚠ Registrada com aviso: ${avisosRegistro.join(", ")}.`, "locacao-aviso"));
        }

        card.append(criarTexto("small",
            `Registrada por ${l.criado_por_nome} em ${formatarData(l.criado_em)}` +
            (l.vespera_feriado ? " · véspera de feriado local" : ""),
            "locacao-meta"));

        // Lista de convidados (regra 2.9: na portaria até 2h antes)
        if (l.lista_convidados_em) {

            card.append(criarTexto("p",
                `✓ Lista de convidados entregue na portaria: ${formatarData(l.lista_convidados_em)}` +
                (l.lista_convidados_por_nome ? ` (${l.lista_convidados_por_nome})` : ""),
                "locacao-lista-ok"));

        } else if (l.status === "aguardando_entrega") {

            const prazo = prazoListaConvidados(l.reserva_inicio);
            const vencida = prazo.getTime() <= Date.now();

            card.append(criarTexto("p", vencida
                ? `⚠ Lista de convidados ainda não entregue (prazo: ${formatarData(prazo)})`
                : `Lista de convidados: entregar na portaria até ${formatarData(prazo)}`,
                vencida ? "locacao-aviso" : "locacao-linha"));
        }

        if (l.entrega_em) {
            card.append(criarTexto("p",
                `Entrega: ${formatarData(l.entrega_em)} por ${l.entrega_por_nome} · ` +
                resumoItens(l.entrega_itens), "locacao-etapa"));
        }

        if (l.status === "em_utilizacao") {
            card.append(criarTexto("p",
                `Devolução da chave até ${formatarData(prazoDevolucao(l.reserva_fim))}`,
                status === "devolucao_atrasada" ? "locacao-aviso" : "locacao-linha"));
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

            const aprovado = cancelamentos.pedidosDe(l).find(c => c.status === "aprovada");

            if (aprovado) {
                card.append(criarTexto("p", `Taxa de cancelamento: ${textoTaxa(aprovado)}`,
                    aprovado.taxa_valor != null ? "locacao-aviso" : "locacao-linha"));
            } else if (l.cancelamento_tardio) {
                card.append(criarTexto("p",
                    "Cancelada com menos de 24h: taxa de 20%" +
                    (l.taxa_cancelamento != null ? ` (${formatarReais(l.taxa_cancelamento)})` : "") +
                    ", lançada no boleto.", "locacao-aviso"));
            }
        }

        card.append(...cancelamentos.criarBlocos(l));

        // AÇÕES

        const acoes = document.createElement("div");
        acoes.className = "registro-acoes";

        // Lista de convidados: registrada antes do evento (entrega da chave)
        if (podeRegistrar && l.status === "aguardando_entrega" && !l.lista_convidados_em) {
            acoes.append(criarBotao("Lista de convidados entregue",
                "btn-secundario btn-lista-convidados",
                evento => registrarListaConvidados(l, evento.currentTarget)));
        }

        if (podeRegistrar && l.status === "aguardando_entrega") {

            const entrega = criarBotao("Vistoria de entrega", "btn-primario btn-entrega",
                () => abrirVistoria(l, "entrega"));

            // Chave bloqueada até a decisão (o banco também recusa)
            entrega.disabled = Boolean(pedidoPendente);
            if (pedidoPendente) entrega.title = "Aguardando a decisão do cancelamento";

            acoes.append(entrega, ...cancelamentos.criarAcoes(l));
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

        } else {

            // Antes da entrega: regras e prazos para o morador
            if (podeRegistrar && l.status === "aguardando_entrega") {
                acoes.append(criarLinkMorador(l));
            }

            if (acoes.childElementCount) card.append(acoes);
        }

        return card;
    }

    // CARTÃO RECOLHÍVEL (Reservas e espaços em uso)
    // Só a apresentação: o conteúdo é o mesmo cartão de criarCartao

    // Reservas abertas: continuam abertas quando a lista é atualizada
    const abertas = new Set();

    function criarCartaoRecolhivel(l) {

        const card = criarCartao(l);
        const topo = card.querySelector(".registro-topo");
        const selo = topo.querySelector(".selo");

        topo.remove();

        const conteudo = document.createElement("div");
        conteudo.className = "locacao-conteudo";
        conteudo.append(criarTexto("p", `Reserva: ${periodo(l)}`, "locacao-linha"),
            ...card.childNodes);

        const recorte = document.createElement("div");
        recorte.append(conteudo);

        const painel = document.createElement("div");
        painel.className = "locacao-painel";
        painel.id = `locacao-painel-${l.id}`;
        painel.append(recorte);

        const titulo = document.createElement("span");
        titulo.className = "locacao-titulo";
        titulo.append(
            criarTexto("strong", ESPACOS[l.espaco]?.nome || l.espaco),
            criarTexto("small", new Date(l.reserva_inicio).toLocaleDateString("pt-BR") +
                ` · Unidade ${l.unidade}`)
        );

        const seta = criarTexto("span", "", "acordeao-seta");
        seta.setAttribute("aria-hidden", "true");

        const cabecalho = criarBotao("", "locacao-cabecalho", () => {
            if (!abertas.delete(l.id)) abertas.add(l.id);
            mostrar();
        });

        cabecalho.setAttribute("aria-controls", painel.id);
        cabecalho.append(titulo, selo, seta);

        function mostrar() {
            const aberta = abertas.has(l.id);
            card.classList.toggle("aberto", aberta);
            cabecalho.setAttribute("aria-expanded", String(aberta));
        }

        mostrar();

        card.classList.add("locacao-recolhivel");
        card.append(cabecalho, painel);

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
            .filter(ehAtiva)
            .sort((a, b) => new Date(a.reserva_inicio) - new Date(b.reserva_inicio));

        const historico = locacoes
            .filter(l => !ehAtiva(l))
            .sort((a, b) => new Date(b.reserva_inicio) - new Date(a.reserva_inicio));

        listaAtivas.replaceChildren(...(ativas.length
            ? ativas.map(criarCartaoRecolhivel)
            : [estadoVazio("⇄", "Nenhuma reserva em andamento",
                podeRegistrar ? "Toque em “+ Nova locação” para registrar." : "")]));

        listaHistorico.replaceChildren(...(historico.length
            ? historico.map(criarCartao)
            : [criarTexto("p", "Nenhuma locação finalizada ou cancelada.", "registro-obs")]));

        elemento("contador-historico-locacoes").textContent =
            `${historico.length} ${historico.length === 1 ? "registro" : "registros"}`;
    }

    async function recarregar() {

        await Promise.all([carregarLocacoes(), cancelamentos.carregar()]);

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

        // Sugestão: 10h00 com 24h de antecedência, até o fim do horário do dia
        const inicio = inicioSugerido();

        elemento("locacao-inicio").value = paraCampo(inicio);
        elemento("locacao-fim").value = paraCampo(regraDoDia(inicio).limite);

        atualizarInfoNova();

        botaoSalvarNova.disabled = false;
        dialogoNova.showModal();
    }

    // Valor e horário permitido, atualizados enquanto preenche
    function atualizarInfoNova() {

        const espaco = formNova.querySelector('input[name="espaco"]:checked')?.value;

        elemento("locacao-valor").textContent = espaco
            ? `Valor da utilização: ${formatarReais(VALORES[espaco])} (lançado no boleto do condomínio)`
            : "Escolha o espaço para ver o valor da utilização.";

        const info = elemento("locacao-horario-info");
        const inicio = new Date(elemento("locacao-inicio").value);
        const fim = new Date(elemento("locacao-fim").value);

        if (Number.isNaN(inicio.getTime())) {
            info.textContent = "";
            info.classList.remove("com-aviso");
            return;
        }

        const vespera = elemento("locacao-vespera").checked;
        const avisos = Number.isNaN(fim.getTime()) || fim <= inicio
            ? []
            : avisosHorario(inicio, fim, vespera);

        if (menosDe24h(inicio)) avisos.push("Menos de 24h de antecedência.");

        info.textContent = `Horário permitido: ${regraDoDia(inicio, vespera).texto}.` +
            (avisos.length ? ` ⚠ ${avisos.join(" ")}` : "");

        info.classList.toggle("com-aviso", avisos.length > 0);
    }

    formNova.addEventListener("input", atualizarInfoNova);
    formNova.addEventListener("change", atualizarInfoNova);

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

        const tipoMorador = formNova.querySelector('input[name="tipo_morador"]:checked')?.value;

        if (!tipoMorador) {
            return erroNova("Informe se é proprietário morador ou inquilino.",
                formNova.querySelector('input[name="tipo_morador"]'));
        }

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

        // Regras do termo: só avisam (a reserva oficial é no app da administradora)
        const vespera = elemento("locacao-vespera").checked;
        const foraDoHorario = avisosHorario(inicio, fim, vespera);
        const semAntecedencia = menosDe24h(inicio);

        const mesmaUnidade = texto => String(texto || "").trim().toLowerCase();
        const ano = inicio.getFullYear();

        const reservasNoAno = locacoes.filter(x =>
            x.status !== "cancelada" &&
            mesmaUnidade(x.unidade) === mesmaUnidade(unidade) &&
            new Date(x.reserva_inicio).getFullYear() === ano
        ).length;

        const acimaLimite = reservasNoAno >= LIMITE_ANUAL;

        const avisos = [...foraDoHorario];

        if (semAntecedencia) {
            avisos.push("Reserva com menos de 24 horas de antecedência " +
                "(o regulamento pede no mínimo 24h).");
        }

        if (acimaLimite) {
            avisos.push(`A unidade ${unidade} já tem ${reservasNoAno} reservas em ${ano} ` +
                `(limite de ${LIMITE_ANUAL} por ano nos períodos de alta demanda).`);
        }

        if (avisos.length &&
            !confirm(`Atenção:\n\n- ${avisos.join("\n- ")}\n\nRegistrar mesmo assim?`)) {
            return;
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
            observacao: elemento("locacao-observacao").value.trim() || null,
            solicitado_por: elemento("locacao-solicitado").value.trim() || null,
            tipo_morador: tipoMorador,
            vespera_feriado: vespera,
            fora_do_horario: foraDoHorario.length > 0,
            sem_antecedencia: semAntecedencia,
            acima_limite_anual: acimaLimite,
            regulamento_versao: VERSAO_REGULAMENTO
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

    // LISTA DE CONVIDADOS ENTREGUE NA PORTARIA (regra 2.9)

    async function registrarListaConvidados(l, botao) {

        if (!confirm(`Confirmar que a lista de convidados e prestadores de ` +
            `${l.morador_nome} foi entregue na portaria?`)) return;

        botao.disabled = true;

        const { error } = await supabase.rpc("registrar_lista_convidados", {
            p_locacao: l.id
        });

        if (error) {

            console.error("Erro ao registrar lista de convidados:", error);

            if (botao.isConnected) botao.disabled = false;

            mostrarAviso(mensagemErro(error), "erro");

            return;
        }

        await recarregar();

        mostrarAviso("Lista de convidados registrada como entregue na portaria.", "sucesso");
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

        const valores = item.resultados ||
            ["ok", "avaria", ...(item.faltando ? ["faltando"] : []), "na"];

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
            detalhes.hidden = !valor || valor === "ok" || valor === "na";
            obs.placeholder = {
                faltando: "O que está faltando? (ex.: 1 cadeira)",
                nao_cumprido: "O que não foi cumprido? (ex.: lixo deixado no chão)"
            }[valor] || "Descreva a avaria";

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

        // Devolução: confere também o encerramento do evento
        const listaAmbientes = entrega
            ? espaco.ambientes
            : [...espaco.ambientes, ENCERRAMENTO.id];

        const secoes = listaAmbientes.map(ambienteId => {

            const ambiente = ambientes.get(ambienteId);

            const secao = document.createElement("section");
            secao.className = "secao-ambiente";

            secao.append(criarTexto("h3", ambiente?.nome || ambienteId));

            if (ambiente?.detalhe) secao.append(criarTexto("p", ambiente.detalhe, "registro-obs"));

            const lista = document.createElement("ol");
            lista.className = "checklist";

            const itensAmbiente = ambienteId === ENCERRAMENTO.id
                ? ENCERRAMENTO.itens
                : obterChecklist(ambiente || { itens: [] });

            itensAmbiente.forEach(item => {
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
            r => r.valor !== "ok" && r.valor !== "na" && !r.obs);

        if (semDescricao) {
            return erroVistoria("Descreva cada avaria, item faltando ou regra não cumprida.",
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
            if (/LOCACAO_(ETAPA_INVALIDA|CANCELAMENTO_PENDENTE)/.test(resultado.error.message || "")) {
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

    // TERMO DE RESPONSABILIDADE PARA IMPRESSÃO
    // (modelo do termo oficial; assinaturas do condômino e da Administração)

    function imprimirTermo(l) {

        const termo = elemento("termo-impressao");
        const espaco = ESPACOS[l.espaco].nome;

        const bloco = document.createElement("div");

        bloco.append(
            criarTexto("h1", "Termo de responsabilidade de uso"),
            criarTexto("p", [nomeCondominio, `${espaco} (34º pavimento)`]
                .filter(Boolean).join(" · "), "termo-sub"),
            criarTexto("h2", "Resumo da reserva")
        );

        const dados = document.createElement("dl");

        [
            ["Unidade privativa", l.unidade],
            ["Solicitado por", l.solicitado_por || l.morador_nome],
            ["Condômino", l.morador_nome + (l.tipo_morador === "inquilino"
                ? " (inquilino, contrato acima de 90 dias)"
                : l.tipo_morador === "proprietario" ? " (proprietário morador)" : "")],
            ["Telefone", formatarTelefone(l.telefone)],
            ["Ambiente", espaco],
            ["Período da locação", periodo(l)],
            ["Valor da utilização", textoValor(l)],
            ["Lista de convidados", l.lista_convidados_em
                ? `Entregue na portaria em ${formatarData(l.lista_convidados_em)}` : "—"],
            ["Entrega da chave", l.entrega_em
                ? `${formatarData(l.entrega_em)} (${l.entrega_por_nome})` : "—"],
            ["Devolução da chave", l.devolucao_em
                ? `${formatarData(l.devolucao_em)} (${l.devolucao_por_nome})`
                : `Até ${formatarData(prazoDevolucao(l.reserva_fim))}`]
        ].forEach(([rotulo, valor]) => {
            dados.append(criarTexto("dt", rotulo), criarTexto("dd", valor));
        });

        bloco.append(dados,
            criarTexto("h2", "1. Itens conferidos (checklist)"),
            criarDetalhes(l));

        if (l.entrega_obs) bloco.append(criarTexto("p", `Obs. da entrega: ${l.entrega_obs}`));
        if (l.devolucao_obs) bloco.append(criarTexto("p", `Obs. da devolução: ${l.devolucao_obs}`));

        // 2. Orientações e normas (versão gravada na locação, quando houver)
        bloco.append(criarTexto("h2", "2. Orientações e normas de utilização dos espaços"));

        const regras = document.createElement("div");
        regras.className = "termo-regras";

        REGRAS.forEach(([numero, titulo, texto]) => {
            const p = document.createElement("p");
            p.append(criarTexto("strong", `${numero}. ${titulo}. `), texto);
            regras.append(p);
        });

        bloco.append(regras);

        DECLARACAO.forEach(texto => bloco.append(criarTexto("p", texto, "termo-declaracao")));

        const assinaturas = document.createElement("div");
        assinaturas.className = "termo-assinaturas";

        [`Condômino responsável: ${l.morador_nome}`, "Administração"].forEach(quem => {
            const linha = document.createElement("div");
            linha.append(criarTexto("span", ""), criarTexto("p", quem));
            assinaturas.append(linha);
        });

        bloco.append(assinaturas, criarTexto("small",
            `Regulamento versão ${l.regulamento_versao || VERSAO_REGULAMENTO} · ` +
            `Emitido pelo SmartCondo em ${formatarData(new Date())}`));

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
