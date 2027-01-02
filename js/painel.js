
import { supabase } from "../services/supabase.js";

import {
    verificarSessao,
    encerrarSessao
} from "./sessao.js?v=20261231o";

import {
    iniciarManutencoes
} from "../modules/manutencoes.js?v=20261231l";

import {
    iniciarVistorias
} from "../modules/vistorias.js?v=20270101a";

import {
    iniciarLocacoes
} from "../modules/locacoes.js?v=20270101a";

import {
    iniciarLimpeza
} from "../modules/limpeza.js?v=20261231l";

import {
    TELAS_LIMPEZA
} from "../modules/limpeza-estrutura.js?v=20261231l";

import {
    iniciarFilaLimpeza
} from "../modules/limpeza-fila.js?v=20261231l";

import {
    PERFIS_AVISOS,
    EVENTO_AVISOS,
    lerAvisos,
    iniciarAvisosLimpeza
} from "../modules/limpeza-avisos.js?v=20261231l";

// Locações: dados pessoais do morador (a limpeza não acessa;
// a mesma regra é aplicada no banco, script 09)
const PERFIS_LOCACOES = ["administrador", "zelador", "administracao"];

// ========================================
// SMARTCONDO - VERSÁTIL SISTEMAS
// CONTROLE DO PAINEL PRINCIPAL
// ========================================

let conteudoOriginal = "";
let requisicaoAtual = 0;
let vinculoAtual = null;

// INICIALIZAÇÃO DO PAINEL

async function iniciarPainel() {

    const usuario = await verificarSessao();

    if (!usuario) return;

    // Verificar autorização do usuário

    const { data: vinculos, error } = await supabase
        .from("membros")
        .select("perfil, condominio_id, condominios!inner(nome)")
        .eq("user_id", usuario.id)
        .eq("ativo", true);

    if (error || !vinculos || vinculos.length === 0) {

        alert("Usuário sem permissão de acesso.");

        await encerrarSessao();

        return;
    }

    // Selecionar condomínio autorizado

    if (vinculos.length > 1) {

        alert(
            "Este usuário possui mais de um condomínio. " +
            "A seleção de condomínio ainda será implementada."
        );

        await encerrarSessao();

        return;
    }

    vinculoAtual = vinculos[0];

    // Identificar usuário conectado

    document.getElementById("usuario-logado").textContent =
        `Usuário: ${usuario.email}`;

    // Identificar condomínio

    const subtitulo = document.querySelector(".topbar > div > p");

    if (subtitulo) {

        subtitulo.textContent =
            vinculoAtual.condominios.nome;
    }

    // Armazenar conteúdo da visão geral

    conteudoOriginal =
        document.querySelector(".conteudo").innerHTML;

    // Configurar navegação

    configurarMenu();

    // Configurar botão de saída

    document.getElementById("btn-sair")
        .addEventListener("click", encerrarSessao);

    // Liberar painel

    document.getElementById("painel").hidden = false;

    // Envia limpezas guardadas neste aparelho sem internet

    if (TELAS_LIMPEZA.registrar.perfis.includes(vinculoAtual.perfil)) {
        iniciarFilaLimpeza(vinculoAtual.condominio_id, usuario.id);
    }

    // Avisos de limpezas novas

    if (PERFIS_AVISOS.includes(vinculoAtual.perfil)) {
        window.addEventListener(EVENTO_AVISOS, mostrarAvisosLimpeza);
        iniciarAvisosLimpeza(vinculoAtual.condominio_id);
    }
}

// CONFIGURAÇÃO DO MENU

function configurarMenu() {

    document.getElementById("menu-inicio")
        .addEventListener("click", abrirInicio);

    // A encarregada (perfil limpeza) usa só o módulo Limpeza

    const menuManutencoes =
        document.getElementById("menu-manutencoes");

    const perfisAutorizados = [
        "administrador",
        "zelador",
        "administracao"
    ];

    const autorizado = perfisAutorizados.includes(
        vinculoAtual.perfil
    );

    menuManutencoes.disabled = !autorizado;

    if (autorizado) {

        menuManutencoes.addEventListener(
            "click",
            () => abrirManutencoes("registro")
        );
    }

    // Histórico: mesmos perfis e mesma página de Manutenções

    const menuHistorico =
        document.getElementById("menu-historico-manutencoes");

    menuHistorico.disabled = !autorizado;

    if (autorizado) {

        menuHistorico.addEventListener(
            "click",
            () => abrirManutencoes("historico")
        );
    }

    // Vistorias: mesmos perfis de Manutenções nesta etapa

    const menuVistorias =
        document.getElementById("menu-vistorias");

    menuVistorias.disabled = !autorizado;

    if (autorizado) {

        menuVistorias.addEventListener(
            "click",
            abrirVistorias
        );
    }

    const menuLocacoes =
        document.getElementById("menu-locacoes");

    const podeLocacoes = PERFIS_LOCACOES.includes(vinculoAtual.perfil);

    menuLocacoes.disabled = !podeLocacoes;

    if (podeLocacoes) {

        menuLocacoes.addEventListener(
            "click",
            abrirLocacoes
        );
    }

    configurarMenuLimpeza();
}

