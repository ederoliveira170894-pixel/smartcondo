
// SMARTCONDO - VERSÁTIL SISTEMAS
// VISTORIAS: ESTRUTURA DE ANDARES E AMBIENTES
//
// Esta é a estrutura real informada para o condomínio atual.
// Ela serve como modelo inicial: no futuro, cada condomínio terá
// os próprios andares, ambientes e equipamentos cadastrados no
// Supabase, e obterEstrutura() passará a buscá-los de lá.
//
// Para adicionar um andar ou ambiente agora, basta incluir um item
// nesta lista. O "id" deve ser único e não deve mudar depois que
// houver vistorias registradas, pois será usado para vinculá-las.
//
// Campos de cada ambiente:
//   id       identificador fixo (sem acentos e sem espaços)
//   nome     nome exibido
//   detalhe  texto complementar opcional
//   itens    (futuro) equipamentos do ambiente, cada um com checklist

const ESTRUTURA_PADRAO = [

    {
        id: "andar-34",
        nome: "34º andar",
        descricao: "Área de lazer",
        ambientes: [
            { id: "churrasqueira", nome: "Churrasqueira" },
            { id: "salao-gourmet", nome: "Salão gourmet" },
            { id: "piscina", nome: "Piscina adulta / infantil" },
            { id: "sauna", nome: "Sauna" },
            { id: "casa-maquinas-sauna", nome: "Casa de máquinas da sauna" },
            { id: "wc-masculino", nome: "WC masculino" },
            { id: "wc-feminino", nome: "WC feminino" },
            { id: "lavatorio", nome: "Lavatório" },
            { id: "casa-maquinas-piscina", nome: "Casa de máquinas da piscina" },
            { id: "playground", nome: "Playground" },
            { id: "academia", nome: "Academia" }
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
                detalhe: "Elevadores 01 e 02"
            },
            {
                id: "barrilete-02",
                nome: "Barrilete 02",
                detalhe: "Elevadores 03 e 04"
            },
            {
                id: "barrilete-03",
                nome: "Barrilete 03",
                detalhe: "Elevador de serviço"
            },
            {
                id: "aquecedores-piscina",
                nome: "Aquecedores da piscina",
                detalhe: "Aquecedores 01 e 02"
            },
            { id: "reservatorio-superior", nome: "Reservatório superior" }
        ]
    },

    {
        id: "subsolo-2",
        nome: "Subsolo 2",
        descricao: "",
        ambientes: [
            { id: "bomba-recalque-01", nome: "Bomba de recalque 01" },
            { id: "bomba-recalque-02", nome: "Bomba de recalque 02" },
            { id: "reservatorio-inferior-01", nome: "Reservatório inferior 01" },
            { id: "reservatorio-inferior-02", nome: "Reservatório inferior 02" }
        ]
    }

];

// Retorna uma cópia, para que a tela não altere o modelo.
// Futuro: buscar no Supabase pelo condominioId e usar o modelo
// padrão apenas quando o condomínio ainda não tiver cadastro.

export async function obterEstrutura(condominioId) {

    return structuredClone(ESTRUTURA_PADRAO);
}
