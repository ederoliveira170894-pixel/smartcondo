
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 10: LOCAÇÕES - REGRAS DO TERMO DE RESPONSABILIDADE
--
-- Executar no SQL Editor do Supabase DEPOIS de 09_locacoes.sql.
-- Pode ser executado mais de uma vez sem duplicar nada.
--
-- Só ACRESCENTA campos e funções: nenhuma locação já registrada
-- é apagada ou alterada (os campos novos ficam vazios nelas).
--
-- O que muda:
--   - valor da utilização gravado pelo banco (Gourmet R$ 200,
--     Churrasqueira R$ 100, Ambos R$ 300): o celular não altera;
--   - "solicitado por", proprietário ou inquilino, véspera de
--     feriado local, avisos aceitos ao registrar e versão do
--     regulamento usada;
--   - lista de convidados entregue na portaria (data e quem
--     registrou);
--   - cancelamento com menos de 24h: marca e taxa de 20%.
-- =========================================================

BEGIN;

-- =========================================================
-- 1. CAMPOS NOVOS
-- =========================================================

ALTER TABLE public.locacoes
    ADD COLUMN IF NOT EXISTS valor NUMERIC(8, 2)
        CHECK (valor IS NULL OR valor BETWEEN 0 AND 100000),
    ADD COLUMN IF NOT EXISTS solicitado_por TEXT
        CHECK (char_length(solicitado_por) <= 120),
    ADD COLUMN IF NOT EXISTS tipo_morador TEXT
        CHECK (tipo_morador IN ('proprietario', 'inquilino')),
    ADD COLUMN IF NOT EXISTS vespera_feriado BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS fora_do_horario BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS sem_antecedencia BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS acima_limite_anual BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS regulamento_versao TEXT
        CHECK (char_length(regulamento_versao) <= 20),
    ADD COLUMN IF NOT EXISTS lista_convidados_em TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS lista_convidados_por_nome TEXT,
    ADD COLUMN IF NOT EXISTS cancelamento_tardio BOOLEAN,
    ADD COLUMN IF NOT EXISTS taxa_cancelamento NUMERIC(8, 2);

-- =========================================================
-- 2. VALOR DA UTILIZAÇÃO (tabela de preços do termo)
-- =========================================================

CREATE OR REPLACE FUNCTION public.locacoes_valor(p_espaco TEXT)
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE p_espaco
        WHEN 'gourmet' THEN 200.00
        WHEN 'churrasqueira' THEN 100.00
        WHEN 'ambos' THEN 300.00
    END;
$$;

-- =========================================================
-- 3. AO REGISTRAR (substitui a função do 09, com os campos novos)
-- =========================================================

CREATE OR REPLACE FUNCTION public.locacoes_antes_inserir()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    NEW.criado_por := auth.uid();
    NEW.criado_em := now();
    NEW.atualizado_em := now();
    NEW.status := 'aguardando_entrega';

    SELECT m.nome INTO NEW.criado_por_nome
    FROM public.membros AS m
    WHERE m.user_id = NEW.criado_por
    AND m.condominio_id = NEW.condominio_id;

    NEW.criado_por_nome := COALESCE(NEW.criado_por_nome, 'Usuário');

    -- Valor sempre pela tabela de preços (não vem do celular)
    NEW.valor := public.locacoes_valor(NEW.espaco);
    NEW.solicitado_por := NULLIF(btrim(NEW.solicitado_por), '');

    -- Campos das próximas etapas começam vazios
    NEW.entrega_itens := NULL;  NEW.entrega_obs := NULL;
    NEW.entrega_em := NULL;     NEW.entrega_por := NULL;
    NEW.entrega_por_nome := NULL;
    NEW.devolucao_itens := NULL; NEW.devolucao_obs := NULL;
    NEW.devolucao_em := NULL;    NEW.devolucao_por := NULL;
    NEW.devolucao_por_nome := NULL;
    NEW.irregularidades := 0;   NEW.chamado_id := NULL;
    NEW.cancelado_motivo := NULL; NEW.cancelado_em := NULL;
    NEW.cancelado_por_nome := NULL;
    NEW.lista_convidados_em := NULL;
    NEW.lista_convidados_por_nome := NULL;
    NEW.cancelamento_tardio := NULL;
    NEW.taxa_cancelamento := NULL;

    RETURN NEW;
END;
$$;

