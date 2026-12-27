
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

    const { error } = await supabase.auth.signOut();

    if (error) {
        alert("Não foi possível encerrar a sessão.");
        return;
    }

    window.location.replace("../index.html");
}
