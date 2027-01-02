
import { supabase } from "../services/supabase.js";

import {
    comprimirFoto, criarLinksFotos, caminhoFoto, PASTA_FOTOS
} from "./fotos-vistorias.js";

import {
    lerCampo, paraCampo, regraDoDia, formatarDataHora
} from "./regras-locacao.js?v=20270101a";

import { abrirAviso } from "./dialogo-aviso.js?v=20270101a";

// SMARTCONDO - VERSÁTIL SISTEMAS
// LOCAÇÕES: PREVISTO × REAL E ESPAÇOS INTERDITADOS (script 24)
//
// Encerramento: a hora real em que o uso terminou. Pode ser "não
// verificado" e ser informado depois; cada registro novo fica ao
// lado dos anteriores, que não mudam. Ultrapassar o horário só é
// registrado: nenhuma multa é aplicada.
//
// Interdição: administrador e zelador interditam; só o
// administrador libera. O banco confere tudo de novo.

const ORIGENS = {
    responsavel: "verificado por quem registrou",
    colaborador: "verificado por outro colaborador",
    morador: "informado pelo morador"
};

const MAX_FOTOS = 6;

const SEM_SCRIPT = ["42P01", "PGRST205", "PGRST202"];

export const usaEspaco = (espaco, id) => espaco === id || espaco === "ambos";

