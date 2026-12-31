
import { supabase } from "../services/supabase.js";

import {
    guardarFotosLocais,
    lerFotoLocal,
    apagarFotosLocais
} from "./fotos-vistorias.js";

// SMARTCONDO - VERSÁTIL SISTEMAS
// LIMPEZA: FILA DE ENVIO (funciona sem internet)
//
//   1. Ao registrar, a limpeza fica guardada NESTE APARELHO (dados na
//      fila, fotos no IndexedDB) e só depois é enviada.
//   2. No envio vão primeiro as fotos e por último o registro. As
//      fotos só saem do aparelho depois que o registro é confirmado.
//   3. Cada limpeza tem um id_local único: envio repetido não duplica.
//   4. A fila é de cada usuário: num celular compartilhado, ninguém
//      envia a limpeza de outra pessoa com o próprio nome.

export const PASTA_FOTOS_LIMPEZA = "limpeza-fotos";

// Avisa as telas abertas quando a fila muda
export const EVENTO_FILA = "smartcondo-fila-limpeza";

let contexto = null; // { condominioId, usuarioId }
let envioAtual = null;

const chave = () =>
    `smartcondo-fila-limpezas-${contexto.condominioId}-${contexto.usuarioId}`;

export function lerFila() {

    if (!contexto) return [];

    try {
        const fila = JSON.parse(localStorage.getItem(chave()) || "[]");
        return Array.isArray(fila) ? fila : [];
    } catch {
        return [];
    }
}

function gravarFila(fila) {

    localStorage.setItem(chave(), JSON.stringify(fila));

    window.dispatchEvent(new Event(EVENTO_FILA));
}

function atualizarItem(idLocal, dados) {

    gravarFila(lerFila().map(i => i.id_local === idLocal ? { ...i, ...dados } : i));
}

// Sem código HTTP / do banco = sem conexão
const semConexao = (error, codigo) => !navigator.onLine || !codigo;

// GUARDAR

// registro: { pavimento_id, ambiente_id, ambiente_nome, observacoes }
// fotos: Blobs já reduzidos. Devolve o id_local.
export async function guardarLimpeza(registro, fotos) {

    if (!contexto) throw new Error("Usuário não identificado.");

    const idLocal = crypto.randomUUID();

    const guardadas = fotos.map((blob, i) => ({
        caminho: `${contexto.condominioId}/${idLocal}/${i + 1}.jpg`,
        blob
    }));

    const caminhos = guardadas.map(f => f.caminho);

    await guardarFotosLocais(guardadas);

    try {

        gravarFila([...lerFila(), {
            ...registro,
            id_local: idLocal,
            realizado_em: new Date().toISOString(),
            fotos: caminhos,
            fotos_enviadas: [],
            erro: null
        }]);

    } catch (error) {

        // Aparelho sem espaço: não deixa fotos soltas
        await apagarFotosLocais(caminhos);

        throw error;
    }

    return idLocal;
}

export async function descartarLimpeza(idLocal) {

    const item = lerFila().find(i => i.id_local === idLocal);

    if (!item) return;

    gravarFila(lerFila().filter(i => i.id_local !== idLocal));

    await apagarFotosLocais(item.fotos);
}

// ENVIAR

// Lança { rede: true } sem internet ou { aviso } se o servidor recusar
async function enviarFotos(item) {

    const enviadas = new Set(item.fotos_enviadas);

    for (const caminho of item.fotos) {

        if (enviadas.has(caminho)) continue;

        const blob = await lerFotoLocal(caminho);

        if (!blob) {
            throw { aviso: "Uma foto não está mais neste aparelho. Registre a limpeza de novo." };
        }

        const { error } = await supabase.storage
            .from(PASTA_FOTOS_LIMPEZA)
            .upload(caminho, blob, {
                contentType: "image/jpeg",
                upsert: false,
                cacheControl: "3600"
            });

        if (error) {

            const codigo = String(error.statusCode || error.status || "");

            // Já estava lá (envio anterior sem resposta): segue
            const repetida = codigo === "409" ||
                /exists|duplicate/i.test(error.message || "");

            if (!repetida) {

                if (semConexao(error, codigo)) throw { rede: true };

                console.error("Foto da limpeza recusada:", error);

                throw { aviso: "O servidor não aceitou uma das fotos." };
            }
        }

        enviadas.add(caminho);

        atualizarItem(item.id_local, { fotos_enviadas: [...enviadas] });
    }
}

async function enviarRegistro(item) {

    const { error } = await supabase
        .from("limpezas")
        .insert({
            condominio_id: contexto.condominioId,
            id_local: item.id_local,
            pavimento_id: item.pavimento_id,
            ambiente_id: item.ambiente_id,
            observacoes: item.observacoes,
            fotos: item.fotos,
            realizado_em: item.realizado_em
        });

    // 23505 = já gravada num envio anterior
    if (!error || error.code === "23505") return;

    if (semConexao(error, error.code)) throw { rede: true };

    console.error("Limpeza recusada:", error);

    throw {
        aviso: error.code === "42501"
            ? "Seu perfil não tem permissão para registrar limpezas."
            : "O servidor não aceitou o registro."
    };
}

async function enviarTudo() {

    const resultado = { enviadas: [], offline: false };

    for (const { id_local: idLocal } of lerFila()) {

        // Relê: outra aba pode já ter enviado
        const item = lerFila().find(i => i.id_local === idLocal);

        if (!item) continue;

        try {

            await enviarFotos(item);
            await enviarRegistro(item);

            gravarFila(lerFila().filter(i => i.id_local !== idLocal));

            await apagarFotosLocais(item.fotos);

            resultado.enviadas.push(idLocal);

        } catch (falha) {

            if (falha?.rede) {
                resultado.offline = true;
                break;
            }

            if (!falha?.aviso) console.error("Erro ao enviar limpeza:", falha);

            // Fica na fila, com o motivo, para tentar de novo
            atualizarItem(idLocal, {
                erro: falha?.aviso || "Não foi possível enviar."
            });
        }
    }

    return resultado;
}

// Um envio por vez. Quem pede durante um envio espera ele terminar e
// envia o que tiver entrado depois.
export async function sincronizarLimpezas() {

    while (envioAtual) await envioAtual.catch(() => {});

    if (!lerFila().length) return { enviadas: [], offline: false };

    if (!navigator.onLine) return { enviadas: [], offline: true };

    envioAtual = enviarTudo();

    try {
        return await envioAtual;
    } finally {
        envioAtual = null;
    }
}

// INÍCIO (chamado pelo painel depois do login)

export function iniciarFilaLimpeza(condominioId, usuarioId) {

    const primeira = !contexto;

    contexto = { condominioId, usuarioId };

    const enviar = () => sincronizarLimpezas()
        .catch(error => console.error("Fila da limpeza:", error));

    if (primeira) window.addEventListener("online", enviar);

    enviar();
}