// SUBMENU LIMPEZA
// Cada perfil vê só as telas permitidas em TELAS_LIMPEZA

function configurarMenuLimpeza() {

    const menu = document.getElementById("menu-limpeza");
    const grupo = document.getElementById("grupo-limpeza");
    const submenu = document.getElementById("submenu-limpeza");

    const liberados = [...submenu.querySelectorAll("[data-limpeza]")]
        .filter(botao => TELAS_LIMPEZA[botao.dataset.limpeza]
            .perfis.includes(vinculoAtual.perfil));

    menu.disabled = liberados.length === 0;

    liberados.forEach(botao => {

        botao.hidden = false;

        botao.addEventListener(
            "click",
            () => abrirLimpeza(botao)
        );
    });

    menu.addEventListener("click", () => {

        submenu.hidden = !submenu.hidden;

        menu.setAttribute("aria-expanded", String(!submenu.hidden));
    });

    // No celular o menu é uma linha que rola para o lado:
    // o submenu fica logo abaixo dela
    const celular = window.matchMedia("(max-width: 768px)");

    const posicionar = () => celular.matches
        ? grupo.closest(".menu").after(submenu)
        : grupo.append(submenu);

    celular.addEventListener("change", posicionar);

    posicionar();

    // Faixa de avisos do celular: abre o histórico
    document.getElementById("faixa-limpezas-novas")
        .addEventListener("click", () =>
            abrirLimpeza(submenu.querySelector('[data-limpeza="historico"]')));
}

// INDICADOR VERMELHO: limpezas que a pessoa ainda não abriu

function mostrarAvisosLimpeza() {

    const total = lerAvisos().length;

    const texto = total === 1 ? "1 limpeza nova" : `${total} limpezas novas`;

    document.querySelectorAll(".menu-aviso").forEach(aviso => {

        aviso.hidden = total === 0;
        aviso.textContent = total > 99 ? "99+" : total;
        aviso.setAttribute("aria-label", texto);
    });

    const faixa = document.getElementById("faixa-limpezas-novas");

    faixa.hidden = total === 0;
    faixa.querySelector("span").textContent = texto;
}

// DESTACAR MENU SELECIONADO

function ativarMenu(id) {

    document.querySelectorAll(".menu-item")
        .forEach(botao => {

            botao.classList.remove("ativo");
        });

    document.getElementById(id)
        .classList.add("ativo");
}

// ABRIR VISÃO GERAL

function abrirInicio() {

    requisicaoAtual++;

    document.querySelector(".conteudo").innerHTML =
        conteudoOriginal;

    ativarMenu("menu-inicio");
}

// ABRIR MÓDULO DE MANUTENÇÕES
// tela: "registro" (formulário) ou "historico" (consulta)

async function abrirManutencoes(tela) {

    if (!vinculoAtual) return;

    const perfisAutorizados = [
        "administrador",
        "zelador",
        "administracao"
    ];

    if (!perfisAutorizados.includes(vinculoAtual.perfil)) {

        alert("Você não possui permissão de acesso.");

        return;
    }

    const requisicao = ++requisicaoAtual;

    const conteudo = document.querySelector(".conteudo");

    ativarMenu(tela === "historico"
        ? "menu-historico-manutencoes"
        : "menu-manutencoes");

    conteudo.innerHTML = `
        <div class="card">
            <p>Carregando manutenções...</p>
        </div>
    `;

    try {

        const resposta = await fetch(
            "./manutencoes.html?v=20261231l"
        );

        if (!resposta.ok) {

            throw new Error(
                `Erro HTTP: ${resposta.status}`
            );
        }

        const html = await resposta.text();

        if (requisicao !== requisicaoAtual) return;

        if (document.getElementById("painel").hidden) return;

        conteudo.innerHTML = html;

        // Inicializar funções do módulo

        await iniciarManutencoes(vinculoAtual, tela);

    } catch (error) {

        if (requisicao !== requisicaoAtual) return;

        console.error(
            "Erro ao carregar manutenções:",
            error
        );

        conteudo.innerHTML = `
            <div class="card">

                <h2>Erro ao carregar manutenções</h2>

                <p>
                    Não foi possível abrir o módulo.
                    Verifique os arquivos do sistema.
                </p>

            </div>
        `;
    }
}

