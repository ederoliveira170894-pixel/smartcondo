
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 15: LIMPEZA - AVISOS PARA A ADMINISTRAÇÃO
--
-- Executar no SQL Editor do Supabase DEPOIS do 14.
-- Pode ser executado mais de uma vez sem duplicar nada.
-- Não altera nenhuma tabela, regra ou registro existente.
--
-- Aviso = limpeza dos últimos 30 dias que a pessoa ainda não abriu.
-- Recebem avisos: administrador e administracao.
-- Cada pessoa tem as próprias vistas e não vê as dos outros.
-- =========================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.limpeza_visualizacoes (

    limpeza_id UUID NOT NULL
        REFERENCES public.limpezas(id) ON DELETE CASCADE,

    -- Sempre quem está conectado (o aplicativo não informa)
    usuario_id UUID NOT NULL DEFAULT auth.uid()
        REFERENCES auth.users(id) ON DELETE CASCADE,

    visto_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    PRIMARY KEY (limpeza_id, usuario_id)
);

ALTER TABLE public.limpeza_visualizacoes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.limpeza_visualizacoes FROM PUBLIC, anon, authenticated;

-- Somente consultar e marcar como vista
GRANT SELECT ON public.limpeza_visualizacoes TO authenticated;
GRANT INSERT (limpeza_id) ON public.limpeza_visualizacoes TO authenticated;

DROP POLICY IF EXISTS "Visualizar as próprias vistas" ON public.limpeza_visualizacoes;

CREATE POLICY "Visualizar as próprias vistas"
ON public.limpeza_visualizacoes FOR SELECT TO authenticated
USING (usuario_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Marcar limpeza como vista" ON public.limpeza_visualizacoes;

CREATE POLICY "Marcar limpeza como vista"
ON public.limpeza_visualizacoes FOR INSERT TO authenticated
WITH CHECK (
    usuario_id = (SELECT auth.uid())
    AND EXISTS (
        SELECT 1
        FROM public.limpezas AS l
        WHERE l.id = limpeza_id
        AND public.tem_perfil(l.condominio_id, ARRAY[
            'administrador', 'administracao'
        ])
    )
);

-- Limpezas que a pessoa conectada ainda não abriu (até 100).
-- Executa com as permissões dela: as regras acima continuam valendo.

CREATE OR REPLACE FUNCTION public.limpezas_nao_vistas(p_condominio UUID)
RETURNS TABLE (
    id UUID,
    ambiente_nome TEXT,
    realizado_por_nome TEXT,
    realizado_em TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT l.id, l.ambiente_nome, l.realizado_por_nome, l.realizado_em
    FROM public.limpezas AS l
    WHERE l.condominio_id = p_condominio
    AND public.tem_perfil(p_condominio, ARRAY['administrador', 'administracao'])
    AND l.criado_em > now() - INTERVAL '30 days'
    AND NOT EXISTS (
        SELECT 1
        FROM public.limpeza_visualizacoes AS v
        WHERE v.limpeza_id = l.id
        AND v.usuario_id = (SELECT auth.uid())
    )
    ORDER BY l.realizado_em DESC, l.id DESC
    LIMIT 100;
$$;

REVOKE ALL ON FUNCTION public.limpezas_nao_vistas(UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.limpezas_nao_vistas(UUID) TO authenticated;

COMMIT;

-- CONFERIR. Esperado:
--   rls vistas = true | regras das vistas = 2 | funcao de avisos = 1

SELECT 'rls vistas' AS item, relrowsecurity::TEXT AS resultado
FROM pg_class WHERE oid = 'public.limpeza_visualizacoes'::regclass
UNION ALL
SELECT 'regras das vistas', count(*)::TEXT
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'limpeza_visualizacoes'
UNION ALL
SELECT 'funcao de avisos', count(*)::TEXT
FROM pg_proc
WHERE pronamespace = 'public'::regnamespace AND proname = 'limpezas_nao_vistas';
