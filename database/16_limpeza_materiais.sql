
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 16: LIMPEZA - CADASTRO DE MATERIAIS
--
-- Executar no SQL Editor do Supabase DEPOIS do 02.
-- Pode ser executado mais de uma vez: a lista inicial só entra em
-- condomínio que ainda não tem nenhum material.
-- Não altera nenhuma tabela, regra ou registro existente.
--
--                             Ver   Cadastrar / editar / desativar
--   administrador             sim   sim
--   limpeza (encarregada)     sim   sim
--   administracao             sim   não
--
-- Material não é apagado: ativo = FALSE tira da lista de pedidos.
-- =========================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.limpeza_materiais (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    condominio_id UUID NOT NULL
        REFERENCES public.condominios(id) ON DELETE CASCADE,

    categoria TEXT NOT NULL CHECK (categoria IN (
        'produtos', 'aromatizantes', 'sacos', 'utensilios', 'protecao'
    )),

    nome TEXT NOT NULL CHECK (char_length(nome) BETWEEN 1 AND 100),

    -- Vazio = ainda não definida
    unidade TEXT CHECK (char_length(unidade) BETWEEN 1 AND 40),

    ordem SMALLINT NOT NULL DEFAULT 100,

    ativo BOOLEAN NOT NULL DEFAULT TRUE,

    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Mesmo nome não entra duas vezes (maiúsculas não diferenciam)
CREATE UNIQUE INDEX IF NOT EXISTS limpeza_materiais_nome_idx
ON public.limpeza_materiais (condominio_id, lower(nome));

-- Tira espaços sobrando e registra a data da alteração

CREATE OR REPLACE FUNCTION public.limpeza_materiais_antes_gravar()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.nome := btrim(regexp_replace(NEW.nome, '\s+', ' ', 'g'));
    NEW.unidade := NULLIF(btrim(regexp_replace(NEW.unidade, '\s+', ' ', 'g')), '');
    NEW.atualizado_em := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS limpeza_materiais_antes_gravar ON public.limpeza_materiais;

CREATE TRIGGER limpeza_materiais_antes_gravar
BEFORE INSERT OR UPDATE ON public.limpeza_materiais
FOR EACH ROW EXECUTE FUNCTION public.limpeza_materiais_antes_gravar();

-- LISTA INICIAL: 27 materiais. Unidade só onde foi informada.

INSERT INTO public.limpeza_materiais
    (condominio_id, categoria, nome, unidade, ordem)
SELECT c.id, m.categoria, m.nome, m.unidade, m.ordem
FROM public.condominios AS c
CROSS JOIN (VALUES
    ('produtos', 'Multigel', NULL, 1),
    ('produtos', 'Hipoclorito', NULL, 2),
    ('produtos', 'Limpa-vidros', NULL, 3),
    ('produtos', 'Desengordurante', 'galão de 5 litros', 4),
    ('produtos', 'Álcool', NULL, 5),
    ('produtos', 'Detergente de pia', NULL, 6),
    ('produtos', 'Lustra-móveis', NULL, 7),
    ('produtos', 'Sapólio', NULL, 8),
    ('produtos', 'Veja', NULL, 9),
    ('produtos', 'Amaciante', NULL, 10),
    ('produtos', 'Limpa-pedra', NULL, 11),
    ('produtos', 'Diabo Verde', NULL, 12),
    ('aromatizantes', 'Aromatizante', NULL, 1),
    ('aromatizantes', 'Bom Ar — fragrância talco', NULL, 2),
    ('sacos', 'Saco de 300 litros', NULL, 1),
    ('sacos', 'Saco de 40 litros', NULL, 2),
    ('sacos', 'Saco de 60 litros', NULL, 3),
    ('sacos', 'Saco de 100 litros', NULL, 4),
    ('utensilios', 'Escova para pano', NULL, 1),
    ('utensilios', 'Pano de chão', NULL, 2),
    ('utensilios', 'Flanela', NULL, 3),
    ('utensilios', 'Vassoura', NULL, 4),
    ('utensilios', 'Pá', NULL, 5),
    ('utensilios', 'Mop', NULL, 6),
    ('utensilios', 'Bucha branca', 'pacote', 7),
    ('utensilios', 'Bucha verde', 'pacote', 8),
    ('protecao', 'Capa de chuva', NULL, 1)
) AS m (categoria, nome, unidade, ordem)
WHERE c.ativo = TRUE
AND NOT EXISTS (
    SELECT 1 FROM public.limpeza_materiais AS x WHERE x.condominio_id = c.id
);

-- SEGURANÇA

ALTER TABLE public.limpeza_materiais ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.limpeza_materiais FROM PUBLIC, anon, authenticated;

-- Sem permissão para apagar
GRANT SELECT ON public.limpeza_materiais TO authenticated;

GRANT INSERT (condominio_id, categoria, nome, unidade)
ON public.limpeza_materiais TO authenticated;

GRANT UPDATE (categoria, nome, unidade, ativo)
ON public.limpeza_materiais TO authenticated;

DROP POLICY IF EXISTS "Visualizar materiais de limpeza" ON public.limpeza_materiais;

CREATE POLICY "Visualizar materiais de limpeza"
ON public.limpeza_materiais FOR SELECT TO authenticated
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'administracao', 'limpeza'
    ])
);

DROP POLICY IF EXISTS "Cadastrar materiais de limpeza" ON public.limpeza_materiais;

CREATE POLICY "Cadastrar materiais de limpeza"
ON public.limpeza_materiais FOR INSERT TO authenticated
WITH CHECK (public.tem_perfil(condominio_id, ARRAY['administrador', 'limpeza']));

DROP POLICY IF EXISTS "Editar materiais de limpeza" ON public.limpeza_materiais;

CREATE POLICY "Editar materiais de limpeza"
ON public.limpeza_materiais FOR UPDATE TO authenticated
USING (public.tem_perfil(condominio_id, ARRAY['administrador', 'limpeza']))
WITH CHECK (public.tem_perfil(condominio_id, ARRAY['administrador', 'limpeza']));

COMMIT;

-- CONFERIR. Esperado (na primeira execução, com um condomínio):
--   materiais = 27 | com unidade = 3 | rls materiais = true
--   regras dos materiais = 3

SELECT 'materiais' AS item, count(*)::TEXT AS resultado
FROM public.limpeza_materiais
UNION ALL
SELECT 'com unidade', count(unidade)::TEXT
FROM public.limpeza_materiais
UNION ALL
SELECT 'rls materiais', relrowsecurity::TEXT
FROM pg_class WHERE oid = 'public.limpeza_materiais'::regclass
UNION ALL
SELECT 'regras dos materiais', count(*)::TEXT
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'limpeza_materiais';
