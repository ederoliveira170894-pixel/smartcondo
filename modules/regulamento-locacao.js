
import { VALORES, formatarReais } from "./regras-locacao.js";

// SMARTCONDO - VERSÁTIL SISTEMAS
// REGULAMENTO DOS ESPAÇOS DE EVENTOS (texto do termo de responsabilidade)
//
// A versão fica gravada em cada locação: se o regulamento mudar,
// as locações antigas continuam mostrando qual versão valia.
// (Sem nomes do condomínio, de pessoas ou da administradora:
// o nome do condomínio vem do banco na hora de imprimir.)

export const VERSAO_REGULAMENTO = "2026-12";

export const REGRAS = [
    ["2.1", "Destinação e Público Autorizado",
        "Os Espaços de Eventos (Espaço Gourmet e Churrasqueira) destinam-se ao uso " +
        "exclusivo de moradores e inquilinos com contrato de locação válido e superior a " +
        "90 (noventa) dias, para a realização de reuniões e comemorações particulares de " +
        "caráter familiar e sem fins lucrativos."],
    ["2.2", "Horário de Funcionamento",
        "De segunda-feira a quarta-feira: das 10h00 às 23h30. De quinta-feira a domingo e " +
        "nas vésperas de feriados: das 10h00 à 01h30. A chave é entregue e o espaço é " +
        "conferido com o zelador a partir das 10h00."],
    ["2.3", "Reservas",
        "As reservas deverão ser realizadas exclusivamente pelo aplicativo oficial da " +
        "administradora, com antecedência mínima de 24 (vinte e quatro) horas."],
    ["2.4", "Taxas de Utilização",
        "Para a utilização dos espaços, será cobrada taxa de uso, lançada diretamente no " +
        `boleto condominial: Espaço Gourmet ${formatarReais(VALORES.gourmet)}; ` +
        `Churrasqueira ${formatarReais(VALORES.churrasqueira)}.`],
    ["2.5", "Limite de Reservas e Inadimplência",
        "A utilização ficará limitada a até 6 (seis) reservas por ano, por unidade " +
        "privativa, durante os períodos de alta demanda. É expressamente vedada a " +
        "realização de reservas por condôminos inadimplentes."],
    ["2.6", "Cancelamentos",
        "Em caso de desistência, o cancelamento sem incidência de taxa deverá ser " +
        "solicitado pelo aplicativo com antecedência mínima de 24 (vinte e quatro) horas. " +
        "Para cancelamentos realizados em prazo inferior, será cobrada taxa correspondente " +
        "a 20% (vinte por cento) do valor da reserva."],
    ["2.7", "Responsabilidade por Danos",
        "O morador requisitante será integralmente responsável, independentemente de quem " +
        "utilize o espaço, pela reparação, reposição ou restauração de quaisquer danos " +
        "causados às instalações, aos equipamentos ou ao mobiliário."],
    ["2.8", "Recebimento e Vistoria do Espaço",
        "No recebimento das chaves do espaço reservado, o requisitante deverá preencher o " +
        "checklist disponibilizado pela Administração, registrando eventuais falhas ou " +
        "irregularidades identificadas. A devolução do espaço deverá ocorrer mediante novo " +
        "checklist, até as 08h00 do dia seguinte à utilização."],
    ["2.9", "Lista de Convidados e Prestadores de Serviços",
        "A lista de convidados e prestadores de serviços, contendo nome e sobrenome de cada " +
        "pessoa e devidamente assinada pelo responsável, deverá ser entregue na portaria com " +
        "antecedência mínima de 2 (duas) horas do início do evento."],
    ["2.10", "Permanência do Morador Responsável",
        "É obrigatória a permanência do morador responsável no local durante todo o período " +
        "de realização do evento."],
    ["2.11", "Finalidade e Restrições de Uso",
        "Os eventos deverão ser realizados exclusivamente para comemorações particulares de " +
        "caráter familiar e sem fins lucrativos, sendo expressamente vedada a utilização dos " +
        "espaços para atividades político-partidárias, religiosas, profissionais ou " +
        "mercantis, jogos de azar, velórios e comemorações carnavalescas."],
    ["2.12", "Controle de Som e Respeito ao Sossego",
        "O volume de som deverá respeitar os limites estabelecidos pela legislação vigente, " +
        "em qualquer horário, devendo ser obrigatoriamente reduzido a partir das 22h00."],
    ["2.13", "Proibição de Som ao Vivo e Abusos Sonoros",
        "É proibida a realização de apresentações com som ao vivo, bem como qualquer " +
        "manifestação ou abuso sonoro que possa perturbar o sossego e a tranquilidade dos " +
        "demais moradores."],
    ["2.14", "Proibição de Fumo",
        "É expressamente proibido fumar nos espaços, incluindo o uso de cigarros " +
        "eletrônicos e dispositivos assemelhados."],
    ["2.15", "Proibição de Equipamentos Adicionais",
        "É proibida a utilização de churrasqueiras portáteis adicionais ou de quaisquer " +
        "equipamentos que produzam fumaça ou gordura além daqueles já instalados nos " +
        "ambientes."],
    ["2.16", "Mobiliário e Equipamentos",
        "É proibido acrescentar mesas e cadeiras, bem como remanejar móveis, equipamentos, " +
        "eletrodomésticos e utensílios entre os espaços do condomínio."],
    ["2.17", "Decoração e Transporte de Materiais",
        "Será permitido apenas o acréscimo de mesa de bolo e itens decorativos, desde que " +
        "acomodados dentro do ambiente reservado. O transporte desses itens deverá ocorrer " +
        "exclusivamente pelo portão de veículos que dá acesso ao elevador de carga."],
    ["2.18", "Fixação de Elementos Decorativos",
        "Não será permitida a perfuração de paredes ou tetos, tampouco a utilização de fitas " +
        "adesivas nessas superfícies para fixação de arranjos ou elementos decorativos."],
    ["2.19", "Utensílios e Insumos",
        "Será de responsabilidade exclusiva do condômino requisitante providenciar louças, " +
        "talheres, copos, guardanapos e demais insumos necessários à realização do evento."],
    ["2.20", "Conferência e Desligamento dos Equipamentos",
        "Ao término da utilização, caberá ao morador responsável fechar e conferir portas e " +
        "janelas, bem como desligar todos os equipamentos eletroeletrônicos e as luzes do " +
        "ambiente."],
    ["2.21", "Limpeza e Descarte de Resíduos",
        "A limpeza anterior e posterior à utilização será de responsabilidade do condomínio. " +
        "Entretanto, todo o lixo produzido durante o evento deverá ser recolhido pelo " +
        "responsável, devidamente acondicionado em sacos e depositado nas lixeiras " +
        "disponibilizadas no ambiente."]
];

