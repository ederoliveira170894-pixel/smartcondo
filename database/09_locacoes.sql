
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 09: CONTROLE DE LOCAÇÕES (Espaço Gourmet e Churrasqueira)
--
-- Executar no SQL Editor do Supabase DEPOIS de 02_chamados.sql.
-- Pode ser executado mais de uma vez sem duplicar nada.
-- Não altera nem apaga nenhuma tabela existente.
--
-- Quem faz o quê:
--                      Ver   Registrar / entregar / devolver / cancelar
--   administrador      sim   sim
--   zelador            sim   sim
--   administracao      sim   não
--   limpeza            não   não   (dados pessoais do morador)
--
-- Fluxo (cada passo só por uma função do banco, na ordem):
--   1. Registrar a locação ........... Aguardando entrega
--   2. Vistoria de entrega + chave ... Em utilização
--   3. Vistoria de devolução + chave . Finalizada (sem ou com
--                                      irregularidades)
--   Antes da entrega pode ser Cancelada (com motivo).
--
-- O banco não deixa registrar duas locações do mesmo espaço
-- em horários que se cruzam ("Ambos" ocupa os dois espaços).
-- Nada é editado nem apagado depois de registrado.
-- =========================================================

BEGIN;

-- Necessário para a regra de "sem conflito de horário"
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

-- =========================================================
-- 1. TABELA
-- =========================================================

CREATE TABLE IF NOT EXISTS public.locacoes (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    condominio_id UUID NOT NULL
        REFERENCES public.condominios(id) ON DELETE CASCADE,

    -- Gerado no celular: evita gravar a mesma locação duas vezes
    id_local UUID NOT NULL UNIQUE,

    espaco TEXT NOT NULL CHECK (espaco IN ('gourmet', 'churrasqueira', 'ambos')),

    usa_gourmet BOOLEAN GENERATED ALWAYS AS (espaco IN ('gourmet', 'ambos')) STORED,
    usa_churrasqueira BOOLEAN GENERATED ALWAYS AS (espaco IN ('churrasqueira', 'ambos')) STORED,

    -- Responsável pela locação (morador, não o proprietário)
    morador_nome TEXT NOT NULL CHECK (char_length(morador_nome) BETWEEN 2 AND 120),
    unidade TEXT NOT NULL CHECK (char_length(unidade) BETWEEN 1 AND 30),
    telefone TEXT NOT NULL CHECK (telefone ~ '^[0-9]{10,13}$'),

    reserva_inicio TIMESTAMPTZ NOT NULL,
    reserva_fim TIMESTAMPTZ NOT NULL,

    observacao TEXT CHECK (char_length(observacao) <= 1000),

    status TEXT NOT NULL DEFAULT 'aguardando_entrega' CHECK (status IN (
        'aguardando_entrega', 'em_utilizacao',
        'finalizada', 'finalizada_irregular', 'cancelada'
    )),

    -- Vistoria de entrega (cópia dos itens conferidos)
    entrega_itens JSONB,
    entrega_obs TEXT CHECK (char_length(entrega_obs) <= 2000),
    entrega_em TIMESTAMPTZ,
    entrega_por UUID REFERENCES auth.users(id),
    entrega_por_nome TEXT,

    -- Vistoria de devolução (cópia dos itens conferidos)
    devolucao_itens JSONB,
    devolucao_obs TEXT CHECK (char_length(devolucao_obs) <= 2000),
    devolucao_em TIMESTAMPTZ,
    devolucao_por UUID REFERENCES auth.users(id),
    devolucao_por_nome TEXT,

    -- Problemas novos na devolução (que não estavam na entrega)
    irregularidades INTEGER NOT NULL DEFAULT 0,

    -- Manutenção aberta pelas avarias da devolução (se houver)
    chamado_id UUID,

    cancelado_motivo TEXT CHECK (char_length(cancelado_motivo) <= 500),
    cancelado_em TIMESTAMPTZ,
    cancelado_por_nome TEXT,

    criado_por UUID NOT NULL REFERENCES auth.users(id),
    criado_por_nome TEXT NOT NULL,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    CHECK (reserva_fim > reserva_inicio),
    CHECK (reserva_fim - reserva_inicio <= INTERVAL '2 days'),

    CHECK (entrega_itens IS NULL OR (
        jsonb_typeof(entrega_itens) = 'array'
        AND jsonb_array_length(entrega_itens) BETWEEN 1 AND 80
        AND octet_length(entrega_itens::text) <= 40000
    )),

    CHECK (devolucao_itens IS NULL OR (
        jsonb_typeof(devolucao_itens) = 'array'
        AND jsonb_array_length(devolucao_itens) BETWEEN 1 AND 80
        AND octet_length(devolucao_itens::text) <= 40000
    )),

    FOREIGN KEY (chamado_id, condominio_id)
        REFERENCES public.chamados(id, condominio_id)
);

