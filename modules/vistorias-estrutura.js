
// SMARTCONDO - VERSÁTIL SISTEMAS
// VISTORIAS: ESTRUTURA DE ANDARES, AMBIENTES E CHECKLISTS
//
// 34º andar: inventário conforme o documento
// "SmartCondo - Plano de melhorias aprovadas | 34º andar" (28/12/2026).
// Quantidades marcadas com "confirmar: true" são PRELIMINARES
// (estimadas por foto) e aparecem na tela como "a confirmar":
// não devem ser tratadas como inventário definitivo.
//
// 35º andar e Subsolo 2: estrutura anterior, ainda sem inventário
// detalhado (usam os itens gerais + itens do tipo).
//
// No futuro, cada condomínio terá os próprios andares e ambientes
// cadastrados no Supabase, e obterEstrutura() passará a buscá-los.
//
// O "id" de andares, ambientes e itens NÃO deve mudar depois que
// houver vistorias registradas, pois é usado para vinculá-las.
//
// Campos de cada ambiente:
//   id, nome, detalhe   identificação e texto complementar
//   categoria           categoria padrão da manutenção aberta
//   aviso               observação exibida no checklist (opcional)
//   rotuloOcorrencia    texto do botão de ocorrência adicional
//   itens               inventário do ambiente (ver abaixo); se não
//                       houver, usa ITENS_GERAIS + TIPOS[tipo]
//
// Campos de cada item:
//   id          identificador fixo do item no ambiente
//   nome        nome exibido
//   qtd         quantidade ou forma de conferência (texto)
//   confirmar   true = quantidade preliminar, a confirmar
//   verificar   o que conferir (texto de ajuda)
//   faltando    true = permite o resultado "Faltando"
//   tipo        "ac" (ar-condicionado) ou "aquecedor": campos extras
//   acessibilidade  true = falha é prioritária (urgente)
//   categoria   categoria da manutenção, se diferente do ambiente
//   rotulos     textos próprios dos resultados (ex.: { ok: "..." })
//   placeholder texto de ajuda da observação

// ITENS GERAIS (ambientes ainda sem inventário: 35º e Subsolo 2)

const ITENS_GERAIS = [
    "Iluminação funcionando",
    "Limpeza e organização",
    "Sem vazamentos, infiltrações ou umidade",
    "Portas, fechaduras e acessos",
    "Sinalização e itens de segurança"
];

const TIPOS = {

    barrilete: [
        "Registros e válvulas sem vazamento",
        "Casa de máquinas dos elevadores fechada",
        "Sem ruído ou cheiro anormal"
    ],

    reservatorio: [
        "Nível da água adequado",
        "Tampa fechada e travada",
        "Boia / automático funcionando"
    ],

    bomba: [
        "Bomba funcionando sem ruído anormal",
        "Quadro de comando sem alarme",
        "Pressão / nível normal",
        "Sem vazamento no selo e nas conexões"
    ]
};

// AJUDANTES PARA MONTAR O INVENTÁRIO

// Item de inventário (móvel ou acessório: pode estar faltando)
const movel = (id, nome, qtd, confirmar = false, extra = {}) => ({
    id, nome, qtd, confirmar, faltando: true,
    verificar: "Quantidade e conservação",
    ...extra
});

// Ar-condicionado identificado individualmente
const arCondicionado = (numero, extra = {}) => ({
    id: `ar-condicionado-${numero}`,
    nome: `Ar-condicionado ${numero}`,
    tipo: "ac",
    categoria: "climatizacao",
    verificar: "Funcionamento e refrigeração",
    ...extra
});

const limpeza = (verificar = "Limpeza e conservação do ambiente") => ({
    id: "limpeza",
    nome: "Limpeza e conservação",
    verificar
});

const iluminacao = (verificar = "Funcionamento", qtd = "Conjunto") => ({
    id: "iluminacao",
    nome: "Iluminação",
    qtd,
    verificar,
    categoria: "eletrica"
});

