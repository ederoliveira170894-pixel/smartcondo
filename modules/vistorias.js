
import { supabase } from "../services/supabase.js";

import {
    obterEstrutura,
    obterChecklist
} from "./vistorias-estrutura.js";

// SMARTCONDO - VERSÁTIL SISTEMAS
// MÓDULO DE VISTORIAS - VISTORIAS DE ROTINA
//
// Como funciona a gravação:
//   1. Ao salvar, a vistoria é guardada primeiro NESTE APARELHO
//      (fila de sincronização). Assim nada se perde sem internet.
//   2. Em seguida é enviada ao Supabase. Se a internet cair,
//      ela fica na fila e é enviada quando a conexão voltar.
//   3. Cada vistoria tem um id_local único: se o envio repetir,
//      o banco recusa a cópia e ela não é gravada duas vezes.

// FILA LOCAL (uma por condomínio, neste aparelho)

function chaveFila(condominioId) {

    return `smartcondo-fila-vistorias-${condominioId}`;
}

export function lerFilaSincronizacao(condominioId) {

    try {

        const dados = JSON.parse(
            localStorage.getItem(chaveFila(condominioId)) || "[]"
        );

        return Array.isArray(dados)
            ? dados.filter(item => item && typeof item === "object")
            : [];

    } catch {

        return [];
    }
}

function gravarFila(condominioId, fila) {

    try {

        localStorage.setItem(chaveFila(condominioId), JSON.stringify(fila));

        return true;

    } catch {

        return false;
    }
}

