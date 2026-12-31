
import { comprimirFoto } from "./fotos-vistorias.js";

// SMARTCONDO - VERSÁTIL SISTEMAS
// FOTOS IDENTIFICADAS
//
//   - Data ORIGINAL da captura: lida dos dados da própria foto
//     (EXIF "DateTimeOriginal"). Foto da câmera sem esse dado usa
//     o momento em que foi tirada. Foto da galeria sem esse dado
//     fica "data original não disponível" (a data em que foi
//     anexada NUNCA é apresentada como data da captura).
//   - Versão ORIGINAL: sem marca, qualidade alta (até 2560 px).
//   - Versão IDENTIFICADA: com a marca no canto inferior
//     (condomínio, data e hora da captura, local e responsável).
//   - Não usa GPS: a localização vem do local da manutenção.

const LADO_ORIGINAL = 2560;
const LADO_IDENTIFICADA = 1600;
const LIMITE_BYTES = 1900000; // a pasta aceita até 2 MB por foto

// DATA ORIGINAL (EXIF)

const lerAscii = (dados, inicio, tamanho) => {
    let texto = "";
    for (let i = 0; i < tamanho; i++) {
        const c = dados.getUint8(inicio + i);
        if (c === 0) break;
        texto += String.fromCharCode(c);
    }
    return texto;
};

// "2026:12:20 08:10:33" (hora local do aparelho) → Date
function converterDataExif(texto) {

    const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(texto || "");

    if (!m || m[1] === "0000") return null;

    const data = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);

    return Number.isNaN(data.getTime()) ? null : data;
}

function lerExif(dados) {

    // JPEG: procura o bloco APP1 "Exif"
    if (dados.getUint16(0) !== 0xffd8) return null;

    let pos = 2;

    while (pos + 4 < dados.byteLength) {

        const marcador = dados.getUint16(pos);
        const tamanho = dados.getUint16(pos + 2);

        if (marcador === 0xffe1 && lerAscii(dados, pos + 4, 4) === "Exif") {
            return lerTiff(dados, pos + 10);
        }

        if ((marcador & 0xff00) !== 0xff00 || marcador === 0xffda) break;

        pos += 2 + tamanho;
    }

    return null;
}

function lerTiff(dados, base) {

    const pequeno = dados.getUint16(base) === 0x4949;

    const u16 = p => dados.getUint16(p, pequeno);
    const u32 = p => dados.getUint32(p, pequeno);

    const lerTags = inicio => {

        const tags = {};
        const quantidade = u16(inicio);

        for (let i = 0; i < quantidade; i++) {

            const e = inicio + 2 + i * 12;

            if (e + 12 > dados.byteLength) break;

            const tag = u16(e);
            const contagem = u32(e + 4);

            if (tag === 0x8769) {
                tags.exif = u32(e + 8);
            } else if (tag === 0x9003) {
                tags[tag] = lerAscii(dados, base + u32(e + 8), Math.min(contagem, 20));
            }
        }

        return tags;
    };

    const principal = lerTags(base + u32(base + 4));

    const exif = principal.exif ? lerTags(base + principal.exif) : {};

    // Só DateTimeOriginal. A tag "DateTime" (0x0132) é a data da última
    // MODIFICAÇÃO do arquivo: nunca é usada como data da captura.
    return converterDataExif(exif[0x9003]);
}

export async function lerDataOriginal(arquivo) {

    try {

        const inicio = await arquivo.slice(0, 256 * 1024).arrayBuffer();

        return lerExif(new DataView(inicio));

    } catch {

        return null;
    }
}

// Data da captura conforme a origem da foto
export async function dataDaCaptura(arquivo, origem, agora = new Date()) {

    const exif = await lerDataOriginal(arquivo);

    if (exif) return exif;

    if (origem !== "camera") return null;

    // Câmera: o arquivo acabou de ser criado pela câmera
    const modificado = arquivo.lastModified ? new Date(arquivo.lastModified) : null;

    if (modificado && Math.abs(agora - modificado) < 10 * 60 * 1000) return modificado;

    return agora;
}

