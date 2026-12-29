
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 07: FOTOS DAS VISTORIAS (armazenamento privado)
--
-- Executar no SQL Editor do Supabase DEPOIS de 05_vistorias.sql.
-- Pode ser executado mais de uma vez sem duplicar nada.
-- Não altera nenhuma tabela: os caminhos das fotos ficam
-- dentro do checklist (vistorias.itens), que já é gravado hoje.
--
-- Quem faz o quê:
--                      Ver fotos   Enviar fotos
--   administrador      sim         sim
--   zelador            sim         sim
--   administracao      sim         não
--   limpeza            sim         não
--
-- As fotos são PRIVADAS: só abrem com login, por um link
-- temporário criado na hora. Não podem ser trocadas nem
-- apagadas pelo aplicativo (servem de evidência).
--
-- Caminho de cada foto:
--   <id do condomínio>/<id da vistoria no celular>/<item>-<n>.jpg
-- =========================================================

BEGIN;

-- =========================================================
-- 1. PASTA PRIVADA DE FOTOS
-- Até 2 MB por foto, somente JPEG (o celular já reduz a
-- foto para cerca de 200 a 400 KB antes de enviar).
-- =========================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('vistorias-fotos', 'vistorias-fotos', FALSE, 2097152, ARRAY['image/jpeg'])
ON CONFLICT (id) DO UPDATE
SET public = FALSE,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- =========================================================
-- 2. CONDOMÍNIO DONO DA FOTO (primeira pasta do caminho)
-- Devolve NULL se o caminho não começar por um id válido:
-- nesse caso nenhuma regra libera o acesso.
-- =========================================================

CREATE OR REPLACE FUNCTION public.condominio_da_foto(caminho TEXT)
RETURNS UUID
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE
        WHEN caminho ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
        THEN split_part(caminho, '/', 1)::UUID
    END;
$$;

REVOKE ALL ON FUNCTION public.condominio_da_foto(TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.condominio_da_foto(TEXT) TO authenticated;

-- =========================================================
-- 3. REGRAS DE ACESSO
-- =========================================================

DROP POLICY IF EXISTS "Ver fotos de vistorias" ON storage.objects;

CREATE POLICY "Ver fotos de vistorias"
ON storage.objects FOR SELECT TO authenticated
USING (
    bucket_id = 'vistorias-fotos'
    AND public.tem_perfil(public.condominio_da_foto(name), ARRAY[
        'administrador', 'zelador', 'administracao', 'limpeza'
    ])
);

DROP POLICY IF EXISTS "Enviar fotos de vistorias" ON storage.objects;

CREATE POLICY "Enviar fotos de vistorias"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
    bucket_id = 'vistorias-fotos'
    AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[a-z0-9-]{1,80}\.jpg$'
    AND public.tem_perfil(public.condominio_da_foto(name), ARRAY[
        'administrador', 'zelador'
    ])
);

-- Sem regra de UPDATE ou DELETE: ninguém troca nem apaga
-- fotos pelo aplicativo.

COMMIT;

-- CONFERIR: deve mostrar a pasta privada (publica = false)
-- e as 2 regras de acesso

SELECT id AS pasta, public AS publica, file_size_limit AS limite_bytes
FROM storage.buckets
WHERE id = 'vistorias-fotos';

SELECT policyname AS regra, cmd AS operacao
FROM pg_policies
WHERE schemaname = 'storage'
AND tablename = 'objects'
AND policyname IN ('Ver fotos de vistorias', 'Enviar fotos de vistorias');
