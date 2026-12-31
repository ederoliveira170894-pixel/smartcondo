
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 18: LIMPEZA - CONTROLE DE EQUIPAMENTOS
--
-- Executar no SQL Editor do Supabase DEPOIS do 14.
-- Pode ser executado mais de uma vez sem duplicar nada.
-- Não altera nenhuma tabela, regra ou registro existente.
-- As fotos usam a pasta privada 'limpeza-fotos' do script 14.
--
--                             Ver   Cadastrar / editar / desativar
--   administrador             sim   sim
--   limpeza (encarregada)     sim   sim
--   administracao             sim   não
--   zelador                   sim   não
--
-- Equipamento não é apagado: ativo = FALSE marca como desativado.
-- =========================================================

BEGIN;

-- Até 4 fotos, sem repetir, da pasta do próprio condomínio

CREATE OR REPLACE FUNCTION public.fotos_equipamento_limpeza_validas(
    p_condominio UUID,
    p_fotos TEXT[]
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT cardinality(p_fotos) <= 4
    AND (SELECT count(DISTINCT f.caminho) FROM unnest(p_fotos) AS f(caminho))
        = cardinality(p_fotos)
    AND NOT EXISTS (
        SELECT 1
        FROM unnest(p_fotos) AS f(caminho)
        WHERE f.caminho IS NULL
        OR f.caminho !~ ('^' || p_condominio::TEXT || '/[0-9a-f-]{36}/[1-8]\.jpg$')
    );
$$;

REVOKE ALL ON FUNCTION public.fotos_equipamento_limpeza_validas(UUID, TEXT[])
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.fotos_equipamento_limpeza_validas(UUID, TEXT[])
TO authenticated;

CREATE TABLE IF NOT EXISTS public.limpeza_equipamentos (

    -- Gerado no celular: repetir o envio não duplica
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    condominio_id UUID NOT NULL
        REFERENCES public.condominios(id) ON DELETE CASCADE,

    nome TEXT NOT NULL CHECK (char_length(nome) BETWEEN 1 AND 100),

    quantidade INTEGER NOT NULL DEFAULT 1 CHECK (quantidade BETWEEN 1 AND 999),

    status TEXT NOT NULL CHECK (status IN (
        'bom', 'manutencao', 'danificado', 'substituir'
    )),

    -- Descrição livre da condição. Ex.: "rodinha gasta"
    condicao TEXT CHECK (char_length(condicao) <= 200),

    observacoes TEXT CHECK (char_length(observacoes) <= 1000),

    fotos TEXT[] NOT NULL DEFAULT '{}',

    -- Data da última verificação
    verificado_em DATE NOT NULL,

    ativo BOOLEAN NOT NULL DEFAULT TRUE,

    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- Última alteração, preenchida pelo banco
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
    atualizado_por UUID REFERENCES auth.users(id),
    atualizado_por_nome TEXT,

    CONSTRAINT limpeza_equipamentos_fotos_check
        CHECK (public.fotos_equipamento_limpeza_validas(condominio_id, fotos))
);

CREATE INDEX IF NOT EXISTS limpeza_equipamentos_condominio_idx
ON public.limpeza_equipamentos (condominio_id, nome);

CREATE OR REPLACE FUNCTION public.limpeza_equipamentos_antes_gravar()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN

    NEW.nome := btrim(regexp_replace(NEW.nome, '\s+', ' ', 'g'));
    NEW.condicao := NULLIF(btrim(NEW.condicao), '');
    NEW.observacoes := NULLIF(btrim(NEW.observacoes), '');

    -- Verificação não pode ser no futuro (1 dia de folga pelo fuso)
    IF NEW.verificado_em > current_date + 1 THEN
        RAISE EXCEPTION 'EQUIPAMENTO_DATA_FUTURA' USING ERRCODE = '22023';
    END IF;

    NEW.atualizado_em := now();
    NEW.atualizado_por := auth.uid();

    SELECT m.nome INTO NEW.atualizado_por_nome
    FROM public.membros AS m
    WHERE m.user_id = auth.uid()
    AND m.condominio_id = NEW.condominio_id;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS limpeza_equipamentos_antes_gravar ON public.limpeza_equipamentos;

CREATE TRIGGER limpeza_equipamentos_antes_gravar
BEFORE INSERT OR UPDATE ON public.limpeza_equipamentos
FOR EACH ROW EXECUTE FUNCTION public.limpeza_equipamentos_antes_gravar();

-- SEGURANÇA

ALTER TABLE public.limpeza_equipamentos ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.limpeza_equipamentos FROM PUBLIC, anon, authenticated;

-- Sem permissão para apagar
GRANT SELECT ON public.limpeza_equipamentos TO authenticated;

GRANT INSERT (id, condominio_id, nome, quantidade, status, condicao,
    observacoes, fotos, verificado_em)
ON public.limpeza_equipamentos TO authenticated;

GRANT UPDATE (nome, quantidade, status, condicao, observacoes, fotos,
    verificado_em, ativo)
ON public.limpeza_equipamentos TO authenticated;

DROP POLICY IF EXISTS "Visualizar equipamentos de limpeza" ON public.limpeza_equipamentos;

CREATE POLICY "Visualizar equipamentos de limpeza"
ON public.limpeza_equipamentos FOR SELECT TO authenticated
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'administracao', 'limpeza', 'zelador'
    ])
);

DROP POLICY IF EXISTS "Cadastrar equipamentos de limpeza" ON public.limpeza_equipamentos;

CREATE POLICY "Cadastrar equipamentos de limpeza"
ON public.limpeza_equipamentos FOR INSERT TO authenticated
WITH CHECK (public.tem_perfil(condominio_id, ARRAY['administrador', 'limpeza']));

DROP POLICY IF EXISTS "Editar equipamentos de limpeza" ON public.limpeza_equipamentos;

CREATE POLICY "Editar equipamentos de limpeza"
ON public.limpeza_equipamentos FOR UPDATE TO authenticated
USING (public.tem_perfil(condominio_id, ARRAY['administrador', 'limpeza']))
WITH CHECK (public.tem_perfil(condominio_id, ARRAY['administrador', 'limpeza']));

COMMIT;

-- CONFERIR. Esperado:
--   rls equipamentos = true | regras dos equipamentos = 3
--   permissao de apagar = false | pasta publica = false

SELECT 'rls equipamentos' AS item, relrowsecurity::TEXT AS resultado
FROM pg_class WHERE oid = 'public.limpeza_equipamentos'::regclass
UNION ALL
SELECT 'regras dos equipamentos', count(*)::TEXT
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'limpeza_equipamentos'
UNION ALL
SELECT 'permissao de apagar',
    has_table_privilege('authenticated', 'public.limpeza_equipamentos', 'DELETE')::TEXT
UNION ALL
SELECT 'pasta publica', public::TEXT
FROM storage.buckets WHERE id = 'limpeza-fotos';