const PORTA_VIDRO = {
    id: "porta-vidro",
    nome: "Porta de vidro divisória",
    qtd: "1",
    faltando: false,
    verificar: "Compartilhada entre Espaço Gourmet e Churrasqueira"
};

// 34º ANDAR - DEZ AMBIENTES (PDF)

const ANDAR_34 = {
    id: "andar-34",
    nome: "34º andar",
    descricao: "Área de lazer",
    ambientes: [

        {
            // id mantido do cadastro anterior ("Salão gourmet")
            // Total de 42 itens confirmado pelo Eder em 29/12/2026
            // (bate com a soma das quantidades do PDF)
            // + 3 puffs do termo de responsabilidade, confirmados pelo
            // Eder em 29/12/2026: total de 45 itens
            id: "salao-gourmet",
            nome: "Espaço Gourmet",
            detalhe: "Inventário confirmado: 45 itens",
            categoria: "civil",
            itens: [
                movel("sofas", "Sofás estofados", "6"),
                movel("poltronas-cinza", "Poltronas cinza", "6"),
                movel("puffs", "Puffs", "3"),
                movel("cadeiras-marrons", "Cadeiras marrons", "8"),
                movel("mesas-quadradas", "Mesas quadradas de madeira", "2"),
                movel("mesas-centro", "Mesas de centro de madeira", "6"),
                movel("mesas-laterais-marrons", "Mesas laterais marrons", "3"),
                movel("mesas-laterais-pequenas", "Mesas laterais pequenas", "2"),
                movel("tapete", "Tapete decorativo", "1"),
                movel("quadro", "Quadro decorativo", "1"),
                movel("vaso-planta", "Vaso grande com planta", "1"),
                movel("vaso-mesa", "Vaso decorativo de mesa", "1"),
                movel("interfone", "Interfone", "1", false, {
                    verificar: "Presença e funcionamento",
                    categoria: "eletrica"
                }),
                arCondicionado("01"),
                arCondicionado("02"),
                movel("controle-ar", "Controle remoto do ar-condicionado", "1", false, {
                    verificar: "Presença e funcionamento. Controle único dos 3 " +
                        "aparelhos: 2 do Espaço Gourmet e 1 da Churrasqueira",
                    categoria: "climatizacao"
                }),
                movel("wifi", "Repetidor de Wi-Fi", "1", false, {
                    verificar: "Presença e funcionamento",
                    categoria: "eletrica"
                }),
                iluminacao("Funcionamento (quando aplicável)"),
                PORTA_VIDRO,
                limpeza()
            ]
        },

        {
            // Total de 23 itens confirmado pelo Eder em 29/12/2026:
            // pia e torneira contam como 2; não há controle próprio
            // (o ar-condicionado usa o controle do Espaço Gourmet).
            id: "churrasqueira",
            nome: "Churrasqueira",
            detalhe: "Inventário confirmado: 23 itens",
            categoria: "civil",
            itens: [
                movel("mesa-retangular", "Mesa retangular de madeira", "1"),
                movel("poltronas-marrons", "Poltronas marrons", "8"),
                movel("sofa-cinza", "Sofá estofado cinza", "1"),
                movel("geladeira", "Geladeira", "1", false, {
                    verificar: "Funcionamento e conservação",
                    categoria: "eletrica"
                }),
                movel("churrasqueira", "Churrasqueira", "1", false, {
                    verificar: "Conservação e limpeza"
                }),
                movel("coifa", "Coifa", "1", false, {
                    verificar: "Funcionamento e limpeza",
                    categoria: "eletrica"
                }),
                movel("cooktop", "Cooktop", "1", false, {
                    verificar: "Funcionamento e limpeza",
                    categoria: "eletrica"
                }),
                movel("purificador", "Purificador de água", "1", false, {
                    verificar: "Funcionamento e vazamentos",
                    categoria: "hidraulica"
                }),
                movel("pia", "Pia", "1", false, {
                    verificar: "Entupimento, vazamentos e conservação",
                    categoria: "hidraulica"
                }),
                movel("torneira", "Torneira", "1", false, {
                    verificar: "Funcionamento e vazamentos",
                    categoria: "hidraulica"
                }),
                movel("lixeiras", "Lixeiras de inox", "2"),
                movel("bancada", "Bancada de pedra", "1"),
                movel("armario", "Armário planejado", "1 conjunto"),
                arCondicionado("01", {
                    detalhe: "Usa o controle remoto do Espaço Gourmet"
                }),
                iluminacao("Funcionamento (quando aplicável)"),
                PORTA_VIDRO,
                limpeza()
            ]
        },

        {
            id: "academia",
            nome: "Academia",
            detalhe: "Inventário confirmado pelo Eder",
            categoria: "outros",
            rotuloOcorrencia: "Registrar equipamento com defeito ou avaria",
            itens: [
                arCondicionado("01"),
                arCondicionado("02"),
                arCondicionado("03"),
                movel("controles-ar", "Controles dos ar-condicionados", "3", false, {
                    verificar: "Presença e funcionamento (um por aparelho)",
                    categoria: "climatizacao"
                }),
                movel("tv-01", "Televisor 01", "1", false, {
                    verificar: "Funcionamento e conservação",
                    categoria: "eletrica"
                }),
                movel("tv-02", "Televisor 02", "1", false, {
                    verificar: "Funcionamento e conservação",
                    categoria: "eletrica"
                }),
                movel("controle-tv", "Controle remoto das TVs", "1 compartilhado", false, {
                    verificar: "Presença e funcionamento",
                    categoria: "eletrica"
                }),
                // Informado pelo Eder em 29/12/2026
                movel("modem-wifi", "Modem de Wi-Fi", "1", false, {
                    verificar: "Presença e funcionamento",
                    categoria: "eletrica"
                }),
                {
                    id: "guarda-volumes",
                    nome: "Guarda-volumes aberto",
                    qtd: "1 conjunto (sem portas e sem fechaduras)",
                    verificar: "Limpeza, organização, estrutura e prateleiras; " +
                        "registre objetos esquecidos na observação"
                },
                {
                    id: "jardim-varanda",
                    nome: "Jardim da varanda",
                    qtd: "1 conjunto",
                    verificar: "Conservação e limpeza"
                },
                iluminacao(),
                {
                    id: "espelhos",
                    nome: "Espelhos",
                    qtd: "Conjunto",
                    verificar: "Limpeza, trincas e avarias"
                },
                {
                    id: "musculacao",
                    nome: "Equipamentos de musculação",
                    qtd: "Conjunto (sem cadastro unitário)",
                    verificar: "Conservação e funcionamento. Equipamento específico " +
                        "com defeito: use \"Registrar equipamento com defeito ou avaria\""
                }
            ]
        },

        {
            id: "lounge-coberto",
            nome: "Lounge Coberto",
            // Confirmado pelo Eder em 29/12/2026
            detalhe: "Inventário confirmado",
            categoria: "civil",
            itens: [
                movel("sofa", "Sofá estofado", "1"),
                movel("poltronas", "Poltronas estofadas", "2"),
                {
                    id: "jardim",
                    nome: "Jardim",
                    qtd: "1 conjunto",
                    verificar: "Conservação e limpeza"
                },
                {
                    id: "plataforma-pcd",
                    nome: "Plataforma elevatória de acessibilidade (PCD)",
                    qtd: "1",
                    acessibilidade: true,
                    categoria: "outros",
                    verificar: "Condição e funcionamento conforme procedimento " +
                        "autorizado. Dá acesso à piscina."
                },
                {
                    id: "iluminacao",
                    nome: "Iluminação de teto",
                    qtd: "Conjunto",
                    verificar: "Funcionamento",
                    categoria: "eletrica"
                },
                {
                    id: "iluminacao-jardim",
                    nome: "Iluminação do jardim",
                    qtd: "Conjunto",
                    verificar: "Funcionamento",
                    categoria: "eletrica"
                },
                limpeza("Limpeza do ambiente")
            ]
        },

        {
            id: "wc-feminino",
            nome: "WC Feminino",
            detalhe: "Inventário confirmado",
            categoria: "hidraulica",
            itens: [
                movel("vasos", "Vasos sanitários", "3", false, {
                    verificar: "Descargas, entupimentos e vazamentos"
                }),
                movel("cubas", "Cubas", "3", false, {
                    verificar: "Entupimentos, vazamentos e conservação"
                }),
                movel("torneiras", "Torneiras", "3", false, {
                    verificar: "Funcionamento e vazamentos"
                }),
                movel("bancada", "Bancada de mármore", "1", false, {
                    categoria: "civil"
                }),
                movel("espelho", "Espelho grande", "1", false, {
                    verificar: "Conservação e limpeza",
                    categoria: "civil"
                }),
                movel("lixeira", "Lixeira de inox", "1"),
                iluminacao("Funcionamento (quantidade de luminárias não informada)"),
                limpeza("Limpeza do piso e do ambiente")
            ]
        },

        {
            id: "wc-masculino",
            nome: "WC Masculino",
            detalhe: "Inventário confirmado",
            categoria: "hidraulica",
            itens: [
                movel("vasos", "Vaso sanitário", "1", false, {
                    verificar: "Descarga, entupimento e vazamentos"
                }),
                movel("mictorios", "Mictórios", "2", false, {
                    verificar: "Descargas, entupimentos e vazamentos"
                }),
                movel("cubas", "Cubas", "2", false, {
                    verificar: "Entupimentos, vazamentos e conservação"
                }),
                movel("torneiras", "Torneiras", "2", false, {
                    verificar: "Funcionamento e vazamentos"
                }),
                movel("bancada", "Bancada de mármore", "1", false, {
                    categoria: "civil"
                }),
                movel("espelho", "Espelho grande", "1", false, {
                    verificar: "Conservação e limpeza",
                    categoria: "civil"
                }),
                movel("lixeira", "Lixeira de inox", "1"),
                iluminacao("Funcionamento (quantidade de luminárias não informada)"),
                limpeza("Limpeza do piso e do ambiente")
            ]
        },

        {
            id: "sauna",
            nome: "Sauna",
            categoria: "climatizacao",
            itens: [
                {
                    id: "sauna",
                    nome: "Sauna",
                    qtd: "1",
                    verificar: "Funcionamento, aquecimento, limpeza e conservação"
                },
                {
                    id: "chuveiro",
                    nome: "Chuveiro",
                    qtd: "1",
                    verificar: "Funcionamento e vazamentos",
                    categoria: "hidraulica"
                }
            ]
        },

        {
            id: "casa-maquinas-sauna",
            nome: "Casa de Máquinas da Sauna",
            categoria: "bombas",
            aviso: "Registre e encaminhe falhas à manutenção, sem intervenção " +
                "indevida nos equipamentos técnicos.",
            itens: [
                {
                    id: "bomba-sauna",
                    nome: "Bomba da sauna",
                    qtd: "1",
                    verificar: "Condição visual, funcionamento, ruídos e vazamentos"
                },
                {
                    id: "limpeza",
                    nome: "Limpeza e organização do ambiente",
                    verificar: "Limpeza e organização"
                }
            ]
        },

        {
            id: "piscina",
            nome: "Piscina",
            categoria: "piscina",
            itens: [
                { id: "piscina-adulta", nome: "Piscina adulta", verificar: "Limpeza" },
                { id: "piscina-infantil", nome: "Piscina infantil", verificar: "Limpeza" },
                {
                    id: "jardim",
                    nome: "Jardim da piscina",
                    verificar: "Conservação e limpeza",
                    categoria: "civil"
                },
                {
                    id: "espreguicadeiras",
                    nome: "Cadeiras espreguiçadeiras",
                    verificar: "Estado de conservação; registre avaria se houver",
                    faltando: true,
                    categoria: "civil"
                },
                {
                    id: "cadeira-pcd",
                    nome: "Cadeira de acessibilidade PCD",
                    acessibilidade: true,
                    categoria: "outros",
                    verificar: "Condição e funcionamento conforme procedimento " +
                        "autorizado. Auxilia o acesso à água."
                },
                {
                    id: "area",
                    nome: "Área da piscina",
                    verificar: "Limpeza e organização"
                }
            ]
        },

        {
            // Decisão do Eder (29/12/2026): vistoria simplificada,
            // com um único registro de anormalidade ou defeito.
            // O checklist técnico detalhado ficou só no planejamento
            // (docs/plano-casa-maquinas-piscina.md).
            id: "casa-maquinas-piscina",
            nome: "Casa de Máquinas da Piscina",
            categoria: "piscina",
            aviso: "Vistoria visual: não abra o quadro elétrico, não altere " +
                "os seletores e não acione o botão de emergência. Se notar " +
                "qualquer anormalidade ou defeito (ex.: luz amarela acesa " +
                "no quadro, ruído, vazamento, vibração, cheiro de queimado), " +
                "descreva na observação.",
            itens: [
                {
                    id: "condicao-geral",
                    nome: "Casa de máquinas da piscina",
                    verificar: "Bombas, filtragem, aquecimento, quadro de " +
                        "comando e o ambiente",
                    rotulos: {
                        ok: "Sem anormalidade",
                        avaria: "Anormalidade / defeito"
                    },
                    placeholder: "Descreva a anormalidade ou o defeito " +
                        "(equipamento, o que foi observado)"
                }
            ]
        }
    ]
};

