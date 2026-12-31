
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 12: MANUTENÇÕES - FOTOS, VÍDEO E COLABORADOR RESPONSÁVEL
--
-- Executar no SQL Editor do Supabase DEPOIS de 02, 07 e 08.
-- Pode ser executado mais de uma vez sem duplicar nada.
-- Não altera nem apaga nenhum registro existente
-- (as manutenções antigas ficam sem fotos, vídeo e colaborador).
--
-- O que este script faz:
--   1. Coluna "colaborador" (quem executa o serviço) e
--      coluna "fotos" (caminhos das fotos, até 6) e coluna
--      "video" (1 vídeo de até 30 segundos) no chamado.
--   2. Pastas PRIVADAS "manutencoes-fotos" e "manutencoes-videos"
--      (só abrem com login, por link temporário). Não são trocadas nem
--      apagadas pelo aplicativo (servem de evidência).
--   3. Lista dos nomes da equipe (para escolher o colaborador).
--   4. Trava de manutenção concluída (08) passa a valer também
--      para colaborador, fotos e vídeo.
--
-- Quem faz o quê:
--                      Ver fotos/vídeo   Enviar fotos/vídeo
--   administrador      sim               sim
--   zelador            sim               sim
--   administracao      sim               não
--   limpeza            sim               sim (ao abrir o chamado)
--
-- Caminho de cada foto:
--   <id do condomínio>/<código do envio>/<n>.jpg
-- Caminho do vídeo:
--   <id do condomínio>/<código do envio>/video.mp4 (ou .webm / .mov)
-- =========================================================

BEGIN;

-- =========================================================
-- 1. NOVAS COLUNAS DO CHAMADO
-- =========================================================

