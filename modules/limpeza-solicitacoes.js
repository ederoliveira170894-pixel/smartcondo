
import { supabase } from "../services/supabase.js";

import { criar } from "./limpeza-registros.js?v=20261231l";

import {
    carregarMateriais,
    agruparMateriais
} from "./limpeza-materiais.js?v=20261231l";

// SMARTCONDO - VERSÁTIL SISTEMAS
// LIMPEZA: SOLICITAÇÃO DE MATERIAIS (script 17)
//
//   1. O pedido em preenchimento fica guardado neste aparelho.
//   2. Ao enviar, primeiro é salvo no Supabase, que gera o número;
//      só depois o WhatsApp é aberto.
//   3. O sistema não sabe se a mensagem foi enviada: quem pediu
//      confirma manualmente.

const QUANTIDADE_MAXIMA = 999;

const FUNCAO_SUPERVISORA = "supervisora_limpeza";

// MENSAGEM
// pedido: linha de limpeza_solicitacoes (numero null = prévia)

export function montarMensagem(pedido, condominio) {

    const quando = new Date(pedido.criado_em);

    const hora = quando.toLocaleTimeString("pt-BR",
        { hour: "2-digit", minute: "2-digit" });

    const linhas = [
        "*Solicitação de materiais de limpeza*",
        "",
        `Condomínio: ${condominio}`,
        `Solicitação nº: ${pedido.numero ?? "(gerado ao salvar)"}`,
        `Responsável: ${pedido.solicitado_por_nome}`,
        `Data: ${quando.toLocaleDateString("pt-BR")} às ${hora}`,
        "",
        "*Materiais*",
        ...pedido.itens.map(i =>
            `• ${i.nome}: ${i.quantidade}${i.unidade ? ` (${i.unidade})` : ""}`)
    ];

    if (pedido.observacoes) {
        linhas.push("", "*Observações*", pedido.observacoes);
    }

    linhas.push("", "SmartCondo — Versátil Sistemas");

    return linhas.join("\n");
}

export const linkWhatsapp = (telefone, mensagem) =>
    `https://wa.me/${telefone}?text=${encodeURIComponent(mensagem)}`;

// SUPERVISORA (contatos_whatsapp)

export async function carregarSupervisora(condominioId) {

    const { data, error } = await supabase
        .from("contatos_whatsapp")
        .select("id, nome, telefone")
        .eq("condominio_id", condominioId)
        .eq("funcao", FUNCAO_SUPERVISORA)
        .eq("ativo", true)
        .order("criado_em")
        .limit(1);

    if (error) console.warn("Contato da supervisora:", error.message);

    return { contato: data?.[0] || null, falhou: Boolean(error) };
}

// "(62) 90000-0000" → "5562900000000"; null se inválido
function numeroCompleto(texto) {

    const digitos = texto.replace(/\D/g, "");

    const numero = digitos.length <= 11 ? `55${digitos}` : digitos;

    return /^55[1-9]\d{9,10}$/.test(numero) ? numero : null;
}