export function iniciarOperacao({
    modulo, vinculo, nomesEspacos, gerarId, criarTexto, criarBotao,
    mostrarAviso, mensagemErro, registrarErro, recarregar, obterLocacoes
}) {

    const condominioId = vinculo.condominio_id;
    const podeRegistrar = ["administrador", "zelador"].includes(vinculo.perfil);
    const podeLiberar = vinculo.perfil === "administrador";

    const elemento = id => modulo.querySelector(`#${id}`);

    let ativo = false;
    let porLocacao = new Map();
    let interdicoes = [];

    // DADOS

    async function carregar() {

        const [encerramentos, bloqueios] = await Promise.all([
            supabase.from("locacao_encerramentos").select("*")
                .eq("condominio_id", condominioId)
                .order("registrado_em", { ascending: false }).limit(1000),
            supabase.from("locacao_interdicoes").select("*")
                .eq("condominio_id", condominioId)
                .order("inicio", { ascending: false }).limit(200)
        ]);

        const erro = encerramentos.error || bloqueios.error;

        // Script 24 ainda não rodado: o módulo continua como antes
        if (erro && SEM_SCRIPT.includes(erro.code)) {
            ativo = false;
            return true;
        }

        if (erro) {
            registrarErro("Encerramentos e interdições não carregados", erro);
            return false;
        }

        ativo = true;
        interdicoes = bloqueios.data || [];
        porLocacao = new Map();

        [...(encerramentos.data || [])]
            .sort((a, b) => new Date(b.registrado_em) - new Date(a.registrado_em))
            .forEach(e => {
                if (!porLocacao.has(e.locacao_id)) porLocacao.set(e.locacao_id, []);
                porLocacao.get(e.locacao_id).push(e);
            });

        return true;
    }

    const registrosDe = l => porLocacao.get(l.id) || [];

    // O registro mais novo é o que vale
    const encerramentoDe = l => registrosDe(l)[0] || null;

    const ultrapassou = l => encerramentoDe(l)?.ultrapassou === true;

    const limiteDe = l => new Date(l.limite_regulamentar ||
        regraDoDia(l.reserva_inicio, l.vespera_feriado).limite);

    // INTERDIÇÕES

    const fimDe = i => (i.fim ? new Date(i.fim).getTime() : Infinity);

    const valendo = () => interdicoes.filter(i => !i.liberado_em && fimDe(i) > Date.now());

    // Interdição de um espaço ("gourmet" ou "churrasqueira") no período
    const interdicaoNoPeriodo = (id, inicio, fim) => valendo().find(i =>
        usaEspaco(i.espaco, id) && new Date(i.inicio) < fim && fimDe(i) > inicio.getTime());

    const periodoInterdicao = i => `desde ${formatarDataHora(i.inicio)}` +
        (i.fim ? ` até ${formatarDataHora(i.fim)}` : ", até ser liberado");

    function renderizarInterdicoes() {

        const area = elemento("interdicoes-locacao");
        const lista = valendo();

        area.hidden = !lista.length;
        elemento("btn-interditar-espaco").hidden = !(ativo && podeRegistrar);

        area.replaceChildren(...lista.map(i => {

            const item = document.createElement("div");
            item.className = "interdicao-item";

            item.append(
                criarTexto("strong", `${nomesEspacos[i.espaco]}: ` +
                    (new Date(i.inicio) > new Date() ? "interdição programada" : "interditado")),
                criarTexto("p", `Motivo: ${i.motivo}`),
                criarTexto("small", `${periodoInterdicao(i)} · registrado por ${i.criado_por_nome}`)
            );

            if (podeLiberar) {
                item.append(criarBotao("Liberar espaço", "btn-secundario btn-liberar-espaco",
                    () => liberar(i)));
            }

            return item;
        }));
    }

    async function liberar(i) {

        const resposta = await abrirAviso({
            titulo: `Liberar ${nomesEspacos[i.espaco]}`,
            motivos: [`Motivo da interdição: ${i.motivo}`,
                "Depois de liberado, o espaço volta a aceitar reservas e entrega de chave."],
            justificativa: { rotulo: "O que foi resolvido", exemplo: "Ex.: vazamento consertado" },
            confirmar: "Liberar espaço"
        });

        if (!resposta) return;

        const { error } = await supabase.rpc("liberar_espaco_locacao", {
            p_interdicao: i.id, p_motivo: resposta.justificativa
        });

        if (error) {
            registrarErro("Erro ao liberar espaço", error);
            mostrarAviso(mensagemErro(error), "erro");
            return;
        }

        await recarregar();

        mostrarAviso(`${nomesEspacos[i.espaco]} liberado para novas reservas.`, "sucesso");
    }

    const janelaInterdicao = elemento("dialogo-interdicao");
    const formInterdicao = elemento("form-interdicao");
    const erroInterdicao = elemento("mensagem-interdicao");
    const salvarInterdicao = elemento("btn-salvar-interdicao");

    let idInterdicao = null;

    const fecharInterdicao = () => { if (janelaInterdicao.open) janelaInterdicao.close(); };

    elemento("btn-interditar-espaco").addEventListener("click", () => {

        if (!ativo || !podeRegistrar) return;

        formInterdicao.reset();
        erroInterdicao.textContent = "";
        idInterdicao = gerarId();
        elemento("interdicao-inicio").value = paraCampo(new Date());
        salvarInterdicao.disabled = false;
        janelaInterdicao.showModal();
    });

    elemento("btn-fechar-interdicao").addEventListener("click", fecharInterdicao);
    elemento("btn-voltar-interdicao").addEventListener("click", fecharInterdicao);
    formInterdicao.addEventListener("input", () => { erroInterdicao.textContent = ""; });

    formInterdicao.addEventListener("submit", async evento => {

        evento.preventDefault();

        if (salvarInterdicao.disabled) return;

        const recusar = texto => { erroInterdicao.textContent = texto; };

        const espaco = formInterdicao.querySelector('input[name="interdicao-espaco"]:checked')?.value;
        const motivo = elemento("interdicao-motivo").value.trim();
        const inicio = lerCampo(elemento("interdicao-inicio").value);
        const textoFim = elemento("interdicao-fim").value;
        const fim = lerCampo(textoFim);

        if (!espaco) return recusar("Escolha o espaço.");
        if (motivo.length < 3) return recusar("Informe o motivo da interdição.");
        if (!inicio) return recusar("Informe o início da interdição.");
        if (textoFim && !fim) return recusar("Confira a data de término.");

        if (fim && (fim <= inicio || fim <= new Date())) {
            return recusar("O término da interdição precisa ser depois do início e de agora.");
        }

        salvarInterdicao.disabled = true;

        const { error } = await supabase.rpc("interditar_espaco_locacao", {
            p_condominio: condominioId, p_id_local: idInterdicao, p_espaco: espaco,
            p_motivo: motivo, p_inicio: inicio.toISOString(),
            p_fim: fim ? fim.toISOString() : null
        });

        salvarInterdicao.disabled = false;

        if (error) {
            registrarErro("Erro ao interditar espaço", error);
            return recusar(mensagemErro(error));
        }

        fecharInterdicao();

        await recarregar();

        // As reservas já feitas continuam: quem decide é a equipe
        const afetadas = obterLocacoes().filter(l =>
            l.status === "aguardando_entrega" &&
            (l.espaco === espaco || l.espaco === "ambos" || espaco === "ambos") &&
            new Date(l.reserva_fim) > inicio && (!fim || new Date(l.reserva_inicio) < fim)).length;

        mostrarAviso(`${nomesEspacos[espaco]} interditado.` + (afetadas
            ? ` Atenção: ${afetadas} ${afetadas === 1 ? "reserva já registrada" : "reservas já registradas"}` +
              " no período. Elas não foram canceladas: avise os moradores."
            : ""), afetadas ? "alerta" : "sucesso");
    });

    // CAMPOS DO ENCERRAMENTO (na devolução e na janela própria)

    function criarCampos(l) {

        const idLocal = gerarId();
        const nome = `enc-${idLocal}`;
        const limite = limiteDe(l);
        const fotos = [];

        const bloco = elemento("modelo-encerramento").content.firstElementChild.cloneNode(true);
        const q = s => bloco.querySelector(s);

        // Identificadores próprios: o modelo pode ser usado mais de uma vez
        bloco.querySelectorAll("[name]").forEach(x => { x.name = `${nome}-${x.name}`; });
        bloco.querySelectorAll("[id]").forEach(x => { x.id = `${nome}-${x.id}`; });
        bloco.querySelectorAll("[for]").forEach(x => { x.htmlFor = `${nome}-${x.htmlFor}`; });

        const erro = q(".encerramento-erro");
        const resultado = q(".encerramento-resultado");
        const miniaturas = q(".fotos-miniaturas");

        q(".encerramento-previsto").textContent =
            `Término previsto: ${formatarDataHora(l.reserva_fim)} · ` +
            `Limite do regulamento: ${formatarDataHora(limite)}`;

        q(".encerramento-hora").max = paraCampo(new Date());

        const marcado = campo => bloco.querySelector(`[name="${nome}-${campo}"]:checked`)?.value;
        const hora = () => lerCampo(q(".encerramento-hora").value);

        function atualizar() {

            const conhecido = marcado("verificado") === "sim";
            const origem = q(".encerramento-origem").value;

            q(".encerramento-conhecido").hidden = !conhecido;
            q(".encerramento-desconhecido").hidden = marcado("verificado") !== "nao";
            q(".encerramento-informante").hidden = !["colaborador", "morador"].includes(origem);
            q(".encerramento-informante label").textContent = origem === "colaborador"
                ? "Nome do colaborador" : "Quem informou (opcional)";

            const fim = conhecido && hora();

            resultado.hidden = !fim;
            resultado.className = "encerramento-resultado " +
                (fim > limite ? "locacao-aviso" : "locacao-lista-ok");

            if (fim) {
                resultado.textContent = fim > limite
                    ? "Ultrapassou o horário permitido: Sim. Fica registrado como " +
                      "irregularidade; nenhuma multa é aplicada pelo sistema."
                    : "Ultrapassou o horário permitido: Não.";
            }
        }

        function mostrarFotos() {

            miniaturas.replaceChildren(...fotos.map(f => {

                const figura = document.createElement("figure");
                const imagem = document.createElement("img");
                const remover = criarBotao("×", "btn-remover-foto", () => {
                    URL.revokeObjectURL(f.url);
                    fotos.splice(fotos.indexOf(f), 1);
                    mostrarFotos();
                });

                imagem.src = f.url;
                imagem.alt = "Evidência";
                remover.setAttribute("aria-label", "Remover foto");
                figura.append(imagem, remover);

                return figura;
            }));
        }

        bloco.addEventListener("input", () => { erro.textContent = ""; atualizar(); });
        bloco.addEventListener("change", atualizar);

        bloco.querySelectorAll('input[type="file"]').forEach(entrada =>
            entrada.addEventListener("change", async () => {

                const arquivos = [...entrada.files];
                entrada.value = "";

                for (const arquivo of arquivos) {

                    if (fotos.length >= MAX_FOTOS) {
                        erro.textContent = `No máximo ${MAX_FOTOS} fotos.`;
                        break;
                    }

                    try {
                        const blob = await comprimirFoto(arquivo);
                        fotos.push({ blob, url: URL.createObjectURL(blob), chave: gerarId() });
                    } catch (falha) {
                        erro.textContent = falha.message;
                    }
                }

                mostrarFotos();
            }));

        atualizar();

        // Dados para o banco, ou null com o erro mostrado no bloco.
        // devolvida: hora da chave informada na mesma tela (se houver)
        function ler(devolvida = l.chave_devolvida_em ? new Date(l.chave_devolvida_em) : null) {

            const recusar = (texto, alvo) => {
                erro.textContent = texto;
                (alvo || bloco).scrollIntoView({ block: "center", behavior: "smooth" });
                alvo?.focus?.({ preventScroll: true });
                return null;
            };

            erro.textContent = "";

            const resposta = marcado("verificado");

            if (!resposta) {
                return recusar("Informe se o horário de encerramento é conhecido.",
                    q('input[type="radio"]'));
            }

            const dados = {
                id_local: idLocal,
                verificado: resposta === "sim",
                observacoes: q(".encerramento-obs").value.trim() || null
            };

            if (!dados.verificado) {

                const marca = marcado("ultrapassou");

                if (!marca) {
                    return recusar("Informe se ultrapassou o horário permitido.",
                        q(".encerramento-desconhecido input"));
                }

                dados.ultrapassou = { sim: true, nao: false, desconhecido: null }[marca];

                return dados;
            }

            const campoHora = q(".encerramento-hora");
            const fim = hora();
            const comeco = new Date(Math.min(new Date(l.reserva_inicio),
                new Date(l.chave_entregue_em || l.entrega_em || l.reserva_inicio)));

            if (!fim) return recusar("Informe o dia e a hora do encerramento.", campoHora);

            if (fim > new Date()) {
                return recusar("O encerramento não pode ser depois de agora.", campoHora);
            }

            if (fim < lerCampo(paraCampo(comeco))) {
                return recusar(`O encerramento não pode ser antes de ${formatarDataHora(comeco)}.`,
                    campoHora);
            }

            if (devolvida && fim > devolvida) {
                return recusar("O encerramento não pode ser depois da devolução da chave.", campoHora);
            }

            dados.encerrado_em = fim.toISOString();
            dados.origem = q(".encerramento-origem").value;
            dados.informado_por = q(".encerramento-quem").value.trim() || null;

            if (!dados.origem) {
                return recusar("Informe de onde veio o horário.", q(".encerramento-origem"));
            }

            if (dados.origem === "responsavel") dados.informado_por = null;

            if (dados.origem === "colaborador" && (dados.informado_por || "").length < 2) {
                return recusar("Informe o nome do colaborador.", q(".encerramento-quem"));
            }

            return dados;
        }

        // Envia as fotos antes do registro. Repetir não duplica: cada
        // foto mantém o mesmo caminho.
        async function enviarFotos(dados) {

            const caminhos = [];

            for (const f of fotos) {

                f.numero ||= Math.max(0, ...fotos.map(x => x.numero || 0)) + 1;

                const caminho = caminhoFoto(condominioId, idLocal, f.numero - 1, 1);

                if (!f.enviada) {

                    const { error } = await supabase.storage.from(PASTA_FOTOS)
                        .upload(caminho, f.blob, {
                            contentType: "image/jpeg", upsert: false, cacheControl: "3600"
                        });

                    const repetida = /409|exists|duplicate/i
                        .test(`${error?.statusCode || ""} ${error?.message || ""}`);

                    if (error && !repetida) {
                        registrarErro("Erro ao enviar foto de evidência", error);
                        erro.textContent = "Uma foto não foi enviada. Verifique a internet e tente de novo.";
                        return false;
                    }

                    f.enviada = true;
                }

                caminhos.push(caminho);
            }

            dados.fotos = caminhos;

            return true;
        }

        return {
            elemento: bloco,
            ler,
            enviarFotos,
            preenchido: () => Boolean(marcado("verificado")) || fotos.length > 0,
            liberar: () => fotos.forEach(f => URL.revokeObjectURL(f.url))
        };
    }

    // JANELA: REGISTRAR O ENCERRAMENTO (antes ou depois da devolução)

    const janelaFim = elemento("dialogo-encerramento");
    const formFim = elemento("form-encerramento");
    const erroFim = elemento("mensagem-encerramento");
    const salvarFim = elemento("btn-salvar-encerramento");

    let fimAtual = null;

    function abrirEncerramento(l) {

        const campos = criarCampos(l);

        fimAtual = { l, campos };

        elemento("resumo-encerramento").textContent =
            `${nomesEspacos[l.espaco]} · unidade ${l.unidade} · ${formatarDataHora(l.reserva_inicio)}`;
        elemento("campos-encerramento").replaceChildren(campos.elemento);
        erroFim.textContent = "";
        salvarFim.disabled = false;
        janelaFim.showModal();
    }

    function fecharEncerramento() {

        fimAtual?.campos.liberar();
        fimAtual = null;

        if (janelaFim.open) janelaFim.close();
    }

    elemento("btn-fechar-encerramento").addEventListener("click", fecharEncerramento);
    elemento("btn-voltar-encerramento").addEventListener("click", fecharEncerramento);

    janelaFim.addEventListener("cancel", evento => {
        evento.preventDefault();
        fecharEncerramento();
    });

    formFim.addEventListener("submit", async evento => {

        evento.preventDefault();

        if (!fimAtual || salvarFim.disabled) return;

        const { l, campos } = fimAtual;
        const dados = campos.ler();

        if (!dados) return;

        salvarFim.disabled = true;
        erroFim.textContent = "";

        if (!await campos.enviarFotos(dados)) {
            salvarFim.disabled = false;
            return;
        }

        const { error } = await supabase.rpc("registrar_encerramento_locacao", {
            p_locacao: l.id, p_dados: dados
        });

        salvarFim.disabled = false;

        if (error) {
            registrarErro("Erro ao registrar encerramento", error);
            erroFim.textContent = mensagemErro(error);
            return;
        }

        fecharEncerramento();

        await recarregar();

        mostrarAviso("Encerramento registrado. Os horários originais da reserva não mudaram.",
            "sucesso");
    });

    // CARTÃO: PREVISTO × REAL

    function textoEncerramento(e) {

        if (!e) return "Não registrado";

        if (!e.verificado) return "Horário de encerramento não verificado";

        return `${formatarDataHora(e.encerrado_em)} (${ORIGENS[e.origem] || e.origem}` +
            `${e.informado_por ? `: ${e.informado_por}` : ""})`;
    }

    function criarBlocos(l) {

        if (!ativo) return [];

        const blocos = [];

        if (l.excecao_tipos?.length) {

            const caixa = document.createElement("div");
            caixa.className = "locacao-excecao";
            caixa.append(
                criarTexto("strong", "Reserva excepcional autorizada"),
                criarTexto("p", `Justificativa: ${l.excecao_justificativa}`),
                criarTexto("p", `Autorizada por ${l.excecao_autorizada_por_nome} em ` +
                    formatarDataHora(l.excecao_autorizada_em))
            );
            blocos.push(caixa);
        }

        if (!l.entrega_em) return blocos;

        const registros = registrosDe(l);
        const atual = registros[0];
        const lista = document.createElement("dl");
        lista.className = "locacao-horarios";

        [
            ["Início previsto", formatarDataHora(l.reserva_inicio)],
            ["Término previsto", formatarDataHora(l.reserva_fim)],
            ["Limite do regulamento", formatarDataHora(limiteDe(l))],
            ["Chave entregue", l.chave_entregue_em
                ? formatarDataHora(l.chave_entregue_em) : "Hora real não informada"],
            ["Encerramento real", textoEncerramento(atual)],
            ...(l.devolucao_em ? [
                ["Chave devolvida", l.chave_devolvida_em
                    ? formatarDataHora(l.chave_devolvida_em) : "Hora real não informada"],
                ["Vistoria registrada", formatarDataHora(l.devolucao_em)]
            ] : [])
        ].forEach(([rotulo, valor]) =>
            lista.append(criarTexto("dt", rotulo), criarTexto("dd", valor)));

        blocos.push(lista);

        if (!atual) return blocos;

        if (atual.ultrapassou) {
            blocos.push(criarTexto("p",
                "⚠ Ultrapassou o horário permitido. Registrado como irregularidade, sem multa " +
                "automática.", "locacao-aviso"));
        }

        if (atual.observacoes) {
            blocos.push(criarTexto("p", `Encerramento: ${atual.observacoes}`, "registro-obs"));
        }

        blocos.push(criarTexto("small", `Encerramento registrado por ${atual.registrado_por_nome} ` +
            `em ${formatarDataHora(atual.registrado_em)}`, "locacao-meta"));

        const fotos = registros.flatMap(r => r.fotos || []);

        if (fotos.length) blocos.push(criarGaleria(fotos));

        if (registros.length > 1) {

            const anteriores = document.createElement("details");
            anteriores.className = "cancelamento-historico";
            anteriores.append(
                criarTexto("summary", `Registros anteriores de encerramento (${registros.length - 1})`),
                ...registros.slice(1).map(r => criarTexto("p",
                    `${textoEncerramento(r)} · ${r.registrado_por_nome}, ` +
                    formatarDataHora(r.registrado_em) + (r.observacoes ? ` · ${r.observacoes}` : ""),
                    "cancelamento-registro"))
            );
            blocos.push(anteriores);
        }

        return blocos;
    }

    function criarGaleria(caminhos) {

        const area = document.createElement("div");
        area.className = "registro-fotos";

        const botao = criarBotao(`Ver evidências (${caminhos.length})`,
            "btn-secundario btn-ver-evidencias", async () => {

            botao.disabled = true;

            try {

                const links = await criarLinksFotos(caminhos);
                const galeria = document.createElement("div");
                galeria.className = "galeria-fotos";

                galeria.append(...links.map(url => {

                    if (!url) return criarTexto("p", "Foto indisponível", "foto-indisponivel");

                    const figura = document.createElement("figure");
                    const link = document.createElement("a");
                    const imagem = document.createElement("img");

                    imagem.src = url;
                    imagem.alt = "Evidência do encerramento";
                    link.href = url;
                    link.target = "_blank";
                    link.rel = "noopener noreferrer";
                    link.append(imagem);
                    figura.append(link);

                    return figura;
                }));

                botao.replaceWith(galeria);

            } catch (falha) {

                registrarErro("Evidências não carregadas", falha);
                botao.disabled = false;
                mostrarAviso("Não foi possível abrir as fotos. Tente de novo.", "erro");
            }
        });

        area.append(botao);

        return area;
    }

    function criarAcoes(l) {

        if (!ativo || !podeRegistrar || !l.entrega_em || l.status === "cancelada") return [];

        const texto = !encerramentoDe(l) ? "Registrar encerramento"
            : encerramentoDe(l).verificado ? "Corrigir encerramento"
                : "Informar horário de encerramento";

        return [criarBotao(texto, "btn-secundario btn-encerramento", () => abrirEncerramento(l))];
    }

    return {
        carregar, renderizarInterdicoes, interdicaoNoPeriodo, periodoInterdicao,
        encerramentoDe, ultrapassou, limiteDe, textoEncerramento,
        criarCampos, criarBlocos, criarAcoes,
        get ativo() { return ativo; }
    };
}
