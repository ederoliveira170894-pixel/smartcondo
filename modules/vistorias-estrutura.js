
// SMARTCONDO - VERSÁTIL SISTEMAS
// VISTORIAS: ESTRUTURA DE ANDARES, AMBIENTES E CHECKLISTS
//
// Esta é a estrutura real informada para o condomínio atual.
// No futuro, cada condomínio terá os próprios andares e ambientes
// cadastrados no Supabase, e obterEstrutura() passará a buscá-los.
//
// Para adicionar um andar ou ambiente, basta incluir um item nesta
// lista. O "id" deve ser único e NÃO deve mudar depois que houver
// vistorias registradas, pois é usado para vinculá-las.
//
// Campos de cada ambiente:
//   id         identificador fixo (sem acentos e sem espaços)
//   nome       nome exibido
//   detalhe    texto complementar opcional
//   tipo       escolhe os itens extras do checklist (TIPOS abaixo)
//   categoria  categoria da manutenção aberta a partir de uma
//              irregularidade (mesmas categorias de Manutenções)

// Itens conferidos em todos os ambientes
const ITENS_GERAIS = [
    "Iluminação funcionando",
    "Limpeza e organização",
    "Sem vazamentos, infiltrações ou umidade",
    "Portas, fechaduras e acessos",
    "Sinalização e itens de segurança"
];

// Itens extras por tipo de ambiente
const TIPOS = {

    lazer: [
        "Móveis e equipamentos em bom estado",
        "Tomadas e interruptores sem danos"
    ],

    banheiro: [
        "Torneiras, descargas e ralos funcionando",
        "Papel, sabonete e lixeiras"
    ],

    piscina: [
        "Água limpa e transparente",
        "Bordas, pisos e grades sem danos",
        "Ralos e retornos com tampa"
    ],

    sauna: [
        "Gerador de vapor / aquecimento funcionando",
        "Termostato e painel sem alarme"
    ],

    casaMaquinas: [
        "Bombas e filtros funcionando sem ruído anormal",
        "Quadro elétrico fechado e sem alarme",
        "Registros e tubulações sem vazamento"
    ],

    playground: [
        "Brinquedos firmes e sem partes soltas",
        "Piso emborrachado sem danos"
    ],

    academia: [
        "Aparelhos funcionando",
        "Ar-condicionado / ventilação"
    ],

    barrilete: [
        "Registros e válvulas sem vazamento",
        "Casa de máquinas dos elevadores fechada",
        "Sem ruído ou cheiro anormal"
    ],

    aquecedor: [
        "Aquecedores ligados e sem alarme",
        "Temperatura de trabalho normal",
        "Tubulações sem vazamento"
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

const ESTRUTURA_PADRAO = [

    {
        id: "andar-34",
        nome: "34º andar",
        descricao: "Área de lazer",
        ambientes: [
            { id: "churrasqueira", nome: "Churrasqueira", tipo: "lazer", categoria: "civil" },
            { id: "salao-gourmet", nome: "Salão gourmet", tipo: "lazer", categoria: "civil" },
            { id: "piscina", nome: "Piscina adulta / infantil", tipo: "piscina", categoria: "piscina" },
            { id: "sauna", nome: "Sauna", tipo: "sauna", categoria: "climatizacao" },
            { id: "casa-maquinas-sauna", nome: "Casa de máquinas da sauna", tipo: "casaMaquinas", categoria: "eletrica" },
            { id: "wc-masculino", nome: "WC masculino", tipo: "banheiro", categoria: "hidraulica" },
            { id: "wc-feminino", nome: "WC feminino", tipo: "banheiro", categoria: "hidraulica" },
            { id: "lavatorio", nome: "Lavatório", tipo: "banheiro", categoria: "hidraulica" },
            { id: "casa-maquinas-piscina", nome: "Casa de máquinas da piscina", tipo: "casaMaquinas", categoria: "piscina" },
            { id: "playground", nome: "Playground", tipo: "playground", categoria: "civil" },
            { id: "academia", nome: "Academia", tipo: "academia", categoria: "outros" }
        ]
    },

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
            {
                id: "aquecedores-piscina",
                nome: "Aquecedores da piscina",
                detalhe: "Aquecedores 01 e 02",
                tipo: "aquecedor",
                categoria: "piscina"
            },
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

// Checklist de um ambiente: itens gerais + itens do tipo
export function obterChecklist(ambiente) {

    return [...ITENS_GERAIS, ...(TIPOS[ambiente.tipo] || [])];
}

// Retorna uma cópia, para que a tela não altere o modelo.
// Futuro: buscar no Supabase pelo condominioId e usar o modelo
// padrão apenas quando o condomínio ainda não tiver cadastro.

export async function obterEstrutura(condominioId) {

    return structuredClone(ESTRUTURA_PADRAO);
}