-- Sem conflito de horário por espaço (locações canceladas não contam)

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'locacoes_sem_conflito_gourmet') THEN
        ALTER TABLE public.locacoes
        ADD CONSTRAINT locacoes_sem_conflito_gourmet
        EXCLUDE USING gist (
            condominio_id WITH =,
            tstzrange(reserva_inicio, reserva_fim) WITH &&
        ) WHERE (usa_gourmet AND status <> 'cancelada');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'locacoes_sem_conflito_churrasqueira') THEN
        ALTER TABLE public.locacoes
        ADD CONSTRAINT locacoes_sem_conflito_churrasqueira
        EXCLUDE USING gist (
            condominio_id WITH =,
            tstzrange(reserva_inicio, reserva_fim) WITH &&
        ) WHERE (usa_churrasqueira AND status <> 'cancelada');
    END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS locacoes_condominio_reserva_idx
ON public.locacoes (condominio_id, reserva_inicio DESC);

-- =========================================================
-- 2. AO REGISTRAR: quem registrou, quando, e status inicial
-- (o celular não consegue falsificar esses dados)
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

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS locacoes_antes_inserir ON public.locacoes;

CREATE TRIGGER locacoes_antes_inserir
BEFORE INSERT ON public.locacoes
FOR EACH ROW EXECUTE FUNCTION public.locacoes_antes_inserir();

-- =========================================================
-- 3. PASSOS DO FLUXO (funções do banco)
-- =========================================================

-- Nome de quem está conectado (para os registros)
CREATE OR REPLACE FUNCTION public.locacoes_nome_usuario(p_condominio UUID)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT m.nome FROM public.membros AS m
        WHERE m.user_id = auth.uid() AND m.condominio_id = p_condominio
        LIMIT 1
    ), 'Usuário');
$$;

REVOKE ALL ON FUNCTION public.locacoes_nome_usuario(UUID) FROM PUBLIC, anon, authenticated;

-- 3.1 ENTREGA: vistoria junto ao morador + chave entregue

CREATE OR REPLACE FUNCTION public.registrar_entrega_locacao(
    p_locacao UUID,
    p_itens JSONB,
    p_obs TEXT DEFAULT NULL
)
RETURNS TEXT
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

    IF v.status <> 'aguardando_entrega' THEN
        RAISE EXCEPTION 'LOCACAO_ETAPA_INVALIDA: a entrega já foi registrada'
            USING ERRCODE = 'P0001';
    END IF;

    IF p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array' THEN
        RAISE EXCEPTION 'LOCACAO_ITENS_INVALIDOS' USING ERRCODE = '22023';
    END IF;

    UPDATE public.locacoes SET
        entrega_itens = p_itens,
        entrega_obs = NULLIF(btrim(p_obs), ''),
        entrega_em = now(),
        entrega_por = auth.uid(),
        entrega_por_nome = public.locacoes_nome_usuario(v.condominio_id),
        status = 'em_utilizacao',
        atualizado_em = now()
    WHERE id = v.id;

    RETURN 'em_utilizacao';
END;
$$;

-- 3.2 DEVOLUÇÃO: vistoria + chave devolvida; compara com a entrega

