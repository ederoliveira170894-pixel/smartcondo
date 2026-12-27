
import { obterEstrutura } from "./vistorias-estrutura.js";

// SMARTCONDO - VERSÁTIL SISTEMAS
// MÓDULO DE VISTORIAS - ETAPA 1
// Estrutura visual e navegação. Ainda não grava nada no banco.

// Fila local de registros feitos sem internet (preparação para o
// modo offline). Cada condomínio tem a sua fila neste aparelho.
// Formato previsto de cada item: { tipo, descricao, criado_em }

function chaveFila(condominioId) {

    return `smartcondo-fila-vistorias-${condominioId}`;
}

export function lerFilaSincronizacao(condominioId) {

    try {

        const dados = JSON.parse(
            localStorage.getItem(chaveFila(condominioId)) || "[]"
        );

        return Array.isArray(dados) ? dados : [];

    } catch {

        return [];
    }
}

export async function iniciarVistorias(vinculo) {

    const modulo = document.getElementById("modulo-vistorias");

    if (!modulo || !vinculo?.condominio_id) return;

    const condominioId = vinculo.condominio_id;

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

    // INDICADOR DE CONEXÃO E FILA DE SINCRONIZAÇÃO

    const statusConexao = elemento("status-conexao");

    function atualizarConexao() {

        if (!moduloAtivo()) return;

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

        // Indicador e contador da aba
        elemento("ind-sincronizacao").textContent = pendentes;

        const contador = elemento("aba-contador-sincronizacao");
        contador.textContent = pendentes;
        contador.hidden = pendentes === 0;

        renderizarFila();
    }

    window.addEventListener("online", atualizarConexao,
        { signal: controle.signal });

    window.addEventListener("offline", atualizarConexao,
        { signal: controle.signal });

    // Outra aba do navegador pode alterar a fila
    window.addEventListener("storage", evento => {
        if (evento.key === chaveFila(condominioId)) atualizarConexao();
    }, { signal: controle.signal });

    // LISTA DE REGISTROS AGUARDANDO SINCRONIZAÇÃO

    const listaFila = elemento("lista-sincronizacao");

    // Guarda a mensagem de "nenhum registro" do HTML para reutilizar
    const filaVazia = listaFila.firstElementChild.cloneNode(true);

    function renderizarFila() {

        const fila = lerFilaSincronizacao(condominioId);

        const lista = listaFila;

        if (fila.length === 0) {
            lista.replaceChildren(filaVazia.cloneNode(true));
            return;
        }

        const itens = document.createElement("ul");
        itens.className = "fila-sincronizacao";

        fila.forEach(registro => {

            const item = document.createElement("li");

            item.append(
                criarTexto("strong", registro.descricao || "Registro"),
                criarTexto("small", registro.criado_em
                    ? new Date(registro.criado_em).toLocaleString("pt-BR",
                        { dateStyle: "short", timeStyle: "short" })
                    : "")
            );

            itens.append(item);
        });

        lista.replaceChildren(itens);
    }

    // VISTORIAS DE ROTINA: ANDARES E AMBIENTES

    function criarAmbiente(andar, ambiente) {

        const item = document.createElement("li");
        item.className = "ambiente";

        // Identificadores para ligar checklist, fotos e manutenções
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

        const botao = criarTexto(
            "button",
            "Iniciar vistoria",
            "btn-secundario"
        );

        botao.type = "button";
        botao.disabled = true;
        botao.title = "O checklist será habilitado na próxima etapa";

        item.append(info, situacao, botao);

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

        resumo.append(seta, titulo, contador);

        const lista = document.createElement("ul");
        lista.className = "ambientes";

        andar.ambientes.forEach(ambiente => {
            lista.append(criarAmbiente(andar, ambiente));
        });

        painel.append(resumo, lista);

        return painel;
    }

    async function renderizarAndares() {

        const container = elemento("lista-andares");

        const estrutura = await obterEstrutura(condominioId);

        if (!moduloAtivo()) return;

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

    // INICIALIZAÇÃO

    atualizarConexao();

    await renderizarAndares();
}
