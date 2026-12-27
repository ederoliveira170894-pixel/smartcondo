
BEGIN;

-- TABELA DE CONDOMÍNIOS

CREATE TABLE public.condominios (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    nome TEXT NOT NULL,

    ativo BOOLEAN NOT NULL DEFAULT TRUE,

    criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- TABELA DE MEMBROS

CREATE TABLE public.membros (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        REFERENCES auth.users(id) ON DELETE CASCADE,

    condominio_id UUID NOT NULL
        REFERENCES public.condominios(id) ON DELETE CASCADE,

    nome TEXT NOT NULL,

    perfil TEXT NOT NULL CHECK (
        perfil IN (
            'administrador',
            'sindico',
            'zelador',
            'limpeza',
            'terceirizado'
        )
    ),

    ativo BOOLEAN NOT NULL DEFAULT TRUE,

    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    UNIQUE (user_id, condominio_id)
);

-- ATIVAÇÃO DO RLS

ALTER TABLE public.condominios
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.membros
ENABLE ROW LEVEL SECURITY;

-- BLOQUEAR ALTERAÇÕES DIRETAS

REVOKE ALL ON public.condominios
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.membros
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.condominios
TO authenticated;

GRANT SELECT ON public.membros
TO authenticated;

-- POLÍTICA DE SEGURANÇA DOS MEMBROS

CREATE POLICY "Visualizar proprio vinculo"
ON public.membros
FOR SELECT
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND ativo = TRUE
);

-- POLÍTICA DE SEGURANÇA DOS CONDOMÍNIOS

CREATE POLICY "Visualizar condominios autorizados"
ON public.condominios
FOR SELECT
TO authenticated
USING (
    ativo = TRUE
    AND EXISTS (
        SELECT 1
        FROM public.membros AS m
        WHERE m.condominio_id = condominios.id
        AND m.user_id = (SELECT auth.uid())
        AND m.ativo = TRUE
    )
);

COMMIT;
