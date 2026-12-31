
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 14: LIMPEZA - AMBIENTES, REGISTROS E FOTOS
--
-- Executar no SQL Editor do Supabase DEPOIS de 02 e 07.
-- Pode ser executado mais de uma vez sem duplicar nada.
-- Não altera nenhuma tabela, regra ou registro existente.
--
-- Quem faz o quê:
--                             Ver   Registrar   Cadastrar ambientes
--   administrador             sim   sim         sim
--   limpeza (encarregada)     sim   sim         não
--   administracao             sim   não         não
--   zelador                   sim   não         não
--
-- Limpeza registrada não é alterada nem apagada pelo aplicativo.
-- =========================================================

BEGIN;

-- =========================================================
-- 1. AMBIENTES
-- Novos ambientes: incluir uma linha (só o administrador).
-- Para retirar da lista: ativo = FALSE (o histórico continua).
-- =========================================================

CREATE TABLE IF NOT EXISTS public.limpeza_ambientes (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    condominio_id UUID NOT NULL
        REFERENCES public.condominios(id) ON DELETE CASCADE,

    pavimento_id TEXT NOT NULL CHECK (pavimento_id ~ '^[a-z0-9-]{1,60}$'),
    pavimento_nome TEXT NOT NULL CHECK (char_length(pavimento_nome) BETWEEN 1 AND 100),

    ambiente_id TEXT NOT NULL CHECK (ambiente_id ~ '^[a-z0-9-]{1,60}$'),
    ambiente_nome TEXT NOT NULL CHECK (char_length(ambiente_nome) BETWEEN 1 AND 100),

    ordem SMALLINT NOT NULL DEFAULT 100,

    ativo BOOLEAN NOT NULL DEFAULT TRUE,

    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    UNIQUE (condominio_id, pavimento_id, ambiente_id)
);

-- Ambientes iniciais do 34º andar (mesmos ids das Vistorias)

INSERT INTO public.limpeza_ambientes
    (condominio_id, pavimento_id, pavimento_nome, ambiente_id, ambiente_nome, ordem)
SELECT c.id, 'andar-34', '34º andar', a.id, a.nome, a.ordem
FROM public.condominios AS c
CROSS JOIN (VALUES
    ('salao-gourmet', 'Espaço Gourmet', 1),
    ('churrasqueira', 'Churrasqueira', 2),
    ('lounge-coberto', 'Lounge Coberto', 3),
    ('academia', 'Academia', 4),
    ('wc-masculino', 'WC Masculino', 5),
    ('wc-feminino', 'WC Feminino', 6)
) AS a (id, nome, ordem)
WHERE c.ativo = TRUE
ON CONFLICT (condominio_id, pavimento_id, ambiente_id) DO NOTHING;

-- =========================================================
-- 2. LIMPEZAS REGISTRADAS
-- =========================================================

-- De 4 a 8 fotos, sem repetir, todas da pasta deste registro:
--   <condomínio>/<código do registro>/<n>.jpg
CREATE OR REPLACE FUNCTION public.fotos_limpeza_validas(
    p_condominio UUID,
    p_registro UUID,
    p_fotos TEXT[]
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT COALESCE(cardinality(p_fotos), 0) BETWEEN 4 AND 8
    AND (SELECT count(DISTINCT f.caminho) FROM unnest(p_fotos) AS f(caminho))
        = cardinality(p_fotos)
    AND NOT EXISTS (
        SELECT 1
        FROM unnest(p_fotos) AS f(caminho)
        WHERE f.caminho IS NULL
        OR f.caminho !~ ('^' || p_condominio::TEXT || '/' ||
            p_registro::TEXT || '/[1-8]\.jpg$')
    );
$$;

REVOKE ALL ON FUNCTION public.fotos_limpeza_validas(UUID, UUID, TEXT[])
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.fotos_limpeza_validas(UUID, UUID, TEXT[])
TO authenticated;

CREATE TABLE IF NOT EXISTS public.limpezas (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    condominio_id UUID NOT NULL
        REFERENCES public.condominios(id) ON DELETE CASCADE,

    -- Gerado no celular: o mesmo registro nunca entra duas vezes
    id_local UUID NOT NULL UNIQUE,

    pavimento_id TEXT NOT NULL,
    pavimento_nome TEXT NOT NULL,

    ambiente_id TEXT NOT NULL,
    ambiente_nome TEXT NOT NULL,

    observacoes TEXT CHECK (char_length(observacoes) <= 2000),

    fotos TEXT[] NOT NULL,

    realizado_por UUID NOT NULL REFERENCES auth.users(id),
    realizado_por_nome TEXT NOT NULL,

    -- Hora em que a limpeza foi registrada no celular
    realizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- Hora em que chegou ao servidor
    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT limpezas_fotos_check
        CHECK (public.fotos_limpeza_validas(condominio_id, id_local, fotos))
);

CREATE INDEX IF NOT EXISTS limpezas_condominio_data_idx
ON public.limpezas (condominio_id, realizado_em DESC);

-- Responsável, nomes e horários são definidos pelo banco
-- (o celular não consegue falsificar)

CREATE OR REPLACE FUNCTION public.limpezas_antes_inserir()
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

    -- Nomes do cadastro. Aceita ambiente desativado: a limpeza pode
    -- ter sido registrada sem internet antes da desativação.
    SELECT a.pavimento_nome, a.ambiente_nome
    INTO NEW.pavimento_nome, NEW.ambiente_nome
    FROM public.limpeza_ambientes AS a
    WHERE a.condominio_id = NEW.condominio_id
    AND a.pavimento_id = NEW.pavimento_id
    AND a.ambiente_id = NEW.ambiente_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'LIMPEZA_AMBIENTE_INVALIDO: ambiente não cadastrado'
            USING ERRCODE = 'P0001';
    END IF;

    -- Mesma regra das vistorias: até 7 dias para trás (registro
    -- feito sem internet), nunca no futuro
    IF NEW.realizado_em IS NULL
       OR NEW.realizado_em > now()
       OR NEW.realizado_em < now() - INTERVAL '7 days' THEN
        NEW.realizado_em := now();
    END IF;

    NEW.observacoes := NULLIF(btrim(NEW.observacoes), '');

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS limpezas_antes_inserir ON public.limpezas;

CREATE TRIGGER limpezas_antes_inserir
BEFORE INSERT ON public.limpezas
FOR EACH ROW EXECUTE FUNCTION public.limpezas_antes_inserir();

-- =========================================================
-- 3. SEGURANÇA DAS TABELAS
-- =========================================================

ALTER TABLE public.limpeza_ambientes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.limpezas ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.limpeza_ambientes FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.limpezas FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.limpeza_ambientes TO authenticated;

GRANT INSERT (condominio_id, pavimento_id, pavimento_nome,
    ambiente_id, ambiente_nome, ordem)
ON public.limpeza_ambientes TO authenticated;

GRANT UPDATE (pavimento_nome, ambiente_nome, ordem, ativo)
ON public.limpeza_ambientes TO authenticated;

GRANT SELECT ON public.limpezas TO authenticated;

-- Somente inclusão: sem permissão para alterar ou apagar
GRANT INSERT (condominio_id, id_local, pavimento_id, ambiente_id,
    observacoes, fotos, realizado_em)
ON public.limpezas TO authenticated;

DROP POLICY IF EXISTS "Visualizar ambientes de limpeza" ON public.limpeza_ambientes;

CREATE POLICY "Visualizar ambientes de limpeza"
ON public.limpeza_ambientes FOR SELECT TO authenticated
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'administracao', 'limpeza', 'zelador'
    ])
);

