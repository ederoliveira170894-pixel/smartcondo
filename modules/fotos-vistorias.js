
import { supabase } from "../services/supabase.js";

// SMARTCONDO - VERSÁTIL SISTEMAS
// FOTOS DAS VISTORIAS
//
//   1. A foto é reduzida no celular (lado maior 1280 px, JPEG).
//      Ao redesenhar a imagem, os dados ocultos do arquivo
//      (como a localização GPS) são descartados.
//   2. Ao salvar a vistoria, as fotos ficam guardadas NESTE
//      APARELHO (IndexedDB) junto com a fila de envio.
//   3. No envio, cada foto vai para a pasta privada
//      "vistorias-fotos" (script 07) e depois é apagada daqui.
//   4. Para ver, o sistema pede um link temporário (5 minutos).

export const PASTA_FOTOS = "vistorias-fotos";

export const MAX_FOTOS_ITEM = 3;
export const MAX_FOTOS_VISTORIA = 12;

const LADO_MAXIMO = 1280;
const QUALIDADE = 0.72;

// REDUÇÃO DA FOTO

function carregarImagem(arquivo) {

    return new Promise((resolver, rejeitar) => {

        const url = URL.createObjectURL(arquivo);
        const imagem = new Image();

        imagem.onload = () => {
            URL.revokeObjectURL(url);
            resolver(imagem);
        };

        imagem.onerror = () => {
            URL.revokeObjectURL(url);
            rejeitar(new Error("Arquivo não é uma imagem válida."));
        };

        imagem.src = url;
    });
}

// opcoes (todas opcionais; sem elas, o comportamento das vistorias):
//   ladoMaximo, qualidade
//   desenhar(contexto, largura, altura): desenha por cima (ex.: marca)
export async function comprimirFoto(arquivo, opcoes = {}) {

    if (!arquivo?.type?.startsWith("image/")) {
        throw new Error("Escolha um arquivo de imagem.");
    }

    const ladoMaximo = opcoes.ladoMaximo || LADO_MAXIMO;
    const qualidade = opcoes.qualidade || QUALIDADE;

    const imagem = await carregarImagem(arquivo);

    const escala = Math.min(1,
        ladoMaximo / Math.max(imagem.naturalWidth, imagem.naturalHeight));

    const largura = Math.max(1, Math.round(imagem.naturalWidth * escala));
    const altura = Math.max(1, Math.round(imagem.naturalHeight * escala));

    const tela = document.createElement("canvas");
    tela.width = largura;
    tela.height = altura;

    const contexto = tela.getContext("2d");

    // Fundo branco (imagens com transparência)
    contexto.fillStyle = "#fff";
    contexto.fillRect(0, 0, largura, altura);
    contexto.drawImage(imagem, 0, 0, largura, altura);

    opcoes.desenhar?.(contexto, largura, altura);

    const blob = await new Promise(resolver =>
        tela.toBlob(resolver, "image/jpeg", qualidade));

    if (!blob) throw new Error("Não foi possível preparar a foto.");

    return blob;
}

// GUARDA NESTE APARELHO (IndexedDB)

const BANCO_LOCAL = "smartcondo-fotos";
const TABELA_LOCAL = "fotos";

function abrirBancoLocal() {

    return new Promise((resolver, rejeitar) => {

        if (!("indexedDB" in window)) {
            rejeitar(new Error("Armazenamento de fotos indisponível."));
            return;
        }

        const pedido = indexedDB.open(BANCO_LOCAL, 1);

        pedido.onupgradeneeded = () => {
            pedido.result.createObjectStore(TABELA_LOCAL, { keyPath: "caminho" });
        };

        pedido.onsuccess = () => resolver(pedido.result);
        pedido.onerror = () => rejeitar(pedido.error);
    });
}

async function transacao(modo, acao) {

    const banco = await abrirBancoLocal();

    try {

        return await new Promise((resolver, rejeitar) => {

            const tx = banco.transaction(TABELA_LOCAL, modo);
            const tabela = tx.objectStore(TABELA_LOCAL);

            let resultado;

            Promise.resolve(acao(tabela)).then(valor => { resultado = valor; });

            tx.oncomplete = () => resolver(resultado);
            tx.onerror = () => rejeitar(tx.error);
            tx.onabort = () => rejeitar(tx.error || new Error("Gravação cancelada."));
        });

    } finally {

        banco.close();
    }
}

// fotos: [{ caminho, blob }]
export function guardarFotosLocais(fotos) {

    if (!fotos.length) return Promise.resolve();

    return transacao("readwrite", tabela => {
        fotos.forEach(f => tabela.put({ caminho: f.caminho, blob: f.blob }));
    });
}

export async function lerFotoLocal(caminho) {

    try {

        const banco = await abrirBancoLocal();

        try {

            return await new Promise((resolver, rejeitar) => {

                const pedido = banco
                    .transaction(TABELA_LOCAL, "readonly")
                    .objectStore(TABELA_LOCAL)
                    .get(caminho);

                pedido.onsuccess = () => resolver(pedido.result?.blob || null);
                pedido.onerror = () => rejeitar(pedido.error);
            });

        } finally {

            banco.close();
        }

    } catch {

        return null;
    }
}

export async function apagarFotosLocais(caminhos) {

    if (!caminhos.length) return;

    try {

        await transacao("readwrite", tabela => {
            caminhos.forEach(c => tabela.delete(c));
        });

    } catch (error) {

        console.warn("Fotos locais não apagadas:", error);
    }
}

// ENVIO AO SUPABASE

// Resultado: "enviada" | "rede" | "erro"
export async function enviarFoto(caminho) {

    const blob = await lerFotoLocal(caminho);

    // Já enviada antes (e apagada daqui) ou perdida no aparelho
    if (!blob) return { situacao: "sem-arquivo" };

    const { error } = await supabase.storage
        .from(PASTA_FOTOS)
        .upload(caminho, blob, {
            contentType: "image/jpeg",
            upsert: false,
            cacheControl: "3600"
        });

    if (!error) return { situacao: "enviada" };

    const codigo = error.status || error.statusCode || "";

    const texto = `${codigo} ${error.statusCode || ""} ${error.message || ""}`
        .toLowerCase();

    // Mesmo caminho já gravado (envio repetido): conta como enviada
    if (texto.includes("409") || texto.includes("exists") ||
        texto.includes("duplicate")) {
        return { situacao: "enviada" };
    }

    // Sem código HTTP = sem conexão
    if (!navigator.onLine || !codigo) {
        return { situacao: "rede", error };
    }

    return { situacao: "erro", error };
}

// LINKS TEMPORÁRIOS PARA VER AS FOTOS

export async function criarLinksFotos(caminhos) {

    const { data, error } = await supabase.storage
        .from(PASTA_FOTOS)
        .createSignedUrls(caminhos, 300);

    if (error) throw error;

    return (data || []).map(d => d.signedUrl || null);
}

export function caminhoFoto(condominioId, idLocal, posicao, numero) {

    return `${condominioId}/${idLocal}/` +
        `${String(posicao + 1).padStart(2, "0")}-${numero}.jpg`;
}
