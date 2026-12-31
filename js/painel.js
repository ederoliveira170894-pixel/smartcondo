
import { supabase } from "../services/supabase.js";

import {
    verificarSessao,
    encerrarSessao
} from "./sessao.js";

import {
    iniciarManutencoes
} from "../modules/manutencoes.js?v=20261231c";

import {
    iniciarVistorias
} from "../modules/vistorias.js";

import {
    iniciarLocacoes
} from "../modules/locacoes.js";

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
}

// CONFIGURAÇÃO DO MENU

function configurarMenu() {

    document.getElementById("menu-inicio")
        .addEventListener("click", abrirInicio);

    const menuManutencoes =
        document.getElementById("menu-manutencoes");

    const perfisAutorizados = [
        "administrador",
        "zelador",
        "administracao",
        "limpeza"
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
        "administracao",
        "limpeza"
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
            "./manutencoes.html?v=20261231c"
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

        const resposta = await fetch("./locacoes.html");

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
