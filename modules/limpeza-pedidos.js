
import { supabase } from "../services/supabase.js";

import { criar, preencherPeriodo } from "./limpeza-registros.js?v=20261231j";

import {
    montarMensagem,
    linkWhatsapp,
    carregarSupervisora
} from "./limpeza-solicitacoes.js?v=20261231j";

// SMARTCONDO - VERSÁTIL SISTEMAS
// LIMPEZA: HISTÓRICO DE SOLICITAÇÕES
//
// Os pedidos não mudam: nomes, unidades, quantidades e data são os
// do momento do pedido. Reenviar só abre o WhatsApp com a mensagem
// original; não cria outro pedido nem altera a data.

const POR_PAGINA = 50;

// Mesma regra do banco (script 17). Os demais só consultam.
const PERFIS_CONFIRMAR = ["administrador", "limpeza"];

const formatarData = valor => new Date(valor).toLocaleDateString("pt-BR");

const formatarHora = valor => new Date(valor)
    .toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

const quandoQuem = (valor, nome) =>
    `${formatarData(valor)} às ${formatarHora(valor)} · ${nome || "Usuário"}`;

export async function montarSolicitacoes(modulo, vinculo) {

    const elemento = id => modulo.querySelector(`#${id}`);

    const lista = elemento("lista-solicitacoes");
    const contador = elemento("contador-solicitacoes");
    const mostrarMais = elemento("btn-mais-solicitacoes");

    const filtros = {
        data: elemento("filtro-solicitacao-data"),
        mes: elemento("filtro-solicitacao-mes"),
        ano: elemento("filtro-solicitacao-ano")
    };

    const podeConfirmar = PERFIS_CONFIRMAR.includes(vinculo.perfil);

    let pedidos = [];
    let supervisora = null;
    let limite = POR_PAGINA;
    let aberto = null; // id do pedido aberto (um por vez)

    preencherPeriodo(filtros.mes, filtros.ano);

    // SITUAÇÃO (somente o que foi confirmado manualmente)

    function situacao(p) {

        if (p.recebido_em) return ["Recebido", "recebido"];
        if (p.envio_confirmado_em) return ["Enviado", "enviado"];

        return ["Envio não confirmado", "pendente"];
    }

    async function confirmar(pedido, tipo, botao, aviso) {

        const pergunta = tipo === "envio"
            ? `Confirmar que a mensagem da solicitação nº ${pedido.numero} foi enviada?`
            : `Confirmar que os materiais da solicitação nº ${pedido.numero} foram recebidos?`;

        if (!confirm(`${pergunta}\n\nA confirmação não pode ser desfeita.`)) return;

        botao.disabled = true;

        const { data, error } = await supabase.rpc("confirmar_solicitacao_limpeza",
            { p_solicitacao: pedido.id, p_tipo: tipo });

        if (error || !data) {

            console.warn("Confirmação não gravada:", error?.message);

            botao.disabled = false;
            aviso.className = "limpeza-mensagem erro";
            aviso.textContent = error?.code
                ? "O servidor não aceitou a confirmação."
                : "Sem internet: nada foi confirmado. Tente de novo.";

            return;
        }

        pedidos = pedidos.map(p => p.id === data.id ? data : p);

        renderizar();
    }

    // DETALHES

    function criarDetalhes(p) {

        const painel = criar("div", "", "acordeao-painel limpeza-detalhes");
        painel.id = `solicitacao-${p.id}`;

        const dados = criar("dl", "", "limpeza-dados");

        const linhas = [
            ["Solicitação", `nº ${p.numero}`],
            ["Responsável", p.solicitado_por_nome],
            ["Data", formatarData(p.criado_em)],
            ["Horário", formatarHora(p.criado_em)],
            ["Envio", p.envio_confirmado_em
                ? quandoQuem(p.envio_confirmado_em, p.envio_confirmado_por_nome)
                : "Não confirmado"],
            ["Recebimento", p.recebido_em
                ? quandoQuem(p.recebido_em, p.recebido_por_nome)
                : "Não confirmado"],
            ["Observações", p.observacoes || "Sem observações"]
        ];

        linhas.forEach(([nome, valor]) => {
            const par = criar("div");
            par.append(criar("dt", nome), criar("dd", valor));
            dados.append(par);
        });

        const materiais = criar("ul", "", "solicitacao-itens");

        p.itens.forEach(i => {

            const nome = criar("span", i.nome);

            if (i.unidade) nome.append(criar("small", i.unidade));

            const item = criar("li");
            item.append(nome, criar("strong", String(i.quantidade)));

            materiais.append(item);
        });

        painel.append(dados, criar("h4", `Materiais (${p.itens.length})`), materiais);

        if (!podeConfirmar) return painel;

        const acoes = criar("div", "", "materiais-rodape-acoes solicitacao-acoes");
        const aviso = criar("p", "", "limpeza-mensagem");
        aviso.setAttribute("role", "status");

        if (supervisora) {

            const reenviar = criar("a", p.envio_confirmado_em
                ? "Reenviar pelo WhatsApp" : "Enviar pelo WhatsApp",
            "btn-whatsapp btn-whatsapp-limpeza");

            reenviar.href = linkWhatsapp(supervisora.telefone,
                montarMensagem(p, vinculo.condominios.nome));
            reenviar.target = "_blank";
            reenviar.rel = "noopener noreferrer";

            acoes.append(reenviar);

        } else {

            aviso.className = "limpeza-mensagem aviso";
            aviso.textContent = "Para reenviar, é preciso o número da supervisora " +
                "(tela Solicitar materiais).";
        }

        const botao = (texto, tipo) => {

            const b = criar("button", texto, "btn-secundario");
            b.type = "button";
            b.addEventListener("click", () => confirmar(p, tipo, b, aviso));

            acoes.append(b);
        };

        if (!p.envio_confirmado_em) botao("Já enviei a mensagem", "envio");
        if (!p.recebido_em) botao("Materiais recebidos", "recebimento");

        painel.append(acoes, aviso);

        return painel;
    }

    // LISTA

    function criarPedido(p) {

        const secao = criar("article", "", "acordeao-grupo");
        secao.dataset.solicitacao = p.id;

        const cabecalho = criar("button", "", "acordeao-cabecalho");
        cabecalho.type = "button";
        cabecalho.setAttribute("aria-controls", `solicitacao-${p.id}`);

        const titulo = criar("span", "", "acordeao-titulo");
        titulo.append(
            criar("span", `Solicitação nº ${p.numero}`),
            criar("small", quandoQuem(p.criado_em, p.solicitado_por_nome))
        );

        const [texto, classe] = situacao(p);

        const seta = criar("span", "", "acordeao-seta");
        seta.setAttribute("aria-hidden", "true");

        cabecalho.append(titulo,
            criar("span", texto, `solicitacao-situacao ${classe}`), seta);

        const painel = criarDetalhes(p);

        const abrir = mostrar => {
            painel.hidden = !mostrar;
            secao.classList.toggle("aberto", mostrar);
            cabecalho.setAttribute("aria-expanded", String(mostrar));
        };

        abrir(p.id === aberto);

        cabecalho.addEventListener("click", () => {

            const mostrar = painel.hidden;

            lista.querySelector(".acordeao-grupo.aberto .acordeao-cabecalho[aria-expanded=true]")
                ?.dispatchEvent(new Event("recolher"));

            aberto = mostrar ? p.id : null;

            abrir(mostrar);
        });

        cabecalho.addEventListener("recolher", () => abrir(false));

        secao.append(cabecalho, painel);

        return secao;
    }

    function filtrar() {

        return pedidos.filter(p => {

            const quando = new Date(p.criado_em);

            // Dia no horário do aparelho: AAAA-MM-DD
            const dia = [
                quando.getFullYear(),
                String(quando.getMonth() + 1).padStart(2, "0"),
                String(quando.getDate()).padStart(2, "0")
            ].join("-");

            return (!filtros.data.value || dia === filtros.data.value) &&
                (!filtros.mes.value || quando.getMonth() + 1 === Number(filtros.mes.value)) &&
                (!filtros.ano.value || quando.getFullYear() === Number(filtros.ano.value));
        });
    }

    function renderizar() {

        const encontrados = filtrar();

        const filtrando = Object.values(filtros).some(f => f.value);

        contador.textContent = filtrando
            ? `${encontrados.length} de ${pedidos.length}`
            : `${pedidos.length} ${pedidos.length === 1 ? "pedido" : "pedidos"}`;

        lista.classList.toggle("seletor-equipamento", encontrados.length > 0);

        lista.replaceChildren(...(encontrados.length
            ? encontrados.slice(0, limite).map(criarPedido)
            : [criar("p", pedidos.length
                ? "Nenhum pedido encontrado com esses filtros."
                : "Nenhum pedido registrado ainda.", "historico-aviso")]));

        mostrarMais.hidden = encontrados.length <= limite;
    }

    function aoFiltrar() {

        limite = POR_PAGINA;

        renderizar();
    }

    Object.values(filtros).forEach(campo => campo.addEventListener("change", aoFiltrar));

    elemento("btn-limpar-filtros-solicitacao").addEventListener("click", () => {

        Object.values(filtros).forEach(campo => { campo.value = ""; });

        aoFiltrar();
    });

    mostrarMais.addEventListener("click", () => {

        limite += POR_PAGINA;

        renderizar();
    });

    // CARREGAR

    const contato = podeConfirmar
        ? carregarSupervisora(vinculo.condominio_id) : null;

    const registros = [];
    const pagina = 500;

    while (true) {

        const { data, error } = await supabase
            .from("limpeza_solicitacoes")
            .select("*")
            .eq("condominio_id", vinculo.condominio_id)
            .order("numero", { ascending: false })
            .range(registros.length, registros.length + pagina - 1);

        if (!modulo.isConnected) return;

        if (error) {

            console.warn("Solicitações não carregadas:", error.message);

            lista.replaceChildren(criar("p",
                ["42P01", "PGRST205"].includes(error.code)
                    ? "Histórico indisponível: falta executar o script 17 no Supabase."
                    : "Não foi possível carregar os pedidos. Verifique a internet.",
                "historico-aviso"));

            return;
        }

        registros.push(...data);

        if (data.length < pagina) break;
    }

    supervisora = (await contato)?.contato || null;

    if (!modulo.isConnected) return;

    pedidos = registros;

    // Anos que têm pedidos
    const anos = new Set([
        new Date().getFullYear(),
        ...pedidos.map(p => new Date(p.criado_em).getFullYear())
    ]);

    filtros.ano.replaceChildren(
        new Option("Todos os anos", ""),
        ...[...anos].sort((a, b) => b - a).map(a => new Option(a))
    );

    renderizar();
}
