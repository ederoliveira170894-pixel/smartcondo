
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
// sistema AVISA e pede autorização com justificativa; não impede
// (a reserva oficial é feita no aplicativo da administradora).
//
// Todas as contas usam o horário de Brasília, mesmo que o aparelho
// esteja em outro fuso. O limite e as exceções são recalculados
// pelo banco (script 24) com estas mesmas regras.

export const VALORES = {
    gourmet: 200,
    churrasqueira: 100,
    ambos: 300
};

export const TAXA_CANCELAMENTO = 0.2;
export const LIMITE_ANUAL = 6;
export const HORA_ABERTURA = 10;

export const FUSO = "America/Sao_Paulo";

const UMA_HORA = 60 * 60 * 1000;

const DIAS = [
    "Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira",
    "Quinta-feira", "Sexta-feira", "Sábado"
];

const doisDigitos = n => String(n).padStart(2, "0");

// DATAS NO HORÁRIO DE BRASÍLIA

const relogio = new Intl.DateTimeFormat("en-US", {
    timeZone: FUSO, hourCycle: "h23",
    year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric"
});

// Dia e hora de um instante no relógio de Brasília
function lerRelogio(data) {

    const p = Object.fromEntries(
        relogio.formatToParts(new Date(data)).map(x => [x.type, Number(x.value)]));

    return {
        ano: p.year, mes: p.month, dia: p.day, hora: p.hour, minuto: p.minute,
        comoUtc: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
    };
}

// Instante de um dia e hora de Brasília. Aceita dia ou mês fora do
// intervalo (32 de dezembro = 1º de janeiro), como o Date comum.
export function criarData(ano, mes, dia, hora = 0, minuto = 0) {

    const desejado = Date.UTC(ano, mes - 1, dia, hora, minuto);

    let instante = desejado + 3 * UMA_HORA;

    // Confere a diferença real do fuso (horário de verão, se houver)
    for (let i = 0; i < 2; i++) {
        instante += desejado - lerRelogio(instante).comoUtc;
    }

    return new Date(instante);
}

export const anoDaData = data => lerRelogio(data).ano;

// Campo datetime-local ("AAAA-MM-DDTHH:MM") → instante, ou null
export function lerCampo(texto) {

    const p = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(texto || "");

    if (!p) return null;

    const data = criarData(...p.slice(1).map(Number));

    return paraCampo(data) === p[0] ? data : null;
}

export function paraCampo(data) {

    const r = lerRelogio(data);

    return `${String(r.ano).padStart(4, "0")}-${doisDigitos(r.mes)}-${doisDigitos(r.dia)}` +
        `T${doisDigitos(r.hora)}:${doisDigitos(r.minuto)}`;
}

// "R$ 200,00" com espaço comum (fica igual no WhatsApp e na impressão)
export const formatarReais = valor =>
    Number(valor)
        .toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
        .replace(/\s/g, " ");

export function formatarDataHora(data) {

    const r = lerRelogio(data);

    return `${doisDigitos(r.dia)}/${doisDigitos(r.mes)}/${r.ano} ` +
        `${doisDigitos(r.hora)}h${doisDigitos(r.minuto)}`;
}

// Dias do calendário de feriados (sem hora nem fuso)
const diaCalendario = (ano, mes, dia) => new Date(Date.UTC(ano, mes - 1, dia));

const chaveDia = d =>
    d.toISOString().slice(0, 10);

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

    return diaCalendario(ano, mes, dia);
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
    ].forEach(([mes, dia, nome]) => lista.set(chaveDia(diaCalendario(ano, mes, dia)), nome));

    const p = pascoa(ano);
    const aPartirDaPascoa = dias =>
        diaCalendario(ano, p.getUTCMonth() + 1, p.getUTCDate() + dias);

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

    const r = lerRelogio(data);

    return feriadosDoAno(r.ano).get(chaveDia(diaCalendario(r.ano, r.mes, r.dia))) || null;
}

// Horário permitido para uma reserva que começa em "data"
export function regraDoDia(data, vesperaMarcada = false) {

    const { ano, mes, dia } = lerRelogio(data);
    const feriadoAmanha = nomeFeriado(criarData(ano, mes, dia + 1, 12));
    const diaSemana = diaCalendario(ano, mes, dia).getUTCDay();

    const fimDeSemana = [0, 4, 5, 6].includes(diaSemana);
    const estendido = fimDeSemana || Boolean(feriadoAmanha) || vesperaMarcada;

    let motivo = DIAS[diaSemana];

    if (feriadoAmanha) motivo = `${DIAS[diaSemana]}, véspera de feriado (${feriadoAmanha})`;
    else if (vesperaMarcada && !fimDeSemana) motivo = `${DIAS[diaSemana]}, véspera de feriado local`;

    const limite = estendido
        ? criarData(ano, mes, dia + 1, 1, 30)
        : criarData(ano, mes, dia, 23, 30);

    return {
        estendido,
        motivo,
        feriadoAmanha,
        abertura: criarData(ano, mes, dia, HORA_ABERTURA),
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

// EXCEÇÕES: o que precisa de autorização (mesmos nomes do script 24)
//   sem_antecedencia, apos_inicio, antes_da_abertura, apos_limite,
//   limite_anual
export function excecoesReserva({ inicio, fim, vespera, noAno = 0, agora = Date.now() }) {

    const regra = regraDoDia(inicio, vespera);
    const tipos = [];

    if (inicio.getTime() <= agora) tipos.push("apos_inicio");
    else if (menosDe24h(inicio, agora)) tipos.push("sem_antecedencia");

    if (inicio < regra.abertura) tipos.push("antes_da_abertura");
    if (fim > regra.limite) tipos.push("apos_limite");
    if (noAno >= LIMITE_ANUAL) tipos.push("limite_anual");

    return tipos;
}

// Devolução da chave: até as 08h00 seguintes ao término da reserva
export function prazoDevolucao(fim) {

    const { ano, mes, dia } = lerRelogio(fim);
    const prazo = criarData(ano, mes, dia, 8);

    return prazo <= new Date(fim) ? criarData(ano, mes, dia + 1, 8) : prazo;
}

// Lista de convidados: na portaria até 2h antes do início
export const prazoListaConvidados = inicio =>
    new Date(new Date(inicio).getTime() - 2 * UMA_HORA);

// Primeiro horário sugerido: 10h00 com pelo menos 24h de antecedência
export function inicioSugerido(agora = new Date()) {

    const { ano, mes, dia } = lerRelogio(agora);
    const amanha = criarData(ano, mes, dia + 1, HORA_ABERTURA);

    return menosDe24h(amanha, new Date(agora).getTime())
        ? criarData(ano, mes, dia + 2, HORA_ABERTURA) : amanha;
}