-- =========================================================
-- 4. LISTA DE CONVIDADOS ENTREGUE NA PORTARIA
-- =========================================================

CREATE OR REPLACE FUNCTION public.registrar_lista_convidados(p_locacao UUID)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v public.locacoes;
BEGIN
    SELECT * INTO v FROM public.locacoes WHERE id = p_locacao FOR UPDATE;

    IF v.id IS NULL
       OR NOT public.tem_perfil(v.condominio_id, ARRAY['administrador', 'zelador']) THEN
        RAISE EXCEPTION 'LOCACAO_SEM_PERMISSAO' USING ERRCODE = '42501';
    END IF;

    IF v.status NOT IN ('aguardando_entrega', 'em_utilizacao') THEN
        RAISE EXCEPTION 'LOCACAO_ETAPA_INVALIDA: locação encerrada'
            USING ERRCODE = 'P0001';
    END IF;

    -- Já registrada: mantém o primeiro registro
    IF v.lista_convidados_em IS NOT NULL THEN
        RETURN v.lista_convidados_em;
    END IF;

    UPDATE public.locacoes SET
        lista_convidados_em = now(),
        lista_convidados_por_nome = public.locacoes_nome_usuario(v.condominio_id),
        atualizado_em = now()
    WHERE id = v.id;

    RETURN now();
END;
$$;

-- =========================================================
-- 5. CANCELAR (substitui a do 09): menos de 24h = taxa de 20%
-- =========================================================

CREATE OR REPLACE FUNCTION public.cancelar_locacao(
    p_locacao UUID,
    p_motivo TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v public.locacoes;
    v_tardio BOOLEAN;
BEGIN
    SELECT * INTO v FROM public.locacoes WHERE id = p_locacao FOR UPDATE;

    IF v.id IS NULL
       OR NOT public.tem_perfil(v.condominio_id, ARRAY['administrador', 'zelador']) THEN
        RAISE EXCEPTION 'LOCACAO_SEM_PERMISSAO' USING ERRCODE = '42501';
    END IF;

    IF v.status <> 'aguardando_entrega' THEN
        RAISE EXCEPTION 'LOCACAO_ETAPA_INVALIDA: só é possível cancelar antes da entrega'
            USING ERRCODE = 'P0001';
    END IF;

    IF char_length(btrim(COALESCE(p_motivo, ''))) < 3 THEN
        RAISE EXCEPTION 'LOCACAO_MOTIVO_OBRIGATORIO' USING ERRCODE = '22023';
    END IF;

    v_tardio := now() > v.reserva_inicio - INTERVAL '24 hours';

    UPDATE public.locacoes SET
        status = 'cancelada',
        cancelado_motivo = left(btrim(p_motivo), 500),
        cancelado_em = now(),
        cancelado_por_nome = public.locacoes_nome_usuario(v.condominio_id),
        cancelamento_tardio = v_tardio,
        taxa_cancelamento = CASE
            WHEN v_tardio AND v.valor IS NOT NULL THEN round(v.valor * 0.20, 2)
        END,
        atualizado_em = now()
    WHERE id = v.id;

    RETURN 'cancelada';
END;
$$;

-- =========================================================
-- 6. PERMISSÕES
-- =========================================================

REVOKE ALL ON FUNCTION public.registrar_lista_convidados(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_lista_convidados(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.cancelar_locacao(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancelar_locacao(UUID, TEXT) TO authenticated;

-- Campos novos que o registro inicial pode enviar
-- (valor, lista e cancelamento são gravados só pelo banco)
GRANT INSERT (
    solicitado_por, tipo_morador, vespera_feriado, fora_do_horario,
    sem_antecedencia, acima_limite_anual, regulamento_versao
) ON public.locacoes TO authenticated;

COMMIT;

-- CONFERIR: deve mostrar 12 campos novos e a função da lista

SELECT count(*) AS campos_novos
FROM information_schema.columns
WHERE table_schema = 'public'
AND table_name = 'locacoes'
AND column_name IN (
    'valor', 'solicitado_por', 'tipo_morador', 'vespera_feriado',
    'fora_do_horario', 'sem_antecedencia', 'acima_limite_anual',
    'regulamento_versao', 'lista_convidados_em', 'lista_convidados_por_nome',
    'cancelamento_tardio', 'taxa_cancelamento'
);

SELECT proname AS funcao
FROM pg_proc
WHERE proname = 'registrar_lista_convidados';
