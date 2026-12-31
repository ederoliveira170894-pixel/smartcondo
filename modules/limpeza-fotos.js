
import { supabase } from "../services/supabase.js";

import { PASTA_FOTOS_LIMPEZA } from "./limpeza-fila.js?v=20261231k";

import { criar } from "./limpeza-registros.js?v=20261231k";

// SMARTCONDO - VERSÁTIL SISTEMAS
// LIMPEZA: MINIATURAS E VISUALIZADOR DE FOTOS
// Usado no histórico de limpeza e nos equipamentos.

// Devolve mostrarFotos({ id, fotos, titulo }, grade)
export function criarGaleria(modulo) {

    const elemento = id => modulo.querySelector(`#${id}`);

    // VISUALIZADOR DE FOTOS

    const visor = elemento("visor-limpeza");
    const imagemVisor = visor.querySelector("img");
    const legendaVisor = visor.querySelector(".visor-legenda");

    let galeria = { fotos: [], indice: 0, titulo: "" };

    function mostrarFoto(indice) {

        const total = galeria.fotos.length;

        galeria.indice = (indice + total) % total;

        imagemVisor.src = galeria.fotos[galeria.indice];
        imagemVisor.alt = `Foto ${galeria.indice + 1} de ${total}: ${galeria.titulo}`;
        legendaVisor.textContent = `Foto ${galeria.indice + 1} de ${total} · ${galeria.titulo}`;
    }

    elemento("visor-limpeza-anterior")
        .addEventListener("click", () => mostrarFoto(galeria.indice - 1));

    elemento("visor-limpeza-proxima")
        .addEventListener("click", () => mostrarFoto(galeria.indice + 1));

    elemento("visor-limpeza-fechar")
        .addEventListener("click", () => visor.close());

    // GRADE DE FOTOS (links temporários de 5 minutos, renovados em 4)

    const links = new Map();

    async function mostrarFotos(registro, grade) {

        const guardado = links.get(registro.id);

        let urls = guardado && Date.now() - guardado.quando < 240000
            ? guardado.urls : null;

        if (!urls) {

            grade.replaceChildren(criar("p", "Carregando fotos...", "historico-aviso"));

            const { data, error } = await supabase.storage
                .from(PASTA_FOTOS_LIMPEZA)
                .createSignedUrls(registro.fotos, 300);

            if (error) {

                console.error("Erro ao carregar fotos:", error);

                grade.replaceChildren(criar("p",
                    "Não foi possível carregar as fotos.", "historico-aviso"));

                return;
            }

            urls = (data || []).map(d => d.signedUrl || null);

            // Só guarda se vieram todas
            if (urls.every(Boolean)) {
                links.set(registro.id, { urls, quando: Date.now() });
            }
        }

        const disponiveis = urls.filter(Boolean);

        grade.replaceChildren(...urls.map((url, i) => {

            if (!url) return criar("span", "Foto indisponível", "foto-indisponivel");

            const abrir = criar("button", "", "manutencao-foto limpeza-foto");
            abrir.type = "button";
            abrir.setAttribute("aria-label", `Ampliar foto ${i + 1} de ${urls.length}`);

            const imagem = criar("img");
            imagem.src = url;
            imagem.alt = `Foto ${i + 1}`;

            abrir.append(imagem);

            abrir.addEventListener("click", () => {

                galeria = {
                    fotos: disponiveis,
                    indice: 0,
                    titulo: registro.titulo
                };

                mostrarFoto(disponiveis.indexOf(url));

                visor.showModal();
            });

            return abrir;
        }));
    }

    return { mostrarFotos };
}