// VERSÃO ORIGINAL (sem marca, qualidade alta, menos de 2 MB)

export async function prepararOriginal(arquivo) {

    for (const [lado, qualidade] of [[LADO_ORIGINAL, 0.9], [LADO_ORIGINAL, 0.8], [2048, 0.8], [1600, 0.8]]) {

        const blob = await comprimirFoto(arquivo, { ladoMaximo: lado, qualidade });

        if (blob.size <= LIMITE_BYTES) return blob;
    }

    return comprimirFoto(arquivo, { ladoMaximo: 1280, qualidade: 0.72 });
}

// MARCA DE IDENTIFICAÇÃO

const formatarDataHora = data =>
    data.toLocaleDateString("pt-BR") + " às " +
    data.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

// dados: { condominio, capturadaEm (Date|null), origem, local, responsavel }
export function linhasDaMarca(dados) {

    const quando = dados.capturadaEm
        ? `${dados.origem === "camera" ? "Capturada" : "Data original"}: ${formatarDataHora(dados.capturadaEm)}`
        : "Foto da galeria · data original não disponível";

    return [
        dados.condominio || "Condomínio",
        quando,
        `Local: ${dados.local || "não informado"}`,
        `Registrado por: ${dados.responsavel || "não informado"}`
    ];
}

function cortarTexto(contexto, texto, largura) {

    if (contexto.measureText(texto).width <= largura) return texto;

    let corte = texto;

    while (corte.length > 1 && contexto.measureText(corte + "…").width > largura) {
        corte = corte.slice(0, -1);
    }

    return corte + "…";
}

function desenharMarca(linhas) {

    return (contexto, largura, altura) => {

        const fonte = Math.max(14, Math.round(Math.min(largura, altura) * 0.032));
        const espaco = Math.round(fonte * 1.35);
        const margem = Math.round(fonte * 0.6);
        const folga = Math.round(fonte * 0.7);
        const larguraMax = largura - margem * 2 - folga * 2;

        contexto.font = `600 ${fonte}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
        contexto.textBaseline = "top";

        const textos = linhas.map(l => cortarTexto(contexto, l, larguraMax));

        const larguraCaixa = Math.min(
            largura - margem * 2,
            Math.max(...textos.map(t => contexto.measureText(t).width)) + folga * 2
        );

        const alturaCaixa = espaco * textos.length + folga * 2 - (espaco - fonte);

        const x = margem;
        const y = altura - margem - alturaCaixa;

        // Fundo semitransparente
        contexto.fillStyle = "rgba(0, 0, 0, 0.55)";
        contexto.beginPath();
        contexto.roundRect
            ? contexto.roundRect(x, y, larguraCaixa, alturaCaixa, Math.round(fonte * 0.4))
            : contexto.rect(x, y, larguraCaixa, alturaCaixa);
        contexto.fill();

        // Texto branco com leve sombra (legível em fundo claro)
        contexto.fillStyle = "#ffffff";
        contexto.shadowColor = "rgba(0, 0, 0, 0.6)";
        contexto.shadowBlur = Math.round(fonte * 0.15);

        textos.forEach((t, i) => {
            contexto.font = `${i === 0 ? 700 : 500} ${fonte}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
            contexto.fillText(t, x + folga, y + folga + i * espaco);
        });

        contexto.shadowColor = "transparent";
        contexto.shadowBlur = 0;
    };
}

// VERSÃO IDENTIFICADA (a partir da original, com a marca gravada)

export function criarIdentificada(original, dados) {

    return comprimirFoto(original, {
        ladoMaximo: LADO_IDENTIFICADA,
        qualidade: 0.82,
        desenhar: desenharMarca(linhasDaMarca(dados))
    });
}
