
import { supabase } from "../services/supabase.js";
import {
    dataDaCaptura,
    prepararOriginal,
    criarIdentificada
} from "./fotos-identificacao.js";

// SMARTCONDO - VERSÁTIL SISTEMAS
// MÓDULO DE MANUTENÇÕES

// Fotos das manutenções: pasta privada do script 12
const PASTA_FOTOS_MANUTENCAO = "manutencoes-fotos";
const MAX_FOTOS_MANUTENCAO = 6;

// Vídeo: 1 por manutenção, até 30 segundos, qualidade reduzida
// (cerca de 1 Mbps: 30 s ≈ 4 MB). Pasta privada do script 12.
const PASTA_VIDEOS_MANUTENCAO = "manutencoes-videos";
const DURACAO_MAX_VIDEO = 30;
const TAMANHO_MAX_VIDEO = 20 * 1024 * 1024;

const TIPOS_GRAVACAO = [
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm"
];

const EXTENSAO_VIDEO = {
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov"
};

// Coluna inexistente (script 12 ainda não rodado)
const faltaColuna = error =>
    error?.code === "42703" || error?.code === "PGRST204";

// tela: "registro"  → menu Manutenções (só o formulário)
//       "historico" → menu Histórico de manutenções (indicadores,
//                     filtros e lista; a edição abre ali mesmo)
export async function iniciarManutencoes(vinculo, tela = "registro") {

    const modulo = document.getElementById("modulo-manutencoes");

    if (!modulo || !vinculo?.condominio_id) return;

    const condominioId = vinculo.condominio_id;

    // PERMISSÕES (as mesmas regras são aplicadas no banco)
    // Administrador e zelador: abrem, editam, mudam status e registram
    // Administração: vê e comenta (sem mudar status)
    // Limpeza: vê e abre chamados (sempre como Pendente)

    const podeEditar = [
        "administrador",
        "zelador"
    ].includes(vinculo.perfil);

    const podeAbrir =
        podeEditar || vinculo.perfil === "limpeza";

    const podeComentar =
        podeEditar || vinculo.perfil === "administracao";

    // Manutenção concluída fica travada; só o administrador reabre
    // (a mesma regra é aplicada no banco: 08_trava_manutencao_concluida.sql)
    const podeReabrir = vinculo.perfil === "administrador";

    // Erro da trava do banco (script 08)
    const erroDeTrava = error =>
        String(error?.message || "").includes("MANUTENCAO_CONCLUIDA");

    let manutencoes = [];
    let equipamentos = new Map();
    let manutencaoEmEdicao = null;
    let manutencaoAberta = null;
    let salvando = false;
    let whatsappAdministracao = null;

    const historicosAbertos = new Set();
    const cacheHistorico = new Map();

    const elemento = id => modulo.querySelector(`#${id}`);

    const telaHistorico = tela === "historico";

    const formulario = elemento("form-manutencao");
    const cadastro = elemento("cadastro-manutencao");
    const tituloCadastro = cadastro.querySelector("h2");
    const mensagem = elemento("mensagem-manutencao");
    const lista = elemento("lista-manutencoes");
    const botaoSalvar = elemento("btn-salvar-manutencao");
    const campoEquipamento = elemento("equipamento-manutencao");
    const campoCategoria = elemento("categoria-manutencao");
    const filtroEquipamento = elemento("filtro-equipamento");
    const campoLocal = elemento("local-manutencao");
    const campoLocalOutro = elemento("local-outro-manutencao");
    const campoColaborador = elemento("colaborador-manutencao");
    const listaColaboradores = elemento("colaboradores-anteriores");
    const entradaCamera = elemento("camera-manutencao");
    const entradaGaleria = elemento("fotos-manutencao");
    const previaFotos = elemento("previa-fotos-manutencao");
    const avisoFotos = elemento("aviso-fotos-manutencao");

    // Script 12 (fotos e colaborador) disponível no banco
    let temRecursos12 = true;

    // Script 13 (dados de cada foto + versão original)
    let temRecursos13 = true;

    // Identificação gravada nas fotos
    const nomeCondominio = vinculo.condominios?.nome || "";
    let nomeUsuario = vinculo.nome || "";

    // Fotos do formulário: já salvas (caminhos) e novas (ainda no celular)
    let fotosSalvas = [];
    let fotosNovas = [];
    let fotosInfoSalvas = [];
    let preparandoFotos = false;

    // Vídeo do formulário: já salvo (caminho) ou novo (ainda no celular)
    let videoSalvo = null;
    let videoNovo = null;

    const botaoVideo = elemento("btn-video-manutencao");
    const botaoVideoArquivo = elemento("btn-video-arquivo-manutencao");
    const entradaVideoArquivo = elemento("video-arquivo-manutencao");
    const gravadorVideo = elemento("gravador-video-manutencao");
    const telaCamera = elemento("camera-video-manutencao");
    const tempoVideo = elemento("tempo-video-manutencao");
    const botaoGravar = elemento("btn-gravar-video");
    const botaoFecharCamera = elemento("btn-fechar-camera-video");
    const previaVideo = elemento("previa-video-manutencao");
    const avisoVideo = elemento("aviso-video-manutencao");

    // LOCAL / PAVIMENTO
    // Lista fixa de pavimentos + "Outro local" para digitar

    const LOCAL_OUTRO = "__outro";

    function mostrarLocalOutro(mostrar) {

        campoLocalOutro.hidden = !mostrar;
        campoLocalOutro.required = mostrar;

        if (!mostrar) campoLocalOutro.value = "";
    }

    campoLocal.addEventListener("change", () => {

        const outro = campoLocal.value === LOCAL_OUTRO;

        mostrarLocalOutro(outro);

        if (outro) campoLocalOutro.focus();
    });

    function lerLocal() {

        return campoLocal.value === LOCAL_OUTRO
            ? campoLocalOutro.value.trim()
            : campoLocal.value;
    }

    function preencherLocal(local) {

        const naLista = [...campoLocal.options].some(
            o => o.value === local && o.value !== LOCAL_OUTRO
        );

        if (naLista) {

            campoLocal.value = local;
            mostrarLocalOutro(false);

        } else {

            // Locais antigos ou vindos das vistorias (ex.: 34º andar)
            campoLocal.value = LOCAL_OUTRO;
            mostrarLocalOutro(true);
            campoLocalOutro.value = local || "";
        }
    }

    // COLABORADOR RESPONSÁVEL
    // Funcionário da EMPRESA que executou o serviço (texto livre).
    // Não confundir com quem registrou a manutenção ("Registrado por").
    // Sugestões: nomes já usados em outras manutenções.

    function lerColaborador() {

        return campoColaborador.value.trim().replace(/\s+/g, " ") || null;
    }

    function preencherColaborador(nome) {

        campoColaborador.value = nome || "";
    }

    function atualizarSugestoesColaborador() {

        const nomes = [...new Set(
            manutencoes.map(m => m.colaborador).filter(Boolean)
        )].sort((a, b) => a.localeCompare(b, "pt-BR"));

        listaColaboradores.replaceChildren(...nomes.map(n => new Option(n)));
    }

    // Nome de quem está usando o sistema (vai na identificação da foto).
    // A regra do banco só deixa cada pessoa ver o próprio cadastro.
    async function carregarMeuNome() {

        if (nomeUsuario) return;

        const { data, error } = await supabase
            .from("membros")
            .select("nome")
            .eq("condominio_id", condominioId)
            .limit(1);

        if (error) {
            console.warn("Nome do usuário indisponível:", error.message);
            return;
        }

        nomeUsuario = data?.[0]?.nome || "";
    }

    // FOTOS DA MANUTENÇÃO
    // "Tirar foto" abre direto a câmera; "Galeria" escolhe fotos já
    // tiradas. Ao salvar, cada foto vai em duas versões para a pasta
    // privada: a IDENTIFICADA (marca com condomínio, data e hora da
    // captura, local e quem registrou) e a ORIGINAL (sem marca).
    // A data original vem da própria foto (fotos-identificacao.js).
    // Sem GPS. Fotos salvas não são apagadas pelo aplicativo (evidência).

    const totalFotos = () => fotosSalvas.length + fotosNovas.length;

    function atualizarBotoesFotos() {

        const cheio = totalFotos() >= MAX_FOTOS_MANUTENCAO;

        const bloqueado = !temRecursos12 || !podeAbrir || cheio || preparandoFotos;

        [entradaCamera, entradaGaleria].forEach(entrada => {
            entrada.disabled = bloqueado;
            entrada.closest(".btn-foto").classList.toggle("desativado", bloqueado);
        });

        if (!temRecursos12) {

            avisoFotos.textContent =
                "Fotos indisponíveis: falta executar o script 12 no Supabase.";

        } else if (preparandoFotos) {

            avisoFotos.textContent = "Preparando foto...";

        } else {

            avisoFotos.textContent = cheio
                ? `Limite de ${MAX_FOTOS_MANUTENCAO} fotos atingido.`
                : `${totalFotos()} de ${MAX_FOTOS_MANUTENCAO} fotos. ` +
                  "A foto é reduzida no celular antes de enviar.";
        }
    }

    // Links temporários (5 minutos) para ver fotos salvas
    async function criarLinksFotosManutencao(caminhos) {

        if (!caminhos.length) return [];

        const { data, error } = await supabase.storage
            .from(PASTA_FOTOS_MANUTENCAO)
            .createSignedUrls(caminhos, 300);

        if (error) throw error;

        return (data || []).map(d => d?.signedUrl || null);
    }

    function criarMiniatura(url, descricao) {

        const imagem = document.createElement("img");

        imagem.alt = descricao;
        imagem.loading = "lazy";
        imagem.decoding = "async";

        if (url) imagem.src = url;

        return imagem;
    }

    // Texto da data de uma foto (nunca usa a data em que foi anexada
    // como se fosse a da captura)
    function legendaDaFoto(info) {

        if (!info) return "";

        const data = info.capturada_em ? new Date(info.capturada_em) : null;

        const quando = data
            ? data.toLocaleDateString("pt-BR") + " " +
              data.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
            : null;

        if (info.origem === "camera") return quando ? `Câmera · ${quando}` : "Câmera";

        return quando ? `Galeria · original ${quando}` : "Galeria · sem data original";
    }

    // Dados da foto nova no mesmo formato gravado no banco
    const infoDaFotoNova = foto => ({
        origem: foto.origem,
        capturada_em: foto.capturadaEm ? foto.capturadaEm.toISOString() : null
    });

    async function renderizarPreviaFotos() {

        previaFotos.replaceChildren();

        const salvas = fotosSalvas.map((_, i) => {

            const item = document.createElement("figure");
            item.className = "foto-previa foto-salva";

            const legenda = legendaDaFoto(fotosInfoSalvas[i]);

            item.append(
                criarMiniatura(null, `Foto ${i + 1} (salva)`),
                criarTexto("figcaption", legenda ? `Salva · ${legenda}` : "Salva")
            );

            previaFotos.append(item);

            return item;
        });

        fotosNovas.forEach((foto, i) => {

            const item = document.createElement("figure");
            item.className = "foto-previa";

            const remover = criarTexto("button", "×", "foto-remover");
            remover.type = "button";
            remover.setAttribute("aria-label", `Remover foto nova ${i + 1}`);

            remover.addEventListener("click", () => {

                if (salvando) return;

                URL.revokeObjectURL(foto.url);

                fotosNovas = fotosNovas.filter(f => f !== foto);

                renderizarPreviaFotos();
            });

            item.append(
                criarMiniatura(foto.url, `Foto nova ${fotosSalvas.length + i + 1}`),
                criarTexto("figcaption", legendaDaFoto(infoDaFotoNova(foto))),
                remover
            );

            previaFotos.append(item);
        });

        atualizarBotoesFotos();

        // Miniaturas das fotos já salvas (link temporário)
        if (salvas.length) {

            const caminhos = [...fotosSalvas];

            try {

                const links = await criarLinksFotosManutencao(caminhos);

                // Formulário trocou enquanto carregava
                if (caminhos.join() !== fotosSalvas.join()) return;

                salvas.forEach((item, i) => {
                    if (links[i]) item.querySelector("img").src = links[i];
                });

            } catch (error) {

                console.warn("Miniaturas indisponíveis:", error);
            }
        }
    }

    // origem: "camera" (Tirar foto) ou "galeria"
    async function adicionarFotos(entrada, origem) {

        const arquivos = [...(entrada.files || [])];

        // Permite escolher a mesma foto de novo depois
        entrada.value = "";

        if (!arquivos.length || salvando || preparandoFotos) return;

        const vagas = MAX_FOTOS_MANUTENCAO - totalFotos();

        if (vagas <= 0) return;

        preparandoFotos = true;
        atualizarBotoesFotos();

        let falhas = 0;

        try {

            for (const arquivo of arquivos.slice(0, vagas)) {

                try {

                    if (!arquivo?.type?.startsWith("image/")) {
                        throw new Error("Arquivo não é imagem.");
                    }

                    // Data original lida ANTES de reduzir (a redução
                    // descarta os dados internos do arquivo)
                    const capturadaEm = await dataDaCaptura(arquivo, origem);

                    // Versão original: sem marca, qualidade alta
                    const original = await prepararOriginal(arquivo);

                    fotosNovas.push({
                        original,
                        origem,
                        capturadaEm,
                        anexadaEm: new Date(),
                        url: URL.createObjectURL(original),
                        caminho: null,
                        caminhoOriginal: null
                    });

                } catch (error) {

                    console.warn("Foto ignorada:", error);

                    falhas++;
                }
            }

        } finally {

            preparandoFotos = false;
        }

        await renderizarPreviaFotos();

        if (arquivos.length > vagas) {
            avisoFotos.textContent =
                `Limite de ${MAX_FOTOS_MANUTENCAO} fotos: algumas não foram adicionadas.`;
        } else if (falhas) {
            avisoFotos.textContent = "Um arquivo não é uma imagem válida e foi ignorado.";
        }
    }

    entradaCamera.addEventListener("change", () => adicionarFotos(entradaCamera, "camera"));
    entradaGaleria.addEventListener("change", () => adicionarFotos(entradaGaleria, "galeria"));

    function limparFotosFormulario() {

        fotosNovas.forEach(f => URL.revokeObjectURL(f.url));

        fotosNovas = [];
        fotosSalvas = [];
        fotosInfoSalvas = [];

        renderizarPreviaFotos();
    }

    async function enviarArquivoFoto(caminho, blob) {

        const { error } = await supabase.storage
            .from(PASTA_FOTOS_MANUTENCAO)
            .upload(caminho, blob, {
                contentType: "image/jpeg",
                upsert: false,
                cacheControl: "3600"
            });

        if (error) {
            error.envioFoto = true;
            throw error;
        }
    }

    // Envia as fotos novas: a versão IDENTIFICADA (com a marca, a que
    // aparece no sistema) e a ORIGINAL (sem marca). Devolve os caminhos
    // e os dados de cada foto. O que já foi enviado numa tentativa
    // anterior não vai de novo.
    async function enviarFotosNovas(local) {

        const lote = crypto.randomUUID();

        let numero = fotosSalvas.length;

        const caminhos = [...fotosSalvas];

        // Fotos antigas sem dados (antes do script 13) ficam em branco
        const info = fotosSalvas.map((_, i) => fotosInfoSalvas[i] || null);

        for (const foto of fotosNovas) {

            numero++;

            // Local trocado depois de uma tentativa que falhou: a marca é
            // refeita e enviada de novo (a original já enviada continua)
            if (!foto.caminho || foto.localDaMarca !== local) {

                // Marca gravada com o local que está sendo salvo
                const identificada = await criarIdentificada(foto.original, {
                    condominio: nomeCondominio,
                    capturadaEm: foto.capturadaEm,
                    origem: foto.origem,
                    local,
                    responsavel: nomeUsuario
                });

                const caminho = `${condominioId}/${lote}/${numero}.jpg`;

                await enviarArquivoFoto(caminho, identificada);

                foto.caminho = caminho;
                foto.localDaMarca = local;
            }

            if (temRecursos13 && !foto.caminhoOriginal) {

                const caminhoOriginal = foto.caminho.replace(/\.jpg$/, "-original.jpg");

                await enviarArquivoFoto(caminhoOriginal, foto.original);

                foto.caminhoOriginal = caminhoOriginal;
            }

            caminhos.push(foto.caminho);

            info.push({
                ...infoDaFotoNova(foto),
                original: foto.caminhoOriginal,
                anexada_em: (foto.anexadaEm ||= new Date()).toISOString()
            });
        }

        return { caminhos, info };
    }

    // VÍDEO DA MANUTENÇÃO
    // Gravado dentro do aplicativo (câmera traseira, 720p, ~1 Mbps),
    // para no máximo 30 segundos. Sem gravação no navegador, usa a
    // câmera do aparelho e confere duração e tamanho.

    const suportaGravacao = Boolean(
        navigator.mediaDevices?.getUserMedia && window.MediaRecorder
    );

    const gravacao = {
        stream: null,
        gravador: null,
        partes: [],
        inicio: 0,
        relogio: null,
        descartar: false
    };

    const gravando = () => gravacao.gravador?.state === "recording";

    const formatarTempo = s =>
        `00:${String(Math.min(DURACAO_MAX_VIDEO, Math.floor(s))).padStart(2, "0")}`;

    function atualizarBotaoVideo() {

        const ocupado = Boolean(videoSalvo || videoNovo) ||
            Boolean(gravacao.stream);

        const bloqueado = !temRecursos12 || !podeAbrir || ocupado;

        botaoVideo.hidden = !suportaGravacao;
        botaoVideoArquivo.hidden = suportaGravacao;

        botaoVideo.disabled = bloqueado;
        entradaVideoArquivo.disabled = bloqueado;
        botaoVideoArquivo.classList.toggle("desativado", bloqueado);

        if (!temRecursos12) {
            avisoVideo.textContent =
                "Vídeo indisponível: falta executar o script 12 no Supabase.";
        } else if (videoSalvo || videoNovo) {
            avisoVideo.textContent = "1 vídeo por manutenção.";
        } else {
            avisoVideo.textContent =
                "1 vídeo de até 30 segundos, gravado em qualidade reduzida.";
        }
    }

    function escolherTipoGravacao() {

        const tipo = TIPOS_GRAVACAO.find(t => MediaRecorder.isTypeSupported?.(t)) || "";

        const base = tipo.split(";")[0] || "video/webm";

        return { tipo, base, extensao: EXTENSAO_VIDEO[base] || "webm" };
    }

    async function abrirCamera() {

        if (gravacao.stream || !suportaGravacao) return;

        const video = {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 24, max: 30 }
        };

        botaoVideo.disabled = true;

        try {

            try {
                gravacao.stream = await navigator.mediaDevices.getUserMedia({ video, audio: true });
            } catch (error) {
                // Sem microfone liberado: grava só a imagem
                if (error?.name !== "NotAllowedError" && error?.name !== "NotFoundError") throw error;
                gravacao.stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
            }

        } catch (error) {

            console.warn("Câmera indisponível:", error);

            avisoVideo.textContent =
                "Não foi possível abrir a câmera. Libere o acesso à câmera no navegador.";

            botaoVideo.disabled = false;

            return;
        }

        telaCamera.srcObject = gravacao.stream;
        telaCamera.play?.().catch(() => {});

        gravadorVideo.hidden = false;
        tempoVideo.textContent = `00:00 / ${formatarTempo(DURACAO_MAX_VIDEO)}`;
        botaoGravar.textContent = "● Iniciar gravação";
        botaoGravar.classList.remove("gravando");

        // Saiu da tela de Manutenções: desliga a câmera
        gravacao.relogio = setInterval(() => {

            if (!modulo.isConnected) {
                fecharCamera();
                return;
            }

            if (!gravando()) return;

            const segundos = (performance.now() - gravacao.inicio) / 1000;

            tempoVideo.textContent =
                `${formatarTempo(segundos)} / ${formatarTempo(DURACAO_MAX_VIDEO)}`;

            if (segundos >= DURACAO_MAX_VIDEO) pararGravacao();

        }, 250);

        atualizarBotaoVideo();

        gravadorVideo.scrollIntoView?.({ behavior: "smooth", block: "center" });
    }

    function iniciarGravacao() {

        if (!gravacao.stream || gravando()) return;

        const { tipo, base, extensao } = escolherTipoGravacao();

        const opcoes = { videoBitsPerSecond: 1000000, audioBitsPerSecond: 64000 };

        if (tipo) opcoes.mimeType = tipo;

        try {
            gravacao.gravador = new MediaRecorder(gravacao.stream, opcoes);
        } catch (error) {
            console.warn("Gravação indisponível:", error);
            avisoVideo.textContent = "Este celular não permite gravar vídeo pelo navegador.";
            return;
        }

        gravacao.partes = [];
        gravacao.descartar = false;

        gravacao.gravador.ondataavailable = evento => {
            if (evento.data?.size) gravacao.partes.push(evento.data);
        };

        gravacao.gravador.onstop = () => {

            const partes = gravacao.partes;
            const descartar = gravacao.descartar;
            const duracao = (performance.now() - gravacao.inicio) / 1000;

            gravacao.partes = [];
            gravacao.gravador = null;

            desligarCamera();

            if (descartar || !partes.length) {
                atualizarBotaoVideo();
                return;
            }

            const blob = new Blob(partes, { type: base });

            if (blob.size > TAMANHO_MAX_VIDEO) {
                avisoVideo.textContent = "O vídeo ficou grande demais. Grave de novo, mais curto.";
                atualizarBotaoVideo();
                return;
            }

            videoNovo = {
                blob,
                tipo: base,
                extensao,
                url: URL.createObjectURL(blob),
                duracao,
                caminho: null
            };

            renderizarPreviaVideo();
        };

        gravacao.inicio = performance.now();
        gravacao.gravador.start(1000);

        botaoGravar.textContent = "■ Parar gravação";
        botaoGravar.classList.add("gravando");
    }

    function pararGravacao() {

        if (gravando()) gravacao.gravador.stop();
    }

    function desligarCamera() {

        clearInterval(gravacao.relogio);
        gravacao.relogio = null;

        gravacao.stream?.getTracks().forEach(t => t.stop());
        gravacao.stream = null;

        telaCamera.srcObject = null;
        gravadorVideo.hidden = true;
    }

    // Fecha sem guardar o que estiver sendo gravado
    function fecharCamera() {

        if (gravando()) {
            gravacao.descartar = true;
            gravacao.gravador.stop();
            return;
        }

        desligarCamera();
        atualizarBotaoVideo();
    }

    botaoVideo.addEventListener("click", abrirCamera);

    botaoGravar.addEventListener("click", () => {
        if (gravando()) pararGravacao();
        else iniciarGravacao();
    });

    botaoFecharCamera.addEventListener("click", fecharCamera);

    window.addEventListener("pagehide", fecharCamera);

    // Câmera do aparelho (sem gravação no navegador)
    function duracaoDoArquivo(url) {

        return new Promise(resolver => {

            const v = document.createElement("video");

            v.preload = "metadata";
            v.muted = true;

            v.onloadedmetadata = () => resolver(v.duration);
            v.onerror = () => resolver(NaN);

            v.src = url;
        });
    }

    entradaVideoArquivo.addEventListener("change", async () => {

        const arquivo = entradaVideoArquivo.files?.[0];

        entradaVideoArquivo.value = "";

        if (!arquivo || videoNovo || videoSalvo) return;

        const base = (arquivo.type || "").split(";")[0];

        if (!EXTENSAO_VIDEO[base]) {
            avisoVideo.textContent = "Formato de vídeo não aceito (use MP4, WebM ou MOV).";
            return;
        }

        if (arquivo.size > TAMANHO_MAX_VIDEO) {
            avisoVideo.textContent = "Vídeo grande demais (máximo 20 MB). Grave até 30 segundos.";
            return;
        }

        const url = URL.createObjectURL(arquivo);

        const duracao = await duracaoDoArquivo(url);

        if (Number.isFinite(duracao) && duracao > DURACAO_MAX_VIDEO + 1) {
            URL.revokeObjectURL(url);
            avisoVideo.textContent = "O vídeo passa de 30 segundos. Grave de novo, mais curto.";
            return;
        }

        videoNovo = { blob: arquivo, tipo: base, extensao: EXTENSAO_VIDEO[base], url, duracao, caminho: null };

        renderizarPreviaVideo();
    });

    // Links temporários do vídeo (30 minutos: dá tempo de assistir)
    async function criarLinkVideo(caminho) {

        const { data, error } = await supabase.storage
            .from(PASTA_VIDEOS_MANUTENCAO)
            .createSignedUrls([caminho], 1800);

        if (error) throw error;

        return data?.[0]?.signedUrl || null;
    }

    function criarPlayer(url, descricao) {

        const player = document.createElement("video");

        player.controls = true;
        player.playsInline = true;
        player.preload = "metadata";
        player.setAttribute("aria-label", descricao);

        if (url) player.src = url;

        return player;
    }

    async function renderizarPreviaVideo() {

        previaVideo.replaceChildren();

        const caminho = videoSalvo;

        if (videoNovo) {

            const remover = criarTexto("button", "Remover vídeo", "btn-secundario");
            remover.type = "button";

            remover.addEventListener("click", () => {

                if (salvando) return;

                URL.revokeObjectURL(videoNovo.url);

                videoNovo = null;

                renderizarPreviaVideo();
            });

            previaVideo.append(
                criarPlayer(videoNovo.url, "Vídeo novo da manutenção"),
                remover
            );

        } else if (caminho) {

            const player = criarPlayer(null, "Vídeo salvo da manutenção");

            previaVideo.append(player, criarTexto("small", "Vídeo salvo"));

            criarLinkVideo(caminho)
                .then(url => { if (url && videoSalvo === caminho) player.src = url; })
                .catch(error => console.warn("Vídeo indisponível:", error));
        }

        previaVideo.hidden = !previaVideo.childElementCount;

        atualizarBotaoVideo();
    }

    function limparVideoFormulario() {

        fecharCamera();

        if (videoNovo) URL.revokeObjectURL(videoNovo.url);

        videoNovo = null;
        videoSalvo = null;

        renderizarPreviaVideo();
    }

    // Envia o vídeo novo; devolve o caminho (ou o já salvo)
    async function enviarVideoNovo() {

        if (!videoNovo) return videoSalvo;

        if (!videoNovo.caminho) {

            const caminho = `${condominioId}/${crypto.randomUUID()}/video.${videoNovo.extensao}`;

            const { error } = await supabase.storage
                .from(PASTA_VIDEOS_MANUTENCAO)
                .upload(caminho, videoNovo.blob, {
                    contentType: videoNovo.tipo,
                    upsert: false,
                    cacheControl: "3600"
                });

            if (error) {
                error.envioFoto = true;
                throw error;
            }

            videoNovo.caminho = caminho;
        }

        return videoNovo.caminho;
    }

    // Confere se o script 12 foi executado (colunas novas)
    async function verificarRecursos12() {

        const { error } = await supabase
            .from("chamados")
            .select("colaborador, fotos, video")
            .eq("condominio_id", condominioId)
            .limit(1);

        if (faltaColuna(error)) {

            temRecursos12 = false;
            temRecursos13 = false;

            campoColaborador.disabled = true;

        } else {

            // Script 13: dados de cada foto + versão original
            const { error: erro13 } = await supabase
                .from("chamados")
                .select("fotos_info")
                .eq("condominio_id", condominioId)
                .limit(1);

            if (faltaColuna(erro13)) temRecursos13 = false;
        }

        atualizarBotoesFotos();
        atualizarBotaoVideo();
    }

    // Colaborador no histórico (linha do tempo). Só quem registra
    // atualizações (administrador e zelador); se falhar, a manutenção
    // já está salva e o colaborador continua no cadastro.
    async function registrarColaboradorNoHistorico(chamadoId, colaborador) {

        if (!podeEditar) return;

        try {

            await registrarAtualizacao(chamadoId, colaborador
                ? `Colaborador responsável (empresa): ${colaborador}`
                : "Colaborador responsável removido");

        } catch (error) {

            console.warn("Colaborador não registrado no histórico:", error);
        }
    }

    const statusNomes = {
        pendente: "Pendente",
        andamento: "Em andamento",
        aguardando_peca: "Aguardando peça",
        aguardando_retorno: "Aguardando retorno",
        concluida: "Concluída"
    };

    const prioridadeNomes = {
        baixa: "Baixa",
        media: "Média",
        alta: "Alta",
        urgente: "Urgente"
    };

    const categoriaNomes = {
        eletrica: "Elétrica",
        hidraulica: "Hidráulica",
        elevadores: "Elevadores",
        piscina: "Piscina",
        climatizacao: "Climatização",
        cftv: "CFTV",
        bombas: "Bombas",
        civil: "Manutenção civil",
        outros: "Outros"
    };

    // UTILITÁRIOS

    const formatarData = valor =>
        new Date(valor).toLocaleString("pt-BR", {
            dateStyle: "short",
            timeStyle: "short"
        });

    // Remove acentos para a busca: "manutencao" encontra "manutenção"
    const normalizar = texto =>
        (texto || "")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase();

    function criarTexto(tag, texto, classe) {

        const item = document.createElement(tag);

        item.textContent = texto;

        if (classe) item.className = classe;

        return item;
    }

    // ESTADO INICIAL DOS CONTROLES

    modulo.querySelectorAll('[data-tela="historico"]')
        .forEach(secao => { secao.hidden = !telaHistorico; });

    if (telaHistorico) {
        elemento("titulo-tela-manutencoes").textContent = "Histórico de manutenções";
        elemento("subtitulo-tela-manutencoes").textContent =
            "Consulta e acompanhamento das manutenções registradas";
    }

    cadastro.hidden = telaHistorico || !podeAbrir;
    elemento("aviso-sem-registro").hidden = telaHistorico || podeAbrir;

    botaoSalvar.disabled = !podeAbrir;

    // Quem não pode editar não escolhe o status
    elemento("status-manutencao").disabled = !podeEditar;

    // EQUIPAMENTO / ÁREA DO CONDOMÍNIO
    // Lista da tabela "equipamentos", em categorias que abrem e
    // fecham (uma de cada vez). O valor gravado continua sendo o
    // equipamento_id: registros antigos não mudam.
    // Grupo e ordem vêm do script 11; sem ele, os elevadores ficam
    // em "Elevadores" e o restante em "Outros equipamentos".

    const GRUPOS_EQUIPAMENTO = [
        // ⇅ em vez do emoji de elevador (não aparece em aparelhos antigos)
        { id: "elevadores", nome: "Elevadores", icone: "⇅" },
        { id: "garagens", nome: "Garagens", icone: "🚗" },
        { id: "areas_tecnicas", nome: "Áreas técnicas", icone: "🔧" },
        { id: "portaria_externa", nome: "Portaria e áreas externas", icone: "🏢" },
        { id: "outros", nome: "Outros equipamentos", icone: "⚙" }
    ];

    const acordeao = elemento("acordeao-equipamentos");
    const resumoEquipamento = elemento("equipamento-escolhido");
    const nomeEscolhido = elemento("equipamento-escolhido-nome");
    const iconeEscolhido = elemento("equipamento-escolhido-icone");
    const botaoLimparEquipamento = elemento("btn-limpar-equipamento");

    const grupoDe = e =>
        GRUPOS_EQUIPAMENTO.some(g => g.id === e.grupo)
            ? e.grupo
            : e.categoria === "elevadores" ? "elevadores" : "outros";

    const infoGrupo = id => GRUPOS_EQUIPAMENTO.find(g => g.id === id);

    const ordenarEquipamentos = lista =>
        [...lista].sort((a, b) =>
            (a.ordem ?? 100) - (b.ordem ?? 100) ||
            a.nome.localeCompare(b.nome, "pt-BR", { numeric: true }));

    async function carregarEquipamentos() {

        const consultar = colunas => supabase
            .from("equipamentos")
            .select(colunas)
            .eq("condominio_id", condominioId)
            .order("nome");

        let { data, error } = await consultar("id, nome, categoria, ativo, grupo, ordem");

        // Script 11 ainda não rodado (sem grupo / ordem): lista simples
        if (error?.code === "42703" || error?.code === "PGRST204") {
            ({ data, error } = await consultar("id, nome, categoria, ativo"));
        }

        if (error) {

            console.error("Erro ao carregar equipamentos:", error);

            montarAcordeao([]);

            return;
        }

        const ordenados = ordenarEquipamentos(data || []);

        equipamentos = new Map(ordenados.map(e => [e.id, e]));

        // No formulário, apenas os ativos
        montarAcordeao(ordenados.filter(e => e.ativo));

        // No filtro, todos (para achar registros antigos), por categoria
        GRUPOS_EQUIPAMENTO.forEach(g => {

            const doGrupo = ordenados.filter(e => grupoDe(e) === g.id);

            if (!doGrupo.length) return;

            const grupo = document.createElement("optgroup");
            grupo.label = g.nome;

            doGrupo.forEach(e => grupo.append(new Option(e.nome, e.id)));

            filtroEquipamento.append(grupo);
        });
    }

    function criarOpcaoEquipamento(id, nome) {

        const opcao = document.createElement("label");
        opcao.className = "acordeao-opcao";

        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = "equipamento-opcao";
        radio.value = id;

        radio.addEventListener("change", () => {
            if (radio.checked) selecionarEquipamento(id, { sugerirCategoria: true, manterAberto: true });
        });

        opcao.append(radio, criarTexto("span", nome));

        return opcao;
    }

    function montarAcordeao(ativos) {

        acordeao.replaceChildren();

        GRUPOS_EQUIPAMENTO.forEach(g => {

            const itens = ativos.filter(e => grupoDe(e) === g.id);

            if (!itens.length) return;

            const secao = document.createElement("section");
            secao.className = "acordeao-grupo";
            secao.dataset.grupo = g.id;

            const idPainel = `grupo-equipamento-${g.id}`;

            const cabecalho = document.createElement("button");
            cabecalho.type = "button";
            cabecalho.className = "acordeao-cabecalho";
            cabecalho.setAttribute("aria-expanded", "false");
            cabecalho.setAttribute("aria-controls", idPainel);

            const icone = criarTexto("span", g.icone, "acordeao-icone");
            icone.setAttribute("aria-hidden", "true");

            const seta = criarTexto("span", "", "acordeao-seta");
            seta.setAttribute("aria-hidden", "true");

            cabecalho.append(
                icone,
                criarTexto("span", g.nome, "acordeao-titulo"),
                criarTexto("span", String(itens.length), "acordeao-contagem"),
                seta
            );

            // Painel recolhido com "hidden": some e sai da navegação pelo
            // teclado mesmo se o CSS do navegador estiver desatualizado
            const painel = document.createElement("div");
            painel.className = "acordeao-painel";
            painel.id = idPainel;
            painel.hidden = true;

            const opcoes = document.createElement("div");
            opcoes.className = "acordeao-opcoes";
            opcoes.setAttribute("role", "radiogroup");
            opcoes.setAttribute("aria-label", g.nome);

            itens.forEach(e => opcoes.append(criarOpcaoEquipamento(e.id, e.nome)));

            painel.append(opcoes);
            secao.append(cabecalho, painel);

            cabecalho.addEventListener("click", () => alternarGrupo(secao));

            acordeao.append(secao);
        });

        if (!acordeao.querySelector(".acordeao-grupo")) {
            acordeao.append(criarTexto("p",
                "Nenhum equipamento ou área cadastrado.", "acordeao-vazio"));
        }

        marcarSelecao();
    }

    function abrirGrupo(secao, abrir) {

        secao.classList.toggle("aberto", abrir);
        secao.querySelector(".acordeao-cabecalho").setAttribute("aria-expanded", String(abrir));
        secao.querySelector(".acordeao-painel").hidden = !abrir;
    }

    // Só uma categoria aberta por vez; clicar de novo recolhe
    function alternarGrupo(secao) {

        const abrir = !secao.classList.contains("aberto");

        recolherGrupos();

        abrirGrupo(secao, abrir);
    }

    function recolherGrupos() {

        acordeao.querySelectorAll(".acordeao-grupo.aberto")
            .forEach(secao => abrirGrupo(secao, false));
    }

    function marcarSelecao() {

        acordeao.querySelectorAll('input[name="equipamento-opcao"]').forEach(radio => {
            radio.checked = radio.value === campoEquipamento.value;
            radio.closest(".acordeao-opcao").classList.toggle("selecionada", radio.checked);
        });

        // Destaca a categoria do item escolhido
        acordeao.querySelectorAll(".acordeao-grupo").forEach(secao => {
            secao.classList.toggle("tem-selecao", Boolean(secao.querySelector("input:checked")));
        });
    }

    // Escolhe (ou limpa, com id vazio) o equipamento / área.
    // manterAberto: a categoria continua aberta, com a bolinha à vista
    function selecionarEquipamento(id, { sugerirCategoria = false, manterAberto = false } = {}) {

        campoEquipamento.value = id || "";

        const equipamento = id ? equipamentos.get(id) : null;

        let nome = "";
        let icone = "";

        if (id) {

            // Desativado depois do registro: mostra para não perder o vínculo
            nome = equipamento
                ? (equipamento.ativo ? equipamento.nome : `${equipamento.nome} (inativo)`)
                : "Equipamento (inativo)";

            icone = equipamento ? infoGrupo(grupoDe(equipamento)).icone : "⚙";
        }

        nomeEscolhido.textContent = nome;
        iconeEscolhido.textContent = icone;

        // Sem equipamento: a faixa da seleção nem aparece
        resumoEquipamento.hidden = !id;

        marcarSelecao();

        if (!manterAberto) recolherGrupos();

        // Sugere a categoria da manutenção (se ainda não escolhida)
        if (sugerirCategoria && equipamento && !campoCategoria.value) {
            campoCategoria.value = equipamento.categoria;
        }
    }

    botaoLimparEquipamento.addEventListener("click", () => selecionarEquipamento("", { manterAberto: true }));

    // CANCELAR
    // Registro: limpa o formulário. Histórico: fecha a edição.

    elemento("btn-cancelar-manutencao")
        .addEventListener("click", () => {

            if (salvando) return;

            limparFormulario();

            cadastro.hidden = telaHistorico;
        });

    function mostrarMensagem(texto, sucesso = false) {

        mensagem.textContent = texto;
        mensagem.classList.toggle("sucesso", sucesso);
    }

    function limparFormulario() {

        formulario.reset();

        mostrarLocalOutro(false);

        limparFotosFormulario();

        limparVideoFormulario();

        // O reset não limpa o campo oculto: tira a seleção
        selecionarEquipamento("");

        manutencaoEmEdicao = null;

        mostrarMensagem("");

        tituloCadastro.textContent = "Registrar nova manutenção";

        botaoSalvar.textContent = "Salvar manutenção";
    }

    // CADASTRAR OU EDITAR MANUTENÇÃO

    formulario.addEventListener("submit", async evento => {

        evento.preventDefault();

        if (!podeAbrir || salvando) return;

        if (manutencaoEmEdicao && !podeEditar) return;

        mostrarMensagem("");

        // Concluída enquanto o formulário estava aberto: não edita mais
        if (manutencaoEmEdicao && manutencoes.find(
            m => m.id === manutencaoEmEdicao)?.status === "concluida") {

            mensagem.textContent =
                "Esta manutenção já foi concluída: a edição está bloqueada.";

            return;
        }

        const dados = {

            titulo: elemento("titulo-manutencao").value.trim(),

            local: lerLocal(),

            equipamento_id: campoEquipamento.value || null,

            categoria: campoCategoria.value,

            prioridade: elemento("prioridade-manutencao").value,

            status: elemento("status-manutencao").value,

            empresa: elemento("empresa-manutencao").value.trim() || null,

            descricao: elemento("descricao-manutencao").value.trim()
        };

        if (!podeEditar) dados.status = "pendente";

        const colaborador = lerColaborador();

        if (!dados.titulo || !dados.local ||
            !dados.categoria || !dados.descricao) {

            mensagem.textContent = "Preencha os campos obrigatórios.";

            return;
        }

        if (dados.titulo.length > 150 ||
            dados.local.length > 150 ||
            (dados.empresa && dados.empresa.length > 150) ||
            (colaborador && colaborador.length > 100) ||
            dados.descricao.length > 5000) {

            mensagem.textContent = "O texto excede o limite permitido.";

            return;
        }

        if (preparandoFotos) {

            mensagem.textContent = "Aguarde: a foto ainda está sendo preparada.";

            return;
        }

        if (gravacao.stream) {

            mensagem.textContent = gravando()
                ? "Pare a gravação do vídeo antes de salvar."
                : "Grave o vídeo ou feche a câmera antes de salvar.";

            return;
        }

        salvando = true;
        botaoSalvar.disabled = true;
        botaoSalvar.textContent = videoNovo && !videoNovo.caminho
            ? "Enviando vídeo..."
            : fotosNovas.length ? "Enviando fotos..." : "Salvando...";

        try {

            // Colaborador e fotos só com o script 12 no banco
            if (temRecursos12) {

                dados.colaborador = colaborador;

                const fotos = await enviarFotosNovas(dados.local);

                dados.fotos = fotos.caminhos;

                // Data original e versão original de cada foto (script 13)
                if (temRecursos13) dados.fotos_info = fotos.info;

                dados.video = await enviarVideoNovo();

                botaoSalvar.textContent = "Salvando...";
            }

            if (manutencaoEmEdicao) {

                // O status não é editado direto no chamado:
                // a mudança vira um registro no histórico,
                // com o nome de quem alterou.

                const { status, ...campos } = dados;

                const anterior = manutencoes.find(
                    m => m.id === manutencaoEmEdicao
                );

                const { error } = await supabase
                    .from("chamados")
                    .update(campos)
                    .eq("id", manutencaoEmEdicao)
                    .eq("condominio_id", condominioId)
                    .select("id")
                    .single();

                if (error) throw error;

                if (anterior && anterior.status !== status) {

                    await registrarAtualizacao(
                        manutencaoEmEdicao,
                        `Status alterado para ${statusNomes[status]}`,
                        status
                    );
                }

                if (temRecursos12 && anterior &&
                    (anterior.colaborador || null) !== (dados.colaborador || null)) {

                    await registrarColaboradorNoHistorico(manutencaoEmEdicao, dados.colaborador);
                }

            } else {

                const { data: criado, error } = await supabase
                    .from("chamados")
                    .insert({
                        ...dados,
                        condominio_id: condominioId
                    })
                    .select("id")
                    .single();

                if (error) throw error;

                if (dados.colaborador && criado?.id) {
                    await registrarColaboradorNoHistorico(criado.id, dados.colaborador);
                }
            }

            const editou = Boolean(manutencaoEmEdicao);

            limparFormulario();

            if (editou) {

                cadastro.hidden = true;

            } else {

                // O formulário continua aberto para o próximo registro
                mostrarMensagem("Manutenção registrada. Ela já está em " +
                    "Histórico de manutenções.", true);
            }

            await carregarManutencoes();

        } catch (error) {

            console.error("Erro ao salvar:", error);

            mensagem.textContent = erroDeTrava(error)
                ? "Esta manutenção já foi concluída: a edição está bloqueada."
                : error?.envioFoto
                    ? "Não foi possível enviar as fotos ou o vídeo. Verifique a internet e tente de novo."
                    : "Não foi possível salvar a manutenção.";

        } finally {

            salvando = false;

            botaoSalvar.disabled = !podeAbrir;

            botaoSalvar.textContent = manutencaoEmEdicao
                ? "Salvar alterações"
                : "Salvar manutenção";
        }
    });

    // REGISTRAR ATUALIZAÇÃO NO HISTÓRICO

    async function registrarAtualizacao(chamadoId, texto, statusNovo = null) {

        const { error } = await supabase
            .from("chamado_atualizacoes")
            .insert({
                chamado_id: chamadoId,
                condominio_id: condominioId,
                texto,
                status_novo: statusNovo
            });

        if (error) throw error;
    }

    // CONSULTAR MANUTENÇÕES

    async function carregarManutencoes() {

        try {

            const registros = [];
            const tamanhoPagina = 500;

            let inicio = 0;

            while (true) {

                const { data, error } = await supabase
                    .from("chamados")
                    .select("*")
                    .eq("condominio_id", condominioId)
                    .order("criado_em", { ascending: false })
                    .order("id", { ascending: false })
                    .range(inicio, inicio + tamanhoPagina - 1);

                if (error) throw error;

                registros.push(...data);

                if (!modulo.isConnected) return;

                if (data.length < tamanhoPagina) break;

                inicio += tamanhoPagina;
            }

            manutencoes = registros;

            // Dados novos: o histórico é buscado de novo ao abrir
            cacheHistorico.clear();

            atualizarIndicadores();

            atualizarSugestoesColaborador();

            renderizarManutencoes();

        } catch (error) {

            console.error("Erro ao consultar:", error);

            lista.textContent =
                "Não foi possível carregar as manutenções.";
        }
    }

    // ATUALIZAR INDICADORES

    function atualizarIndicadores() {

        elemento("total-pendentes").textContent =
            manutencoes.filter(m => m.status === "pendente").length;

        elemento("total-andamento").textContent =
            manutencoes.filter(m => m.status === "andamento").length;

        elemento("total-aguardando").textContent =
            manutencoes.filter(m =>
                m.status === "aguardando_peca" ||
                m.status === "aguardando_retorno"
            ).length;

        elemento("total-concluidas").textContent =
            manutencoes.filter(m => m.status === "concluida").length;
    }

    // PESQUISA E FILTROS

    function renderizarManutencoes() {

        const pesquisa = normalizar(
            elemento("pesquisa-manutencao").value.trim()
        );

        const status = elemento("filtro-status").value;

        const prioridade = elemento("filtro-prioridade").value;

        const equipamento = filtroEquipamento.value;

        const filtradas = manutencoes.filter(m => {

            const texto = normalizar([
                m.titulo,
                m.descricao,
                m.local,
                m.empresa,
                m.colaborador,
                categoriaNomes[m.categoria] || m.categoria,
                equipamentos.get(m.equipamento_id)?.nome
            ].join(" "));

            return texto.includes(pesquisa) &&
                (!status || m.status === status) &&
                (!prioridade || m.prioridade === prioridade) &&
                (!equipamento || m.equipamento_id === equipamento);
        });

        const filtrando = Boolean(pesquisa || status || prioridade || equipamento);

        elemento("contador-manutencoes").textContent = filtrando
            ? `${filtradas.length} de ${manutencoes.length}`
            : `${manutencoes.length} ${manutencoes.length === 1 ? "registro" : "registros"}`;

        lista.replaceChildren();

        if (filtradas.length === 0) {

            lista.textContent = manutencoes.length
                ? "Nenhuma manutenção encontrada."
                : "Nenhuma manutenção registrada ainda.";

            return;
        }

        filtradas.forEach(m => {
            lista.append(criarCartao(m));
        });
    }

    // CARTÃO DA MANUTENÇÃO

    // WHATSAPP DA ADMINISTRAÇÃO
    // Abre o WhatsApp com a mensagem pronta; a pessoa só aperta enviar.
    // (Envio automático depende da API oficial: etapa futura.)

    async function carregarWhatsappAdministracao() {

        const { data, error } = await supabase
            .from("contatos_whatsapp")
            .select("telefone")
            .eq("condominio_id", condominioId)
            .eq("funcao", "administracao")
            .eq("ativo", true)
            .limit(1);

        // Sem a tabela (04 não rodado) ou sem cadastro: só não mostra o botão
        if (error) {
            console.warn("WhatsApp da administração indisponível:", error.message);
            return;
        }

        whatsappAdministracao = data?.[0]?.telefone || null;
    }

    function criarLinkWhatsapp(m, equipamento) {

        const linhas = [
            "*SmartCondo - Chamado de manutenção*",
            "",
            `*${m.titulo}*`,
            `Local: ${m.local}`
        ];

        if (equipamento) linhas.push(`Equipamento / área: ${equipamento.nome}`);

        linhas.push(
            `Status: ${statusNomes[m.status] || m.status}`,
            `Prioridade: ${prioridadeNomes[m.prioridade] || m.prioridade}`
        );

        if (m.empresa) linhas.push(`Empresa: ${m.empresa}`);

        if (m.colaborador) linhas.push(`Colaborador responsável: ${m.colaborador}`);

        if (m.fotos?.length) linhas.push(`Fotos: ${m.fotos.length} (ver no SmartCondo)`);

        if (m.video) linhas.push("Vídeo: 1 (ver no SmartCondo)");

        const descricao = m.descricao.length > 700
            ? m.descricao.slice(0, 700) + "..."
            : m.descricao;

        linhas.push("", descricao, "", `Registro: ${formatarData(m.criado_em)}`);

        const link = criarTexto("a", "WhatsApp administração", "btn-whatsapp");

        link.href =
            `https://wa.me/${whatsappAdministracao}` +
            `?text=${encodeURIComponent(linhas.join("\n"))}`;

        link.target = "_blank";
        link.rel = "noopener noreferrer";

        return link;
    }

    // CARTÃO EM SANFONA
    // Recolhido: só o título e a seta (a cor da borda indica o status).
    // Só uma manutenção aberta por vez; os botões ficam fora do título,
    // então não abrem nem fecham o cartão.

    function abrirCartao(card, abrir) {

        card.classList.toggle("aberta", abrir);
        card.querySelector(".manutencao-cabecalho").setAttribute("aria-expanded", String(abrir));
        card.querySelector(".manutencao-corpo").inert = !abrir;
    }

    function recolherCartoes() {

        lista.querySelectorAll(".manutencao-item.aberta")
            .forEach(card => abrirCartao(card, false));
    }

    function alternarCartao(card, m) {

        const abrir = !card.classList.contains("aberta");

        recolherCartoes();

        abrirCartao(card, abrir);

        manutencaoAberta = abrir ? m.id : null;

        if (abrir) {
            mostrarQuemRegistrou(m, card);
            mostrarFotosCartao(m, card);
            mostrarVideoCartao(m, card);
        }
    }

    // Link do vídeo guardado por 25 min (vale 30)
    const cacheLinksVideo = new Map();

    async function mostrarVideoCartao(m, card) {

        const secao = card.querySelector(".manutencao-video");

        if (!secao || secao.querySelector("video")) return;

        const guardado = cacheLinksVideo.get(m.video);

        let url = guardado && Date.now() - guardado.quando < 1500000 ? guardado.url : null;

        if (!url) {

            try {

                url = await criarLinkVideo(m.video);

                cacheLinksVideo.set(m.video, { url, quando: Date.now() });

            } catch (error) {

                console.error("Erro ao carregar vídeo:", error);
            }
        }

        if (secao.querySelector("video, .historico-aviso")) return;

        secao.append(url
            ? criarPlayer(url, `Vídeo da manutenção: ${m.titulo}`)
            : criarTexto("p", "Não foi possível carregar o vídeo.", "historico-aviso"));
    }

    // Links temporários duram 5 minutos: renova depois de 4
    const cacheLinksFotos = new Map();

    async function mostrarFotosCartao(m, card) {

        const grade = card.querySelector(".manutencao-fotos-grade");

        if (!grade) return;

        // A chave inclui as fotos: editou e acrescentou, busca de novo
        const chave = m.fotos.join("|");

        const guardado = cacheLinksFotos.get(chave);

        if (grade.childElementCount && guardado && Date.now() - guardado.quando < 240000) return;

        let links = guardado && Date.now() - guardado.quando < 240000
            ? guardado.links
            : null;

        if (!links) {

            grade.replaceChildren(criarTexto("p", "Carregando fotos...", "historico-aviso"));

            try {

                links = await criarLinksFotosManutencao(m.fotos);

                cacheLinksFotos.set(chave, { links, quando: Date.now() });

                // Lista redesenhada enquanto buscava: o cartão novo cuida disso
                if (!grade.isConnected) return;

            } catch (error) {

                console.error("Erro ao carregar fotos:", error);

                grade.replaceChildren(
                    criarTexto("p", "Não foi possível carregar as fotos.", "historico-aviso")
                );

                return;
            }
        }

        const infos = Array.isArray(m.fotos_info) ? m.fotos_info : [];

        const fotosVisor = links.map((url, i) => ({
            url,
            legenda: legendaDaFoto(infos[i]),
            original: infos[i]?.original || null,
            descricao: `Foto ${i + 1} de ${links.length}: ${m.titulo}`
        }));

        grade.replaceChildren(...fotosVisor.map((foto, i) => {

            if (!foto.url) {
                return criarTexto("span", "Foto indisponível", "foto-indisponivel");
            }

            const item = document.createElement("figure");
            item.className = "manutencao-foto-item";

            // Toque abre o visualizador (o link é a reserva sem JavaScript)
            const link = document.createElement("a");
            link.className = "manutencao-foto";
            link.href = foto.url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.setAttribute("aria-label", `Ampliar ${foto.descricao}`);

            link.append(criarMiniatura(foto.url, foto.descricao));

            link.addEventListener("click", evento => {
                evento.preventDefault();
                abrirVisor(fotosVisor, i);
            });

            item.append(link);

            if (foto.legenda) item.append(criarTexto("figcaption", foto.legenda));

            return item;
        }));
    }

    // VISUALIZADOR DE FOTOS (ampliar, anterior/próxima, original)

    let visor = null;

    function montarVisor() {

        const dialogo = document.createElement("dialog");
        dialogo.className = "visor-fotos";
        dialogo.setAttribute("aria-label", "Visualizar foto");

        const area = document.createElement("div");
        area.className = "visor-area";

        const imagem = document.createElement("img");
        imagem.className = "visor-imagem";

        area.append(imagem);

        const legenda = criarTexto("p", "", "visor-legenda");

        const botao = (texto, classe, rotulo) => {
            const b = criarTexto("button", texto, classe);
            b.type = "button";
            if (rotulo) b.setAttribute("aria-label", rotulo);
            return b;
        };

        const anterior = botao("‹", "visor-navegar", "Foto anterior");
        const proxima = botao("›", "visor-navegar", "Próxima foto");
        const ampliar = botao("Ampliar", "visor-botao");
        const fechar = botao("Fechar", "visor-botao");

        const original = criarTexto("a", "Ver original (sem marca)", "visor-botao visor-original");
        original.target = "_blank";
        original.rel = "noopener noreferrer";
        original.hidden = true;

        const barra = document.createElement("div");
        barra.className = "visor-barra";
        barra.append(anterior, ampliar, original, fechar, proxima);

        dialogo.append(area, legenda, barra);
        modulo.append(dialogo);

        const estado = { fotos: [], indice: 0, pedido: 0 };

        function alternarZoom(forcar) {
            const zoom = forcar ?? !area.classList.contains("ampliada");
            area.classList.toggle("ampliada", zoom);
            ampliar.textContent = zoom ? "Reduzir" : "Ampliar";
            ampliar.setAttribute("aria-pressed", String(zoom));
        }

        async function mostrar(indice) {

            const total = estado.fotos.length;

            estado.indice = (indice + total) % total;

            const foto = estado.fotos[estado.indice];

            imagem.src = foto.url;
            imagem.alt = foto.descricao;

            legenda.textContent = [
                `Foto ${estado.indice + 1} de ${total}`,
                foto.legenda
            ].filter(Boolean).join(" · ");

            anterior.hidden = proxima.hidden = total < 2;

            alternarZoom(false);

            // Link temporário da versão original (sem marca)
            original.hidden = true;

            if (foto.original) {

                const pedido = ++estado.pedido;

                try {

                    const [url] = await criarLinksFotosManutencao([foto.original]);

                    if (url && pedido === estado.pedido) {
                        original.href = url;
                        original.hidden = false;
                    }

                } catch (error) {

                    console.warn("Original indisponível:", error);
                }
            }
        }

        anterior.addEventListener("click", () => mostrar(estado.indice - 1));
        proxima.addEventListener("click", () => mostrar(estado.indice + 1));
        ampliar.addEventListener("click", () => alternarZoom());
        imagem.addEventListener("dblclick", () => alternarZoom());
        fechar.addEventListener("click", () => dialogo.close());

        dialogo.addEventListener("keydown", evento => {
            if (estado.fotos.length < 2) return;
            if (evento.key === "ArrowLeft") mostrar(estado.indice - 1);
            if (evento.key === "ArrowRight") mostrar(estado.indice + 1);
        });

        // Toque fora da foto fecha
        dialogo.addEventListener("click", evento => {
            if (evento.target === dialogo) dialogo.close();
        });

        return {
            abrir(fotos, indice) {
                estado.fotos = fotos.filter(f => f.url);
                if (!estado.fotos.length) return;
                const inicio = Math.max(0, estado.fotos.indexOf(fotos[indice]));
                if (!dialogo.open) {
                    if (dialogo.showModal) dialogo.showModal();
                    else dialogo.setAttribute("open", "");
                }
                mostrar(inicio);
            },
            dialogo
        };
    }

    function abrirVisor(fotos, indice) {

        if (!visor) visor = montarVisor();

        visor.abrir(fotos, indice);
    }

    // Quem registrou: primeiro registro do histórico ("Chamado aberto")
    async function mostrarQuemRegistrou(m, card) {

        const campo = card.querySelector(".manutencao-autor");

        if (!campo || campo.textContent) return;

        const registros = await buscarHistorico(m);

        const autor = registros?.[0]?.autor_nome;

        if (autor && campo.isConnected) {
            campo.textContent = `Registrado por: ${autor}`;
            campo.hidden = false;
        }
    }

    function criarCartao(m) {

        const card = document.createElement("article");

        card.className = "manutencao-item";
        card.dataset.manutencao = m.id;

        // Cor da borda pelo status do próprio chamado
        card.dataset.status = m.status;

        const equipamento = equipamentos.get(m.equipamento_id);

        // Título que abre e fecha
        const idCorpo = `detalhes-manutencao-${m.id}`;

        const titulo = document.createElement("h3");
        titulo.className = "manutencao-titulo";

        const cabecalho = document.createElement("button");
        cabecalho.type = "button";
        cabecalho.className = "manutencao-cabecalho";
        cabecalho.setAttribute("aria-expanded", "false");
        cabecalho.setAttribute("aria-controls", idCorpo);

        const seta = criarTexto("span", "", "acordeao-seta");
        seta.setAttribute("aria-hidden", "true");

        cabecalho.append(criarTexto("span", m.titulo, "manutencao-titulo-texto"), seta);
        titulo.append(cabecalho);

        cabecalho.addEventListener("click", () => alternarCartao(card, m));

        // Detalhes (recolhidos: fora da navegação pelo teclado)
        const corpo = document.createElement("div");
        corpo.className = "manutencao-corpo";
        corpo.id = idCorpo;
        corpo.inert = true;

        const recorte = document.createElement("div");
        recorte.className = "manutencao-recorte";

        const detalhes = document.createElement("div");
        detalhes.className = "manutencao-detalhes";

        recorte.append(detalhes);
        corpo.append(recorte);
        card.append(titulo, corpo);

        detalhes.append(criarTexto("p", `Local: ${m.local}`));

        if (equipamento) {
            detalhes.append(
                criarTexto("p", `Equipamento / área: ${equipamento.nome}`)
            );
        }

        detalhes.append(

            criarTexto(
                "p",
                `Categoria: ${categoriaNomes[m.categoria] || m.categoria}`
            ),

            criarTexto("p", m.descricao),

            criarTexto("p", `Empresa: ${m.empresa || "Não informada"}`)
        );

        if (m.colaborador) {
            detalhes.append(
                criarTexto("p", `Colaborador responsável: ${m.colaborador}`, "manutencao-colaborador")
            );
        }

        detalhes.append(

            criarTexto(
                "p",
                `Status: ${statusNomes[m.status] || m.status}`,
                `status-${m.status}`
            ),

            criarTexto(
                "p",
                `Prioridade: ${prioridadeNomes[m.prioridade] || m.prioridade}`
            )
        );

        // Datas

        let datas = `Registro: ${formatarData(m.criado_em)}`;

        if (m.concluido_em) {

            datas += ` · Concluído: ${formatarData(m.concluido_em)}`;

        } else if (
            new Date(m.atualizado_em) - new Date(m.criado_em) > 60000
        ) {

            datas += ` · Última atualização: ${formatarData(m.atualizado_em)}`;
        }

        const autor = criarTexto("p", "", "manutencao-autor");
        autor.hidden = true;

        detalhes.append(autor, criarTexto("small", datas));

        // Fotos (carregadas só quando o cartão abre)
        if (Array.isArray(m.fotos) && m.fotos.length) {

            const fotos = document.createElement("section");
            fotos.className = "manutencao-fotos";

            fotos.append(
                criarTexto("h4", `Fotos (${m.fotos.length})`),
                Object.assign(document.createElement("div"), { className: "manutencao-fotos-grade" })
            );

            detalhes.append(fotos);
        }

        // Vídeo (link pedido só quando o cartão abre)
        if (m.video) {

            const video = document.createElement("section");
            video.className = "manutencao-video";

            video.append(criarTexto("h4", "Vídeo"));

            detalhes.append(video);
        }

        // Ações

        const acoes = document.createElement("div");

        acoes.className = "manutencao-acoes";

        const botaoHistorico = criarTexto(
            "button",
            "Histórico",
            "btn-secundario"
        );

        botaoHistorico.type = "button";

        botaoHistorico.setAttribute("aria-expanded", "false");

        acoes.append(botaoHistorico);

        const concluida = m.status === "concluida";

        if (podeEditar) {

            const editar = criarTexto("button", "Editar", "btn-primario");

            editar.type = "button";

            // Concluída: edição bloqueada (o histórico continua aberto
            // para consulta e comentários)
            if (concluida) {

                editar.disabled = true;
                editar.title = "Manutenção concluída: edição bloqueada";
                editar.setAttribute("aria-label",
                    "Editar (bloqueado: manutenção concluída)");

            } else {

                editar.addEventListener("click", () => {
                    editarManutencao(m);
                });
            }

            acoes.append(editar);

            if (whatsappAdministracao) {
                acoes.append(criarLinkWhatsapp(m, equipamento));
            }

            if (m.status !== "concluida") {

                const concluir = criarTexto(
                    "button",
                    "Concluir",
                    "btn-concluir"
                );

                concluir.type = "button";

                concluir.addEventListener("click", () => {
                    concluirManutencao(m, concluir);
                });

                acoes.append(concluir);
            }

            if (concluida && podeReabrir) {

                const reabrir = criarTexto("button", "Reabrir", "btn-reabrir");

                reabrir.type = "button";

                reabrir.addEventListener("click", () => {
                    reabrirManutencao(m, reabrir);
                });

                acoes.append(reabrir);
            }

            if (concluida) {
                acoes.append(criarTexto("small",
                    podeReabrir
                        ? "🔒 Concluída: edição bloqueada. Para alterar, reabra."
                        : "🔒 Concluída: edição bloqueada (só o administrador reabre).",
                    "aviso-concluida"));
            }
        }

        // Histórico (linha do tempo)

        const historico = document.createElement("section");

        historico.className = "historico";

        historico.hidden = true;

        detalhes.append(acoes, historico);

        botaoHistorico.addEventListener("click", () => {

            const abrir = historico.hidden;

            historico.hidden = !abrir;

            botaoHistorico.setAttribute("aria-expanded", String(abrir));

            botaoHistorico.textContent = abrir
                ? "Ocultar histórico"
                : "Histórico";

            if (abrir) {

                historicosAbertos.add(m.id);

                carregarHistorico(m, historico);

            } else {

                historicosAbertos.delete(m.id);
            }
        });

        // Mantém aberto o histórico que já estava aberto
        if (historicosAbertos.has(m.id)) {
            botaoHistorico.click();
        }

        // Continua aberta depois de salvar, filtrar ou mudar o status
        if (manutencaoAberta === m.id) {
            abrirCartao(card, true);
            mostrarQuemRegistrou(m, card);
            mostrarFotosCartao(m, card);
            mostrarVideoCartao(m, card);
        }

        return card;
    }

    // HISTÓRICO DO CHAMADO

    // Registros do histórico (guardados em cache; uma consulta só
    // mesmo se pedidos ao mesmo tempo). null = erro ao carregar.
    const historicoPendente = new Map();

    function buscarHistorico(m) {

        if (cacheHistorico.has(m.id)) return Promise.resolve(cacheHistorico.get(m.id));

        if (historicoPendente.has(m.id)) return historicoPendente.get(m.id);

        const pedido = supabase
            .from("chamado_atualizacoes")
            .select(
                "id, autor_nome, texto, status_anterior, status_novo, criado_em"
            )
            .eq("chamado_id", m.id)
            .eq("condominio_id", condominioId)
            .order("criado_em", { ascending: true })
            .then(({ data, error }) => {

                historicoPendente.delete(m.id);

                if (error) {
                    console.error("Erro ao carregar histórico:", error);
                    return null;
                }

                cacheHistorico.set(m.id, data);

                return data;
            });

        historicoPendente.set(m.id, pedido);

        return pedido;
    }

    async function carregarHistorico(m, container) {

        if (!cacheHistorico.has(m.id)) {
            container.replaceChildren(
                criarTexto("p", "Carregando histórico...", "historico-aviso")
            );
        }

        const registros = await buscarHistorico(m);

        if (!registros) {

            container.replaceChildren(
                criarTexto(
                    "p",
                    "Não foi possível carregar o histórico.",
                    "historico-aviso"
                )
            );

            return;
        }

        renderizarHistorico(m, container, registros);
    }

    function renderizarHistorico(m, container, registros) {

        const linhaTempo = document.createElement("ol");

        linhaTempo.className = "linha-tempo";

        registros.forEach(r => {

            const item = document.createElement("li");

            item.append(
                criarTexto(
                    "small",
                    `${formatarData(r.criado_em)} · ${r.autor_nome}`
                ),
                criarTexto("p", r.texto)
            );

            if (r.status_novo) {

                const mudou =
                    r.status_anterior &&
                    r.status_anterior !== r.status_novo;

                item.append(
                    criarTexto(
                        "p",
                        mudou
                            ? `Status: ${statusNomes[r.status_anterior]} → ${statusNomes[r.status_novo]}`
                            : `Status: ${statusNomes[r.status_novo]}`,
                        `status-${r.status_novo}`
                    )
                );
            }

            linhaTempo.append(item);
        });

        container.replaceChildren(linhaTempo);

        if (registros.length === 0) {
            container.prepend(
                criarTexto("p", "Nenhum registro.", "historico-aviso")
            );
        }

        if (podeComentar) {
            container.append(criarFormularioRegistro(m, container));
        }
    }

    // NOVO REGISTRO NO HISTÓRICO
    // (ex.: Vando registra o retorno da TKE e muda o status)

    function criarFormularioRegistro(m, container) {

        const form = document.createElement("form");

        form.className = "historico-form";

        const idCampo = `registro-${m.id}`;

        const rotulo = criarTexto(
            "label",
            podeEditar && m.status !== "concluida"
                ? "Registrar atualização"
                : "Adicionar comentário"
        );

        rotulo.htmlFor = idCampo;

        const texto = document.createElement("textarea");

        texto.id = idCampo;
        texto.rows = 3;
        texto.maxLength = 5000;
        texto.placeholder = podeEditar
            ? "Ex.: TKE retornou, peça trocada e elevador liberado."
            : "Ex.: Orçamento aprovado pela administração.";

        form.append(rotulo, texto);

        let seletorStatus = null;

        // Concluída: só comentários (o status não muda mais)
        if (podeEditar && m.status !== "concluida") {

            seletorStatus = document.createElement("select");

            seletorStatus.setAttribute("aria-label", "Alterar status");

            seletorStatus.append(new Option("Manter status atual", ""));

            Object.entries(statusNomes)
                .filter(([valor]) => valor !== m.status)
                .forEach(([valor, nome]) => {
                    seletorStatus.append(
                        new Option(`Alterar para: ${nome}`, valor)
                    );
                });

            form.append(seletorStatus);
        }

        const aviso = criarTexto("p", "", "historico-aviso");

        aviso.setAttribute("role", "status");

        const enviar = criarTexto("button", "Salvar registro", "btn-primario");

        enviar.type = "submit";

        form.append(aviso, enviar);

        form.addEventListener("submit", async evento => {

            evento.preventDefault();

            if (salvando) return;

            const statusNovo = seletorStatus?.value || null;

            let conteudo = texto.value.trim();

            if (!conteudo && statusNovo) {
                conteudo = `Status alterado para ${statusNomes[statusNovo]}`;
            }

            if (!conteudo) {

                aviso.textContent = "Escreva o registro.";

                return;
            }

            salvando = true;
            enviar.disabled = true;
            enviar.textContent = "Salvando...";

            try {

                await registrarAtualizacao(m.id, conteudo, statusNovo);

                cacheHistorico.delete(m.id);

                if (statusNovo) {

                    // O status mudou: atualiza lista e indicadores
                    await carregarManutencoes();

                } else {

                    await carregarHistorico(m, container);
                }

            } catch (error) {

                console.error("Erro ao registrar:", error);

                aviso.textContent = "Não foi possível salvar o registro.";

            } finally {

                salvando = false;
                enviar.disabled = false;
                enviar.textContent = "Salvar registro";
            }
        });

        return form;
    }

    // EDITAR MANUTENÇÃO

    function editarManutencao(m) {

        if (!podeEditar || salvando || m.status === "concluida") return;

        manutencaoEmEdicao = m.id;

        elemento("titulo-manutencao").value = m.titulo;

        preencherLocal(m.local);

        // Recupera o equipamento / área registrado (mesmo se desativado)
        selecionarEquipamento(m.equipamento_id || "");

        campoCategoria.value = m.categoria;

        elemento("prioridade-manutencao").value = m.prioridade;

        elemento("status-manutencao").value = m.status;

        elemento("empresa-manutencao").value = m.empresa || "";

        elemento("descricao-manutencao").value = m.descricao;

        preencherColaborador(m.colaborador);

        // Fotos já salvas ficam; dá para acrescentar até o limite
        fotosNovas.forEach(f => URL.revokeObjectURL(f.url));
        fotosNovas = [];
        fotosSalvas = Array.isArray(m.fotos) ? [...m.fotos] : [];
        fotosInfoSalvas = Array.isArray(m.fotos_info) ? [...m.fotos_info] : [];
        renderizarPreviaFotos();

        // Vídeo já salvo fica (1 por manutenção)
        fecharCamera();
        if (videoNovo) URL.revokeObjectURL(videoNovo.url);
        videoNovo = null;
        videoSalvo = m.video || null;
        renderizarPreviaVideo();

        mensagem.textContent = "";

        tituloCadastro.textContent = "Editar manutenção";

        botaoSalvar.textContent = "Salvar alterações";

        cadastro.hidden = false;

        cadastro.scrollIntoView({
            behavior: "smooth"
        });
    }

    // REABRIR MANUTENÇÃO (somente administrador)
    // Volta para Pendente; o motivo fica no histórico com o nome
    // de quem reabriu

    async function reabrirManutencao(m, botao) {

        if (!podeReabrir || salvando || m.status !== "concluida") return;

        const motivo = (prompt(
            "Reabrir esta manutenção?\n\nInforme o motivo da reabertura:"
        ) || "").trim();

        if (!motivo) return;

        salvando = true;
        botao.disabled = true;

        try {

            await registrarAtualizacao(
                m.id,
                `Manutenção reaberta. Motivo: ${motivo.slice(0, 4900)}`,
                "pendente"
            );

            cacheHistorico.delete(m.id);

            await carregarManutencoes();

        } catch (error) {

            console.error("Erro ao reabrir:", error);

            alert(erroDeTrava(error)
                ? "Somente o administrador pode reabrir a manutenção."
                : "Não foi possível reabrir a manutenção.");

        } finally {

            salvando = false;

            if (botao.isConnected) botao.disabled = false;
        }
    }

    // CONCLUIR MANUTENÇÃO

    async function concluirManutencao(m, botao) {

        if (!podeEditar || salvando) return;

        if (!confirm("Deseja concluir esta manutenção?")) return;

        salvando = true;
        botao.disabled = true;
        botaoSalvar.disabled = true;

        try {

            await registrarAtualizacao(
                m.id,
                "Chamado concluído",
                "concluida"
            );

            if (manutencaoEmEdicao === m.id) {

                limparFormulario();

                cadastro.hidden = true;
            }

            await carregarManutencoes();

        } catch (error) {

            console.error("Erro ao concluir:", error);

            alert("Não foi possível concluir a manutenção.");

        } finally {

            salvando = false;
            botao.disabled = false;
            botaoSalvar.disabled = !podeAbrir;
        }
    }

    // EVENTOS DOS FILTROS

    // Ao pesquisar ou filtrar, "Manutenções registradas" abre sozinho
    // para mostrar o resultado
    const painelHistorico = elemento("painel-historico-manutencoes");

    function filtrar() {

        painelHistorico.open = true;

        renderizarManutencoes();
    }

    // Recolheu o painel: ao reabrir, todas as manutenções voltam recolhidas
    painelHistorico.addEventListener("toggle", () => {

        if (painelHistorico.open) return;

        manutencaoAberta = null;

        recolherCartoes();
    });

    elemento("pesquisa-manutencao")
        .addEventListener("input", filtrar);

    elemento("filtro-status")
        .addEventListener("change", filtrar);

    elemento("filtro-prioridade")
        .addEventListener("change", filtrar);

    filtroEquipamento
        .addEventListener("change", filtrar);

    // CARREGAMENTO INICIAL
    // Equipamentos primeiro: a lista mostra o nome de cada um

    await Promise.all([
        carregarEquipamentos(),
        carregarWhatsappAdministracao(),
        carregarMeuNome(),
        verificarRecursos12()
    ]);

    if (!modulo.isConnected) return;

    await carregarManutencoes();
}
