
import { supabase } from "../services/supabase.js";

import {
    obterEstrutura,
    obterChecklist
} from "./vistorias-estrutura.js";

import {
    MAX_FOTOS_ITEM,
    MAX_FOTOS_VISTORIA,
    comprimirFoto,
    guardarFotosLocais,
    lerFotoLocal,
    apagarFotosLocais,
    enviarFoto,
    criarLinksFotos,
    caminhoFoto
} from "./fotos-vistorias.js";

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

// RESULTADOS DE CADA ITEM DO CHECKLIST
// No banco, "avaria" e "faltando" são gravados como status
// "irregular" + campo "tipo" (o banco conta as irregularidades
// pelo status). "Não verificado" usa o status "na".

export const SINTOMAS_AC = [
    "Indicador de manutenção aceso",
    "Suspeita de falta de gás",
    "Vazamento ou gotejamento",
    "Possível problema no dreno",
    "Falha de refrigeração",
    "Ruído anormal"
];

function rotuloSituacao(i) {

    if (i.status === "ok") return "OK";
    if (i.status === "na") return "Não verificado";
    if (i.tipo === "faltando") return "Faltando";
    if (i.tipo === "avaria") return "Avaria / irregularidade";

    return "Irregular";  // registros anteriores
}

// Texto de um item irregular (histórico, manutenção e WhatsApp)
function descreverItem(i) {

    let texto = `${i.item} (${rotuloSituacao(i)})`;

    const extras = [];

    if (i.ac?.codigo) extras.push(`código exibido: ${i.ac.codigo}`);
    if (i.ac?.sintomas?.length) extras.push(i.ac.sintomas.join(", ").toLowerCase());
    if (i.luz_amarela) extras.push("luz amarela acesa no quadro");
    if (i.acessibilidade) extras.push("acessibilidade - prioritário");

    if (extras.length) texto += ` [${extras.join("; ")}]`;

    if (i.obs) texto += `: ${i.obs}`;

    return texto;
}

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// Quantidade de fotos guardadas no registro
const contarFotos = itens =>
    (itens || []).reduce((total, i) => total + (i.fotos?.length || 0), 0);

// Motivo de uma foto recusada pelo armazenamento
function mensagemErroFoto(error) {

    const texto = `${error?.message || ""}`.toLowerCase();
    const codigo = String(error?.status || error?.statusCode || "");

    if (texto.includes("bucket not found")) {
        return "pasta de fotos não encontrada: rode o script 07 no Supabase";
    }

    if (codigo === "403" || texto.includes("row-level") ||
        texto.includes("unauthorized")) {
        return "sem permissão para enviar fotos";
    }

    if (codigo === "413" || texto.includes("size")) {
        return "foto grande demais";
    }

    return `erro no envio da foto (código ${codigo || "?"})`;
}

