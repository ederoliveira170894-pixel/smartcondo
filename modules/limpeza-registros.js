
import { supabase } from "../services/supabase.js";

import { comprimirFoto } from "./fotos-vistorias.js";

import { PAVIMENTOS_LIMPEZA } from "./limpeza-estrutura.js?v=20261231j";

import {
    PASTA_FOTOS_LIMPEZA,
    EVENTO_FILA,
    lerFila,
    guardarLimpeza,
    descartarLimpeza,
    sincronizarLimpezas
} from "./limpeza-fila.js?v=20261231j";

import {
    EVENTO_AVISOS,
    lerAvisos,
    marcarVistas,
    textoAviso
} from "./limpeza-avisos.js?v=20261231j";

// SMARTCONDO - VERSÁTIL SISTEMAS
// LIMPEZA: REGISTRO E HISTÓRICO

const MIN_FOTOS = 4;
const MAX_FOTOS = 8;
const POR_PAGINA = 50;

const MESES = [
    "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
    "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
];

const faltaTabela = error => ["42P01", "PGRST205"].includes(error?.code);

const formatarData = valor => new Date(valor).toLocaleDateString("pt-BR");

const formatarHora = valor => new Date(valor)
    .toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

// Busca sem diferenciar acentos nem maiúsculas
const normalizar = texto => (texto || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

export function criar(tag, texto, classe) {

    const item = document.createElement(tag);

    if (texto) item.textContent = texto;
    if (classe) item.className = classe;

    return item;
}

export function preencherPeriodo(campoMes, campoAno) {

    MESES.forEach((nome, i) => campoMes.append(new Option(nome, i + 1)));

    campoAno.append(new Option(new Date().getFullYear()));
}

// AMBIENTES
// Vêm do cadastro (script 14). A última lista fica guardada no
// aparelho para funcionar sem internet.

async function carregarAmbientes(condominioId) {

    const chave = `smartcondo-ambientes-limpeza-${condominioId}`;

    const { data, error } = await supabase
        .from("limpeza_ambientes")
        .select("pavimento_id, pavimento_nome, ambiente_id, ambiente_nome, ordem, ativo")
        .eq("condominio_id", condominioId)
        .order("ordem");

    if (!error && data?.length) {

        try { localStorage.setItem(chave, JSON.stringify(data)); } catch { /* sem espaço */ }

        return { ambientes: data, faltaScript: false };
    }

    if (error) console.warn("Ambientes da limpeza:", error.message);

    let guardados = null;

    try { guardados = JSON.parse(localStorage.getItem(chave)); } catch { /* inválido */ }

    const iniciais = PAVIMENTOS_LIMPEZA.flatMap(p => p.ambientes.map(a => ({
        pavimento_id: p.id,
        pavimento_nome: p.nome,
        ambiente_id: a.id,
        ambiente_nome: a.nome,
        ativo: true
    })));

    return {
        ambientes: Array.isArray(guardados) && guardados.length ? guardados : iniciais,
        faltaScript: faltaTabela(error)
    };
}

function preencherPavimentos(campo, ambientes) {

    new Map(ambientes.map(a => [a.pavimento_id, a.pavimento_nome]))
        .forEach((nome, id) => campo.append(new Option(nome, id)));
}

function preencherAmbientes(campo, ambientes, pavimentoId, textoVazio) {

    const escolhido = campo.value;

    campo.replaceChildren(new Option(textoVazio, ""));

    new Map(ambientes
        .filter(a => !pavimentoId || a.pavimento_id === pavimentoId)
        .map(a => [a.ambiente_id, a.ambiente_nome]))
        .forEach((nome, id) => campo.append(new Option(nome, id)));

    // Mantém a escolha se ela ainda existir na lista
    campo.value = escolhido;

    if (campo.selectedIndex < 0) campo.value = "";
}

// LIMPEZAS QUE AINDA NÃO CHEGARAM AO SERVIDOR

function montarPendentes(modulo, aoEnviar) {

    const secao = modulo.querySelector("#limpezas-pendentes");
    const lista = modulo.querySelector("#lista-limpezas-pendentes");
    const botao = modulo.querySelector("#btn-enviar-pendentes");
    const aviso = modulo.querySelector("#aviso-limpezas-pendentes");

    function mostrar() {

        const fila = lerFila();

        secao.hidden = fila.length === 0;

        lista.replaceChildren(...fila.map(item => {

            const linha = criar("li");

            const texto = criar("div", "", "pendente-texto");

            texto.append(
                criar("strong", item.ambiente_nome),
                criar("small",
                    `${formatarData(item.realizado_em)} às ${formatarHora(item.realizado_em)}` +
                    ` · ${item.fotos.length} fotos`)
            );

            linha.append(texto);

            if (item.erro) {

                texto.append(criar("small", item.erro, "pendente-erro"));

                const descartar = criar("button", "Descartar", "btn-secundario");
                descartar.type = "button";

                descartar.addEventListener("click", () => {

                    if (confirm(`Descartar a limpeza de ${item.ambiente_nome}?\n\n` +
                        "Ela não foi enviada e as fotos serão perdidas.")) {
                        descartarLimpeza(item.id_local);
                    }
                });

                linha.append(descartar);
            }

            return linha;
        }));
    }

    botao.addEventListener("click", async () => {

        botao.disabled = true;
        aviso.textContent = "Enviando...";

        const { enviadas, offline } = await sincronizarLimpezas();

        botao.disabled = false;

        aviso.textContent = offline
            ? "Sem internet. O envio é automático quando a conexão voltar."
            : lerFila().length ? "Alguns registros não foram enviados." : "";

        if (enviadas.length) aoEnviar?.();
    });

    // Atualiza sozinho; sai junto com a tela
    const aoMudar = () => {

        if (!modulo.isConnected) {
            window.removeEventListener(EVENTO_FILA, aoMudar);
            return;
        }

        const antes = lista.childElementCount;

        mostrar();

        if (lista.childElementCount < antes) aoEnviar?.();
    };

    window.addEventListener(EVENTO_FILA, aoMudar);

    mostrar();
}

// REGISTRAR LIMPEZA

export async function montarRegistro(modulo, vinculo) {

    const elemento = id => modulo.querySelector(`#${id}`);

    const formulario = elemento("form-limpeza");
    const pavimento = elemento("limpeza-pavimento");
    const ambiente = elemento("limpeza-ambiente");
    const observacoes = elemento("limpeza-observacoes");
    const camera = elemento("limpeza-camera");
    const galeria = elemento("limpeza-galeria");
    const previa = elemento("limpeza-previa");
    const avisoFotos = elemento("aviso-limpeza-fotos");
    const mensagem = elemento("mensagem-limpeza");
    const botao = elemento("btn-registrar-limpeza");
    const campoData = elemento("limpeza-data");

    let fotos = []; // { blob, url }
    let preparando = false;
    let salvando = false;
    let bloqueado = true; // até conferir o script 14

    function mostrarMensagem(texto, tipo = "") {

        mensagem.textContent = texto;
        mensagem.className = `limpeza-mensagem ${tipo}`;
    }

    // DATA E HORÁRIO AUTOMÁTICOS

    const mostrarHora = () => {
        const agora = new Date();
        campoData.textContent = `${formatarData(agora)} às ${formatarHora(agora)}`;
    };

    mostrarHora();

    const relogio = setInterval(() => {

        // Saiu da tela: para o relógio e libera as fotos da memória
        if (!modulo.isConnected) {
            clearInterval(relogio);
            fotos.forEach(f => URL.revokeObjectURL(f.url));
            return;
        }

        mostrarHora();

    }, 15000);

    // FOTOS

    function atualizarFotos() {

        previa.replaceChildren(...fotos.map((foto, i) => {

            const item = criar("figure", "", "foto-previa");

            const imagem = criar("img");
            imagem.src = foto.url;
            imagem.alt = `Foto ${i + 1}`;

            const remover = criar("button", "×", "foto-remover");
            remover.type = "button";
            remover.setAttribute("aria-label", `Remover foto ${i + 1}`);

            remover.addEventListener("click", () => {

                if (salvando) return;

                URL.revokeObjectURL(foto.url);

                fotos = fotos.filter(f => f !== foto);

                atualizarFotos();
            });

            item.append(imagem, remover);

            return item;
        }));

        // Espaços que ainda faltam para o mínimo
        for (let n = fotos.length + 1; n <= MIN_FOTOS; n++) {
            const vaga = criar("span", String(n), "limpeza-vaga");
            vaga.setAttribute("aria-hidden", "true");
            previa.append(vaga);
        }

        const travar = bloqueado || preparando || salvando || fotos.length >= MAX_FOTOS;

        [camera, galeria].forEach(entrada => {
            entrada.disabled = travar;
            entrada.closest(".btn-foto").classList.toggle("desativado", travar);
        });

        botao.disabled = bloqueado || preparando || salvando;

        const faltam = MIN_FOTOS - fotos.length;

        avisoFotos.textContent = preparando ? "Preparando foto..."
            : faltam > 0 ? `${fotos.length} de ${MIN_FOTOS} fotos obrigatórias (máximo ${MAX_FOTOS}).`
                : `${fotos.length} fotos (máximo ${MAX_FOTOS}).`;
    }

    async function adicionarFotos(entrada) {

        const arquivos = [...entrada.files];

        // Permite escolher a mesma foto de novo depois
        entrada.value = "";

        if (!arquivos.length || preparando || salvando) return;

        const vagas = MAX_FOTOS - fotos.length;

        let falhas = 0;

        preparando = true;
        atualizarFotos();

        for (const arquivo of arquivos.slice(0, vagas)) {

            try {

                const blob = await comprimirFoto(arquivo);

                fotos.push({ blob, url: URL.createObjectURL(blob) });

            } catch (error) {

                console.warn("Foto ignorada:", error);

                falhas++;
            }
        }

        preparando = false;
        atualizarFotos();

        if (arquivos.length > vagas) {
            avisoFotos.textContent = `Limite de ${MAX_FOTOS} fotos: algumas não foram adicionadas.`;
        } else if (falhas) {
            avisoFotos.textContent = "Um arquivo não é uma imagem válida e foi ignorado.";
        }
    }

    camera.addEventListener("change", () => adicionarFotos(camera));
    galeria.addEventListener("change", () => adicionarFotos(galeria));

    // REGISTRAR

    formulario.addEventListener("submit", async evento => {

        evento.preventDefault();

        if (bloqueado || salvando) return;

        if (preparando) {
            mostrarMensagem("Aguarde: a foto ainda está sendo preparada.", "erro");
            return;
        }

        if (!pavimento.value || !ambiente.value) {
            mostrarMensagem("Escolha o pavimento e o ambiente.", "erro");
            return;
        }

        if (fotos.length < MIN_FOTOS) {
            const faltam = MIN_FOTOS - fotos.length;
            mostrarMensagem(
                `Faltam fotos: adicione mais ${faltam} para registrar.`, "erro");
            return;
        }

        const nome = ambiente.selectedOptions[0].textContent;

        salvando = true;
        atualizarFotos();
        botao.textContent = "Registrando...";
        mostrarMensagem("");

        try {

            const idLocal = await guardarLimpeza({
                pavimento_id: pavimento.value,
                ambiente_id: ambiente.value,
                ambiente_nome: nome,
                observacoes: observacoes.value.trim() || null
            }, fotos.map(f => f.blob));

            // Guardada: o formulário já pode ser limpo
            fotos.forEach(f => URL.revokeObjectURL(f.url));
            fotos = [];
            ambiente.value = "";
            observacoes.value = "";

            await sincronizarLimpezas();

            const pendente = lerFila().find(i => i.id_local === idLocal);

            if (!pendente) {
                mostrarMensagem(`Limpeza registrada: ${nome}.`, "sucesso");
            } else if (pendente.erro) {
                mostrarMensagem(`A limpeza ficou guardada neste aparelho. ${pendente.erro}`, "erro");
            } else {
                mostrarMensagem("Sem internet: a limpeza ficou guardada neste aparelho " +
                    "e será enviada quando a conexão voltar.", "aviso");
            }

        } catch (error) {

            console.error("Erro ao registrar limpeza:", error);

            mostrarMensagem("Não foi possível guardar a limpeza neste aparelho. " +
                "Verifique o espaço livre e tente de novo.", "erro");

        } finally {

            salvando = false;
            botao.textContent = "Registrar limpeza concluída";
            atualizarFotos();
        }
    });

    atualizarFotos();

    montarPendentes(modulo);

    // DADOS DO SERVIDOR

    const [{ ambientes, faltaScript }, membro] = await Promise.all([
        carregarAmbientes(vinculo.condominio_id),

        // A regra do banco só deixa cada pessoa ver o próprio cadastro
        supabase.from("membros").select("nome")
            .eq("condominio_id", vinculo.condominio_id).limit(1)
    ]);

    elemento("limpeza-responsavel").textContent =
        membro.data?.[0]?.nome || "Usuário conectado";

    const ativos = ambientes.filter(a => a.ativo);

    preencherPavimentos(pavimento, ativos);

    // Um pavimento só: já vem escolhido
    if (pavimento.options.length === 2) pavimento.selectedIndex = 1;

    const atualizarAmbientes = () =>
        preencherAmbientes(ambiente, ativos, pavimento.value || "-", "Selecione");

    pavimento.addEventListener("change", atualizarAmbientes);

    atualizarAmbientes();

    if (faltaScript) {
        mostrarMensagem("Registro indisponível: falta executar o script 14 no Supabase.", "erro");
        return;
    }

    bloqueado = false;
    atualizarFotos();
}

// HISTÓRICO DE LIMPEZA

export async function montarHistorico(modulo, vinculo) {

    const elemento = id => modulo.querySelector(`#${id}`);

    const lista = elemento("lista-limpezas");
    const contador = elemento("contador-limpezas");
    const mostrarMais = elemento("btn-mais-limpezas");

    const filtros = {
        pavimento: elemento("filtro-limpeza-pavimento"),
        ambiente: elemento("filtro-limpeza-ambiente"),
        responsavel: elemento("filtro-limpeza-responsavel"),
        data: elemento("filtro-limpeza-data"),
        mes: elemento("filtro-limpeza-mes"),
        ano: elemento("filtro-limpeza-ano")
    };

    let limpezas = [];
    let ambientes = [];
    let limite = POR_PAGINA;
    let aberta = null;
    let carregada = false;

    preencherPeriodo(filtros.mes, filtros.ano);

    // VISUALIZADOR DE FOTOS

    const visor = elemento("visor-limpeza");
    const imagemVisor = visor.querySelector("img");
    const legendaVisor = visor.querySelector(".visor-legenda");

    let galeria = { fotos: [], indice: 0, titulo: "" };

    function mostrarFoto(indice) {

        const total = galeria.fotos.length;

        galeria.indice = (indice + total) % total;

        imagemVisor.src = galeria.fotos[galeria.indice];
        imagemVisor.alt = `Foto ${galeria.indice + 1} de ${total}: ${galeria.titulo}`;
        legendaVisor.textContent = `Foto ${galeria.indice + 1} de ${total} · ${galeria.titulo}`;
    }

    elemento("visor-limpeza-anterior")
        .addEventListener("click", () => mostrarFoto(galeria.indice - 1));

    elemento("visor-limpeza-proxima")
        .addEventListener("click", () => mostrarFoto(galeria.indice + 1));

    elemento("visor-limpeza-fechar")
        .addEventListener("click", () => visor.close());

    // FOTOS DO REGISTRO (links temporários de 5 minutos, renovados em 4)

    const links = new Map();

    async function mostrarFotos(limpeza, grade) {

        const guardado = links.get(limpeza.id);

        let urls = guardado && Date.now() - guardado.quando < 240000
            ? guardado.urls : null;

        if (!urls) {

            grade.replaceChildren(criar("p", "Carregando fotos...", "historico-aviso"));

            const { data, error } = await supabase.storage
                .from(PASTA_FOTOS_LIMPEZA)
                .createSignedUrls(limpeza.fotos, 300);

            if (error) {

                console.error("Erro ao carregar fotos:", error);

                grade.replaceChildren(criar("p",
                    "Não foi possível carregar as fotos.", "historico-aviso"));

                return;
            }

            urls = (data || []).map(d => d.signedUrl || null);

            // Só guarda se vieram todas
            if (urls.every(Boolean)) {
                links.set(limpeza.id, { urls, quando: Date.now() });
            }
        }

        const disponiveis = urls.filter(Boolean);

        grade.replaceChildren(...urls.map((url, i) => {

            if (!url) return criar("span", "Foto indisponível", "foto-indisponivel");

            const abrir = criar("button", "", "manutencao-foto limpeza-foto");
            abrir.type = "button";
            abrir.setAttribute("aria-label", `Ampliar foto ${i + 1} de ${urls.length}`);

            const imagem = criar("img");
            imagem.src = url;
            imagem.alt = `Foto ${i + 1}`;

            abrir.append(imagem);

            abrir.addEventListener("click", () => {

                galeria = {
                    fotos: disponiveis,
                    indice: 0,
                    titulo: `${limpeza.ambiente_nome}, ${formatarData(limpeza.realizado_em)}`
                };

                mostrarFoto(disponiveis.indexOf(url));

                visor.showModal();
            });

            return abrir;
        }));
    }

    // LIMPEZAS NOVAS (só a administração recebe avisos)

    const secaoNovas = elemento("limpezas-novas");
    const mensagemNovas = elemento("aviso-limpezas-novas");
    const marcarTodas = elemento("btn-marcar-vistas");

    const ehNova = id => lerAvisos().some(l => l.id === id);

    const avisosProcurados = new Set();

    function mostrarNovas() {

        const novas = lerAvisos();

        secaoNovas.hidden = novas.length === 0;
        mensagemNovas.textContent = "";

        elemento("lista-limpezas-novas").replaceChildren(...novas.map(l => {

            const abrir = criar("button");
            abrir.type = "button";

            abrir.append(
                criar("strong", textoAviso(l.ambiente_nome)),
                criar("small", `${formatarData(l.realizado_em)} às ` +
                    `${formatarHora(l.realizado_em)} · ${l.realizado_por_nome}`)
            );

            abrir.addEventListener("click", () => abrirRegistro(l.id));

            const linha = criar("li");
            linha.append(abrir);

            return linha;
        }));

        lista.querySelectorAll("[data-limpeza]").forEach(registro => {
            registro.querySelector(".limpeza-nova").hidden =
                !ehNova(registro.dataset.limpeza);
        });
    }

    // Mostra os detalhes do aviso, mesmo com filtros ou lista longa
    function abrirRegistro(id) {

        const posicao = limpezas.findIndex(l => l.id === id);

        if (posicao < 0) {
            mensagemNovas.textContent = "Carregando a limpeza. Tente de novo em instantes.";
            carregar();
            return;
        }

        limparFiltros();

        limite = Math.max(POR_PAGINA, posicao + 1);

        renderizar();

        const registro = lista.querySelector(`[data-limpeza="${id}"]`);

        const cabecalho = registro.querySelector(".acordeao-cabecalho");

        if (cabecalho.getAttribute("aria-expanded") === "false") cabecalho.click();

        cabecalho.focus({ preventScroll: true });
        registro.scrollIntoView({ block: "start" });
    }

    marcarTodas.addEventListener("click", async () => {

        marcarTodas.disabled = true;

        const gravou = await marcarVistas(lerAvisos().map(l => l.id));

        marcarTodas.disabled = false;

        if (!gravou) {
            mensagemNovas.textContent = "Não foi possível marcar. Verifique a internet.";
        }
    });

    const aoChegarAviso = () => {

        if (!modulo.isConnected) {
            window.removeEventListener(EVENTO_AVISOS, aoChegarAviso);
            return;
        }

        mostrarNovas();

        // Chegou limpeza que ainda não está na lista: atualiza uma vez
        const faltam = lerAvisos().filter(l => !avisosProcurados.has(l.id) &&
            !limpezas.some(r => r.id === l.id));

        if (carregada && faltam.length) {
            faltam.forEach(l => avisosProcurados.add(l.id));
            carregar();
        }
    };

    window.addEventListener(EVENTO_AVISOS, aoChegarAviso);

    // LISTA

    function criarRegistro(limpeza) {

        const secao = criar("article", "", "acordeao-grupo");
        secao.dataset.limpeza = limpeza.id;

        const painel = criar("div", "", "acordeao-painel limpeza-detalhes");
        painel.id = `limpeza-${limpeza.id}`;
        painel.hidden = true;

        const cabecalho = criar("button", "", "acordeao-cabecalho");
        cabecalho.type = "button";
        cabecalho.setAttribute("aria-expanded", "false");
        cabecalho.setAttribute("aria-controls", painel.id);

        const icone = criar("span", "✓", "limpeza-feita");
        icone.setAttribute("aria-hidden", "true");

        const titulo = criar("span", "", "acordeao-titulo");
        titulo.append(
            criar("span", limpeza.ambiente_nome),
            criar("small", `${formatarData(limpeza.realizado_em)} às ` +
                `${formatarHora(limpeza.realizado_em)} · ${limpeza.realizado_por_nome}`)
        );

        const seta = criar("span", "", "acordeao-seta");
        seta.setAttribute("aria-hidden", "true");

        const nova = criar("span", "Nova", "limpeza-nova");
        nova.hidden = !ehNova(limpeza.id);

        cabecalho.append(icone, titulo, nova, seta);

        const dados = criar("dl", "", "limpeza-dados");

        [
            ["Ambiente", limpeza.ambiente_nome],
            ["Pavimento", limpeza.pavimento_nome],
            ["Responsável", limpeza.realizado_por_nome],
            ["Data", formatarData(limpeza.realizado_em)],
            ["Horário", formatarHora(limpeza.realizado_em)],
            ["Observações", limpeza.observacoes || "Sem observações"]
        ].forEach(([nome, valor]) => {
            const par = criar("div");
            par.append(criar("dt", nome), criar("dd", valor));
            dados.append(par);
        });

        const grade = criar("div", "", "manutencao-fotos-grade");

        painel.append(dados, criar("h4", `Fotos (${limpeza.fotos.length})`), grade);

        function abrir(mostrar) {

            painel.hidden = !mostrar;
            secao.classList.toggle("aberto", mostrar);
            cabecalho.setAttribute("aria-expanded", String(mostrar));

            if (mostrar) {
                mostrarFotos(limpeza, grade);
                marcarVistas([limpeza.id]);
            }
        }

        cabecalho.addEventListener("click", () => {

            const mostrar = painel.hidden;

            // Um registro aberto por vez
            aberta?.fechar();
            aberta = null;

            abrir(mostrar);

            if (mostrar) aberta = { id: limpeza.id, fechar: () => abrir(false) };
        });

        // Continua aberto depois de filtrar ou atualizar a lista
        if (aberta?.id === limpeza.id) {
            aberta.fechar = () => abrir(false);
            abrir(true);
        }

        secao.append(cabecalho, painel);

        return secao;
    }

    function filtrar() {

        const responsavel = normalizar(filtros.responsavel.value.trim());

        return limpezas.filter(l => {

            const quando = new Date(l.realizado_em);

            // Dia no horário do aparelho: AAAA-MM-DD
            const dia = [
                quando.getFullYear(),
                String(quando.getMonth() + 1).padStart(2, "0"),
                String(quando.getDate()).padStart(2, "0")
            ].join("-");

            return (!filtros.pavimento.value || l.pavimento_id === filtros.pavimento.value) &&
                (!filtros.ambiente.value || l.ambiente_id === filtros.ambiente.value) &&
                (!filtros.data.value || dia === filtros.data.value) &&
                (!filtros.mes.value || quando.getMonth() + 1 === Number(filtros.mes.value)) &&
                (!filtros.ano.value || quando.getFullYear() === Number(filtros.ano.value)) &&
                normalizar(l.realizado_por_nome).includes(responsavel);
        });
    }

    function renderizar() {

        const encontradas = filtrar();

        const filtrando = Object.values(filtros).some(f => f.value.trim());

        contador.textContent = filtrando
            ? `${encontradas.length} de ${limpezas.length}`
            : `${limpezas.length} ${limpezas.length === 1 ? "registro" : "registros"}`;

        lista.classList.toggle("seletor-equipamento", encontradas.length > 0);

        lista.replaceChildren(...(encontradas.length
            ? encontradas.slice(0, limite).map(criarRegistro)
            : [criar("p", limpezas.length
                ? "Nenhuma limpeza encontrada com esses filtros."
                : "Nenhuma limpeza registrada ainda.", "historico-aviso")]));

        mostrarMais.hidden = encontradas.length <= limite;
    }

    Object.values(filtros).forEach(campo => {

        campo.addEventListener(campo.type === "search" ? "input" : "change", () => {

            if (campo === filtros.pavimento) {
                preencherAmbientes(filtros.ambiente, ambientes,
                    filtros.pavimento.value, "Todos os ambientes");
            }

            limite = POR_PAGINA;

            renderizar();
        });
    });

    function limparFiltros() {

        Object.values(filtros).forEach(campo => { campo.value = ""; });

        preencherAmbientes(filtros.ambiente, ambientes, "", "Todos os ambientes");
    }

    elemento("btn-limpar-filtros-limpeza").addEventListener("click", () => {

        limparFiltros();

        limite = POR_PAGINA;

        renderizar();
    });

    mostrarMais.addEventListener("click", () => {

        limite += POR_PAGINA;

        renderizar();
    });

    // CARREGAR

    async function carregar() {

        const registros = [];
        const pagina = 500;

        while (true) {

            const { data, error } = await supabase
                .from("limpezas")
                .select("id, pavimento_id, pavimento_nome, ambiente_id, " +
                    "ambiente_nome, observacoes, fotos, realizado_por_nome, realizado_em")
                .eq("condominio_id", vinculo.condominio_id)
                .order("realizado_em", { ascending: false })
                .order("id", { ascending: false })
                .range(registros.length, registros.length + pagina - 1);

            if (!modulo.isConnected) return;

            if (error) {

                console.warn("Limpezas não carregadas:", error.message);

                lista.replaceChildren(criar("p", faltaTabela(error)
                    ? "Histórico indisponível: falta executar o script 14 no Supabase."
                    : "Não foi possível carregar as limpezas. Verifique a internet.",
                "historico-aviso"));

                return;
            }

            registros.push(...data);

            if (data.length < pagina) break;
        }

        limpezas = registros;
        carregada = true;

        // Anos que têm registros
        const anos = new Set([
            new Date().getFullYear(),
            ...limpezas.map(l => new Date(l.realizado_em).getFullYear())
        ]);

        const escolhido = filtros.ano.value;

        filtros.ano.replaceChildren(
            new Option("Todos os anos", ""),
            ...[...anos].sort((a, b) => b - a).map(a => new Option(a))
        );

        filtros.ano.value = escolhido;

        renderizar();
    }

    montarPendentes(modulo, carregar);

    mostrarNovas();

    // Todos os ambientes, inclusive desativados (registros antigos)
    ({ ambientes } = await carregarAmbientes(vinculo.condominio_id));

    preencherPavimentos(filtros.pavimento, ambientes);

    preencherAmbientes(filtros.ambiente, ambientes, "", "Todos os ambientes");

    await carregar();
}
