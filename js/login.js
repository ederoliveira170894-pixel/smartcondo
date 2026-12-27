
import { supabase } from "../services/supabase.js";

const formulario = document.getElementById("login-form");
const mensagem = document.getElementById("mensagem");
const botao = document.getElementById("btn-login");

function mostrarMensagem(texto, tipo) {
    mensagem.textContent = texto;
    mensagem.className = `mensagem-${tipo}`;
}

formulario.addEventListener("submit", async (evento) => {

    evento.preventDefault();

    const email = document.getElementById("email").value.trim();
    const senha = document.getElementById("senha").value;

    botao.disabled = true;
    botao.textContent = "Entrando...";

    try {

        const { error } = await supabase.auth.signInWithPassword({
            email,
            password: senha
        });

        if (error) {
            mostrarMensagem("E-mail ou senha inválidos.", "erro");
            return;
        }

        window.location.replace("pages/painel.html");

    } catch {
        mostrarMensagem("Não foi possível acessar o sistema.", "erro");

    } finally {
        botao.disabled = false;
        botao.textContent = "Entrar";
    }
});

document.getElementById("recuperar-senha")
    .addEventListener("click", async () => {

        const email = document.getElementById("email").value.trim();

        if (!email) {
            mostrarMensagem("Informe seu e-mail.", "erro");
            return;
        }

        const redirectTo = new URL(
            "pages/recuperar-senha.html",
            window.location.href
        ).href;

        try {

            const { error } = await supabase.auth.resetPasswordForEmail(
                email,
                { redirectTo }
            );

            if (error) {
                mostrarMensagem(
                    "Não foi possível enviar a solicitação.",
                    "erro"
                );
                return;
            }

            mostrarMensagem(
                "Se a conta existir, você receberá as instruções por e-mail.",
                "sucesso"
            );

        } catch {
            mostrarMensagem("Erro de conexão. Tente novamente.", "erro");
        }
    });
