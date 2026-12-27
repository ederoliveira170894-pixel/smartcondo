
// SMARTCONDO - VERSÁTIL SISTEMAS
// BOTÃO "OLHO" PARA MOSTRAR / OCULTAR A SENHA
// Uso no HTML:
//   <div class="campo-senha">
//       <input type="password" id="senha">
//       <button type="button" class="btn-olho" data-alvo="senha">...</button>
//   </div>

function alternar(botao, campo, mostrar) {

    campo.type = mostrar ? "text" : "password";

    botao.setAttribute("aria-pressed", String(mostrar));
    botao.setAttribute("aria-label", mostrar ? "Ocultar senha" : "Mostrar senha");
    botao.title = mostrar ? "Ocultar senha" : "Mostrar senha";
}

document.querySelectorAll(".btn-olho").forEach(botao => {

    const campo = document.getElementById(botao.dataset.alvo);

    if (!campo) return;

    alternar(botao, campo, false);

    botao.addEventListener("click", () => {

        alternar(botao, campo, campo.type === "password");

        // Mantém o cursor no campo para continuar digitando
        campo.focus();
    });

    // Ao enviar o formulário, a senha volta a ficar oculta
    campo.form?.addEventListener("submit", () => {
        alternar(botao, campo, false);
    });
});
