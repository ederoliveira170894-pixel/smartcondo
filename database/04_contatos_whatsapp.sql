
-- =========================================================
-- SMARTCONDO - 04: CONTATOS DE WHATSAPP
-- Executar DEPOIS de 02_chamados.sql
--
-- Guarda os números de WhatsApp do condomínio (começando pela
-- administração). Não depende de a pessoa ter login no sistema.
--
-- ANTES DE EXECUTAR:
--   No SQL Editor do Supabase, troque 'COLOQUE_O_NUMERO_AQUI'
--   pelo número com DDD, por exemplo '11987654321'.
--   Pode digitar com ou sem espaços, parênteses e traços.
--   Pode rodar de novo para trocar o número: não duplica.
-- =========================================================

BEGIN;

-- 1. TABELA

CREATE TABLE IF NOT EXISTS public.contatos_whatsapp (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    condominio_id UUID NOT NULL
        REFERENCES public.condominios (id) ON DELETE CASCADE,

    nome TEXT NOT NULL
        CHECK (char_length(nome) BETWEEN 1 AND 100),

    funcao TEXT NOT NULL
        CHECK (funcao IN (
            'administracao', 'zelador', 'limpeza',
            'terceirizado', 'outro'
        )),

    -- Somente números, com o 55 do Brasil: 55 + DDD + número
    telefone TEXT NOT NULL
        CHECK (telefone ~ '^55[0-9]{10,11}$'),

    ativo BOOLEAN NOT NULL DEFAULT TRUE,

    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    UNIQUE (condominio_id, funcao, nome)
);

-- 2. SEGURANÇA

ALTER TABLE public.contatos_whatsapp ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.contatos_whatsapp FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.contatos_whatsapp TO authenticated;

GRANT INSERT (condominio_id, nome, funcao, telefone)
ON public.contatos_whatsapp TO authenticated;

GRANT UPDATE (nome, funcao, telefone, ativo)
ON public.contatos_whatsapp TO authenticated;

-- Quem é do condomínio vê; só o administrador cadastra e altera

DROP POLICY IF EXISTS "Visualizar contatos" ON public.contatos_whatsapp;
DROP POLICY IF EXISTS "Cadastrar contatos" ON public.contatos_whatsapp;
DROP POLICY IF EXISTS "Editar contatos" ON public.contatos_whatsapp;

CREATE POLICY "Visualizar contatos"
ON public.contatos_whatsapp FOR SELECT TO authenticated
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'zelador', 'administracao', 'limpeza'
    ])
);

CREATE POLICY "Cadastrar contatos"
ON public.contatos_whatsapp FOR INSERT TO authenticated
WITH CHECK (
    public.tem_perfil(condominio_id, ARRAY['administrador'])
);

CREATE POLICY "Editar contatos"
ON public.contatos_whatsapp FOR UPDATE TO authenticated
USING (
    public.tem_perfil(condominio_id, ARRAY['administrador'])
)
WITH CHECK (
    public.tem_perfil(condominio_id, ARRAY['administrador'])
);

-- 3. CADASTRO DA ADMINISTRAÇÃO

DO $$
DECLARE

    -- >>> PREENCHA AQUI (somente no SQL Editor) <<<
    v_numero TEXT := 'COLOQUE_O_NUMERO_AQUI';
    v_nome_condominio TEXT := 'Condominio de Testes';

    v_condominio UUID;
    v_telefone TEXT;

BEGIN

    SELECT id INTO v_condominio
    FROM public.condominios
    WHERE nome = v_nome_condominio;

    IF v_condominio IS NULL THEN
        RAISE EXCEPTION 'Condomínio "%" não encontrado.', v_nome_condominio;
    END IF;

    -- Deixa só os números e acrescenta o 55 quando faltar
    v_telefone := regexp_replace(v_numero, '[^0-9]', '', 'g');

    IF char_length(v_telefone) IN (10, 11) THEN
        v_telefone := '55' || v_telefone;
    END IF;

    IF v_telefone !~ '^55[0-9]{10,11}$' THEN
        RAISE EXCEPTION
            'Número inválido. Use DDD + número, ex.: 11987654321.';
    END IF;

    INSERT INTO public.contatos_whatsapp
        (condominio_id, nome, funcao, telefone)
    VALUES
        (v_condominio, 'Administração', 'administracao', v_telefone)
    ON CONFLICT (condominio_id, funcao, nome) DO UPDATE
    SET telefone = EXCLUDED.telefone,
        ativo = TRUE;

END $$;

COMMIT;

-- CONFERIR (mostra só o final do número)

SELECT
    nome,
    funcao,
    '•••••' || right(telefone, 4) AS telefone,
    ativo
FROM public.contatos_whatsapp
ORDER BY funcao, nome;
