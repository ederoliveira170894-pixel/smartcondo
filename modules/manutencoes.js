
import { supabase } from "../services/supabase.js";

// SMARTCONDO - VERSÁTIL SISTEMAS
// MÓDULO DE MANUTENÇÕES

export async function iniciarManutencoes(vinculo) {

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
    let salvando = false;
    let whatsappAdministracao = null;

    const historicosAbertos = new Set();
    const cacheHistorico = new Map();

    const elemento = id => modulo.querySelector(`#${id}`);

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

    elemento("btn-nova-manutencao").disabled = !podeAbrir;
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

    function criarOpcaoEquipamento(id, nome, classe) {

        const opcao = document.createElement("label");
        opcao.className = classe ? `acordeao-opcao ${classe}` : "acordeao-opcao";

        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = "equipamento-opcao";
        radio.value = id;

        radio.addEventListener("change", () => {
            if (radio.checked) selecionarEquipamento(id, { sugerirCategoria: true });
        });

        opcao.append(radio, criarTexto("span", nome));

        return opcao;
    }

    function montarAcordeao(ativos) {

        acordeao.replaceChildren(
            criarOpcaoEquipamento("", "Nenhum / não se aplica", "opcao-nenhum")
        );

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

            // Painel recolhido: fora da navegação pelo teclado (inert)
            const painel = document.createElement("div");
            painel.className = "acordeao-painel";
            painel.id = idPainel;
            painel.inert = true;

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
        secao.querySelector(".acordeao-painel").inert = !abrir;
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

    // Escolhe (ou limpa, com id vazio) o equipamento / área
    function selecionarEquipamento(id, { sugerirCategoria = false } = {}) {

        campoEquipamento.value = id || "";

        const equipamento = id ? equipamentos.get(id) : null;

        let nome = "Nenhum / não se aplica";
        let icone = "—";

        if (id) {

            // Desativado depois do registro: mostra para não perder o vínculo
            nome = equipamento
                ? (equipamento.ativo ? equipamento.nome : `${equipamento.nome} (inativo)`)
                : "Equipamento (inativo)";

            icone = equipamento ? infoGrupo(grupoDe(equipamento)).icone : "⚙";
        }

        nomeEscolhido.textContent = nome;
        nomeEscolhido.classList.toggle("sem-equipamento", !id);
        iconeEscolhido.textContent = icone;
        botaoLimparEquipamento.hidden = !id;

        marcarSelecao();
        recolherGrupos();

        // Sugere a categoria da manutenção (se ainda não escolhida)
        if (sugerirCategoria && equipamento && !campoCategoria.value) {
            campoCategoria.value = equipamento.categoria;
        }
    }

    botaoLimparEquipamento.addEventListener("click", () => selecionarEquipamento(""));

    // ABRIR FORMULÁRIO

    elemento("btn-nova-manutencao")
        .addEventListener("click", () => {

            if (!podeAbrir || salvando) return;

            limparFormulario();

            cadastro.hidden = false;

            cadastro.scrollIntoView({
                behavior: "smooth"
            });
        });

    // CANCELAR CADASTRO

    elemento("btn-cancelar-manutencao")
        .addEventListener("click", () => {

            if (salvando) return;

            limparFormulario();

            cadastro.hidden = true;
        });

    function limparFormulario() {

        formulario.reset();

        mostrarLocalOutro(false);

        // O reset não limpa o campo oculto: volta para "Nenhum"
        selecionarEquipamento("");

        manutencaoEmEdicao = null;

        mensagem.textContent = "";

        tituloCadastro.textContent = "Registrar nova manutenção";

        botaoSalvar.textContent = "Salvar manutenção";
    }

    // CADASTRAR OU EDITAR MANUTENÇÃO

    formulario.addEventListener("submit", async evento => {

        evento.preventDefault();

        if (!podeAbrir || salvando) return;

        if (manutencaoEmEdicao && !podeEditar) return;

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

        if (!dados.titulo || !dados.local ||
            !dados.categoria || !dados.descricao) {

            mensagem.textContent = "Preencha os campos obrigatórios.";

            return;
        }

        if (dados.titulo.length > 150 ||
            dados.local.length > 150 ||
            (dados.empresa && dados.empresa.length > 150) ||
            dados.descricao.length > 5000) {

            mensagem.textContent = "O texto excede o limite permitido.";

            return;
        }

        salvando = true;
        botaoSalvar.disabled = true;
        botaoSalvar.textContent = "Salvando...";

        try {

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

            } else {

                const { error } = await supabase
                    .from("chamados")
                    .insert({
                        ...dados,
                        condominio_id: condominioId
                    })
                    .select("id")
                    .single();

                if (error) throw error;
            }

            limparFormulario();

            cadastro.hidden = true;

            await carregarManutencoes();

        } catch (error) {

            console.error("Erro ao salvar:", error);

            mensagem.textContent = erroDeTrava(error)
                ? "Esta manutenção já foi concluída: a edição está bloqueada."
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

    function criarCartao(m) {

        const card = document.createElement("article");

        card.className = "manutencao-item";

        const equipamento = equipamentos.get(m.equipamento_id);

        card.append(
            criarTexto("h3", m.titulo),
            criarTexto("p", `Local: ${m.local}`)
        );

        if (equipamento) {
            card.append(
                criarTexto("p", `Equipamento / área: ${equipamento.nome}`)
            );
        }

        card.append(

            criarTexto(
                "p",
                `Categoria: ${categoriaNomes[m.categoria] || m.categoria}`
            ),

            criarTexto("p", m.descricao),

            criarTexto("p", `Empresa: ${m.empresa || "Não informada"}`),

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

        card.append(criarTexto("small", datas));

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

        card.append(acoes, historico);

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

        return card;
    }

    // HISTÓRICO DO CHAMADO

    async function carregarHistorico(m, container) {

        let registros = cacheHistorico.get(m.id);

        if (!registros) {

            container.replaceChildren(
                criarTexto("p", "Carregando histórico...", "historico-aviso")
            );

            const { data, error } = await supabase
                .from("chamado_atualizacoes")
                .select(
                    "id, autor_nome, texto, status_anterior, status_novo, criado_em"
                )
                .eq("chamado_id", m.id)
                .eq("condominio_id", condominioId)
                .order("criado_em", { ascending: true });

            if (error) {

                console.error("Erro ao carregar histórico:", error);

                container.replaceChildren(
                    criarTexto(
                        "p",
                        "Não foi possível carregar o histórico.",
                        "historico-aviso"
                    )
                );

                return;
            }

            registros = data;

            cacheHistorico.set(m.id, registros);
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

    // Ao pesquisar ou filtrar, o histórico abre sozinho
    // para mostrar o resultado
    const painelHistorico = elemento("painel-historico-manutencoes");

    function filtrar() {

        painelHistorico.open = true;

        renderizarManutencoes();
    }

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
        carregarWhatsappAdministracao()
    ]);

    if (!modulo.isConnected) return;

    await carregarManutencoes();
}
