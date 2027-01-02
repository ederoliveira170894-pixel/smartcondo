
// SMARTCONDO - VERSÁTIL SISTEMAS
// JANELA DE AVISO (no lugar de alert e confirm do navegador)
//
//   tipo: "aviso" (amarelo), "impedimento" (vermelho) ou "pergunta"
//   motivos: textos do aviso, um por parágrafo
//   informacoes: [{ texto, livre }]  ex.: disponibilidade dos espaços
//   pergunta, nota: textos finais
//   justificativa: { rotulo, exemplo } quando for obrigatória
//   confirmar: texto do botão (sem ele, só existe o botão de fechar)
//
// Devolve null quando a pessoa cancela, ou { justificativa }.

const MINIMO_JUSTIFICATIVA = 3;

let contador = 0;

function criar(tag, texto, classe) {

    const el = document.createElement(tag);

    if (texto) el.textContent = texto;
    if (classe) el.className = classe;

    return el;
}

export function abrirAviso({
    tipo = "aviso", titulo, motivos = [], informacoes = [], pergunta, nota,
    justificativa, confirmar, cancelar = confirmar ? "Cancelar" : "Entendi"
}) {

    const id = `dialogo-aviso-${++contador}`;

    const janela = criar("dialog", "", `dialogo-aviso aviso-tipo-${tipo}`);
    const form = criar("form");

    janela.setAttribute("aria-labelledby", `${id}-titulo`);
    janela.setAttribute("aria-describedby", `${id}-texto`);
    form.noValidate = true;

    const cabecalho = criar("h2", titulo, "dialogo-aviso-titulo");
    cabecalho.id = `${id}-titulo`;

    const corpo = criar("div", "", "dialogo-aviso-corpo");

    const textos = criar("div", "", "dialogo-aviso-textos");
    textos.id = `${id}-texto`;
    textos.append(...motivos.map(m => criar("p", m)));

    if (informacoes.length) {

        const lista = criar("ul", "", "dialogo-aviso-informacoes");

        lista.append(...informacoes.map(i =>
            criar("li", i.texto, i.livre ? "info-livre" : "info-ocupado")));

        textos.append(lista);
    }

    if (pergunta) textos.append(criar("p", pergunta, "dialogo-aviso-pergunta"));

    corpo.append(textos);

    let campo = null;
    const erro = criar("p", "", "mensagem-erro");
    erro.setAttribute("role", "alert");

    if (justificativa) {

        const bloco = criar("div", "", "campo");
        const rotulo = criar("label", justificativa.rotulo || "Justificativa");

        campo = criar("textarea");
        campo.id = `${id}-justificativa`;
        campo.rows = 3;
        campo.maxLength = 500;
        campo.placeholder = justificativa.exemplo || "";
        campo.addEventListener("input", () => { erro.textContent = ""; });
        rotulo.htmlFor = campo.id;

        bloco.append(rotulo, campo, erro);
        corpo.append(bloco);
    }

    if (nota) corpo.append(criar("p", nota, "dialogo-aviso-nota"));

    const rodape = criar("div", "", "dialogo-aviso-botoes");
    const botaoCancelar = criar("button", cancelar,
        confirmar ? "btn-secundario" : "btn-primario");

    botaoCancelar.type = "button";
    rodape.append(botaoCancelar);

    if (confirmar) {
        const botaoConfirmar = criar("button", confirmar, "btn-primario btn-autorizar");
        botaoConfirmar.type = "submit";
        rodape.append(botaoConfirmar);
    }

    form.append(cabecalho, corpo, rodape);
    janela.append(form);

    return new Promise(resolver => {

        function terminar(resposta) {

            if (janela.open) janela.close();

            janela.remove();
            resolver(resposta);
        }

        botaoCancelar.addEventListener("click", () => terminar(null));

        janela.addEventListener("cancel", evento => {
            evento.preventDefault();
            terminar(null);
        });

        form.addEventListener("submit", evento => {

            evento.preventDefault();

            const texto = campo?.value.trim() || "";

            if (campo && texto.length < MINIMO_JUSTIFICATIVA) {
                erro.textContent = "Escreva a justificativa.";
                campo.focus();
                return;
            }

            terminar({ justificativa: texto });
        });

        (document.getElementById("painel") || document.body).append(janela);

        janela.showModal();
        // Não foca a justificativa: o teclado do celular cobriria o aviso
        botaoCancelar.focus();
    });
}
