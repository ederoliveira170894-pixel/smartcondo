
import { supabase } from "../services/supabase.js";

import { formatarReais } from "./regras-locacao.js";

// SMARTCONDO - VERSÁTIL SISTEMAS
// LOCAÇÕES: CANCELAMENTO COM AUTORIZAÇÃO (script 23)
//
//   1. Zelador ou administrador solicita (com o motivo). A reserva
//      continua ativa e a entrega da chave fica bloqueada.
//   2. O pedido já está salvo quando o WhatsApp abre: a mensagem é
//      só um aviso. Quem aprova precisa entrar no SmartCondo.
//   3. Somente o usuário autorizado no banco aprova ou recusa.
//
// Permissões, taxa e horários são conferidos e gravados pelo banco;
// o que aparece aqui é só a prévia.

export const MOTIVOS = {
    morador: "Solicitação do morador",
    imprevisto: "Imprevisto pessoal",
    alteracao_data: "Alteração da data da reserva",
    cadastro_incorreto: "Reserva cadastrada incorretamente",
    manutencao: "Problema de manutenção no espaço",
    administracao: "Cancelamento pela administração",
    outros: "Outros motivos"
};

const SITUACOES = {
    pendente: "Aguardando autorização",
    aprovada: "Cancelamento aprovado",
    recusada: "Cancelamento recusado",
    retirada: "Solicitação retirada"
};

const FUNCAO_CONTATO = "autorizacao_locacoes";

const UMA_HORA = 60 * 60 * 1000;

const SEM_SCRIPT = ["42P01", "PGRST205", "PGRST202"];

export function mensagemErroCancelamento(error) {

    const texto = String(error?.message || "");

    if (SEM_SCRIPT.includes(error?.code)) {
        return "Cancelamento com autorização ainda não ativado: rode o script 23 no Supabase.";
    }

    if (texto.includes("LOCACAO_CANCELAMENTO_PENDENTE")) {
        return "Há uma solicitação de cancelamento aguardando decisão nesta reserva. " +
            "A lista foi atualizada.";
    }

    if (texto.includes("LOCACAO_CANCELAMENTO_SEM_AUTORIZACAO")) {
        return "O cancelamento precisa ser solicitado e aprovado.";
    }

    if (texto.includes("LOCACAO_ETAPA_INVALIDA")) {
        return "Esta reserva ou solicitação mudou em outro aparelho. A lista foi atualizada.";
    }

    if (texto.includes("LOCACAO_OBSERVACAO_OBRIGATORIA")) {
        return "Descreva o motivo nas observações.";
    }

    if (error?.code === "42501") return "Sem permissão para esta ação.";

    if (!navigator.onLine || !error?.code) {
        return "Sem conexão com a internet. Os dados continuam na tela: tente de novo.";
    }

    return `Não foi possível salvar (código ${error.code}).`;
}

// Prévia da taxa (o valor que vale é o calculado pelo banco)
export function preverTaxa(l, motivo, regras, agora = Date.now()) {

    const tardio = new Date(l.reserva_inicio).getTime() -
        regras.antecedencia_horas * UMA_HORA < agora;
    const isento = regras.motivos_isentos.includes(motivo);

    return {
        tardio,
        isento,
        taxa_percentual: Number(regras.taxa_percentual),
        antecedencia_horas: regras.antecedencia_horas,
        taxa_valor: tardio && !isento && l.valor != null
            ? Math.round(l.valor * regras.taxa_percentual) / 100 : null
    };
}

export function textoTaxa(c) {

    const prazo = `${c.antecedencia_horas}h`;

    if (!c.tardio) return `sem taxa (pedido com ${prazo} ou mais de antecedência)`;

    if (c.isento) return `isento pelo motivo (pedido com menos de ${prazo})`;

    const percentual = Number(c.taxa_percentual).toLocaleString("pt-BR");

    return `${percentual}% do valor` +
        (c.taxa_valor != null ? `: ${formatarReais(c.taxa_valor)}` : "") +
        ` (pedido com menos de ${prazo})`;
}