const formatarNumero = numero => numero
    .replace(/^55(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");

export async function montarSolicitacao(modulo, vinculo, criarCategoria) {

    const elemento = id => modulo.querySelector(`#${id}`);

    const condominioId = vinculo.condominio_id;

    const lista = elemento("lista-solicitar-materiais");
    const contador = elemento("contador-materiais");
    const limpar = elemento("btn-zerar-materiais");
    const observacoes = elemento("solicitacao-observacoes");
    const previa = elemento("btn-previa-solicitacao");
    const enviar = elemento("btn-enviar-solicitacao");
    const mensagem = elemento("mensagem-solicitacao");
    const resultado = elemento("solicitacao-salva");

    let supervisora = null;
    let disponivel = false; // cadastro e script 17 conferidos
    let salvando = false;

    function mostrarMensagem(alvo, texto, tipo = "") {

        alvo.textContent = texto;
        alvo.className = `limpeza-mensagem ${tipo}`;
    }

    const [cadastro, contato, membro, sessao, tabela] = await Promise.all([
        carregarMateriais(condominioId),
        carregarSupervisora(condominioId),
        supabase.from("membros").select("nome")
            .eq("condominio_id", condominioId).limit(1),
        supabase.auth.getSession(),
        supabase.from("limpeza_solicitacoes").select("id")
            .eq("condominio_id", condominioId).limit(1)
    ]);

    if (!modulo.isConnected) return;

    supervisora = contato.contato;

    const usuario = sessao.data?.session?.user?.id || "";

    // RASCUNHO NESTE APARELHO (de cada usuário)
    // { quantidades: { id: n }, observacoes, tentativa: { id_local, conteudo } }

    const chave = `smartcondo-pedido-limpeza-${condominioId}-${usuario}`;

    let rascunho = {};

    try { rascunho = JSON.parse(localStorage.getItem(chave)) || {}; } catch { /* inválido */ }

    function guardarRascunho() {

        rascunho.quantidades = Object.fromEntries(
            selecionados().map(l => [l.material.id, l.quantidade()]));

        rascunho.observacoes = observacoes.value;

        try { localStorage.setItem(chave, JSON.stringify(rascunho)); } catch { /* sem espaço */ }
    }

    // MATERIAIS

    const linhas = [];
    const categorias = [];

    const selecionados = () => linhas.filter(l => l.quantidade() > 0);

    // Só números inteiros de 0 a 999
    const ajustar = valor => Math.min(QUANTIDADE_MAXIMA,
        Math.max(0, Math.trunc(Number(valor)) || 0));

    function atualizarEstado() {

        const total = selecionados().length;

        categorias.forEach(({ secao, contagem, textoInicial, doGrupo }) => {

            const n = doGrupo.filter(l => l.quantidade() > 0).length;

            contagem.textContent = n ? `${n} de ${doGrupo.length}` : textoInicial;

            secao.classList.toggle("tem-selecao", n > 0);
        });

        contador.textContent = total === 1
            ? "1 material selecionado"
            : `${total} materiais selecionados`;

        limpar.disabled = total === 0 || salvando;
        previa.disabled = total === 0 || salvando;
        enviar.disabled = total === 0 || salvando || !disponivel || !supervisora;
    }

    function aoMudar() {

        atualizarEstado();
        guardarRascunho();
    }

    function criarLinha(m) {

        const linha = criar("div", "", "material-linha");

        const nome = criar("span", m.nome, "material-nome");

        if (m.unidade) nome.append(criar("small", m.unidade));

        const campo = criar("input");
        campo.type = "number";
        campo.inputMode = "numeric";
        campo.min = 0;
        campo.max = QUANTIDADE_MAXIMA;
        campo.step = 1;
        campo.value = ajustar(rascunho.quantidades?.[m.id]);
        campo.setAttribute("aria-label", `Quantidade de ${m.nome}`);

        const quantidade = () => ajustar(campo.value);

        const botao = (texto, rotulo, passo) => {

            const b = criar("button", texto, "material-botao");
            b.type = "button";
            b.setAttribute("aria-label", `${rotulo} ${m.nome}`);

            b.addEventListener("click", () => definir(quantidade() + passo));

            return b;
        };

        const menos = botao("−", "Diminuir", -1);
        const mais = botao("+", "Aumentar", 1);

        function mostrar() {

            const q = quantidade();

            menos.disabled = q === 0;
            mais.disabled = q === QUANTIDADE_MAXIMA;
            linha.classList.toggle("selecionado", q > 0);
        }

        function definir(valor) {

            campo.value = ajustar(valor);

            mostrar();
            aoMudar();
        }

        // Tocar no campo seleciona o número, para digitar por cima
        campo.addEventListener("focus", () => campo.select());
        campo.addEventListener("input", () => { mostrar(); aoMudar(); });
        campo.addEventListener("change", () => definir(campo.value));

        const controle = criar("div", "", "material-controle");
        controle.append(menos, campo, mais);

        linha.append(nome, controle);

        mostrar();

        return { linha, material: m, quantidade, zerar: () => { campo.value = 0; mostrar(); } };
    }

    agruparMateriais(cadastro.materiais.filter(m => m.ativo)).forEach(categoria => {

        const doGrupo = categoria.materiais.map(criarLinha);

        linhas.push(...doGrupo);

        const { secao, contagem } = criarCategoria(categoria, doGrupo.map(l => l.linha));

        categorias.push({ secao, contagem, textoInicial: contagem.textContent, doGrupo });

        lista.append(secao);
    });

    observacoes.value = rascunho.observacoes || "";
    observacoes.addEventListener("input", guardarRascunho);

    limpar.addEventListener("click", () => {
        linhas.forEach(l => l.zerar());
        aoMudar();
    });

    // PRÉVIA

    const janelaPrevia = elemento("previa-solicitacao");

    previa.addEventListener("click", () => {

        elemento("texto-previa-solicitacao").textContent = montarMensagem({
            numero: null,
            solicitado_por_nome: membro.data?.[0]?.nome || "Usuário conectado",
            criado_em: new Date(),
            itens: selecionados().map(l => ({
                nome: l.material.nome,
                unidade: l.material.unidade,
                quantidade: l.quantidade()
            })),
            observacoes: observacoes.value.trim()
        }, vinculo.condominios.nome);

        janelaPrevia.showModal();
    });

    elemento("btn-fechar-previa").addEventListener("click", () => janelaPrevia.close());

    // SUPERVISORA: quem recebe; só o administrador altera

    const formulario = elemento("form-supervisora");
    const campoNome = elemento("supervisora-nome");
    const campoNumero = elemento("supervisora-numero");
    const erroSupervisora = elemento("erro-supervisora");
    const alterar = elemento("btn-alterar-supervisora");

    const administrador = vinculo.perfil === "administrador";

    function mostrarSupervisora() {

        elemento("supervisora-atual").textContent = supervisora
            ? `${supervisora.nome} · ${formatarNumero(supervisora.telefone)}`
            : contato.falhou ? "Não foi possível carregar o contato. Verifique a internet."
                : administrador ? "Nenhum número cadastrado. Cadastre para enviar pedidos."
                    : "Nenhum número cadastrado. Peça ao administrador para cadastrar.";

        alterar.hidden = !administrador || !disponivel || contato.falhou;
        alterar.textContent = supervisora ? "Alterar" : "Cadastrar";
    }

    alterar.addEventListener("click", () => {

        campoNome.value = supervisora?.nome || "";
        campoNumero.value = supervisora ? formatarNumero(supervisora.telefone) : "";
        mostrarMensagem(erroSupervisora, "");
        formulario.hidden = false;
        alterar.hidden = true;
        campoNome.focus();
    });

    function fecharSupervisora() {

        formulario.hidden = true;
        mostrarSupervisora();
    }

    elemento("btn-cancelar-supervisora").addEventListener("click", fecharSupervisora);

    formulario.addEventListener("submit", async evento => {

        evento.preventDefault();

        const salvar = elemento("btn-salvar-supervisora");

        if (salvar.disabled) return;

        const nome = campoNome.value.trim().replace(/\s+/g, " ");
        const telefone = numeroCompleto(campoNumero.value);

        if (!nome || !telefone) {
            mostrarMensagem(erroSupervisora, nome
                ? "Número inválido: informe o DDD e o número."
                : "Informe o nome.", "erro");
            return;
        }

        salvar.disabled = true;

        const contatos = supabase.from("contatos_whatsapp");

        const { data, error } = supervisora
            ? await contatos.update({ nome, telefone })
                .eq("id", supervisora.id).select("id")
            : await contatos.insert({
                condominio_id: condominioId, funcao: FUNCAO_SUPERVISORA, nome, telefone
            }).select("id");

        salvar.disabled = false;

        if (error || !data?.length) {

            console.warn("Contato não gravado:", error?.message || "sem permissão");

            mostrarMensagem(erroSupervisora, error && !error.code
                ? "Sem internet: o número não foi alterado."
                : "Não foi possível salvar o número.", "erro");

            return;
        }

        supervisora = { id: data[0].id, nome, telefone };

        fecharSupervisora();
        atualizarEstado();
    });

    // PEDIDO SALVO: abrir o WhatsApp e confirmar o envio

    function mostrarSalvo(pedido, aviso = "") {

        elemento("titulo-solicitacao-salva").textContent =
            `Solicitação nº ${pedido.numero} salva`;

        elemento("texto-solicitacao-salva").textContent = aviso ||
            "Envie a mensagem no WhatsApp e depois confirme aqui.";

        const abrir = elemento("link-whatsapp-solicitacao");
        abrir.href = linkWhatsapp(supervisora.telefone,
            montarMensagem(pedido, vinculo.condominios.nome));

        const situacao = elemento("mensagem-envio-solicitacao");
        mostrarMensagem(situacao, "");

        // Botão novo a cada pedido: não acumula ações do anterior
        const antigo = elemento("btn-confirmar-envio");
        const confirmar = antigo.cloneNode(true);
        antigo.replaceWith(confirmar);

        confirmar.hidden = Boolean(pedido.envio_confirmado_em);
        confirmar.disabled = false;

        confirmar.addEventListener("click", async () => {

            confirmar.disabled = true;

            const { error } = await supabase.rpc("confirmar_solicitacao_limpeza",
                { p_solicitacao: pedido.id, p_tipo: "envio" });

            confirmar.disabled = false;

            if (error) {
                console.warn("Envio não confirmado:", error.message);
                mostrarMensagem(situacao,
                    "Não foi possível confirmar. Verifique a internet e tente de novo.", "erro");
                return;
            }

            confirmar.hidden = true;
            mostrarMensagem(situacao, "Envio confirmado.", "sucesso");
        });

        resultado.hidden = false;
        resultado.scrollIntoView({ block: "nearest" });
    }

    // SALVAR E ENVIAR

    function motivoFalha(error) {

        if (!error.code) {
            return "Sem internet: o pedido não foi enviado, mas continua guardado " +
                "neste aparelho. Toque de novo quando a conexão voltar.";
        }

        if (/MATERIAL_INDISPONIVEL/.test(error.message)) {
            return "Um dos materiais foi desativado. Abra esta tela de novo para atualizar a lista.";
        }

        return error.code === "42501"
            ? "Seu perfil não tem permissão para solicitar materiais."
            : "O servidor não aceitou o pedido. Ele continua guardado neste aparelho.";
    }

    // Tentativa anterior sem resposta, com outro conteúdo: pode já ter
    // sido salva. Confere antes de criar um segundo pedido.
    async function conferirTentativa(conteudo) {

        if (!rascunho.tentativa || rascunho.tentativa.conteudo === conteudo) return null;

        const { data, error } = await supabase
            .from("limpeza_solicitacoes")
            .select("*")
            .eq("id_local", rascunho.tentativa.id_local);

        if (error) throw error;

        rascunho.tentativa = null;

        return data[0] || null;
    }

    enviar.addEventListener("click", async () => {

        if (salvando || !supervisora || !selecionados().length) return;

        const itens = selecionados().map(l =>
            ({ material_id: l.material.id, quantidade: l.quantidade() }));

        const texto = observacoes.value.trim();

        const conteudo = JSON.stringify([itens, texto]);

        // Aberta já no toque: depois da gravação o navegador bloquearia
        const janela = window.open("", "_blank");

        if (janela) janela.opener = null;

        salvando = true;
        atualizarEstado();
        lista.inert = true;
        observacoes.disabled = true;
        mostrarMensagem(mensagem, "Salvando o pedido...", "aviso");

        try {

            const anterior = await conferirTentativa(conteudo);

            if (anterior) {

                guardarRascunho();
                janela?.close();
                mostrarMensagem(mensagem, "");
                mostrarSalvo(anterior, "Este pedido já tinha sido salvo, antes das suas " +
                    "últimas alterações. O que está preenchido abaixo ainda não foi enviado.");
                return;
            }

            // Guardada antes do envio: tentar de novo não duplica
            rascunho.tentativa ||= { id_local: crypto.randomUUID(), conteudo };
            guardarRascunho();

            const { data: pedido, error } = await supabase
                .rpc("registrar_solicitacao_limpeza", {
                    p_condominio: condominioId,
                    p_id_local: rascunho.tentativa.id_local,
                    p_itens: itens,
                    p_observacoes: texto || null
                });

            if (error) throw error;

            // Salvo: limpa o formulário e o rascunho
            rascunho = {};
            linhas.forEach(l => l.zerar());
            observacoes.value = "";
            localStorage.removeItem(chave);

            mostrarMensagem(mensagem, "");
            mostrarSalvo(pedido);

            if (janela) janela.location.href = elemento("link-whatsapp-solicitacao").href;

        } catch (error) {

            console.warn("Pedido não salvo:", error);

            janela?.close();

            mostrarMensagem(mensagem, motivoFalha(error), "erro");

        } finally {

            salvando = false;
            lista.inert = false;
            observacoes.disabled = false;
            atualizarEstado();
        }
    });

    // SITUAÇÃO INICIAL

    const falta = cadastro.faltaScript ? "16"
        : ["42P01", "PGRST205"].includes(tabela.error?.code) ? "17" : null;

    disponivel = !falta;

    if (falta) {
        mostrarMensagem(mensagem,
            `Envio indisponível: falta executar o script ${falta} no Supabase.`, "erro");
    }

    mostrarSupervisora();
    atualizarEstado();
}
