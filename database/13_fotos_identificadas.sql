
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 13: MANUTENÇÕES - FOTOS IDENTIFICADAS
--
-- Executar no SQL Editor do Supabase DEPOIS de 12.
-- Pode ser executado mais de uma vez sem duplicar nada.
-- Não altera nem apaga nenhum registro nem foto existente.
--
-- O colaborador responsável NÃO precisa de coluna nova:
-- a coluna "colaborador" já foi criada pelo script 12.
--
-- O que este script faz:
--   1. Coluna "fotos_info": dados de cada foto, na mesma ordem
--      da coluna "fotos":
--        original     → caminho da foto original (sem marca)
--        capturada_em → data e hora ORIGINAIS da captura
--                       (vazio = foto da galeria sem essa data)
--        origem       → "camera" ou "galeria"
--        anexada_em   → quando foi anexada ao sistema
--   2. A pasta "manutencoes-fotos" passa a aceitar também a
--      versão original de cada foto:
--        <condomínio>/<envio>/<n>.jpg           (identificada)
--        <condomínio>/<envio>/<n>-original.jpg  (original)
--   3. Trava de concluída (08/12) passa a valer também para
--      fotos_info.
-- =========================================================

BEGIN;

-- =========================================================
-- 1. DADOS DE CADA FOTO
-- =========================================================

CREATE OR REPLACE FUNCTION public.fotos_info_validas(
    p_condominio UUID,
    p_info JSONB
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT jsonb_typeof(p_info) = 'array'
    AND jsonb_array_length(p_info) <= 6
    AND NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_info) AS f(item)
        -- null = foto anterior a este script (sem dados)
        WHERE jsonb_typeof(f.item) <> 'null'
        AND (
            jsonb_typeof(f.item) <> 'object'
            OR COALESCE(f.item->>'origem', '') NOT IN ('camera', 'galeria')
            OR (f.item->>'original' IS NOT NULL
                AND f.item->>'original' !~ ('^' || p_condominio::TEXT ||
                '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[1-6]-original\.jpg$'))
            OR length(f.item::TEXT) > 400
        )
    );
$$;

REVOKE ALL ON FUNCTION public.fotos_info_validas(UUID, JSONB) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.fotos_info_validas(UUID, JSONB) TO authenticated;

ALTER TABLE public.chamados
ADD COLUMN IF NOT EXISTS fotos_info JSONB NOT NULL DEFAULT '[]'::JSONB;

ALTER TABLE public.chamados
DROP CONSTRAINT IF EXISTS chamados_fotos_info_check;

ALTER TABLE public.chamados
ADD CONSTRAINT chamados_fotos_info_check
CHECK (public.fotos_info_validas(condominio_id, fotos_info));

GRANT INSERT (fotos_info) ON public.chamados TO authenticated;

GRANT UPDATE (fotos_info) ON public.chamados TO authenticated;

-- =========================================================
-- 2. PASTA DE FOTOS: aceita também a versão original
-- (mesmas pessoas do script 12; continua sem trocar/apagar)
-- =========================================================

DROP POLICY IF EXISTS "Enviar fotos de manutencoes" ON storage.objects;

CREATE POLICY "Enviar fotos de manutencoes"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
    bucket_id = 'manutencoes-fotos'
    AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[1-6](-original)?\.jpg$'
    AND public.tem_perfil(public.condominio_da_foto(name), ARRAY[
        'administrador', 'zelador', 'limpeza'
    ])
);

-- =========================================================
-- 3. TRAVA DE CONCLUÍDA + fotos_info
-- =========================================================

CREATE OR REPLACE FUNCTION public.chamados_trava_concluida()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN

    -- SQL Editor / manutenção do sistema (sem usuário logado)
    IF auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;

    IF OLD.status = 'concluida' AND (
        NEW.titulo IS DISTINCT FROM OLD.titulo
        OR NEW.local IS DISTINCT FROM OLD.local
        OR NEW.equipamento_id IS DISTINCT FROM OLD.equipamento_id
        OR NEW.categoria IS DISTINCT FROM OLD.categoria
        OR NEW.prioridade IS DISTINCT FROM OLD.prioridade
        OR NEW.empresa IS DISTINCT FROM OLD.empresa
        OR NEW.descricao IS DISTINCT FROM OLD.descricao
        OR NEW.colaborador IS DISTINCT FROM OLD.colaborador
        OR NEW.fotos IS DISTINCT FROM OLD.fotos
        OR NEW.fotos_info IS DISTINCT FROM OLD.fotos_info
        OR NEW.video IS DISTINCT FROM OLD.video
    ) THEN
        RAISE EXCEPTION 'MANUTENCAO_CONCLUIDA: manutenção concluída não pode ser editada'
            USING ERRCODE = 'P0001',
                  HINT = 'O administrador pode reabrir a manutenção.';
    END IF;

    RETURN NEW;
END;
$$;

COMMIT;

-- CONFERIR: deve mostrar a coluna fotos_info e a regra de envio

SELECT column_name AS coluna, data_type AS tipo
FROM information_schema.columns
WHERE table_schema = 'public'
AND table_name = 'chamados'
AND column_name = 'fotos_info'
UNION ALL
SELECT policyname, cmd
FROM pg_policies
WHERE schemaname = 'storage'
AND tablename = 'objects'
AND policyname = 'Enviar fotos de manutencoes';