// Identificador único (também funciona fora de https)
function gerarId() {

    if (typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }

    const b = crypto.getRandomValues(new Uint8Array(16));

    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;

    const h = [...b].map(x => x.toString(16).padStart(2, "0")).join("");

    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-` +
        `${h.slice(16, 20)}-${h.slice(20)}`;
}

const cortar = (texto, limite) =>
    texto.length > limite ? texto.slice(0, limite - 3) + "..." : texto;

const contarIrregulares = itens =>
    (itens || []).filter(i => i.status === "irregular").length;

// Falha de conexão (sem código do banco): tentar de novo depois
function erroDeRede(error) {

    return !navigator.onLine || !error?.code;
}

function mensagemErro(error) {

    if (error?.code === "42P01" || error?.code === "PGRST205") {
        return "Tabela de vistorias não encontrada: rode o script 05 no Supabase.";
    }

    if (error?.code === "42501") {
        return "Sem permissão para registrar vistorias.";
    }

    return `Não foi possível gravar (código ${error?.code || "?"}).`;
}

export async function iniciarVistorias(vinculo) {

    const modulo = document.getElementById("modulo-vistorias");

    if (!modulo || !vinculo?.condominio_id) return;

    const condominioId = vinculo.condominio_id;

    // Registram vistorias: administrador e zelador
    // (a mesma regra é aplicada no banco)
    const podeRegistrar = [
        "administrador",
        "zelador"
    ].includes(vinculo.perfil);

    const elemento = id => modulo.querySelector(`#${id}`);

    // Encerra os ouvintes globais quando o módulo sair da tela
    const controle = new AbortController();

    function moduloAtivo() {

        if (modulo.isConnected) return true;

        controle.abort();

        return false;
    }

    function criarTexto(tag, texto, classe) {

        const item = document.createElement(tag);

        item.textContent = texto;

        if (classe) item.className = classe;

        return item;
    }

    // ESTADO

    let estrutura = [];
    let registros = [];            // vistorias gravadas no Supabase
    let erroCarregamento = null;   // mensagem, se a consulta falhou
    let whatsappAdministracao = null;

    // chave "andar|ambiente" → elementos da tela
    const telaAmbientes = new Map();
    const telaAndares = new Map();

    const chave = r => `${r.andar_id}|${r.ambiente_id}`;

    // UTILITÁRIOS DE DATA

    const formatarData = valor =>
        new Date(valor).toLocaleString("pt-BR", {
            dateStyle: "short",
            timeStyle: "short"
        });

    const ehHoje = valor =>
        new Date(valor).toDateString() === new Date().toDateString();

    function quando(valor) {

        const data = new Date(valor);

        const hora = data.toLocaleTimeString("pt-BR", {
            hour: "2-digit",
            minute: "2-digit"
        });

        if (ehHoje(data)) return `Hoje ${hora}`;

        const ontem = new Date();
        ontem.setDate(ontem.getDate() - 1);

        if (data.toDateString() === ontem.toDateString()) {
            return `Ontem ${hora}`;
        }

        return `${data.toLocaleDateString("pt-BR", {
            day: "2-digit",
            month: "2-digit"
        })} ${hora}`;
    }

    // NAVEGAÇÃO ENTRE SEÇÕES (ABAS)

    const abas = [...modulo.querySelectorAll('[role="tab"]')];

    function selecionarAba(aba, focar = false) {

        abas.forEach(botao => {

            const ativa = botao === aba;

            botao.setAttribute("aria-selected", String(ativa));
            botao.tabIndex = ativa ? 0 : -1;

            elemento(botao.getAttribute("aria-controls"))
                .hidden = !ativa;
        });

        if (focar) aba.focus();

        // No celular a barra de abas rola para o lado:
        // mantém a aba escolhida à vista
        aba.scrollIntoView({ block: "nearest", inline: "nearest" });
    }

    abas.forEach((aba, indice) => {

        aba.addEventListener("click", () => selecionarAba(aba));

        // Setas do teclado trocam de aba
        aba.addEventListener("keydown", evento => {

            const passos = { ArrowRight: 1, ArrowLeft: -1 };

            if (evento.key === "Home") {
                evento.preventDefault();
                selecionarAba(abas[0], true);
            } else if (evento.key === "End") {
                evento.preventDefault();
                selecionarAba(abas[abas.length - 1], true);
            } else if (passos[evento.key]) {
                evento.preventDefault();
                const proxima =
                    (indice + passos[evento.key] + abas.length) % abas.length;
                selecionarAba(abas[proxima], true);
            }
        });
    });

    // REGISTROS: SUPABASE + FILA DESTE APARELHO

    function registrosDaFila() {

        return lerFilaSincronizacao(condominioId)
            .filter(item => item.tipo === "vistoria" && item.realizado_em)
            .map(item => ({
                ...item,
                pendente: true,
                irregularidades: contarIrregulares(item.itens),
                realizado_por_nome: "Este aparelho"
            }));
    }

    function todosRegistros() {

        const enviados = new Set(registros.map(r => r.id_local));

        return [
            ...registrosDaFila().filter(r => !enviados.has(r.id_local)),
            ...registros
        ].sort((a, b) =>
            new Date(b.realizado_em) - new Date(a.realizado_em)
        );
    }

    function ultimaPorAmbiente(lista) {

        const ultimas = new Map();

        // A lista já vem da mais recente para a mais antiga
        lista.forEach(r => {
            if (!ultimas.has(chave(r))) ultimas.set(chave(r), r);
        });

        return ultimas;
    }

    async function carregarVistorias() {

        const { data, error } = await supabase
            .from("vistorias")
            .select(
                "id, id_local, andar_id, andar_nome, ambiente_id, " +
                "ambiente_nome, itens, irregularidades, urgente, " +
                "observacao, chamado_id, realizado_por_nome, realizado_em"
            )
            .eq("condominio_id", condominioId)
            .order("realizado_em", { ascending: false })
            .limit(300);

        if (error) {

            console.error("Erro ao carregar vistorias:", error);

            erroCarregamento = erroDeRede(error)
                ? "Sem conexão: mostrando apenas as vistorias deste aparelho."
                : mensagemErro(error);

            return;
        }

        erroCarregamento = null;
        registros = data;
    }

    // WHATSAPP DA ADMINISTRAÇÃO (mensagem pronta; a pessoa envia)

    async function carregarWhatsappAdministracao() {

        if (!podeRegistrar) return;

        const { data, error } = await supabase
            .from("contatos_whatsapp")
            .select("telefone")
            .eq("condominio_id", condominioId)
            .eq("funcao", "administracao")
            .eq("ativo", true)
            .limit(1);

        if (error) {
            console.warn("WhatsApp da administração indisponível:", error.message);
            return;
        }

        whatsappAdministracao = data?.[0]?.telefone || null;
    }

    function criarLinkWhatsapp(r) {

        const linhas = [
            "*SmartCondo - Vistoria de rotina*",
            "",
            `*${r.ambiente_nome}* (${r.andar_nome})`,
            `Data: ${formatarData(r.realizado_em)}`
        ];

        if (r.urgente) linhas.push("*URGENTE*");

        linhas.push("", "Irregularidades:");

        (r.itens || [])
            .filter(i => i.status === "irregular")
            .forEach(i => {
                linhas.push(`- ${i.item}${i.obs ? `: ${i.obs}` : ""}`);
            });

        if (r.observacao) {
            linhas.push("", `Obs.: ${cortar(r.observacao, 500)}`);
        }

        if (r.chamado_id) {
            linhas.push("", "Manutenção aberta no SmartCondo.");
        }

        const link = criarTexto("a", "Avisar administração no WhatsApp", "btn-whatsapp");

        link.href =
            `https://wa.me/${whatsappAdministracao}` +
            `?text=${encodeURIComponent(linhas.join("\n"))}`;

        link.target = "_blank";
        link.rel = "noopener noreferrer";

        return link;
    }

    // ENVIO DA FILA AO SUPABASE

    function atualizarItemFila(idLocal, mudancas) {

        const fila = lerFilaSincronizacao(condominioId);

        const item = fila.find(i => i.id_local === idLocal);

        if (!item) return;

        Object.assign(item, mudancas);

        gravarFila(condominioId, fila);
    }

    function removerItemFila(idLocal) {

        gravarFila(
            condominioId,
            lerFilaSincronizacao(condominioId)
                .filter(i => i.id_local !== idLocal)
        );
    }

    function montarChamado(item) {

        const irregulares = item.itens.filter(i => i.status === "irregular");

        const linhas = [
            `Irregularidades encontradas na vistoria de rotina ` +
            `(${formatarData(item.realizado_em)}):`,
            "",
            ...irregulares.map(i =>
                `- ${i.item}${i.obs ? `: ${i.obs}` : ""}`
            )
        ];

        if (item.observacao) {
            linhas.push("", `Observação: ${item.observacao}`);
        }

        return {
            condominio_id: condominioId,
            titulo: cortar(`Vistoria: irregularidade em ${item.ambiente_nome}`, 150),
            local: cortar(`${item.andar_nome} - ${item.ambiente_nome}`, 150),
            categoria: item.categoria || "outros",
            prioridade: item.urgente ? "urgente" : "alta",
            status: "pendente",
            descricao: cortar(linhas.join("\n"), 5000)
        };
    }

    function montarVistoria(item) {

        return {
            condominio_id: condominioId,
            id_local: item.id_local,
            andar_id: item.andar_id,
            andar_nome: item.andar_nome,
            ambiente_id: item.ambiente_id,
            ambiente_nome: item.ambiente_nome,
            itens: item.itens,
            urgente: Boolean(item.urgente),
            observacao: item.observacao || null,
            chamado_id: item.chamado_id || null,
            realizado_em: item.realizado_em
        };
    }

    let envioEmAndamento = null;

    function enviarFila() {

        // Evita dois envios ao mesmo tempo
        if (!envioEmAndamento) {
            envioEmAndamento = executarEnvio()
                .finally(() => { envioEmAndamento = null; });
        }

        return envioEmAndamento;
    }

    async function executarEnvio() {

        const resultado = { enviados: 0, falhas: 0, offline: false };

        if (!navigator.onLine) {
            resultado.offline = true;
            return resultado;
        }

        const ids = lerFilaSincronizacao(condominioId)
            .filter(i => i.tipo === "vistoria")
            .map(i => i.id_local);

        for (const idLocal of ids) {

            // Relê a fila: outra aba pode já ter enviado
            const item = lerFilaSincronizacao(condominioId)
                .find(i => i.id_local === idLocal);

            if (!item) continue;

            // 1. Abre a manutenção (uma única vez por vistoria)

            if (item.abrir_chamado && !item.chamado_id &&
                contarIrregulares(item.itens) > 0) {

                const { data, error } = await supabase
                    .from("chamados")
                    .insert(montarChamado(item))
                    .select("id")
                    .single();

                if (error) {

                    if (erroDeRede(error)) {
                        resultado.offline = true;
                        break;
                    }

                    // Não impede o registro da vistoria
                    console.error("Erro ao abrir manutenção:", error);

                    item.abrir_chamado = false;
                    item.erro_chamado = "A manutenção não pôde ser aberta.";

                } else {

                    item.chamado_id = data.id;
                }

                atualizarItemFila(idLocal, {
                    abrir_chamado: item.abrir_chamado,
                    erro_chamado: item.erro_chamado || null,
                    chamado_id: item.chamado_id || null
                });
            }

            // 2. Grava a vistoria

            const { error } = await supabase
                .from("vistorias")
                .insert(montarVistoria(item));

            // 23505 = já gravada antes (envio repetido)
            if (!error || error.code === "23505") {

                removerItemFila(idLocal);

                resultado.enviados++;

                continue;
            }

            if (erroDeRede(error)) {
                resultado.offline = true;
                break;
            }

            console.error("Erro ao gravar vistoria:", error);

            atualizarItemFila(idLocal, { erro: mensagemErro(error) });

            resultado.falhas++;
        }

        if (resultado.enviados > 0 && moduloAtivo()) {
            await carregarVistorias();
        }

        if (moduloAtivo()) atualizarTudo();

        return resultado;
    }

    // INDICADOR DE CONEXÃO

    const statusConexao = elemento("status-conexao");

    function atualizarConexao() {

        const pendentes = lerFilaSincronizacao(condominioId).length;

        let estado = "online";
        let texto = "Online";

        if (!navigator.onLine) {
            estado = "offline";
            texto = "Offline";
        } else if (pendentes > 0) {
            estado = "pendente";
            texto = "Sincronização pendente";
        }

        statusConexao.className = `status-conexao conexao-${estado}`;
        statusConexao.textContent = texto;

        elemento("ind-sincronizacao").textContent = pendentes;

        const contador = elemento("aba-contador-sincronizacao");
        contador.textContent = pendentes;
        contador.hidden = pendentes === 0;
    }

    // INDICADORES

    function atualizarIndicadores(lista) {

        const ids = ["ind-vistorias-hoje", "ind-vistorias-pendentes",
            "ind-irregularidades", "ind-irregularidades-urgentes"];

        // Sem os dados do banco, os números ficariam errados
        if (erroCarregamento && registros.length === 0 &&
            lista.length === 0) {

            ids.forEach(id => { elemento(id).textContent = "—"; });

            return;
        }

        const conhecidos = new Set(telaAmbientes.keys());

        const deHoje = lista.filter(r => ehHoje(r.realizado_em));

        const vistoriadosHoje = new Set(
            deHoje.map(chave).filter(c => conhecidos.has(c))
        );

        const ultimas = [...ultimaPorAmbiente(lista).entries()]
            .filter(([c]) => conhecidos.has(c))
            .map(([, r]) => r);

        elemento("ind-vistorias-hoje").textContent = deHoje.length;

        elemento("ind-vistorias-pendentes").textContent =
            conhecidos.size - vistoriadosHoje.size;

        elemento("ind-irregularidades").textContent =
            ultimas.reduce((soma, r) => soma + (r.irregularidades || 0), 0);

        elemento("ind-irregularidades-urgentes").textContent =
            ultimas.filter(r => r.urgente && r.irregularidades > 0).length;
    }

    // VISTORIAS DE ROTINA: ANDARES E AMBIENTES

    function criarAmbiente(andar, ambiente) {

        const item = document.createElement("li");
        item.className = "ambiente";

        item.dataset.andar = andar.id;
        item.dataset.ambiente = ambiente.id;

        const info = document.createElement("div");
        info.className = "ambiente-info";

        info.append(criarTexto("strong", ambiente.nome));

        if (ambiente.detalhe) {
            info.append(criarTexto("small", ambiente.detalhe));
        }

        const situacao = criarTexto(
            "span",
            "Sem vistoria registrada",
            "ambiente-situacao"
        );

        item.append(info, situacao);

        let botao = null;

        if (podeRegistrar) {

            botao = criarTexto("button", "Iniciar vistoria", "btn-secundario");

            botao.type = "button";

            botao.addEventListener("click", () => {
                abrirVistoria(andar, ambiente);
            });

            item.append(botao);
        }

        telaAmbientes.set(`${andar.id}|${ambiente.id}`, { situacao, botao });

        return item;
    }

    function criarAndar(andar) {

        // <details> já vem fechado por padrão e funciona no teclado
        const painel = document.createElement("details");
        painel.className = "andar";
        painel.dataset.andar = andar.id;

        const resumo = document.createElement("summary");

        const seta = criarTexto("span", "▸", "andar-seta");
        seta.setAttribute("aria-hidden", "true");

        const titulo = document.createElement("span");
        titulo.className = "andar-titulo";

        titulo.append(criarTexto("strong", andar.nome));

        if (andar.descricao) {
            titulo.append(criarTexto("small", andar.descricao));
        }

        const total = andar.ambientes.length;

        const contador = criarTexto(
            "span",
            `${total} ${total === 1 ? "ambiente" : "ambientes"}`,
            "andar-contador"
        );

        telaAndares.set(andar.id, { contador, andar });

        resumo.append(seta, titulo, contador);

        const lista = document.createElement("ul");
        lista.className = "ambientes";

        andar.ambientes.forEach(ambiente => {
            lista.append(criarAmbiente(andar, ambiente));
        });

        painel.append(resumo, lista);

        return painel;
    }

    function renderizarAndares() {

        const container = elemento("lista-andares");

        if (estrutura.length === 0) {

            const vazio = document.createElement("div");
            vazio.className = "estado-vazio";
            vazio.append(
                criarTexto("span", "⌂"),
                criarTexto("h3", "Nenhum andar cadastrado")
            );

            container.replaceChildren(vazio);
            return;
        }

        container.replaceChildren(...estrutura.map(criarAndar));
    }

    // Atualiza a situação de cada ambiente sem redesenhar a lista
    // (os andares abertos continuam abertos)
    function atualizarSituacoes(lista) {

        const ultimas = ultimaPorAmbiente(lista);

        const feitosHoje = new Set(
            lista.filter(r => ehHoje(r.realizado_em)).map(chave)
        );

        telaAmbientes.forEach(({ situacao, botao }, c) => {

            const r = ultimas.get(c);

            situacao.className = "ambiente-situacao";

            if (!r) {

                situacao.textContent = "Sem vistoria registrada";

            } else {

                const nome = (r.realizado_por_nome || "").split(" ")[0];

                const resultado = r.irregularidades > 0
                    ? `${r.irregularidades} ${r.irregularidades === 1
                        ? "irregularidade" : "irregularidades"}`
                    : "OK";

                let texto = `${quando(r.realizado_em)} · ${nome} · ${resultado}`;

                if (r.pendente) texto += " · aguardando envio";

                situacao.textContent = texto;

                situacao.classList.add(
                    r.pendente ? "situacao-pendente"
                        : r.urgente && r.irregularidades > 0 ? "situacao-urgente"
                            : r.irregularidades > 0 ? "situacao-irregular"
                                : "situacao-ok"
                );
            }

            if (botao) {
                botao.textContent = feitosHoje.has(c)
                    ? "Nova vistoria"
                    : "Iniciar vistoria";
            }
        });

        telaAndares.forEach(({ contador, andar }) => {

            const feitos = andar.ambientes
                .filter(a => feitosHoje.has(`${andar.id}|${a.id}`)).length;

            contador.textContent =
                `${feitos}/${andar.ambientes.length} hoje`;

            contador.classList.toggle(
                "andar-completo",
                feitos === andar.ambientes.length
            );
        });
    }

    // HISTÓRICO

    const listaHistorico = elemento("lista-historico");
    const filtroHistorico = elemento("filtro-historico");

    function estadoVazio(icone, titulo, texto) {

        const vazio = document.createElement("div");
        vazio.className = "estado-vazio";
        vazio.append(criarTexto("span", icone), criarTexto("h3", titulo));

        if (texto) vazio.append(criarTexto("p", texto));

        return vazio;
    }

    function renderizarHistorico(lista) {

        const filtro = filtroHistorico.value;

        const filtrados = lista.filter(r =>
            !filtro ||
            (filtro === "irregular" && r.irregularidades > 0) ||
            (filtro === "urgente" && r.urgente && r.irregularidades > 0) ||
            (filtro === "ok" && r.irregularidades === 0)
        );

        if (filtrados.length === 0) {

            listaHistorico.replaceChildren(
                lista.length === 0
                    ? estadoVazio("▤", "Nenhuma vistoria registrada",
                        erroCarregamento ||
                        "As vistorias concluídas aparecerão aqui, com data, " +
                        "plantonista responsável e irregularidades encontradas.")
                    : estadoVazio("▤", "Nenhuma vistoria neste filtro")
            );

            return;
        }

        const itens = document.createElement("div");
        itens.className = "historico-vistorias";

        if (erroCarregamento) {
            itens.append(criarTexto("p", erroCarregamento, "mensagem-erro"));
        }

        filtrados.forEach(r => itens.append(criarRegistro(r)));

        listaHistorico.replaceChildren(itens);
    }

    function criarRegistro(r) {

        const card = document.createElement("article");

        card.className = "vistoria-registro";

        if (r.irregularidades > 0) card.classList.add("com-irregularidade");
        if (r.urgente && r.irregularidades > 0) card.classList.add("urgente");

        const topo = document.createElement("div");
        topo.className = "registro-topo";

        const titulo = document.createElement("div");

        titulo.append(
            criarTexto("strong", r.ambiente_nome),
            criarTexto("small",
                `${r.andar_nome} · ${formatarData(r.realizado_em)} · ` +
                `${r.realizado_por_nome}`)
        );

        let selo = "Sem irregularidades";
        let classeSelo = "selo selo-ok";

        if (r.irregularidades > 0) {
            selo = `${r.irregularidades} ${r.irregularidades === 1
                ? "irregularidade" : "irregularidades"}`;
            classeSelo = "selo selo-irregular";
        }

        if (r.urgente && r.irregularidades > 0) {
            selo += " · urgente";
            classeSelo = "selo selo-urgente";
        }

        topo.append(titulo, criarTexto("span", selo, classeSelo));

        card.append(topo);

        if (r.pendente) {
            card.append(criarTexto("p",
                r.erro || "Aguardando envio ao servidor",
                "registro-pendente"));
        }

        const irregulares = (r.itens || [])
            .filter(i => i.status === "irregular");

        if (irregulares.length) {

            const ul = document.createElement("ul");
            ul.className = "registro-itens";

            irregulares.forEach(i => {
                ul.append(criarTexto("li",
                    `${i.item}${i.obs ? `: ${i.obs}` : ""}`));
            });

            card.append(ul);
        }

        if (r.observacao) {
            card.append(criarTexto("p", `Obs.: ${r.observacao}`, "registro-obs"));
        }

        if (r.chamado_id) {
            card.append(criarTexto("p",
                "Manutenção aberta em Manutenções", "registro-chamado"));
        }

        if (irregulares.length && podeRegistrar && whatsappAdministracao) {

            const acoes = document.createElement("div");
            acoes.className = "registro-acoes";
            acoes.append(criarLinkWhatsapp(r));

            card.append(acoes);
        }

        return card;
    }

    filtroHistorico.addEventListener("change", () => {
        renderizarHistorico(todosRegistros());
    });

    // LISTA DE REGISTROS AGUARDANDO SINCRONIZAÇÃO

    const listaFila = elemento("lista-sincronizacao");

    // Guarda a mensagem de "nenhum registro" do HTML para reutilizar
    const filaVazia = listaFila.firstElementChild.cloneNode(true);

    function renderizarFila() {

        const fila = lerFilaSincronizacao(condominioId);

        elemento("btn-sincronizar").hidden = fila.length === 0;

        if (fila.length === 0) {
            listaFila.replaceChildren(filaVazia.cloneNode(true));
            return;
        }

        const itens = document.createElement("ul");
        itens.className = "fila-sincronizacao";

        fila.forEach(registro => {

            const item = document.createElement("li");

            item.append(
                criarTexto("strong", registro.descricao || "Registro"),
                criarTexto("small", registro.criado_em
                    ? formatarData(registro.criado_em)
                    : "")
            );

            if (registro.erro) {

                item.classList.add("com-erro");

                item.append(criarTexto("small", registro.erro, "fila-erro"));

                // Registro recusado pelo banco: pode ser descartado
                const descartar = criarTexto("button", "Descartar", "btn-secundario");

                descartar.type = "button";

                descartar.addEventListener("click", () => {

                    if (!confirm("Descartar este registro? Ele não será enviado.")) return;

                    removerItemFila(registro.id_local);

                    atualizarTudo();
                });

                item.append(descartar);
            }

            itens.append(item);
        });

        listaFila.replaceChildren(itens);
    }

    const mensagemSincronizacao = elemento("mensagem-sincronizacao");

    elemento("btn-sincronizar").addEventListener("click", async () => {

        const botao = elemento("btn-sincronizar");

        botao.disabled = true;
        botao.textContent = "Enviando...";
        mensagemSincronizacao.textContent = "";

        const r = await enviarFila();

        if (!moduloAtivo()) return;

        botao.disabled = false;
        botao.textContent = "Enviar agora";

        mensagemSincronizacao.textContent = r.offline
            ? "Sem conexão. Os registros serão enviados quando a internet voltar."
            : r.falhas
                ? `${r.enviados} enviado(s), ${r.falhas} com erro.`
                : `${r.enviados} registro(s) enviado(s).`;
    });

    // ATUALIZAÇÃO GERAL DA TELA

    function atualizarTudo() {

        if (!moduloAtivo()) return;

        const lista = todosRegistros();

        atualizarConexao();
        atualizarIndicadores(lista);
        atualizarSituacoes(lista);
        renderizarHistorico(lista);
        renderizarFila();
    }

    window.addEventListener("online", () => {
        atualizarTudo();
        enviarFila();
    }, { signal: controle.signal });

    window.addEventListener("offline", atualizarTudo,
        { signal: controle.signal });

    // Outra aba do navegador pode alterar a fila
    window.addEventListener("storage", evento => {
        if (evento.key === chaveFila(condominioId)) atualizarTudo();
    }, { signal: controle.signal });

    // AVISO APÓS SALVAR

    const aviso = elemento("aviso-vistoria");

    function mostrarAviso(texto, tipo, registro) {

        aviso.className = `aviso-vistoria aviso-${tipo}`;

        aviso.replaceChildren(criarTexto("p", texto));

        if (registro && registro.irregularidades > 0 && whatsappAdministracao) {
            aviso.append(criarLinkWhatsapp(registro));
        }

        aviso.hidden = false;
    }

    // CHECKLIST DA VISTORIA (JANELA)

    const dialogo = elemento("dialogo-vistoria");
    const formVistoria = elemento("form-vistoria");
    const listaItens = elemento("vistoria-itens");
    const blocoIrregular = elemento("vistoria-irregular");
    const mensagemVistoria = elemento("mensagem-vistoria");

    let vistoriaAtual = null;

    const OPCOES = [
        ["ok", "OK"],
        ["irregular", "Irregular"],
        ["na", "N/A"]
    ];

    function criarItemChecklist(texto, indice) {

        const li = document.createElement("li");
        li.className = "check-item";

        const grupo = document.createElement("fieldset");

        grupo.append(criarTexto("legend", texto));

        const opcoes = document.createElement("div");
        opcoes.className = "check-opcoes";

        OPCOES.forEach(([valor, rotulo]) => {

            const label = document.createElement("label");
            label.className = `opcao-${valor}`;

            const radio = document.createElement("input");
            radio.type = "radio";
            radio.name = `item-${indice}`;
            radio.value = valor;

            label.append(radio, criarTexto("span", rotulo));

            opcoes.append(label);
        });

        const obs = document.createElement("textarea");
        obs.className = "check-obs";
        obs.rows = 2;
        obs.maxLength = 300;
        obs.placeholder = "Descreva a irregularidade";
        obs.setAttribute("aria-label", `Irregularidade: ${texto}`);
        obs.hidden = true;

        grupo.append(opcoes, obs);

        grupo.addEventListener("change", () => {

            const irregular =
                grupo.querySelector("input:checked")?.value === "irregular";

            obs.hidden = !irregular;

            li.classList.toggle("marcado",
                Boolean(grupo.querySelector("input:checked")));

            atualizarBlocoIrregular();
        });

        li.append(grupo);

        return li;
    }

    function lerRespostas() {

        return [...listaItens.querySelectorAll(".check-item")].map(li => ({
            item: li.querySelector("legend").textContent,
            status: li.querySelector("input:checked")?.value || null,
            obs: li.querySelector(".check-obs").value.trim()
        }));
    }

    function atualizarBlocoIrregular() {

        blocoIrregular.hidden =
            !lerRespostas().some(r => r.status === "irregular");
    }

    function abrirVistoria(andar, ambiente) {

        if (!podeRegistrar) return;

        vistoriaAtual = { andar, ambiente };

        formVistoria.reset();

        mensagemVistoria.textContent = "";

        elemento("vistoria-titulo").textContent = ambiente.nome;

        elemento("vistoria-subtitulo").textContent =
            [andar.nome, ambiente.detalhe].filter(Boolean).join(" · ");

        listaItens.replaceChildren(
            ...obterChecklist(ambiente).map(criarItemChecklist)
        );

        blocoIrregular.hidden = true;

        elemento("btn-salvar-vistoria").disabled = false;

        dialogo.showModal();

        listaItens.scrollTop = 0;
        dialogo.querySelector(".dialogo-corpo").scrollTop = 0;
    }

    function fecharVistoria(perguntar) {

        const respondeu = lerRespostas().some(r => r.status);

        if (perguntar && respondeu &&
            !confirm("Sair sem salvar esta vistoria?")) {
            return false;
        }

        vistoriaAtual = null;

        if (dialogo.open) dialogo.close();

        return true;
    }

    elemento("btn-fechar-vistoria")
        .addEventListener("click", () => fecharVistoria(true));

    elemento("btn-cancelar-vistoria")
        .addEventListener("click", () => fecharVistoria(true));

    // Tecla Esc
    dialogo.addEventListener("cancel", evento => {
        evento.preventDefault();
        fecharVistoria(true);
    });

    elemento("btn-todos-ok").addEventListener("click", () => {

        listaItens.querySelectorAll(".check-item").forEach(li => {

            const marcado = li.querySelector("input:checked");

            // Não apaga o que já foi marcado como irregular ou N/A
            if (!marcado) {
                li.querySelector('input[value="ok"]').checked = true;
                li.querySelector("fieldset")
                    .dispatchEvent(new Event("change", { bubbles: true }));
            }
        });
    });

    formVistoria.addEventListener("submit", async evento => {

        evento.preventDefault();

        if (!vistoriaAtual || !podeRegistrar) return;

        const respostas = lerRespostas();

        const semResposta = respostas.findIndex(r => !r.status);

        if (semResposta >= 0) {

            mensagemVistoria.textContent =
                `Marque o item: ${respostas[semResposta].item}`;

            listaItens.children[semResposta]
                .scrollIntoView({ block: "center", behavior: "smooth" });

            return;
        }

        const semDescricao = respostas.findIndex(
            r => r.status === "irregular" && !r.obs
        );

        if (semDescricao >= 0) {

            mensagemVistoria.textContent =
                "Descreva cada irregularidade marcada.";

            listaItens.children[semDescricao].querySelector(".check-obs").focus();

            return;
        }

        const { andar, ambiente } = vistoriaAtual;

        const irregularidades = contarIrregulares(respostas);

        const agora = new Date().toISOString();

        const registro = {
            tipo: "vistoria",
            id_local: gerarId(),
            descricao: `Vistoria: ${ambiente.nome} (${andar.nome})`,
            criado_em: agora,
            realizado_em: agora,
            andar_id: andar.id,
            andar_nome: andar.nome,
            ambiente_id: ambiente.id,
            ambiente_nome: ambiente.nome,
            categoria: ambiente.categoria || "outros",
            itens: respostas.map(r => r.status === "irregular"
                ? { item: r.item, status: r.status, obs: r.obs }
                : { item: r.item, status: r.status }),
            urgente: irregularidades > 0 && elemento("vistoria-urgente").checked,
            abrir_chamado: irregularidades > 0 &&
                elemento("vistoria-abrir-chamado").checked,
            observacao: elemento("vistoria-observacao").value.trim() || null,
            chamado_id: null
        };

        // 1. Guarda neste aparelho antes de qualquer envio

        const fila = lerFilaSincronizacao(condominioId);

        fila.push(registro);

        if (!gravarFila(condominioId, fila)) {

            mensagemVistoria.textContent =
                "Não foi possível guardar a vistoria neste aparelho " +
                "(memória do navegador cheia ou bloqueada).";

            return;
        }

        fecharVistoria(false);

        mostrarAviso("Vistoria salva. Enviando...", "info");

        atualizarTudo();

        // 2. Envia ao Supabase

        const resultado = await enviarFila();

        if (!moduloAtivo()) return;

        const enviado = !lerFilaSincronizacao(condominioId)
            .some(i => i.id_local === registro.id_local);

        const gravado = registros.find(r => r.id_local === registro.id_local)
            || { ...registro, irregularidades };

        if (enviado) {

            let texto = `Vistoria de ${ambiente.nome} registrada`;

            texto += irregularidades
                ? ` com ${irregularidades} ${irregularidades === 1
                    ? "irregularidade" : "irregularidades"}.`
                : " sem irregularidades.";

            if (gravado.chamado_id) {
                texto += " Manutenção aberta em Manutenções.";
            }

            mostrarAviso(texto, irregularidades ? "alerta" : "sucesso", gravado);

        } else if (resultado.offline) {

            mostrarAviso(
                "Sem internet: vistoria guardada neste aparelho. " +
                "Ela será enviada quando a conexão voltar.",
                "alerta"
            );

        } else {

            const item = lerFilaSincronizacao(condominioId)
                .find(i => i.id_local === registro.id_local);

            mostrarAviso(
                `Vistoria guardada neste aparelho, mas não enviada: ` +
                `${item?.erro || "erro desconhecido"}`,
                "erro"
            );
        }
    });

    // INICIALIZAÇÃO

    if (!podeRegistrar) {

        elemento("vistorias-intro").textContent =
            "Somente consulta: as vistorias são registradas " +
            "pelo zelador e pelo administrador.";
    }

    estrutura = await obterEstrutura(condominioId);

    if (!moduloAtivo()) return;

    renderizarAndares();

    atualizarTudo();

    await Promise.all([
        carregarVistorias(),
        carregarWhatsappAdministracao()
    ]);

    if (!moduloAtivo()) return;

    atualizarTudo();

    // Envia o que ficou guardado de outros momentos
    if (lerFilaSincronizacao(condominioId).length > 0) {
        await enviarFila();
    }
}