DROP POLICY IF EXISTS "Cadastrar ambientes de limpeza" ON public.limpeza_ambientes;

CREATE POLICY "Cadastrar ambientes de limpeza"
ON public.limpeza_ambientes FOR INSERT TO authenticated
WITH CHECK (public.tem_perfil(condominio_id, ARRAY['administrador']));

DROP POLICY IF EXISTS "Editar ambientes de limpeza" ON public.limpeza_ambientes;

CREATE POLICY "Editar ambientes de limpeza"
ON public.limpeza_ambientes FOR UPDATE TO authenticated
USING (public.tem_perfil(condominio_id, ARRAY['administrador']))
WITH CHECK (public.tem_perfil(condominio_id, ARRAY['administrador']));

DROP POLICY IF EXISTS "Visualizar limpezas" ON public.limpezas;

CREATE POLICY "Visualizar limpezas"
ON public.limpezas FOR SELECT TO authenticated
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'administracao', 'limpeza', 'zelador'
    ])
);

DROP POLICY IF EXISTS "Registrar limpezas" ON public.limpezas;

CREATE POLICY "Registrar limpezas"
ON public.limpezas FOR INSERT TO authenticated
WITH CHECK (
    realizado_por = (SELECT auth.uid())
    AND public.tem_perfil(condominio_id, ARRAY['administrador', 'limpeza'])
);

-- =========================================================
-- 4. PASTA PRIVADA DE FOTOS
-- Até 2 MB por foto, somente JPEG (o celular reduz antes).
-- Sem regra de alterar ou apagar: as fotos são preservadas.
-- condominio_da_foto() vem do script 07.
-- =========================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('limpeza-fotos', 'limpeza-fotos', FALSE, 2097152, ARRAY['image/jpeg'])
ON CONFLICT (id) DO UPDATE
SET public = FALSE,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Ver fotos de limpeza" ON storage.objects;

CREATE POLICY "Ver fotos de limpeza"
ON storage.objects FOR SELECT TO authenticated
USING (
    bucket_id = 'limpeza-fotos'
    AND public.tem_perfil(public.condominio_da_foto(name), ARRAY[
        'administrador', 'administracao', 'limpeza', 'zelador'
    ])
);

DROP POLICY IF EXISTS "Enviar fotos de limpeza" ON storage.objects;

CREATE POLICY "Enviar fotos de limpeza"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
    bucket_id = 'limpeza-fotos'
    AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[1-8]\.jpg$'
    AND public.tem_perfil(public.condominio_da_foto(name), ARRAY[
        'administrador', 'limpeza'
    ])
);

COMMIT;

-- CONFERIR: tudo em uma tabela só. Esperado:
--   ambientes = 6 | rls limpezas = true | rls ambientes = true
--   pasta publica = false | regras das tabelas = 5 | regras das fotos = 2

SELECT 'ambientes' AS item, count(*)::TEXT AS resultado
FROM public.limpeza_ambientes
UNION ALL
SELECT 'rls ' || relname, relrowsecurity::TEXT
FROM pg_class
WHERE oid IN ('public.limpezas'::regclass, 'public.limpeza_ambientes'::regclass)
UNION ALL
SELECT 'pasta publica', public::TEXT
FROM storage.buckets WHERE id = 'limpeza-fotos'
UNION ALL
SELECT 'regras das tabelas', count(*)::TEXT
FROM pg_policies
WHERE schemaname = 'public' AND tablename IN ('limpezas', 'limpeza_ambientes')
UNION ALL
SELECT 'regras das fotos', count(*)::TEXT
FROM pg_policies
WHERE schemaname = 'storage' AND policyname LIKE '%fotos de limpeza';
