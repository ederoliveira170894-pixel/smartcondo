
import {
    TELAS_LIMPEZA
} from "./limpeza-estrutura.js?v=20261231l";

import {
    criar,
    montarRegistro,
    montarHistorico
} from "./limpeza-registros.js?v=20261231l";

import {
    montarMateriais
} from "./limpeza-materiais.js?v=20261231l";

import {
    montarSolicitacao
} from "./limpeza-solicitacoes.js?v=20261231l";

import {
    montarSolicitacoes
} from "./limpeza-pedidos.js?v=20261231l";

import {
    montarEquipamentos
} from "./limpeza-equipamentos.js?v=20261231l";

import {
    montarAmbientes
} from "./limpeza-ambientes.js?v=20261231l";

// SMARTCONDO - VERSÁTIL SISTEMAS
// MÓDULO DE LIMPEZA
//
// Registro e histórico de limpeza: limpeza-registros.js.
// Cadastro de materiais: limpeza-materiais.js.
// Solicitação de materiais: limpeza-solicitacoes.js.
// Histórico de solicitações: limpeza-pedidos.js.
// Equipamentos: limpeza-equipamentos.js.
// Cadastro de ambientes: limpeza-ambientes.js.

export async function iniciarLimpeza(vinculo, tela) {

    const modulo = document.getElementById("modulo-limpeza");

    const info = TELAS_LIMPEZA[tela];

    if (!modulo || !info || !info.perfis.includes(vinculo?.perfil)) return;

    const elemento = id => modulo.querySelector(`#${id}`);

    // TELA ESCOLHIDA NO MENU

    elemento("titulo-limpeza").textContent = info.titulo;
    elemento("subtitulo-limpeza").textContent = info.subtitulo;

    modulo.querySelectorAll("[data-tela]").forEach(secao => {
        secao.hidden = !secao.dataset.tela.split(" ").includes(tela);
    });

    // UTILITÁRIOS

    const totalMateriais = lista =>
        `${lista.length} ${lista.length === 1 ? "item" : "itens"}`;

    // Categoria que abre e fecha. O conteúdo recolhido continua na
    // página (atributo hidden): as quantidades não se perdem.
    function criarCategoria(categoria, linhas) {

        const secao = criar("section", "", "acordeao-grupo");
        secao.dataset.categoria = categoria.id;

        const painel = criar("div", "", "acordeao-painel");
        painel.id = `materiais-${tela}-${categoria.id}`;
        painel.hidden = true;
        painel.append(...linhas);

        const cabecalho = criar("button", "", "acordeao-cabecalho");
        cabecalho.type = "button";
        cabecalho.setAttribute("aria-expanded", "false");
        cabecalho.setAttribute("aria-controls", painel.id);

        const icone = criar("span", categoria.icone, "acordeao-icone");
        icone.setAttribute("aria-hidden", "true");

        const contagem = criar("span",
            totalMateriais(categoria.materiais), "acordeao-contagem");

        const seta = criar("span", "", "acordeao-seta");
        seta.setAttribute("aria-hidden", "true");

        cabecalho.append(
            icone,
            criar("span", categoria.nome, "acordeao-titulo"),
            contagem,
            seta
        );

        cabecalho.addEventListener("click", () => {

            const abrir = painel.hidden;

            painel.hidden = !abrir;
            secao.classList.toggle("aberto", abrir);
            cabecalho.setAttribute("aria-expanded", String(abrir));
        });

        secao.append(cabecalho, painel);

        return { secao, contagem };
    }

    const montar = {
        "registrar": () => montarRegistro(modulo, vinculo),
        "historico": () => montarHistorico(modulo, vinculo),
        "solicitar": () => montarSolicitacao(modulo, vinculo, criarCategoria),
        "solicitacoes": () => montarSolicitacoes(modulo, vinculo),
        "equipamentos": () => montarEquipamentos(modulo, vinculo),
        "ambientes": () => montarAmbientes(modulo, vinculo, criarCategoria),
        "materiais": () => montarMateriais(modulo, vinculo, criarCategoria)
    };

    await montar[tela]?.();
}