-- Confere se todas as fotos são deste condomínio
CREATE OR REPLACE FUNCTION public.fotos_manutencao_validas(
    p_condominio UUID,
    p_fotos TEXT[]
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT COALESCE(cardinality(p_fotos), 0) <= 6
    AND NOT EXISTS (
        SELECT 1
        FROM unnest(COALESCE(p_fotos, ARRAY[]::TEXT[])) AS f(caminho)
        WHERE f.caminho IS NULL
        OR f.caminho !~ ('^' || p_condominio::TEXT ||
            '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[1-6]\.jpg$')
    );
$$;

REVOKE ALL ON FUNCTION public.fotos_manutencao_validas(UUID, TEXT[]) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.fotos_manutencao_validas(UUID, TEXT[]) TO authenticated;

ALTER TABLE public.chamados
ADD COLUMN IF NOT EXISTS colaborador TEXT;

ALTER TABLE public.chamados
ADD COLUMN IF NOT EXISTS fotos TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE public.chamados
DROP CONSTRAINT IF EXISTS chamados_colaborador_check;

ALTER TABLE public.chamados
ADD CONSTRAINT chamados_colaborador_check
CHECK (colaborador IS NULL OR char_length(colaborador) BETWEEN 1 AND 100);

ALTER TABLE public.chamados
DROP CONSTRAINT IF EXISTS chamados_fotos_check;

ALTER TABLE public.chamados
ADD CONSTRAINT chamados_fotos_check
CHECK (public.fotos_manutencao_validas(condominio_id, fotos));

-- Mesmas regras de antes: abrir e editar seguem as políticas
-- do script 02; o status continua mudando só pelo histórico

ALTER TABLE public.chamados
ADD COLUMN IF NOT EXISTS video TEXT;

ALTER TABLE public.chamados
DROP CONSTRAINT IF EXISTS chamados_video_check;

-- O vídeo precisa ser deste condomínio
ALTER TABLE public.chamados
ADD CONSTRAINT chamados_video_check
CHECK (video IS NULL OR video ~ ('^' || condominio_id::TEXT ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/video\.(mp4|webm|mov)$'));

GRANT INSERT (colaborador, fotos, video) ON public.chamados TO authenticated;

GRANT UPDATE (colaborador, fotos, video) ON public.chamados TO authenticated;

-- =========================================================
-- 2. PASTA PRIVADA DE FOTOS DAS MANUTENÇÕES
-- Até 2 MB por foto, somente JPEG (o celular reduz antes)
-- condominio_da_foto() vem do script 07
-- =========================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('manutencoes-fotos', 'manutencoes-fotos', FALSE, 2097152, ARRAY['image/jpeg'])
ON CONFLICT (id) DO UPDATE
SET public = FALSE,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Ver fotos de manutencoes" ON storage.objects;

CREATE POLICY "Ver fotos de manutencoes"
ON storage.objects FOR SELECT TO authenticated
USING (
    bucket_id = 'manutencoes-fotos'
    AND public.tem_perfil(public.condominio_da_foto(name), ARRAY[
        'administrador', 'zelador', 'administracao', 'limpeza'
    ])
);

DROP POLICY IF EXISTS "Enviar fotos de manutencoes" ON storage.objects;

CREATE POLICY "Enviar fotos de manutencoes"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
    bucket_id = 'manutencoes-fotos'
    AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[1-6]\.jpg$'
    AND public.tem_perfil(public.condominio_da_foto(name), ARRAY[
        'administrador', 'zelador', 'limpeza'
    ])
);

-- Pasta PRIVADA de vídeos: 1 vídeo de até 30 segundos gravado
-- em qualidade reduzida (cerca de 4 a 6 MB); limite de 20 MB

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('manutencoes-videos', 'manutencoes-videos', FALSE, 20971520,
        ARRAY['video/mp4', 'video/webm', 'video/quicktime'])
ON CONFLICT (id) DO UPDATE
SET public = FALSE,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Ver videos de manutencoes" ON storage.objects;

CREATE POLICY "Ver videos de manutencoes"
ON storage.objects FOR SELECT TO authenticated
USING (
    bucket_id = 'manutencoes-videos'
    AND public.tem_perfil(public.condominio_da_foto(name), ARRAY[
        'administrador', 'zelador', 'administracao', 'limpeza'
    ])
);

DROP POLICY IF EXISTS "Enviar videos de manutencoes" ON storage.objects;

CREATE POLICY "Enviar videos de manutencoes"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
    bucket_id = 'manutencoes-videos'
    AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/video\.(mp4|webm|mov)$'
    AND public.tem_perfil(public.condominio_da_foto(name), ARRAY[
        'administrador', 'zelador', 'limpeza'
    ])
);

-- Sem regra de UPDATE ou DELETE: ninguém troca nem apaga
-- fotos ou vídeos pelo aplicativo.

-- =========================================================
-- 3. NOMES DA EQUIPE (para escolher o colaborador)
-- Devolve só o NOME dos membros ativos do condomínio, e só
-- para quem é membro dele (sem e-mail, sem telefone).
-- =========================================================

CREATE OR REPLACE FUNCTION public.listar_equipe(p_condominio UUID)
RETURNS TABLE (nome TEXT, perfil TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT m.nome, m.perfil
    FROM public.membros AS m
    WHERE m.condominio_id = p_condominio
    AND m.ativo = TRUE
    AND m.perfil IN ('administrador', 'zelador', 'limpeza')
    AND public.tem_perfil(p_condominio, ARRAY[
        'administrador', 'zelador', 'administracao', 'limpeza'
    ])
    ORDER BY m.nome;
$$;

REVOKE ALL ON FUNCTION public.listar_equipe(UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.listar_equipe(UUID) TO authenticated;

-- =========================================================
-- 4. TRAVA DE CONCLUÍDA (script 08) + colaborador, fotos e vídeo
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

-- CONFERIR: deve mostrar 3 colunas, as 2 pastas privadas
-- (publica = false), as 4 regras e a função da equipe

SELECT column_name AS coluna, data_type AS tipo
FROM information_schema.columns
WHERE table_schema = 'public'
AND table_name = 'chamados'
AND column_name IN ('colaborador', 'fotos', 'video');

SELECT id AS pasta, public AS publica, file_size_limit AS limite_bytes
FROM storage.buckets
WHERE id IN ('manutencoes-fotos', 'manutencoes-videos');

SELECT policyname AS regra, cmd AS operacao
FROM pg_policies
WHERE schemaname = 'storage'
AND tablename = 'objects'
AND policyname IN ('Ver fotos de manutencoes', 'Enviar fotos de manutencoes',
                   'Ver videos de manutencoes', 'Enviar videos de manutencoes');

SELECT proname AS funcao
FROM pg_proc
WHERE proname = 'listar_equipe';