CREATE OR REPLACE FUNCTION public.registrar_devolucao_locacao(
    p_locacao UUID,
    p_itens JSONB,
    p_obs TEXT DEFAULT NULL,
    p_chamado UUID DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v public.locacoes;
    v_novas INTEGER;
    v_status TEXT;
BEGIN
    SELECT * INTO v FROM public.locacoes WHERE id = p_locacao FOR UPDATE;

    IF v.id IS NULL
       OR NOT public.tem_perfil(v.condominio_id, ARRAY['administrador', 'zelador']) THEN
        RAISE EXCEPTION 'LOCACAO_SEM_PERMISSAO' USING ERRCODE = '42501';
    END IF;

    IF v.status <> 'em_utilizacao' THEN
        RAISE EXCEPTION 'LOCACAO_ETAPA_INVALIDA: a devolução só vem depois da entrega'
            USING ERRCODE = 'P0001';
    END IF;

    IF p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array' THEN
        RAISE EXCEPTION 'LOCACAO_ITENS_INVALIDOS' USING ERRCODE = '22023';
    END IF;

    -- Problema novo = irregular na devolução e não registrado
    -- igual (mesmo item, mesmo tipo) na entrega
    SELECT count(*) INTO v_novas
    FROM jsonb_array_elements(p_itens) AS d
    WHERE d ->> 'status' = 'irregular'
    AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(COALESCE(v.entrega_itens, '[]'::jsonb)) AS e
        WHERE e ->> 'ambiente' = d ->> 'ambiente'
        AND e ->> 'id' = d ->> 'id'
        AND e ->> 'status' = 'irregular'
        AND COALESCE(e ->> 'tipo', '') = COALESCE(d ->> 'tipo', '')
    );

    v_status := CASE WHEN v_novas > 0 THEN 'finalizada_irregular' ELSE 'finalizada' END;

    -- Manutenção só se for do mesmo condomínio (a chave estrangeira confere)
    UPDATE public.locacoes SET
        devolucao_itens = p_itens,
        devolucao_obs = NULLIF(btrim(p_obs), ''),
        devolucao_em = now(),
        devolucao_por = auth.uid(),
        devolucao_por_nome = public.locacoes_nome_usuario(v.condominio_id),
        irregularidades = v_novas,
        chamado_id = p_chamado,
        status = v_status,
        atualizado_em = now()
    WHERE id = v.id;

    RETURN v_status;
END;
$$;

-- 3.3 CANCELAR (somente antes da entrega, com motivo)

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

    UPDATE public.locacoes SET
        status = 'cancelada',
        cancelado_motivo = left(btrim(p_motivo), 500),
        cancelado_em = now(),
        cancelado_por_nome = public.locacoes_nome_usuario(v.condominio_id),
        atualizado_em = now()
    WHERE id = v.id;

    RETURN 'cancelada';
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_entrega_locacao(UUID, JSONB, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.registrar_devolucao_locacao(UUID, JSONB, TEXT, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancelar_locacao(UUID, TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.registrar_entrega_locacao(UUID, JSONB, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_devolucao_locacao(UUID, JSONB, TEXT, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancelar_locacao(UUID, TEXT) TO authenticated;

-- =========================================================
-- 4. SEGURANÇA
-- =========================================================

ALTER TABLE public.locacoes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.locacoes FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.locacoes TO authenticated;

-- Só o registro inicial é gravado direto; o resto, pelas funções
GRANT INSERT (
    condominio_id, id_local, espaco, morador_nome, unidade,
    telefone, reserva_inicio, reserva_fim, observacao
) ON public.locacoes TO authenticated;

DROP POLICY IF EXISTS "Visualizar locacoes" ON public.locacoes;

CREATE POLICY "Visualizar locacoes"
ON public.locacoes FOR SELECT TO authenticated
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'zelador', 'administracao'
    ])
);

DROP POLICY IF EXISTS "Registrar locacoes" ON public.locacoes;

CREATE POLICY "Registrar locacoes"
ON public.locacoes FOR INSERT TO authenticated
WITH CHECK (
    criado_por = (SELECT auth.uid())
    AND public.tem_perfil(condominio_id, ARRAY['administrador', 'zelador'])
);

COMMIT;

-- CONFERIR: deve mostrar a tabela com RLS ligado (true)
-- e as 2 regras de conflito de horário

SELECT relname AS tabela, relrowsecurity AS rls_ativo
FROM pg_class
WHERE oid = 'public.locacoes'::regclass;

SELECT conname AS regra
FROM pg_constraint
WHERE conname LIKE 'locacoes_sem_conflito_%'
ORDER BY conname;