const vaiParaManutencao = i =>
    i.status === "irregular" && i.tipo !== "faltando";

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
            .forEach(i => linhas.push(`- ${descreverItem(i)}`));

        const naoVerificados = (r.itens || [])
            .filter(i => i.status === "na").length;

        if (naoVerificados) {
            linhas.push("", `Itens não verificados: ${naoVerificados}`);
        }

        // As fotos são privadas: ficam no sistema, não vão no link
        const fotos = contarFotos(r.itens);

        if (fotos) {
            linhas.push("", `Fotos: ${fotos} no SmartCondo (Vistorias > Histórico).`);
        }

        linhas.push("", `Responsável: ${r.realizado_por_nome || "—"}`);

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

        // Somente avarias/irregularidades (itens faltando não
        // são serviço de manutenção: ficam na vistoria e no WhatsApp)
        const avarias = item.itens.filter(vaiParaManutencao);

        const linhas = [
            `Avarias / irregularidades encontradas na vistoria de rotina ` +
            `(${formatarData(item.realizado_em)}):`,
            "",
            ...avarias.map(i => `- ${descreverItem(i)}`)
        ];

        if (avarias.some(i => i.acessibilidade)) {
            linhas.push("",
                "Equipamento de acessibilidade: encaminhar ao responsável " +
                "técnico. Não improvisar testes ou reparos.");
        }

        if (item.observacao) {
            linhas.push("", `Observação: ${item.observacao}`);
        }

        const fotos = contarFotos(avarias);

        if (fotos) {
            linhas.push("", `Fotos: ${plural(fotos, "foto anexada", "fotos anexadas")} ` +
                "à vistoria (ver em Vistorias > Histórico).");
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

    // Envia as fotos ainda pendentes de um registro da fila.
    // Devolve "rede" se a conexão caiu (tenta de novo depois).
    // Foto recusada pelo armazenamento sai do registro e fica
    // anotada no item como "não enviada": a vistoria é gravada.
    // Motivo das fotos recusadas, por vistoria (para o aviso final)
    const avisosFotos = new Map();

    async function enviarFotosDoRegistro(item) {

        for (const caminho of [...item.fotos_pendentes]) {

            const { situacao, error } = await enviarFoto(caminho);

            if (situacao === "rede") return "rede";

            if (situacao === "erro") {

                console.error("Erro ao enviar foto:", error);

                item.aviso_fotos = mensagemErroFoto(error);

                avisosFotos.set(item.id_local, item.aviso_fotos);

                item.itens.forEach(i => {

                    if (!i.fotos?.includes(caminho)) return;

                    i.fotos = i.fotos.filter(c => c !== caminho);
                    i.fotos_nao_enviadas = (i.fotos_nao_enviadas || 0) + 1;

                    if (!i.fotos.length) delete i.fotos;
                });
            }

            item.fotos_pendentes = item.fotos_pendentes
                .filter(c => c !== caminho);

            atualizarItemFila(item.id_local, {
                itens: item.itens,
                fotos_pendentes: item.fotos_pendentes,
                aviso_fotos: item.aviso_fotos || null
            });
        }

        return "ok";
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

            // 0. Envia as fotos (antes da vistoria, para o registro
            //    nunca apontar para uma foto que não subiu)

            if (item.fotos_pendentes?.length) {

                const resultadoFotos = await enviarFotosDoRegistro(item);

                if (resultadoFotos === "rede") {
                    resultado.offline = true;
                    break;
                }
            }

            // 1. Abre a manutenção (uma única vez por vistoria)

            if (item.abrir_chamado && !item.chamado_id &&
                item.itens.some(vaiParaManutencao)) {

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

                await apagarFotosLocais(item.fotos_locais || []);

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

                const li = criarTexto("li", descreverItem(i),
                    i.tipo === "faltando" ? "item-faltando" : "");

                if (i.fotos?.length) {
                    li.append(" ", criarTexto("span",
                        `📷 ${plural(i.fotos.length, "foto", "fotos")}`, "selo-fotos"));
                }

                if (i.fotos_nao_enviadas) {
                    li.append(" ", criarTexto("span",
                        `${plural(i.fotos_nao_enviadas, "foto não enviada",
                            "fotos não enviadas")}`, "selo-fotos-falha"));
                }

                ul.append(li);
            });

            card.append(ul);
        }

        const fotos = (r.itens || [])
            .filter(i => i.status === "irregular" && i.fotos?.length)
            .flatMap(i => i.fotos.map(caminho => ({ caminho, item: i.item })));

        if (fotos.length) card.append(criarGaleria(fotos, Boolean(r.pendente)));

        if (r.pendente && r.aviso_fotos) {
            card.append(criarTexto("p", `Fotos: ${r.aviso_fotos}`, "registro-pendente"));
        }

        const naoVerificados = (r.itens || [])
            .filter(i => i.status === "na").length;

        if (naoVerificados) {
            card.append(criarTexto("p",
                `${naoVerificados} ${naoVerificados === 1
                    ? "item não verificado" : "itens não verificados"}`,
                "registro-obs"));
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

    // GALERIA DE FOTOS DE UM REGISTRO
    // Fotos no servidor: link temporário (5 minutos), pedido só
    // quando a pessoa toca em "Ver fotos". Fotos ainda na fila:
    // lidas deste aparelho.

    function criarGaleria(fotos, local) {

        const bloco = document.createElement("div");
        bloco.className = "registro-fotos";

        const botao = criarTexto("button",
            `Ver fotos (${fotos.length})`, "btn-secundario btn-ver-fotos");
        botao.type = "button";

        const galeria = document.createElement("div");
        galeria.className = "galeria-fotos";
        galeria.hidden = true;

        const urlsLocais = [];

        botao.addEventListener("click", async () => {

            if (!galeria.hidden) {
                galeria.hidden = true;
                botao.textContent = `Ver fotos (${fotos.length})`;
                return;
            }

            botao.disabled = true;
            botao.textContent = "Carregando fotos...";

            let links = [];
            let falhou = false;

            try {

                if (local) {

                    links = await Promise.all(fotos.map(async f => {
                        const blob = await lerFotoLocal(f.caminho);
                        if (!blob) return null;
                        const url = URL.createObjectURL(blob);
                        urlsLocais.push(url);
                        return url;
                    }));

                } else {

                    links = await criarLinksFotos(fotos.map(f => f.caminho));
                }

            } catch (error) {

                console.error("Erro ao abrir fotos:", error);
                falhou = true;
            }

            if (!botao.isConnected) return;

            galeria.replaceChildren();

            if (falhou) {

                galeria.append(criarTexto("p",
                    "Não foi possível abrir as fotos agora. Tente de novo.",
                    "mensagem-erro"));

            } else {

                fotos.forEach((f, i) => {

                    const figura = document.createElement("figure");

                    if (links[i]) {

                        const link = document.createElement("a");
                        link.href = links[i];
                        link.target = "_blank";
                        link.rel = "noopener noreferrer";

                        const img = document.createElement("img");
                        img.src = links[i];
                        img.alt = `Foto: ${f.item}`;
                        img.loading = "lazy";

                        link.append(img);
                        figura.append(link);

                    } else {

                        figura.append(criarTexto("p", "Foto indisponível", "foto-falha"));
                    }

                    figura.append(criarTexto("figcaption", f.item));

                    galeria.append(figura);
                });
            }

            galeria.hidden = false;
            botao.disabled = false;
            botao.textContent = "Ocultar fotos";
        });

        bloco.append(botao, galeria);

        return bloco;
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

                    apagarFotosLocais(registro.fotos_locais || []);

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
    const listaOcorrencias = elemento("lista-ocorrencias");
    const botaoOcorrencia = elemento("btn-add-ocorrencia");
    const blocoIrregular = elemento("vistoria-irregular");
    const campoUrgente = elemento("vistoria-urgente");
    const campoAbrirChamado = elemento("vistoria-abrir-chamado");
    const mensagemVistoria = elemento("mensagem-vistoria");

    // Limites da tabela vistorias (05_vistorias.sql):
    // até 40 itens e 20.000 bytes no checklist
    const MAX_ITENS = 40;
    const MAX_BYTES = 19000;

    let vistoriaAtual = null;      // { andar, ambiente, checklist }
    let nomeResponsavel = null;
    let contadorCampos = 0;

    // FOTOS ESCOLHIDAS NA JANELA (ainda não salvas)
    // Cada área de fotos guarda: [{ blob, url }]

    const fotosDaArea = new WeakMap();
    let fotosEmPreparo = 0;

    function totalFotosNaJanela() {

        return [...dialogo.querySelectorAll(".fotos-area")]
            .reduce((total, area) => total + (fotosDaArea.get(area)?.length || 0), 0);
    }

    function liberarFotosDaJanela() {

        dialogo.querySelectorAll(".fotos-area").forEach(area => {
            (fotosDaArea.get(area) || []).forEach(f => URL.revokeObjectURL(f.url));
            fotosDaArea.set(area, []);
        });
    }

    function desenharFotos(area) {

        const fotos = fotosDaArea.get(area) || [];
        const miniaturas = area.querySelector(".fotos-miniaturas");

        miniaturas.replaceChildren(...fotos.map((foto, i) => {

            const figura = document.createElement("figure");

            const img = document.createElement("img");
            img.src = foto.url;
            img.alt = `Foto ${i + 1}`;

            const remover = criarTexto("button", "×", "btn-remover-foto");
            remover.type = "button";
            remover.setAttribute("aria-label", `Remover foto ${i + 1}`);

            remover.addEventListener("click", () => {
                URL.revokeObjectURL(foto.url);
                fotos.splice(i, 1);
                desenharFotos(area);
            });

            figura.append(img, remover);

            return figura;
        }));

        const cheio = fotos.length >= MAX_FOTOS_ITEM;

        area.querySelector(".btn-foto").classList.toggle("desativado", cheio);
        area.querySelector(".foto-input").disabled = cheio;

        area.querySelector(".fotos-dica").textContent = cheio
            ? `Limite de ${MAX_FOTOS_ITEM} fotos neste item.`
            : `Opcional · até ${MAX_FOTOS_ITEM} fotos por item`;
    }

    function criarAreaFotos(descricao) {

        const area = document.createElement("div");
        area.className = "fotos-area";

        fotosDaArea.set(area, []);

        const input = document.createElement("input");
        input.type = "file";
        input.accept = "image/*";
        input.multiple = true;
        input.className = "foto-input";
        input.id = novoId("foto");

        const botao = document.createElement("label");
        botao.className = "btn-foto";
        botao.htmlFor = input.id;
        botao.textContent = "📷 Adicionar foto";
        botao.setAttribute("aria-label", `Adicionar foto: ${descricao}`);

        const miniaturas = document.createElement("div");
        miniaturas.className = "fotos-miniaturas";

        const dica = criarTexto("small", "", "fotos-dica");

        input.addEventListener("change", async evento => {

            // Não deixa a mudança marcar o item de novo
            evento.stopPropagation();

            const arquivos = [...input.files];
            input.value = "";

            const fotos = fotosDaArea.get(area);

            for (const arquivo of arquivos) {

                if (fotos.length >= MAX_FOTOS_ITEM) break;

                if (totalFotosNaJanela() >= MAX_FOTOS_VISTORIA) {
                    avisoErro(`Limite de ${MAX_FOTOS_VISTORIA} fotos por vistoria.`);
                    break;
                }

                fotosEmPreparo++;
                dica.textContent = "Preparando foto...";

                try {

                    const blob = await comprimirFoto(arquivo);

                    // Janela fechada enquanto preparava
                    if (!area.isConnected) return;

                    fotos.push({ blob, url: URL.createObjectURL(blob) });

                } catch (error) {

                    console.warn("Foto recusada:", error);
                    avisoErro(error.message || "Não foi possível usar esta foto.");

                } finally {

                    fotosEmPreparo--;
                }
            }

            if (area.isConnected) desenharFotos(area);
        });

        area.append(input, botao, dica, miniaturas);

        desenharFotos(area);

        return area;
    }

    function fotosDe(elemento) {

        return fotosDaArea.get(elemento.querySelector(".fotos-area")) || [];
    }

    const AVISO_PCD =
        "Equipamento de acessibilidade: registre apenas a condição " +
        "observada, sem testes além do procedimento autorizado e sem " +
        "reparo improvisado. A falha é tratada como urgente: encaminhe " +
        "ao responsável técnico e comunique a administração.";

    // Resultados possíveis de cada item
    const RESULTADOS = {
        ok: "OK",
        avaria: "Avaria / irregular",
        faltando: "Faltando",
        na: "Não verificado"
    };

    function novoId(prefixo) {

        contadorCampos++;

        return `${prefixo}-${contadorCampos}`;
    }

    function criarCheckbox(texto, classe, valor) {

        const label = document.createElement("label");
        label.className = "check-linha";

        const caixa = document.createElement("input");
        caixa.type = "checkbox";
        caixa.className = classe;
        if (valor) caixa.value = valor;

        label.append(caixa, criarTexto("span", texto));

        return label;
    }

    function criarItemChecklist(item, indice) {

        const li = document.createElement("li");
        li.className = "check-item";
        li.dataset.indice = indice;
        li.dataset.item = item.id;

        const grupo = document.createElement("fieldset");

        grupo.append(criarTexto("legend", item.nome));

        // Quantidade e o que verificar

        const info = document.createElement("div");
        info.className = "check-info";

        if (item.qtd) {

            const qtd = criarTexto("small", `Qtd.: ${item.qtd}`, "check-qtd");

            if (item.confirmar) {
                qtd.append(" ", criarTexto("span", "a confirmar", "selo-confirmar"));
            }

            info.append(qtd);
        }

        if (item.detalhe) info.append(criarTexto("small", item.detalhe));

        if (item.verificar) info.append(criarTexto("small", item.verificar));

        if (item.acessibilidade) {
            info.append(criarTexto("small", "Acessibilidade: falha é prioritária",
                "check-prioritario"));
        }

        // Opções de resultado

        const valores = ["ok", "avaria",
            ...(item.faltando ? ["faltando"] : []), "na"];

        const opcoes = document.createElement("div");
        opcoes.className = `check-opcoes opcoes-${valores.length}`;

        valores.forEach(valor => {

            const label = document.createElement("label");
            label.className = `opcao-${valor}`;

            const radio = document.createElement("input");
            radio.type = "radio";
            radio.name = `item-${indice}`;
            radio.value = valor;

            label.append(radio, criarTexto("span",
                item.rotulos?.[valor] || RESULTADOS[valor]));

            opcoes.append(label);
        });

        // Detalhes (aparecem em avaria ou faltando)

        const detalhes = document.createElement("div");
        detalhes.className = "check-detalhes";
        detalhes.hidden = true;

        const obs = document.createElement("textarea");
        obs.className = "check-obs";
        obs.rows = 2;
        obs.maxLength = 300;
        obs.setAttribute("aria-label", `Observação: ${item.nome}`);

        detalhes.append(obs);

        if (item.tipo === "ac") {

            const ac = document.createElement("div");
            ac.className = "check-extra so-avaria";

            ac.append(criarTexto("p", "Marque o que foi observado no aparelho:"));

            SINTOMAS_AC.forEach(sintoma => {
                ac.append(criarCheckbox(sintoma, "sintoma-ac", sintoma));
            });

            const idCodigo = novoId("codigo-erro");

            const rotulo = criarTexto("label",
                "Código de erro (somente se exibido no aparelho)");
            rotulo.htmlFor = idCodigo;

            const codigo = document.createElement("input");
            codigo.type = "text";
            codigo.id = idCodigo;
            codigo.className = "codigo-erro";
            codigo.maxLength = 30;
            codigo.autocomplete = "off";
            codigo.placeholder = "Deixe vazio se não houver código";

            ac.append(rotulo, codigo);

            detalhes.append(ac);
        }

        if (item.tipo === "aquecedor") {

            const aquecedor = document.createElement("div");
            aquecedor.className = "check-extra so-avaria";

            aquecedor.append(criarCheckbox(
                "Luz amarela acesa no quadro", "luz-amarela"));

            detalhes.append(aquecedor);
        }

        if (item.acessibilidade) {
            detalhes.append(criarTexto("p", AVISO_PCD, "aviso-pcd so-avaria"));
        }

        detalhes.append(criarAreaFotos(item.nome));

        grupo.append(info, opcoes, detalhes);

        grupo.addEventListener("change", () => atualizarItem(li));

        li.append(grupo);

        return li;
    }

    function atualizarItem(li) {

        const valor =
            li.querySelector(".check-opcoes input:checked")?.value || "";

        li.dataset.resultado = valor;
        li.classList.toggle("marcado", Boolean(valor));

        li.querySelector(".check-detalhes").hidden =
            valor !== "avaria" && valor !== "faltando";

        li.querySelectorAll(".so-avaria").forEach(parte => {
            parte.hidden = valor !== "avaria";
        });

        const item = vistoriaAtual?.checklist[li.dataset.indice];

        li.querySelector(".check-obs").placeholder = valor === "faltando"
            ? "O que está faltando? (ex.: 1 cadeira marrom)"
            : item?.placeholder || "Descreva a avaria ou irregularidade";

        atualizarBlocoIrregular();
    }

    // OCORRÊNCIAS ADICIONAIS (várias na mesma vistoria)

    function criarOcorrencia() {

        const bloco = document.createElement("div");
        bloco.className = "ocorrencia";

        const topo = document.createElement("div");
        topo.className = "ocorrencia-topo";

        const remover = criarTexto("button", "Remover", "btn-secundario");
        remover.type = "button";

        remover.addEventListener("click", () => {
            fotosDe(bloco).forEach(f => URL.revokeObjectURL(f.url));
            bloco.remove();
            atualizarOcorrencias();
        });

        topo.append(criarTexto("strong", "Ocorrência", "ocorrencia-titulo"), remover);

        const campo = (rotuloTexto, controle) => {

            const div = document.createElement("div");
            div.className = "campo";

            controle.id = novoId("ocorrencia");

            const rotulo = criarTexto("label", rotuloTexto);
            rotulo.htmlFor = controle.id;

            div.append(rotulo, controle);

            return div;
        };

        const nome = document.createElement("input");
        nome.type = "text";
        nome.className = "oc-nome";
        nome.maxLength = 80;
        nome.placeholder = "Ex.: Esteira, cadeira, luminária";

        const tipo = document.createElement("select");
        tipo.className = "oc-tipo";
        tipo.append(
            new Option("Avaria / defeito", "avaria"),
            new Option("Faltando", "faltando")
        );

        const obs = document.createElement("textarea");
        obs.className = "oc-obs";
        obs.rows = 2;
        obs.maxLength = 300;
        obs.placeholder = "Tipo de problema e observações";

        bloco.append(
            topo,
            campo("Item / equipamento", nome),
            campo("Situação", tipo),
            campo("Observação", obs),
            criarAreaFotos("ocorrência")
        );

        return bloco;
    }

    function atualizarOcorrencias() {

        const blocos = [...listaOcorrencias.querySelectorAll(".ocorrencia")];

        blocos.forEach((bloco, i) => {
            bloco.querySelector(".ocorrencia-titulo")
                .textContent = `Ocorrência ${i + 1}`;
        });

        const total = (vistoriaAtual?.checklist.length || 0) + blocos.length;

        botaoOcorrencia.disabled = total >= MAX_ITENS;

        atualizarBlocoIrregular();
    }

    botaoOcorrencia.addEventListener("click", () => {

        if (botaoOcorrencia.disabled) return;

        const bloco = criarOcorrencia();

        listaOcorrencias.append(bloco);

        atualizarOcorrencias();

        bloco.querySelector(".oc-nome").focus();
    });

    listaOcorrencias.addEventListener("change", atualizarBlocoIrregular);

    // LEITURA DAS RESPOSTAS

    function lerChecklist() {

        if (!vistoriaAtual) return [];

        return [...listaItens.querySelectorAll(".check-item")].map(li => ({
            li,
            item: vistoriaAtual.checklist[li.dataset.indice],
            valor: li.querySelector(".check-opcoes input:checked")?.value || null,
            obs: li.querySelector(".check-obs").value.trim(),
            fotos: fotosDe(li)
        }));
    }

    function lerOcorrencias() {

        return [...listaOcorrencias.querySelectorAll(".ocorrencia")].map(bloco => ({
            bloco,
            nome: bloco.querySelector(".oc-nome").value.trim(),
            tipo: bloco.querySelector(".oc-tipo").value,
            obs: bloco.querySelector(".oc-obs").value.trim(),
            fotos: fotosDe(bloco)
        }));
    }

    // Monta os itens no formato gravado em vistorias.itens
    function montarItens(respostas, ocorrencias) {

        const itens = respostas.map(({ li, item, valor, obs }) => {

            const registro = { id: item.id, item: item.nome };

            if (valor === "ok" || valor === "na") {
                registro.status = valor;
                return registro;
            }

            registro.status = "irregular";
            registro.tipo = valor;
            registro.obs = obs;

            if (valor === "avaria") {

                if (item.tipo === "ac") {

                    const sintomas = [...li.querySelectorAll(".sintoma-ac:checked")]
                        .map(caixa => caixa.value);

                    const codigo = li.querySelector(".codigo-erro").value.trim();

                    if (sintomas.length || codigo) {
                        registro.ac = {};
                        if (codigo) registro.ac.codigo = codigo;
                        if (sintomas.length) registro.ac.sintomas = sintomas;
                    }
                }

                if (item.tipo === "aquecedor" &&
                    li.querySelector(".luz-amarela").checked) {
                    registro.luz_amarela = true;
                }

                if (item.acessibilidade) registro.acessibilidade = true;
            }

            return registro;
        });

        ocorrencias.forEach(o => {
            itens.push({
                id: "ocorrencia",
                item: o.nome,
                status: "irregular",
                tipo: o.tipo,
                obs: o.obs,
                ocorrencia: true
            });
        });

        return itens;
    }

    // Dá a cada foto escolhida o seu caminho no armazenamento e
    // anota esses caminhos no item correspondente.
    // Fotos de itens marcados OK / não verificado são ignoradas.
    function anexarFotos(itens, respostas, ocorrencias, idLocal) {

        const origens = [
            ...respostas.map(r => r.fotos),
            ...ocorrencias.map(o => o.fotos)
        ];

        const fotos = [];

        itens.forEach((registro, posicao) => {

            if (registro.status !== "irregular") return;

            const escolhidas = origens[posicao] || [];

            if (!escolhidas.length) return;

            registro.fotos = escolhidas.map((foto, n) => {

                const caminho = caminhoFoto(condominioId, idLocal, posicao, n + 1);

                fotos.push({ caminho, blob: foto.blob });

                return caminho;
            });
        });

        return fotos;
    }

    function atualizarBlocoIrregular() {

        const respostas = lerChecklist();
        const ocorrencias = lerOcorrencias();

        const temAvaria =
            respostas.some(r => r.valor === "avaria") ||
            ocorrencias.some(o => o.tipo === "avaria");

        const temIrregular = temAvaria ||
            respostas.some(r => r.valor === "faltando") ||
            ocorrencias.length > 0;

        const falhaPcd = respostas.some(
            r => r.valor === "avaria" && r.item.acessibilidade
        );

        blocoIrregular.hidden = !temIrregular;

        // Itens faltando não viram manutenção
        elemento("linha-abrir-chamado").hidden = !temAvaria;

        // Falha de acessibilidade é sempre urgente
        campoUrgente.disabled = falhaPcd;
        if (falhaPcd) campoUrgente.checked = true;

        elemento("aviso-urgente-pcd").hidden = !falhaPcd;
    }

    // ABRIR E FECHAR A JANELA

    function abrirVistoria(andar, ambiente) {

        if (!podeRegistrar) return;

        vistoriaAtual = { andar, ambiente, checklist: obterChecklist(ambiente) };

        formVistoria.reset();

        mensagemVistoria.textContent = "";

        elemento("vistoria-titulo").textContent = ambiente.nome;

        elemento("vistoria-subtitulo").textContent =
            [andar.nome, ambiente.detalhe].filter(Boolean).join(" · ");

        elemento("vistoria-responsavel").textContent =
            `Responsável: ${nomeResponsavel || "usuário conectado"} · ` +
            `Início: ${formatarData(new Date())} ` +
            "(data e hora gravadas automaticamente)";

        const avisoAmbiente = elemento("vistoria-aviso-ambiente");
        avisoAmbiente.textContent = ambiente.aviso || "";
        avisoAmbiente.hidden = !ambiente.aviso;

        listaItens.replaceChildren(
            ...vistoriaAtual.checklist.map(criarItemChecklist)
        );

        listaOcorrencias.replaceChildren();

        botaoOcorrencia.textContent =
            `+ ${ambiente.rotuloOcorrencia || "Registrar outra ocorrência"}`;

        campoUrgente.disabled = false;

        atualizarOcorrencias();

        elemento("btn-salvar-vistoria").disabled = false;

        dialogo.showModal();

        dialogo.querySelector(".dialogo-corpo").scrollTop = 0;
    }

    function fecharVistoria(perguntar) {

        const respondeu =
            lerChecklist().some(r => r.valor) || lerOcorrencias().length > 0;

        if (perguntar && respondeu &&
            !confirm("Sair sem salvar esta vistoria?")) {
            return false;
        }

        vistoriaAtual = null;

        liberarFotosDaJanela();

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

            // Não apaga o que já foi marcado
            if (!li.querySelector(".check-opcoes input:checked")) {
                li.querySelector('.check-opcoes input[value="ok"]').checked = true;
                atualizarItem(li);
            }
        });
    });

    // ENCERRAR E SALVAR

    function avisoErro(texto, alvo) {

        mensagemVistoria.textContent = texto;

        if (alvo) {
            alvo.scrollIntoView({ block: "center", behavior: "smooth" });
            alvo.focus?.({ preventScroll: true });
        }
    }

    formVistoria.addEventListener("submit", async evento => {

        evento.preventDefault();

        if (!vistoriaAtual || !podeRegistrar) return;

        const respostas = lerChecklist();
        const ocorrencias = lerOcorrencias();

        const semResposta = respostas.find(r => !r.valor);

        if (semResposta) {
            avisoErro(`Marque o item: ${semResposta.item.nome}`, semResposta.li);
            return;
        }

        const semDescricao = respostas.find(
            r => (r.valor === "avaria" || r.valor === "faltando") && !r.obs
        );

        if (semDescricao) {
            avisoErro("Descreva cada avaria ou item faltando.",
                semDescricao.li.querySelector(".check-obs"));
            return;
        }

        const ocorrenciaIncompleta = ocorrencias.find(o => !o.nome || !o.obs);

        if (ocorrenciaIncompleta) {
            avisoErro("Preencha o item e a observação de cada ocorrência.",
                ocorrenciaIncompleta.bloco.querySelector(
                    ocorrenciaIncompleta.nome ? ".oc-obs" : ".oc-nome"));
            return;
        }

        if (fotosEmPreparo > 0) {
            avisoErro("Aguarde: ainda estou preparando as fotos.");
            return;
        }

        const idLocal = gerarId();

        const itens = montarItens(respostas, ocorrencias);

        const fotos = anexarFotos(itens, respostas, ocorrencias, idLocal);

        if (itens.length > MAX_ITENS) {
            avisoErro(`Limite de ${MAX_ITENS} itens por vistoria atingido.`);
            return;
        }

        if (new TextEncoder().encode(JSON.stringify(itens)).length > MAX_BYTES) {
            avisoErro("As observações estão longas demais para uma vistoria. " +
                "Resuma os textos e tente de novo.");
            return;
        }

        const { andar, ambiente } = vistoriaAtual;

        const irregularidades = contarIrregulares(itens);

        const falhaPcd = itens.some(i => i.acessibilidade);

        // Categoria da manutenção: a dos itens com avaria, se for
        // uma só; senão, a do ambiente
        const categorias = new Set(
            respostas
                .filter(r => r.valor === "avaria")
                .map(r => r.item.categoria || ambiente.categoria || "outros")
        );

        if (ocorrencias.some(o => o.tipo === "avaria")) {
            categorias.add(ambiente.categoria || "outros");
        }

        const categoria = categorias.size === 1
            ? [...categorias][0]
            : ambiente.categoria || "outros";

        const agora = new Date().toISOString();

        const caminhosFotos = fotos.map(f => f.caminho);

        const registro = {
            tipo: "vistoria",
            id_local: idLocal,
            fotos_locais: caminhosFotos,
            fotos_pendentes: caminhosFotos,
            descricao: `Vistoria: ${ambiente.nome} (${andar.nome})`,
            criado_em: agora,
            realizado_em: agora,
            andar_id: andar.id,
            andar_nome: andar.nome,
            ambiente_id: ambiente.id,
            ambiente_nome: ambiente.nome,
            categoria,
            itens,
            urgente: irregularidades > 0 && (campoUrgente.checked || falhaPcd),
            abrir_chamado: itens.some(vaiParaManutencao) &&
                campoAbrirChamado.checked,
            observacao: elemento("vistoria-observacao").value.trim() || null,
            chamado_id: null
        };

        // 1. Guarda neste aparelho antes de qualquer envio
        //    (primeiro as fotos, depois a vistoria)

        const botaoSalvar = elemento("btn-salvar-vistoria");

        if (fotos.length) {

            botaoSalvar.disabled = true;

            try {

                await guardarFotosLocais(fotos);

            } catch (error) {

                console.error("Erro ao guardar fotos:", error);

                botaoSalvar.disabled = false;

                avisoErro("Não foi possível guardar as fotos neste aparelho " +
                    "(memória cheia ou bloqueada). Remova as fotos e salve de novo.");

                return;
            }

            // Janela fechada enquanto guardava
            if (!vistoriaAtual) {
                apagarFotosLocais(caminhosFotos);
                return;
            }
        }

        const fila = lerFilaSincronizacao(condominioId);

        fila.push(registro);

        if (!gravarFila(condominioId, fila)) {

            apagarFotosLocais(caminhosFotos);

            botaoSalvar.disabled = false;

            avisoErro("Não foi possível guardar a vistoria neste aparelho " +
                "(memória do navegador cheia ou bloqueada).");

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

            const contar = (filtro, um, varios) => {
                const n = itens.filter(filtro).length;
                return n ? `${n} ${n === 1 ? um : varios}` : null;
            };

            const partes = [
                contar(i => i.status === "irregular" && i.tipo !== "faltando",
                    "avaria/irregularidade", "avarias/irregularidades"),
                contar(i => i.tipo === "faltando", "item faltando", "itens faltando"),
                contar(i => i.status === "na", "não verificado", "não verificados")
            ].filter(Boolean);

            let texto = `Vistoria de ${ambiente.nome} encerrada`;

            texto += partes.length
                ? `: ${partes.join(", ")}.`
                : ": tudo OK.";

            const fotosGravadas = contarFotos(gravado.itens);

            if (fotosGravadas) {
                texto += ` ${plural(fotosGravadas, "foto enviada", "fotos enviadas")}.`;
            }

            const fotosFalha = (gravado.itens || [])
                .reduce((t, i) => t + (i.fotos_nao_enviadas || 0), 0);

            if (fotosFalha) {
                texto += ` Atenção: ${plural(fotosFalha, "foto não enviada",
                    "fotos não enviadas")}` +
                    (avisosFotos.get(registro.id_local)
                        ? ` (${avisosFotos.get(registro.id_local)}).` : ".");
            }

            if (gravado.chamado_id) {
                texto += " Manutenção aberta em Manutenções.";
            }

            if (falhaPcd) {
                texto += " Falha de acessibilidade: comunique a administração.";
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

    // RESPONSÁVEL (nome do login, só para exibir na janela;
    // o banco grava o responsável sozinho)

    async function carregarResponsavel() {

        if (!podeRegistrar) return;

        try {

            const { data } = await supabase.auth.getSession();

            const usuarioId = data?.session?.user?.id;

            if (!usuarioId) return;

            const { data: membro } = await supabase
                .from("membros")
                .select("nome")
                .eq("user_id", usuarioId)
                .eq("condominio_id", condominioId)
                .limit(1);

            nomeResponsavel = membro?.[0]?.nome || null;

        } catch (error) {

            console.warn("Nome do responsável indisponível:", error);
        }
    }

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

    // Espaços em utilização (módulo Locações, script 09).
    // A limpeza não vê locações: o indicador fica "—".
    async function carregarEspacosEmUso() {

        if (vinculo.perfil === "limpeza") return;

        const { data, error } = await supabase
            .from("locacoes")
            .select("id")
            .eq("condominio_id", condominioId)
            .eq("status", "em_utilizacao")
            .gt("reserva_fim", new Date().toISOString());   // depois: aguardando devolução

        if (error || !moduloAtivo()) return;   // 09 ainda não rodado

        elemento("ind-espacos-uso").textContent = String((data || []).length);
    }

    await Promise.all([
        carregarVistorias(),
        carregarWhatsappAdministracao(),
        carregarResponsavel(),
        carregarEspacosEmUso()
    ]);

    if (!moduloAtivo()) return;

    atualizarTudo();

    // Envia o que ficou guardado de outros momentos
    if (lerFilaSincronizacao(condominioId).length > 0) {
        await enviarFila();
    }
}