// 35º ANDAR E SUBSOLO 2 (estrutura anterior, sem alteração)

const OUTROS_ANDARES = [

    {
        id: "andar-35",
        nome: "35º andar",
        descricao: "Área técnica",
        ambientes: [
            {
                id: "barrilete-01",
                nome: "Barrilete 01",
                detalhe: "Elevadores 01 e 02",
                tipo: "barrilete",
                categoria: "hidraulica"
            },
            {
                id: "barrilete-02",
                nome: "Barrilete 02",
                detalhe: "Elevadores 03 e 04",
                tipo: "barrilete",
                categoria: "hidraulica"
            },
            {
                id: "barrilete-03",
                nome: "Barrilete 03",
                detalhe: "Elevador de serviço",
                tipo: "barrilete",
                categoria: "hidraulica"
            },
            // "Aquecedores da piscina" retirado em 29/12/2026 (autorizado
            // pelo Eder): são os mesmos equipamentos da Casa de Máquinas
            // da Piscina (34º andar). Vistorias antigas continuam no histórico.
            { id: "reservatorio-superior", nome: "Reservatório superior", tipo: "reservatorio", categoria: "hidraulica" }
        ]
    },

    {
        id: "subsolo-2",
        nome: "Subsolo 2",
        descricao: "Casa de bombas",
        ambientes: [
            { id: "bomba-recalque-01", nome: "Bomba de recalque 01", tipo: "bomba", categoria: "bombas" },
            { id: "bomba-recalque-02", nome: "Bomba de recalque 02", tipo: "bomba", categoria: "bombas" },
            { id: "reservatorio-inferior-01", nome: "Reservatório inferior 01", tipo: "reservatorio", categoria: "hidraulica" },
            { id: "reservatorio-inferior-02", nome: "Reservatório inferior 02", tipo: "reservatorio", categoria: "hidraulica" }
        ]
    }
];

const ESTRUTURA_PADRAO = [ANDAR_34, ...OUTROS_ANDARES];

// Texto → identificador (para os itens gerais)
const paraId = texto =>
    texto.normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");

// Checklist de um ambiente: lista de itens (objetos)
export function obterChecklist(ambiente) {

    if (Array.isArray(ambiente.itens)) {
        return ambiente.itens.map(item => ({ ...item }));
    }

    return [...ITENS_GERAIS, ...(TIPOS[ambiente.tipo] || [])]
        .map(nome => ({ id: paraId(nome), nome }));
}

// Retorna uma cópia, para que a tela não altere o modelo.
// Futuro: buscar no Supabase pelo condominioId e usar o modelo
// padrão apenas quando o condomínio ainda não tiver cadastro.

export async function obterEstrutura(condominioId) {

    return structuredClone(ESTRUTURA_PADRAO);
}
