
// SMARTCONDO - VERSÁTIL SISTEMAS
// LIMPEZA: TELAS, AMBIENTES E MATERIAIS INICIAIS
//
// Os ids dos ambientes são os mesmos das Vistorias
// (vistorias-estrutura.js) e não devem mudar.
// Ambientes e materiais vêm do Supabase; estas listas são o cadastro
// inicial, usado só quando ainda não há cópia no aparelho.

// Quem abre cada tela (o banco aplica as mesmas permissões):
//   limpeza (encarregada) → todas, menos o cadastro de ambientes
//   zelador               → somente consulta
const CONSULTA = ["administrador", "administracao", "limpeza", "zelador"];

export const TELAS_LIMPEZA = {

    "registrar": {
        titulo: "Registrar limpeza",
        subtitulo: "Registro da limpeza concluída, com fotos",
        perfis: ["administrador", "limpeza"]
    },

    "historico": {
        titulo: "Histórico de limpeza",
        subtitulo: "Consulta das limpezas registradas",
        perfis: CONSULTA
    },

    "solicitar": {
        titulo: "Solicitar materiais",
        subtitulo: "Informe a quantidade de cada material necessário",
        perfis: ["administrador", "limpeza"]
    },

    "solicitacoes": {
        titulo: "Histórico de solicitações",
        subtitulo: "Pedidos de materiais finalizados",
        perfis: CONSULTA
    },

    "materiais": {
        titulo: "Cadastro de materiais",
        subtitulo: "Materiais disponíveis para solicitação",
        perfis: ["administrador", "administracao", "limpeza"]
    },

    "equipamentos": {
        titulo: "Controle de equipamentos",
        subtitulo: "Equipamentos reutilizáveis da limpeza",
        perfis: CONSULTA
    },

    "ambientes": {
        titulo: "Cadastro de ambientes",
        subtitulo: "Pavimentos e ambientes do registro de limpeza",
        perfis: ["administrador"]
    }
};

export const PAVIMENTOS_LIMPEZA = [
    {
        id: "andar-34",
        nome: "34º andar",
        ambientes: [
            { id: "salao-gourmet", nome: "Espaço Gourmet" },
            { id: "churrasqueira", nome: "Churrasqueira" },
            { id: "lounge-coberto", nome: "Lounge Coberto" },
            { id: "academia", nome: "Academia" },
            { id: "wc-masculino", nome: "WC Masculino" },
            { id: "wc-feminino", nome: "WC Feminino" }
        ]
    }
];

// unidade: só quando foi informada; null = a definir no cadastro
const material = (nome, unidade = null) => ({ nome, unidade });

export const CATEGORIAS_MATERIAIS = [
    {
        id: "produtos",
        nome: "Produtos de limpeza",
        icone: "🧴",
        materiais: [
            material("Multigel"),
            material("Hipoclorito"),
            material("Limpa-vidros"),
            material("Desengordurante", "galão de 5 litros"),
            material("Álcool"),
            material("Detergente de pia"),
            material("Lustra-móveis"),
            material("Sapólio"),
            material("Veja"),
            material("Amaciante"),
            material("Limpa-pedra"),
            material("Diabo Verde")
        ]
    },
    {
        id: "aromatizantes",
        nome: "Aromatizantes",
        icone: "🌸",
        materiais: [
            material("Aromatizante"),
            material("Bom Ar — fragrância talco")
        ]
    },
    {
        id: "sacos",
        nome: "Sacos de lixo",
        icone: "🗑",
        materiais: [
            material("Saco de 300 litros"),
            material("Saco de 40 litros"),
            material("Saco de 60 litros"),
            material("Saco de 100 litros")
        ]
    },
    {
        id: "utensilios",
        nome: "Utensílios e equipamentos",
        icone: "🧹",
        materiais: [
            material("Escova para pano"),
            material("Pano de chão"),
            material("Flanela"),
            material("Vassoura"),
            material("Pá"),
            material("Mop"),
            material("Bucha branca", "pacote"),
            material("Bucha verde", "pacote")
        ]
    },
    {
        id: "protecao",
        nome: "Proteção individual",
        icone: "🧥",
        materiais: [
            material("Capa de chuva")
        ]
    }
];
