
import { supabase } from "../services/supabase.js";

export async function verificarSessao() {

    const { data, error } = await supabase.auth.getUser();

    if (error || !data.user) {
        window.location.replace("../index.html");
        return null;
    }

    return data.user;
}

export async function encerrarSessao() {

    // Só este aparelho: os outros continuam conectados
    const { error } = await supabase.auth.signOut({ scope: "local" });

    if (error) {

        // Sem internet a sessão sai do aparelho mesmo com erro no servidor
        const { data } = await supabase.auth.getSession();

        if (data.session) {
            alert("Não foi possível encerrar a sessão.");
            return;
        }
    }

    window.location.replace("../index.html");
}
