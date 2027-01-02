
import { supabase } from "../services/supabase.js";

// SMARTCONDO - VERSÁTIL SISTEMAS
// RECUPERAÇÃO DE SENHA

const formulario = document.getElementById("form-recuperacao");
const mensagem = document.getElementById("mensagem");
const voltarLogin = document.getElementById("voltar-login");
const botao = formulario.querySelector("button[type='submit']");

const TEMPO_LIMITE_MS = 10000;

let recuperacaoAutorizada = false;

function mostrarErro(texto) {

    formulario.hidden = true;
    mensagem.textContent = texto;
    mensagem.className = "mensagem-erro";
    voltarLogin.hidden = false;
}

// LINK COM ERRO (expirado, já usado ou inválido)
// O Supabase devolve o erro no endereço: #error=...&error_code=...

const parametros = new URLSearchParams(
    window.location.hash.slice(1) || window.location.search
);

const codigoErro =
    parametros.get("error_code") || parametros.get("error");

if (codigoErro) {

    mostrarErro(
        codigoErro === "otp_expired"
            ? "Este link expirou ou já foi usado. " +
              "Volte ao login e solicite um novo."
            : "Link de recuperação inválido. " +
              "Volte ao login e solicite um novo."
    );
}

// LINK VÁLIDO

const limiteEspera = setTimeout(() => {

    if (!recuperacaoAutorizada && !codigoErro) {

        mostrarErro(
            "Não foi possível validar o link. " +
            "Abra o link mais recente recebido por e-mail " +
            "ou solicite um novo."
        );
    }

}, TEMPO_LIMITE_MS);

supabase.auth.onAuthStateChange((evento) => {

    if (evento === "PASSWORD_RECOVERY") {

        clearTimeout(limiteEspera);

        recuperacaoAutorizada = true;
        formulario.hidden = false;
        voltarLogin.hidden = true;
        mensagem.textContent = "";
        mensagem.className = "";
    }

    if (evento === "SIGNED_OUT") {
        recuperacaoAutorizada = false;
        formulario.hidden = true;
    }
});

// ALTERAR SENHA

const mensagensErro = {
    same_password: "A nova senha deve ser diferente da anterior.",
    weak_password: "Senha fraca. Use letras, números e símbolos."
};

formulario.addEventListener("submit", async (evento) => {

    evento.preventDefault();

    if (!recuperacaoAutorizada) return;

    const senha = document.getElementById("nova-senha").value;

    if (senha.length < 12) {
        mensagem.textContent = "Utilize pelo menos 12 caracteres.";
        mensagem.className = "mensagem-erro";
        return;
    }

    botao.disabled = true;
    botao.textContent = "Alterando...";

    try {

        const { error } = await supabase.auth.updateUser({
            password: senha
        });

        if (error) {

            mensagem.textContent =
                mensagensErro[error.code] ||
                "Não foi possível alterar a senha.";

            mensagem.className = "mensagem-erro";

            return;
        }

        formulario.hidden = true;

        mensagem.textContent = "Senha alterada. Redirecionando...";
        mensagem.className = "mensagem-sucesso";

        // Senha nova: encerra a conta em todos os aparelhos
        const { error: erroSaida } = await supabase.auth.signOut({
            scope: "global"
        });

        if (erroSaida) {

            await supabase.auth.signOut({ scope: "local" });

            mensagem.textContent =
                "Senha alterada, mas outros aparelhos podem continuar conectados. " +
                "Volte ao login para entrar.";
            voltarLogin.hidden = false;
            return;
        }

        window.location.replace("../index.html");

    } catch {

        mensagem.textContent = "Erro de conexão. Tente novamente.";
        mensagem.className = "mensagem-erro";

    } finally {

        botao.disabled = false;
        botao.textContent = "Alterar senha";
    }
});