export const DECLARACAO = [
    "Eu, para todos os fins de direito, declaro possuir total conhecimento das normas de " +
    "utilização deste espaço, conforme Convenção, Regimento Interno, bem como Leis e " +
    "Decretos que tratam do uso deste espaço e demais áreas comuns de condomínios.",
    "Assumo a responsabilidade pela manutenção das boas normas, conduta e convivência " +
    "social no decorrer das atividades e me comprometo a reprimir abusos, bem como serei " +
    "responsável por realizar reparações que venham a ser necessárias, conforme venha a ser " +
    "constatado algum dano durante a utilização do espaço. Estou ciente que, caso venha a " +
    "infringir alguma das normas previstas na Convenção e/ou no Regimento Interno, estarei " +
    "sujeito às devidas penalidades previstas.",
    "Estou ciente que as autorizações de acesso dos entregadores devem ser encaminhadas à " +
    "portaria antes do horário reservado e, portanto, na ausência da mesma, não será " +
    "possível o acesso dos mesmos."
];

// Resumo enviado ao morador pelo WhatsApp (antes da devolução)
export const RESUMO_WHATSAPP = [
    "Horário: seg. a qua. até 23h30; qui. a dom. e vésperas de feriado até 01h30.",
    "Lista de convidados e prestadores (nome e sobrenome, assinada) na portaria até 2h antes.",
    "Som reduzido a partir das 22h00; proibido som ao vivo.",
    "Proibido fumar (inclusive cigarro eletrônico) e usar churrasqueira portátil.",
    "Não trazer mesas e cadeiras nem mudar móveis de lugar; não furar nem usar fita nas paredes.",
    "Ao final: fechar portas e janelas, desligar equipamentos e luzes e ensacar o lixo.",
    "Devolução da chave com o zelador até as 08h00 do dia seguinte.",
    "Cancelamento com menos de 24h: taxa de 20% do valor."
];

// Itens conferidos só na devolução (regras 2.14 a 2.21)
export const ITENS_ENCERRAMENTO = [
    { id: "portas-janelas", nome: "Portas e janelas fechadas" },
    { id: "equipamentos-luzes", nome: "Equipamentos e luzes desligados" },
    { id: "lixo", nome: "Lixo recolhido, ensacado e nas lixeiras" },
    { id: "moveis-lugar", nome: "Móveis no lugar, sem mesas ou cadeiras trazidas de fora" },
    { id: "paredes", nome: "Paredes e teto sem furos ou fita adesiva" },
    { id: "fumo", nome: "Sem sinais de fumo ou de churrasqueira portátil" }
];
