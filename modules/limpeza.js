
import {
    TELAS_LIMPEZA
} from "./limpeza-estrutura.js?v=20261231h";

import {
    criar,
    preencherPeriodo,
    montarRegistro,
    montarHistorico
} from "./limpeza-registros.js?v=20261231h";

import {
    carregarMateriais,
    agruparMateriais,
    montarMateriais
} from "./limpeza-materiais.js?v=20261231h";

// SMARTCONDO - VERSÁTIL SISTEMAS
// MÓDULO DE LIMPEZA
//
// Registro e histórico de limpeza: limpeza-registros.js.
// Cadastro de materiais: limpeza-materiais.js.
// Solicitações e equipamentos: por enquanto só a estrutura visual
// (nada é gravado nessas telas).

const QUANTIDADE_MAXIMA = 999;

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

    // SOLICITAR MATERIAIS

    async function montarSolicitacao() {

        const { materiais } = await carregarMateriais(vinculo.condominio_id);

        if (!modulo.isConnected) return;

        const lista = elemento("lista-solicitar-materiais");
        const contador = elemento("contador-materiais");
        const limpar = elemento("btn-zerar-materiais");

        const categorias = [];

        // Só números inteiros de 0 a 999
        const ajustar = valor => Math.min(QUANTIDADE_MAXIMA,
            Math.max(0, Math.trunc(Number(valor)) || 0));

        const quantidade = campo => ajustar(campo.value);

        function atualizarContadores() {

            let selecionados = 0;

            categorias.forEach(({ categoria, contagem, secao, campos }) => {

                const n = campos.filter(c => quantidade(c) > 0).length;

                selecionados += n;

                contagem.textContent = n
                    ? `${n} de ${categoria.materiais.length}`
                    : totalMateriais(categoria.materiais);

                secao.classList.toggle("tem-selecao", n > 0);
            });

            contador.textContent = selecionados === 1
                ? "1 material selecionado"
                : `${selecionados} materiais selecionados`;

            limpar.disabled = selecionados === 0;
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
            campo.value = 0;
            campo.setAttribute("aria-label", `Quantidade de ${m.nome}`);

            const botao = (texto, rotulo, passo) => {

                const b = criar("button", texto, "material-botao");
                b.type = "button";
                b.setAttribute("aria-label", `${rotulo} ${m.nome}`);

                b.addEventListener("click", () => definir(quantidade(campo) + passo));

                return b;
            };

            const menos = botao("−", "Diminuir", -1);
            const mais = botao("+", "Aumentar", 1);

            function mostrarEstado() {

                const q = quantidade(campo);

                menos.disabled = q === 0;
                mais.disabled = q === QUANTIDADE_MAXIMA;
                linha.classList.toggle("selecionado", q > 0);

                atualizarContadores();
            }

            function definir(valor) {

                campo.value = ajustar(valor);

                mostrarEstado();
            }

            // Tocar no campo seleciona o número, para digitar por cima
            campo.addEventListener("focus", () => campo.select());
            campo.addEventListener("input", mostrarEstado);
            campo.addEventListener("change", () => definir(campo.value));

            const controle = criar("div", "", "material-controle");
            controle.append(menos, campo, mais);

            linha.append(nome, controle);

            menos.disabled = true;

            return { linha, campo, definir };
        }

        const linhas = [];

        agruparMateriais(materiais.filter(m => m.ativo)).forEach(categoria => {

            const doGrupo = categoria.materiais.map(criarLinha);

            linhas.push(...doGrupo);

            const { secao, contagem } =
                criarCategoria(categoria, doGrupo.map(l => l.linha));

            categorias.push({
                categoria, secao, contagem,
                campos: doGrupo.map(l => l.campo)
            });

            lista.append(secao);
        });

        limpar.addEventListener("click", () => linhas.forEach(l => l.definir(0)));

        atualizarContadores();
    }

    // HISTÓRICO DE SOLICITAÇÕES

    function montarSolicitacoes() {

        preencherPeriodo(
            elemento("filtro-solicitacao-mes"),
            elemento("filtro-solicitacao-ano")
        );
    }

    const montar = {
        "registrar": () => montarRegistro(modulo, vinculo),
        "historico": () => montarHistorico(modulo, vinculo),
        "solicitar": montarSolicitacao,
        "solicitacoes": montarSolicitacoes,
        "materiais": () => montarMateriais(modulo, vinculo, criarCategoria)
    };

    await montar[tela]?.();
}
