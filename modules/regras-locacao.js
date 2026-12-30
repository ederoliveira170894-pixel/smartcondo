
// SMARTCONDO - VERSÁTIL SISTEMAS
// REGRAS DAS LOCAÇÕES (termo de responsabilidade de uso)
//
// Horários (definidos pelo administrador):
//   - chave entregue e conferida com o zelador a partir das 10h00
//   - segunda a quarta ........................ 10h00 às 23h30
//   - quinta a domingo e vésperas de feriado .. 10h00 à 01h30
//
// Feriados nacionais calculados para qualquer ano (inclusive os
// móveis, pela data da Páscoa): virou o ano, as datas se ajustam
// sozinhas. Feriados locais (municipais / estaduais) são marcados
// na hora de registrar a locação.
//
// Fora do horário, com menos de 24h ou acima do limite anual o
// sistema só AVISA (a reserva oficial é feita no aplicativo da
// administradora).

export const VALORES = {
    gourmet: 200,
    churrasqueira: 100,
    ambos: 300
};

export const TAXA_CANCELAMENTO = 0.2;
export const LIMITE_ANUAL = 6;
export const HORA_ABERTURA = 10;

const UMA_HORA = 60 * 60 * 1000;

const DIAS = [
    "Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira",
    "Quinta-feira", "Sexta-feira", "Sábado"
];

const doisDigitos = n => String(n).padStart(2, "0");

// "R$ 200,00" com espaço comum (fica igual no WhatsApp e na impressão)
export const formatarReais = valor =>
    Number(valor)
        .toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
        .replace(/\s/g, " ");

export const formatarHora = data =>
    `${doisDigitos(data.getHours())}h${doisDigitos(data.getMinutes())}`;

const chaveDia = d =>
    `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;

// Domingo de Páscoa (algoritmo de Meeus / Jones / Butcher)
function pascoa(ano) {

    const a = ano % 19;
    const b = Math.floor(ano / 100);
    const c = ano % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mes = Math.floor((h + l - 7 * m + 114) / 31);
    const dia = ((h + l - 7 * m + 114) % 31) + 1;

    return new Date(ano, mes - 1, dia);
}

const calendarios = new Map();

// Feriados nacionais do ano: Map "AAAA-MM-DD" → nome
export function feriadosDoAno(ano) {

    if (calendarios.has(ano)) return calendarios.get(ano);

    const lista = new Map();

    [
        [1, 1, "Confraternização Universal"],
        [4, 21, "Tiradentes"],
        [5, 1, "Dia do Trabalho"],
        [9, 7, "Independência do Brasil"],
        [10, 12, "Nossa Senhora Aparecida"],
        [11, 2, "Finados"],
        [11, 15, "Proclamação da República"],
        [11, 20, "Dia da Consciência Negra"],
        [12, 25, "Natal"]
    ].forEach(([mes, dia, nome]) => lista.set(chaveDia(new Date(ano, mes - 1, dia)), nome));

    const p = pascoa(ano);
    const aPartirDaPascoa = dias => new Date(ano, p.getMonth(), p.getDate() + dias);

    [
        [-48, "Carnaval"],
        [-47, "Carnaval"],
        [-2, "Sexta-feira Santa"],
        [60, "Corpus Christi"]
    ].forEach(([dias, nome]) => lista.set(chaveDia(aPartirDaPascoa(dias)), nome));

    calendarios.set(ano, lista);

    return lista;
}

export function nomeFeriado(data) {

    const d = new Date(data);

    return feriadosDoAno(d.getFullYear()).get(chaveDia(d)) || null;
}

// Horário permitido para uma reserva que começa em "data"
export function regraDoDia(data, vesperaMarcada = false) {

    const d = new Date(data);
    const amanha = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
    const feriadoAmanha = nomeFeriado(amanha);
    const diaSemana = d.getDay();

    const fimDeSemana = [0, 4, 5, 6].includes(diaSemana);
    const estendido = fimDeSemana || Boolean(feriadoAmanha) || vesperaMarcada;

    let motivo = DIAS[diaSemana];

    if (feriadoAmanha) motivo = `${DIAS[diaSemana]}, véspera de feriado (${feriadoAmanha})`;
    else if (vesperaMarcada && !fimDeSemana) motivo = `${DIAS[diaSemana]}, véspera de feriado local`;

    const limite = estendido
        ? new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 1, 30)
        : new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 30);

    return {
        estendido,
        motivo,
        feriadoAmanha,
        abertura: new Date(d.getFullYear(), d.getMonth(), d.getDate(), HORA_ABERTURA, 0),
        limite,
        texto: `${motivo}: das 10h00 ${estendido ? "à 01h30" : "às 23h30"}`
    };
}

// Avisos de horário (não bloqueiam)
export function avisosHorario(inicio, fim, vesperaMarcada = false) {

    const avisos = [];
    const regra = regraDoDia(inicio, vesperaMarcada);

    if (inicio < regra.abertura) {
        avisos.push("Início antes das 10h00: a chave só é entregue e conferida " +
            "com o zelador a partir das 10h00.");
    }

    if (fim > regra.limite) {
        avisos.push(`Término depois do horário permitido (${regra.texto}).`);
    }

    return avisos;
}

export const menosDe24h = (inicio, agora = Date.now()) =>
    new Date(inicio).getTime() - agora < 24 * UMA_HORA;

// Devolução da chave: até as 08h00 seguintes ao término da reserva
export function prazoDevolucao(fim) {

    const f = new Date(fim);
    const prazo = new Date(f.getFullYear(), f.getMonth(), f.getDate(), 8, 0);

    if (prazo <= f) prazo.setDate(prazo.getDate() + 1);

    return prazo;
}

// Lista de convidados: na portaria até 2h antes do início
export const prazoListaConvidados = inicio =>
    new Date(new Date(inicio).getTime() - 2 * UMA_HORA);

// Primeiro horário sugerido: 10h00 com pelo menos 24h de antecedência
export function inicioSugerido(agora = new Date()) {

    const d = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() + 1, HORA_ABERTURA, 0);

    if (menosDe24h(d, agora.getTime())) d.setDate(d.getDate() + 1);

    return d;
}
