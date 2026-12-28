
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 05: VISTORIAS DE ROTINA
--
-- Executar no SQL Editor do Supabase DEPOIS de 02_chamados.sql.
-- Pode ser executado mais de uma vez sem duplicar nada.
--
-- Quem faz o quê:
--                      Ver   Registrar vistoria
--   administrador      sim   sim
--   zelador            sim   sim
--   administracao      sim   não
--   limpeza            sim   não
--
-- Vistorias não podem ser alteradas nem apagadas
-- (servem de registro do plantão).
-- =========================================================

BEGIN;

-- =========================================================
-- 1. TABELA
-- =========================================================

CREATE TABLE IF NOT EXISTS public.vistorias (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    condominio_id UUID NOT NULL
        REFERENCES public.condominios(id) ON DELETE CASCADE,

    -- Identificador gerado no celular: evita gravar a mesma
    -- vistoria duas vezes quando ela é enviada depois (sem internet)
    id_local UUID NOT NULL UNIQUE,

    andar_id TEXT NOT NULL CHECK (char_length(andar_id) BETWEEN 1 AND 60),
    andar_nome TEXT NOT NULL CHECK (char_length(andar_nome) BETWEEN 1 AND 100),

    ambiente_id TEXT NOT NULL CHECK (char_length(ambiente_id) BETWEEN 1 AND 60),
    ambiente_nome TEXT NOT NULL CHECK (char_length(ambiente_nome) BETWEEN 1 AND 100),

    -- Checklist: [{ "item": "...", "status": "ok|irregular|na", "obs": "..." }]
    itens JSONB NOT NULL CHECK (
        jsonb_typeof(itens) = 'array'
        AND jsonb_array_length(itens) BETWEEN 1 AND 40
        AND octet_length(itens::text) <= 20000
    ),

    -- Calculado pelo banco a partir do checklist
    irregularidades INTEGER NOT NULL DEFAULT 0,

    urgente BOOLEAN NOT NULL DEFAULT FALSE,

    observacao TEXT CHECK (char_length(observacao) <= 2000),

    -- Manutenção aberta a partir das irregularidades (se houver)
    chamado_id UUID,

    realizado_por UUID NOT NULL REFERENCES auth.users(id),
    realizado_por_nome TEXT NOT NULL,

    -- Hora em que a vistoria foi feita (pode ser antes do envio)
    realizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    FOREIGN KEY (chamado_id, condominio_id)
        REFERENCES public.chamados(id, condominio_id)
);

CREATE INDEX IF NOT EXISTS vistorias_condominio_data_idx
ON public.vistorias (condominio_id, realizado_em DESC);

CREATE INDEX IF NOT EXISTS vistorias_ambiente_idx
ON public.vistorias (condominio_id, ambiente_id, realizado_em DESC);

-- =========================================================
-- 2. AUTOMAÇÃO
-- Grava quem fez, confere a hora e conta as irregularidades
-- (o celular não consegue falsificar esses dados).
-- =========================================================

CREATE OR REPLACE FUNCTION public.vistorias_antes_inserir()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    NEW.realizado_por := auth.uid();
    NEW.criado_em := now();

    SELECT m.nome INTO NEW.realizado_por_nome
    FROM public.membros AS m
    WHERE m.user_id = NEW.realizado_por
    AND m.condominio_id = NEW.condominio_id;

    NEW.realizado_por_nome := COALESCE(NEW.realizado_por_nome, 'Usuário');

    -- Hora do celular: aceita até 7 dias para trás
    -- (vistoria feita sem internet), nunca no futuro
    IF NEW.realizado_em IS NULL
       OR NEW.realizado_em > now()
       OR NEW.realizado_em < now() - INTERVAL '7 days' THEN
        NEW.realizado_em := now();
    END IF;

    SELECT count(*) INTO NEW.irregularidades
    FROM jsonb_array_elements(NEW.itens) AS i
    WHERE i ->> 'status' = 'irregular';

    -- Só é urgente se houver irregularidade
    NEW.urgente := COALESCE(NEW.urgente, FALSE)
        AND NEW.irregularidades > 0;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vistorias_antes_inserir ON public.vistorias;

CREATE TRIGGER vistorias_antes_inserir
BEFORE INSERT ON public.vistorias
FOR EACH ROW EXECUTE FUNCTION public.vistorias_antes_inserir();

-- =========================================================
-- 3. SEGURANÇA
-- =========================================================

ALTER TABLE public.vistorias ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.vistorias FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.vistorias TO authenticated;

-- Somente inclusão: nada é editado ou apagado
GRANT INSERT (
    condominio_id, id_local, andar_id, andar_nome,
    ambiente_id, ambiente_nome, itens, urgente,
    observacao, chamado_id, realizado_em
) ON public.vistorias TO authenticated;

DROP POLICY IF EXISTS "Visualizar vistorias" ON public.vistorias;

CREATE POLICY "Visualizar vistorias"
ON public.vistorias FOR SELECT TO authenticated
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'zelador', 'administracao', 'limpeza'
    ])
);

DROP POLICY IF EXISTS "Registrar vistorias" ON public.vistorias;

CREATE POLICY "Registrar vistorias"
ON public.vistorias FOR INSERT TO authenticated
WITH CHECK (
    realizado_por = (SELECT auth.uid())
    AND public.tem_perfil(condominio_id, ARRAY['administrador', 'zelador'])
);

COMMIT;

-- CONFERIR: deve mostrar a tabela com RLS ligado (true)

SELECT relname AS tabela, relrowsecurity AS rls_ativo
FROM pg_class
WHERE oid = 'public.vistorias'::regclass;