const apenasDigitos = texto => String(texto || "").replace(/\D/g, "");

// Número completo com o 55, ou "" quando inválido
export function numeroCompleto(texto) {

    const digitos = apenasDigitos(texto);
    const completo = digitos.length <= 11 ? `55${digitos}` : digitos;

    return /^55[0-9]{10,11}$/.test(completo) ? completo : "";
}

export function iniciarCancelamentos({
    modulo, vinculo, nomesEspacos, gerarId, periodo, formatarData,
    criarTexto, criarBotao, mostrarAviso, recarregar
}) {

    const condominioId = vinculo.condominio_id;
    const podeSolicitar = ["administrador", "zelador"].includes(vinculo.perfil);

    const elemento = id => modulo.querySelector(`#${id}`);

    let porLocacao = new Map();
    let regras = null;
    let contato = null;
    let autorizado = false;
    let falha = null;

    // DADOS

    async function carregar() {

        const doCondominio = (tabela, colunas) => supabase
            .from(tabela).select(colunas).eq("condominio_id", condominioId);

        const [pedidos, regra, contatos, autorizacao] = await Promise.all([
            doCondominio("locacao_cancelamentos", "*")
                .order("solicitado_em", { ascending: false }).limit(1000),
            doCondominio("locacao_cancelamento_regras", "*"),
            doCondominio("contatos_whatsapp", "id, telefone")
                .eq("funcao", FUNCAO_CONTATO).eq("ativo", true),
            doCondominio("locacao_autorizadores", "user_id").eq("ativo", true)
        ]);

        falha = pedidos.error || regra.error || null;

        if (falha) console.warn("Cancelamentos não carregados:", falha.code, falha.message);

        porLocacao = new Map();

        (pedidos.data || []).forEach(c => {
            if (!porLocacao.has(c.locacao_id)) porLocacao.set(c.locacao_id, []);
            porLocacao.get(c.locacao_id).push(c);
        });

        regras = regra.data?.[0] || null;
        contato = contatos.data?.[0] || null;
        autorizado = vinculo.perfil === "administrador" && Boolean(autorizacao.data?.length);

        elemento("btn-regras-cancelamento").hidden = !autorizado;
    }

    const pedidosDe = l => porLocacao.get(l.id) || [];

    const pendente = l => pedidosDe(l).find(c => c.status === "pendente") || null;

    // WHATSAPP DA VERSÁTIL (só avisa: a decisão é no sistema)

    function montarMensagem(c) {

        return [
            "*SmartCondo - Autorização de cancelamento*",
            "",
            `Condomínio: ${vinculo.condominios?.nome || "—"}`,
            `Reserva: ${c.locacao_id.slice(0, 8).toUpperCase()}`,
            `Ambiente: ${nomesEspacos[c.espaco] || c.espaco}`,
            `Data e horário: ${periodo(c)}`,
            `Morador: ${c.morador_nome} (unidade ${c.unidade})`,
            ...(c.valor != null ? [`Valor da reserva: ${formatarReais(c.valor)}`] : []),
            "",
            `*Motivo:* ${MOTIVOS[c.motivo] || c.motivo}`,
            ...(c.observacoes ? [`Observações: ${c.observacoes}`] : []),
            `Taxa prevista: ${textoTaxa(c)}`,
            "",
            `Solicitado por: ${c.solicitado_por_nome}`,
            `Em: ${formatarData(c.solicitado_em)}`,
            "",
            "A reserva continua ativa até a decisão.",
            "Para aprovar ou recusar, entre no SmartCondo em Locações."
        ].join("\n");
    }

    const enderecoWhatsapp = c =>
        `https://wa.me/${contato.telefone}?text=${encodeURIComponent(montarMensagem(c))}`;

    function criarLinkWhatsapp(c, texto = "Solicitar autorização via WhatsApp") {

        if (!contato) return null;

        const link = criarTexto("a", texto, "btn-whatsapp btn-whatsapp-autorizacao");

        link.href = enderecoWhatsapp(c);
        link.target = "_blank";
        link.rel = "noopener noreferrer";

        return link;
    }

    // CARTÃO DA RESERVA

    function linhaPedido(c) {

        const bloco = document.createElement("div");
        bloco.className = `cancelamento-registro cancelamento-${c.status}`;

        bloco.append(
            criarTexto("strong", SITUACOES[c.status] || c.status),
            criarTexto("p", `Motivo: ${MOTIVOS[c.motivo] || c.motivo}` +
                (c.observacoes ? ` — ${c.observacoes}` : "")),
            criarTexto("p", `Solicitado por ${c.solicitado_por_nome} em ` +
                formatarData(c.solicitado_em)),
            criarTexto("p", `Taxa: ${textoTaxa(c)}`)
        );

        if (c.decidido_em) {

            const verbo = { aprovada: "Aprovado", recusada: "Recusado", retirada: "Retirada" };

            bloco.append(criarTexto("p",
                `${verbo[c.status]} por ${c.decidido_por_nome} em ${formatarData(c.decidido_em)}` +
                (c.decisao_motivo ? `. Motivo: ${c.decisao_motivo}` : "")));
        }

        return bloco;
    }

    // Situação atual e, recolhido, o histórico dos pedidos anteriores
    function criarBlocos(l) {

        const atual = pendente(l);
        const anteriores = pedidosDe(l).filter(c => c !== atual);
        const blocos = [];

        if (atual) {

            const bloco = linhaPedido(atual);

            bloco.append(criarTexto("p",
                "A reserva continua ativa. A chave só pode ser entregue depois da decisão " +
                "ou da retirada do pedido.", "cancelamento-nota"));

            if (!contato) {
                bloco.append(criarTexto("p",
                    "Número da Versátil Sistemas ainda não cadastrado: avise por outro meio.",
                    "cancelamento-nota"));
            }

            blocos.push(bloco);
        }

        if (anteriores.length) {

            const detalhes = document.createElement("details");
            detalhes.className = "cancelamento-historico";
            detalhes.append(
                criarTexto("summary", `Histórico de cancelamento (${anteriores.length})`),
                ...anteriores.map(linhaPedido)
            );

            blocos.push(detalhes);
        }

        return blocos;
    }

    function criarAcoes(l) {

        if (!podeSolicitar || l.status !== "aguardando_entrega") return [];

        const atual = pendente(l);

        if (!atual) {

            const botao = criarBotao("", "btn-secundario btn-solicitar-cancelamento",
                () => abrirSolicitacao(l));
            const icone = criarTexto("span", "", "icone-cancelar-reserva");

            icone.setAttribute("aria-hidden", "true");
            botao.append(icone, "Solicitar cancelamento");

            return [botao];
        }

        const acoes = [];

        if (autorizado) {
            acoes.push(
                criarBotao("Aprovar cancelamento", "btn-primario btn-aprovar-cancelamento",
                    () => abrirDecisao(l, atual, "aprovar")),
                criarBotao("Recusar cancelamento", "btn-secundario btn-recusar-cancelamento",
                    () => abrirDecisao(l, atual, "recusar"))
            );
        }

        const whatsapp = criarLinkWhatsapp(atual);

        if (whatsapp) acoes.push(whatsapp);

        acoes.push(criarBotao("Retirar solicitação", "btn-secundario btn-retirar-cancelamento",
            () => abrirDecisao(l, atual, "retirar")));

        return acoes;
    }

    // JANELA: SOLICITAR

    const janelaPedido = elemento("dialogo-cancelamento");
    const formPedido = elemento("form-cancelamento");
    const campoMotivo = elemento("cancelamento-motivo");
    const campoObs = elemento("cancelamento-obs");
    const erroPedido = elemento("mensagem-cancelamento");
    const enviarPedido = elemento("btn-enviar-cancelamento");

    let pedidoAtual = null;

    campoMotivo.append(...Object.entries(MOTIVOS).map(([valor, nome]) => {
        const opcao = criarTexto("option", nome);
        opcao.value = valor;
        return opcao;
    }));

    function atualizarPrevia() {

        const outros = campoMotivo.value === "outros";

        campoObs.required = outros;
        elemento("rotulo-cancelamento-obs").textContent = outros
            ? "Observações complementares (obrigatório)"
            : "Observações complementares (opcional)";

        const previa = elemento("cancelamento-taxa");

        if (!campoMotivo.value || !regras) {
            previa.textContent = "Escolha o motivo para ver a taxa prevista.";
            return;
        }

        previa.textContent =
            `Taxa prevista: ${textoTaxa(preverTaxa(pedidoAtual.locacao, campoMotivo.value, regras))}.` +
            (regras.validado_em ? "" : " Regra ainda não validada pela administradora.");
    }

    function abrirSolicitacao(l) {

        if (falha || !regras) {
            mostrarAviso(mensagemErroCancelamento(falha || { code: "PGRST205" }), "erro");
            return;
        }

        pedidoAtual = { locacao: l, idLocal: gerarId() };

        formPedido.reset();
        erroPedido.textContent = "";
        enviarPedido.disabled = false;

        elemento("resumo-cancelamento").textContent =
            `${nomesEspacos[l.espaco] || l.espaco} · ${periodo(l)} · ` +
            `${l.morador_nome} (unidade ${l.unidade})`;

        elemento("aviso-sem-numero-versatil").hidden = Boolean(contato);

        atualizarPrevia();

        janelaPedido.showModal();
    }

    campoMotivo.addEventListener("change", atualizarPrevia);

    ["btn-fechar-cancelamento", "btn-voltar-cancelamento"].forEach(id =>
        elemento(id).addEventListener("click", () => janelaPedido.close()));

    formPedido.addEventListener("submit", async evento => {

        evento.preventDefault();

        if (enviarPedido.disabled) return;

        const motivo = campoMotivo.value;
        const observacoes = campoObs.value.trim();

        if (!motivo) {
            erroPedido.textContent = "Escolha o motivo do cancelamento.";
            campoMotivo.focus();
            return;
        }

        if (motivo === "outros" && observacoes.length < 3) {
            erroPedido.textContent = "Descreva o motivo nas observações.";
            campoObs.focus();
            return;
        }

        enviarPedido.disabled = true;
        erroPedido.textContent = "";

        const { data, error } = await supabase.rpc("solicitar_cancelamento_locacao", {
            p_locacao: pedidoAtual.locacao.id,
            p_id_local: pedidoAtual.idLocal,
            p_motivo: motivo,
            p_observacoes: observacoes || null
        });

        enviarPedido.disabled = false;

        if (error) {

            console.warn("Cancelamento não solicitado:", error.code, error.message);

            const texto = mensagemErroCancelamento(error);

            if (/PENDENTE|ETAPA_INVALIDA/.test(error.message || "")) {
                janelaPedido.close();
                await recarregar();
                mostrarAviso(texto, "alerta");
            } else {
                erroPedido.textContent = texto;
            }

            return;
        }

        janelaPedido.close();

        // Só abre depois de salvo. Se o aparelho bloquear a janela,
        // o mesmo link fica no aviso e no cartão da reserva.
        if (contato) window.open(enderecoWhatsapp(data), "_blank", "noopener");

        await recarregar();

        mostrarAviso("Solicitação de cancelamento salva. A reserva continua ativa até a decisão." +
            (contato ? " Se o WhatsApp não abriu, toque no botão abaixo."
                : " Número da Versátil Sistemas não cadastrado: avise por outro meio."),
            "sucesso", criarLinkWhatsapp(data, "Abrir WhatsApp da Versátil Sistemas"));
    });

    // JANELA: APROVAR, RECUSAR OU RETIRAR

    const TEXTOS = {
        aprovar: {
            titulo: "Aprovar cancelamento",
            ajuda: "A reserva será cancelada e o horário ficará livre. Não é possível desfazer.",
            rotulo: "Observação da decisão (opcional)",
            botao: "Confirmar aprovação",
            pronto: "Cancelamento aprovado. O horário ficou livre."
        },
        recusar: {
            titulo: "Recusar cancelamento",
            ajuda: "A reserva continua valendo, e a chave volta a poder ser entregue.",
            rotulo: "Motivo da recusa (obrigatório)",
            botao: "Confirmar recusa",
            pronto: "Cancelamento recusado. A reserva continua ativa."
        },
        retirar: {
            titulo: "Retirar solicitação",
            ajuda: "O pedido é encerrado sem decisão, e a reserva continua valendo.",
            rotulo: "Motivo da retirada (opcional)",
            botao: "Retirar solicitação",
            pronto: "Solicitação retirada. A reserva continua ativa."
        }
    };

    const janelaDecisao = elemento("dialogo-decisao");
    const formDecisao = elemento("form-decisao");
    const campoDecisao = elemento("decisao-motivo");
    const erroDecisao = elemento("mensagem-decisao");
    const confirmarDecisao = elemento("btn-confirmar-decisao");

    let decisaoAtual = null;

    function abrirDecisao(l, c, tipo) {

        const t = TEXTOS[tipo];

        decisaoAtual = { c, tipo };

        formDecisao.reset();
        erroDecisao.textContent = "";
        confirmarDecisao.disabled = false;

        elemento("titulo-decisao").textContent = t.titulo;
        elemento("resumo-decisao").textContent =
            `${nomesEspacos[c.espaco] || c.espaco} · ${periodo(c)} · ` +
            `${c.morador_nome} (unidade ${c.unidade})`;
        elemento("ajuda-decisao").textContent = t.ajuda;
        elemento("rotulo-decisao").textContent = t.rotulo;
        confirmarDecisao.textContent = t.botao;
        confirmarDecisao.classList.toggle("btn-decisao-aprovar", tipo === "aprovar");
        elemento("pedido-decisao").replaceChildren(linhaPedido(c));

        janelaDecisao.showModal();
    }

    ["btn-fechar-decisao", "btn-voltar-decisao"].forEach(id =>
        elemento(id).addEventListener("click", () => janelaDecisao.close()));

    formDecisao.addEventListener("submit", async evento => {

        evento.preventDefault();

        if (confirmarDecisao.disabled) return;

        const { c, tipo } = decisaoAtual;
        const motivo = campoDecisao.value.trim();

        if (tipo === "recusar" && motivo.length < 3) {
            erroDecisao.textContent = "Informe o motivo da recusa.";
            campoDecisao.focus();
            return;
        }

        confirmarDecisao.disabled = true;
        erroDecisao.textContent = "";

        const { error } = tipo === "retirar"
            ? await supabase.rpc("retirar_cancelamento_locacao", {
                p_cancelamento: c.id, p_motivo: motivo || null
            })
            : await supabase.rpc("decidir_cancelamento_locacao", {
                p_cancelamento: c.id, p_aprovar: tipo === "aprovar", p_motivo: motivo || null
            });

        confirmarDecisao.disabled = false;

        if (error) {

            console.warn("Decisão não gravada:", error.code, error.message);

            const texto = mensagemErroCancelamento(error);

            if (/ETAPA_INVALIDA/.test(error.message || "")) {
                janelaDecisao.close();
                await recarregar();
                mostrarAviso(texto, "alerta");
            } else {
                erroDecisao.textContent = texto;
            }

            return;
        }

        janelaDecisao.close();

        await recarregar();

        mostrarAviso(TEXTOS[tipo].pronto, "sucesso");
    });

    // JANELA: REGRAS E NÚMERO (somente o usuário autorizado)

    const janelaRegras = elemento("dialogo-regras-cancelamento");
    const formRegras = elemento("form-regras-cancelamento");
    const erroRegras = elemento("mensagem-regras-cancelamento");
    const salvarRegras = elemento("btn-salvar-regras-cancelamento");

    elemento("regras-isentos").append(...Object.entries(MOTIVOS).map(([valor, nome]) => {

        const linha = document.createElement("label");
        const caixa = document.createElement("input");

        linha.className = "check-linha";
        caixa.type = "checkbox";
        caixa.name = "isento";
        caixa.value = valor;
        linha.append(caixa, ` ${nome}`);

        return linha;
    }));

    elemento("btn-regras-cancelamento").addEventListener("click", () => {

        if (!regras) {
            mostrarAviso(mensagemErroCancelamento(falha || { code: "PGRST205" }), "erro");
            return;
        }

        elemento("regras-numero").value = contato ? contato.telefone.slice(2) : "";
        elemento("regras-taxa").value = Number(regras.taxa_percentual);
        elemento("regras-horas").value = regras.antecedencia_horas;
        elemento("regras-validado").checked = Boolean(regras.validado_em);

        formRegras.querySelectorAll("[name=isento]").forEach(caixa => {
            caixa.checked = regras.motivos_isentos.includes(caixa.value);
        });

        elemento("regras-situacao").textContent = regras.validado_em
            ? `Validadas em ${formatarData(regras.validado_em)} por ${regras.validado_por_nome}.`
            : "Ainda não validadas pela administradora.";

        erroRegras.textContent = "";
        salvarRegras.disabled = false;

        janelaRegras.showModal();
    });

    ["btn-fechar-regras-cancelamento", "btn-voltar-regras-cancelamento"].forEach(id =>
        elemento(id).addEventListener("click", () => janelaRegras.close()));

    formRegras.addEventListener("submit", async evento => {

        evento.preventDefault();

        if (salvarRegras.disabled) return;

        const textoNumero = elemento("regras-numero").value.trim();
        const telefone = numeroCompleto(textoNumero);
        const taxa = elemento("regras-taxa").valueAsNumber;
        const horas = elemento("regras-horas").valueAsNumber;

        if (textoNumero ? !telefone : contato) {
            erroRegras.textContent = "Número inválido: informe o DDD e o número.";
            return;
        }

        if (!(taxa >= 0 && taxa <= 100)) {
            erroRegras.textContent = "A taxa deve ficar entre 0 e 100%.";
            return;
        }

        if (!Number.isInteger(horas) || horas < 0 || horas > 720) {
            erroRegras.textContent = "O prazo deve ficar entre 0 e 720 horas.";
            return;
        }

        salvarRegras.disabled = true;
        erroRegras.textContent = "";

        const isentos = [...formRegras.querySelectorAll("[name=isento]:checked")]
            .map(caixa => caixa.value);
        const validado = elemento("regras-validado").checked;

        let error = null;

        // Número e regras são gravados separados: só vai o que mudou
        if (telefone && telefone !== contato?.telefone) {

            const contatos = supabase.from("contatos_whatsapp");

            const resposta = contato
                ? await contatos.update({ telefone }).eq("id", contato.id).select("id")
                : await contatos.insert({
                    condominio_id: condominioId, funcao: FUNCAO_CONTATO,
                    nome: "Versátil Sistemas", telefone
                }).select("id");

            error = resposta.error || (resposta.data?.length ? null : { code: "42501" });

            if (!error) contato = { id: resposta.data[0].id, telefone };
        }

        const mudou = taxa !== Number(regras.taxa_percentual) ||
            horas !== regras.antecedencia_horas ||
            validado !== Boolean(regras.validado_em) ||
            [...isentos].sort().join() !== [...regras.motivos_isentos].sort().join();

        if (!error && mudou) {

            ({ error } = await supabase.rpc("salvar_regras_cancelamento", {
                p_condominio: condominioId,
                p_taxa: taxa,
                p_horas: horas,
                p_isentos: isentos,
                p_validado: validado
            }));
        }

        salvarRegras.disabled = false;

        if (error) {
            console.warn("Regras não gravadas:", error.code, error.message);
            erroRegras.textContent = mensagemErroCancelamento(error);
            return;
        }

        janelaRegras.close();

        await recarregar();

        mostrarAviso("Configuração salva. Vale para as próximas solicitações.", "sucesso");
    });

    return { carregar, pendente, pedidosDe, criarBlocos, criarAcoes };
}
