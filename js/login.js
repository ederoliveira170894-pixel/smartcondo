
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

    // Celular costuma pôr a 1ª letra maiúscula: e-mail sempre minúsculo
    const email = document.getElementById("email").value.trim().toLowerCase();
    const senha = document.getElementById("senha").value;

    botao.disabled = true;
    botao.textContent = "Entrando...";

    try {

        const { error } = await supabase.auth.signInWithPassword({
            email,
            password: senha
        });

        if (error) {

            console.error("Erro no login:", error.code, error.message);

            if (error.status === 429 || error.code === "over_request_rate_limit") {
                mostrarMensagem("Muitas tentativas. Aguarde alguns minutos e tente de novo.", "erro");
            } else if (error.code === "email_not_confirmed") {
                mostrarMensagem("Este e-mail ainda não foi confirmado.", "erro");
            } else if (error.code === "invalid_credentials" || error.status === 400) {
                mostrarMensagem("E-mail ou senha inválidos. Toque no olho para conferir a senha.", "erro");
            } else {
                mostrarMensagem("Não foi possível entrar agora. Verifique a internet e tente de novo.", "erro");
            }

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

const botaoRecuperar = document.getElementById("recuperar-senha");

botaoRecuperar
    .addEventListener("click", async () => {

        const email = document.getElementById("email").value.trim().toLowerCase();

        if (!email) {
            mostrarMensagem("Informe seu e-mail.", "erro");
            return;
        }

        const redirectTo = new URL(
            "pages/recuperar-senha.html",
            window.location.href
        ).href;

        botaoRecuperar.disabled = true;

        try {

            const { error } = await supabase.auth.resetPasswordForEmail(
                email,
                { redirectTo }
            );

            if (error) {

                console.error("Erro na recuperação:", error.code, error.message);

                mostrarMensagem(
                    error.status === 429
                        ? "Muitas solicitações. Aguarde alguns minutos e tente de novo."
                        : error.code === "validation_failed" ||
                          error.code === "email_address_invalid"
                            ? "Confira o e-mail informado."
                            : "Não foi possível enviar a solicitação.",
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

        } finally {
            botaoRecuperar.disabled = false;
        }
    });