// ABRIR MÓDULO DE VISTORIAS

async function abrirVistorias() {

    if (!vinculoAtual) return;

    const requisicao = ++requisicaoAtual;

    const conteudo = document.querySelector(".conteudo");

    ativarMenu("menu-vistorias");

    conteudo.innerHTML = `
        <div class="card">
            <p>Carregando vistorias...</p>
        </div>
    `;

    try {

        const resposta = await fetch("./vistorias.html");

        if (!resposta.ok) {

            throw new Error(
                `Erro HTTP: ${resposta.status}`
            );
        }

        const html = await resposta.text();

        if (requisicao !== requisicaoAtual) return;

        if (document.getElementById("painel").hidden) return;

        conteudo.innerHTML = html;

        await iniciarVistorias(vinculoAtual);

    } catch (error) {

        if (requisicao !== requisicaoAtual) return;

        console.error("Erro ao carregar vistorias:", error);

        conteudo.innerHTML = `
            <div class="card">

                <h2>Erro ao carregar vistorias</h2>

                <p>
                    Não foi possível abrir o módulo.
                    Verifique os arquivos do sistema.
                </p>

            </div>
        `;
    }
}

// ABRIR MÓDULO DE LOCAÇÕES

async function abrirLocacoes() {

    if (!vinculoAtual || !PERFIS_LOCACOES.includes(vinculoAtual.perfil)) return;

    const requisicao = ++requisicaoAtual;

    const conteudo = document.querySelector(".conteudo");

    ativarMenu("menu-locacoes");

    conteudo.innerHTML = `
        <div class="card">
            <p>Carregando locações...</p>
        </div>
    `;

    try {

        const resposta = await fetch("./locacoes.html?v=20270101a");

        if (!resposta.ok) {
            throw new Error(`Erro HTTP: ${resposta.status}`);
        }

        const html = await resposta.text();

        if (requisicao !== requisicaoAtual) return;

        if (document.getElementById("painel").hidden) return;

        conteudo.innerHTML = html;

        await iniciarLocacoes(vinculoAtual);

    } catch (error) {

        if (requisicao !== requisicaoAtual) return;

        console.error("Erro ao carregar locações:", error);

        conteudo.innerHTML = `
            <div class="card">
                <h2>Erro ao carregar locações</h2>
                <p>
                    Não foi possível abrir o módulo.
                    Verifique os arquivos do sistema.
                </p>
            </div>
        `;
    }
}

// ABRIR MÓDULO DE LIMPEZA

async function abrirLimpeza(botao) {

    const tela = botao.dataset.limpeza;

    if (!vinculoAtual ||
        !TELAS_LIMPEZA[tela].perfis.includes(vinculoAtual.perfil)) return;

    const requisicao = ++requisicaoAtual;

    const conteudo = document.querySelector(".conteudo");

    // Destaca o menu Limpeza e a tela aberta
    ativarMenu("menu-limpeza");

    botao.classList.add("ativo");

    conteudo.innerHTML = `
        <div class="card">
            <p>Carregando limpeza...</p>
        </div>
    `;

    try {

        const resposta = await fetch("./limpeza.html?v=20261231l");

        if (!resposta.ok) {
            throw new Error(`Erro HTTP: ${resposta.status}`);
        }

        const html = await resposta.text();

        if (requisicao !== requisicaoAtual) return;

        if (document.getElementById("painel").hidden) return;

        conteudo.innerHTML = html;

        await iniciarLimpeza(vinculoAtual, tela);

    } catch (error) {

        if (requisicao !== requisicaoAtual) return;

        console.error("Erro ao carregar limpeza:", error);

        conteudo.innerHTML = `
            <div class="card">
                <h2>Erro ao carregar limpeza</h2>
                <p>
                    Não foi possível abrir o módulo.
                    Verifique os arquivos do sistema.
                </p>
            </div>
        `;
    }
}

// MONITORAMENTO DA SESSÃO

supabase.auth.onAuthStateChange((evento) => {

    if (evento === "SIGNED_OUT") {

        requisicaoAtual++;

        vinculoAtual = null;

        conteudoOriginal = "";

        document.getElementById("painel").hidden = true;

        document.querySelector(".conteudo")
            .replaceChildren();

        window.location.replace("../index.html");
    }
});

// EXECUTAR INICIALIZAÇÃO

iniciarPainel().catch(error => {

    console.error("Erro ao iniciar painel:", error);

    alert("Não foi possível iniciar o SmartCondo.");
});
