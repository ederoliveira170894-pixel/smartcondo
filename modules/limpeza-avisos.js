
import { supabase } from "../services/supabase.js";

import { EVENTO_FILA } from "./limpeza-fila.js?v=20261231h";

// SMARTCONDO - VERSÁTIL SISTEMAS
// LIMPEZA: AVISOS PARA A ADMINISTRAÇÃO
//
// Aviso = limpeza que a pessoa conectada ainda não abriu (script 15).
// A lista é conferida ao entrar, a cada minuto com o sistema na tela
// e quando a pessoa volta para o sistema ou a internet volta.

export const PERFIS_AVISOS = ["administrador", "administracao"];

export const EVENTO_AVISOS = "smartcondo-avisos-limpeza";

const INTERVALO = 60000;

let condominioAtual = null;
let relogio = null;
let novas = [];

// Já vistas nesta sessão: uma consulta que estava em andamento
// não traz o aviso de volta
const vistas = new Set();

export const lerAvisos = () => novas;

function definir(lista) {

    const filtrada = lista.filter(l => !vistas.has(l.id));

    const mudou = filtrada.map(l => l.id).join() !== novas.map(l => l.id).join();

    novas = filtrada;

    if (mudou) window.dispatchEvent(new Event(EVENTO_AVISOS));
}

export async function atualizarAvisos() {

    if (!condominioAtual || document.hidden || !navigator.onLine) return;

    const { data, error } = await supabase
        .rpc("limpezas_nao_vistas", { p_condominio: condominioAtual });

    if (error) {

        // Script 15 ainda não executado: para de perguntar
        if (error.code === "PGRST202") {
            condominioAtual = null;
            clearInterval(relogio);
        }

        console.warn("Avisos da limpeza:", error.message);

        return;
    }

    definir(data || []);
}

export async function marcarVistas(ids) {

    const pendentes = ids.filter(id => novas.some(l => l.id === id));

    if (!pendentes.length) return true;

    const { error } = await supabase
        .from("limpeza_visualizacoes")
        .upsert(
            pendentes.map(id => ({ limpeza_id: id })),
            { onConflict: "limpeza_id,usuario_id", ignoreDuplicates: true }
        );

    // Não gravou: o aviso continua, para marcar na próxima vez
    if (error) {
        console.warn("Vista não gravada:", error.message);
        return false;
    }

    pendentes.forEach(id => vistas.add(id));

    definir(novas);

    return true;
}

export function iniciarAvisosLimpeza(condominioId) {

    if (condominioAtual) return;

    condominioAtual = condominioId;

    const conferir = () => atualizarAvisos()
        .catch(error => console.warn("Avisos da limpeza:", error));

    relogio = setInterval(conferir, INTERVALO);

    document.addEventListener("visibilitychange", conferir);
    window.addEventListener("online", conferir);

    // Limpeza enviada por este aparelho
    window.addEventListener(EVENTO_FILA, conferir);

    conferir();
}

// "Churrasqueira limpa." / "Espaço Gourmet limpo."
export function textoAviso(nome) {

    const palavra = nome.trim().split(/\s+/)[0].toLowerCase();

    const plural = palavra.endsWith("s") ? "s" : "";

    const feminino = /(a|gem|[çs]ão|dade|as|gens|[çs]ões|dades)$/.test(palavra);

    return `${nome} ${feminino ? "limpa" : "limpo"}${plural}.`;
}
