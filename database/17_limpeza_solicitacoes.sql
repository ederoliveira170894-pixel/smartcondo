
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 17: LIMPEZA - SOLICITAÇÕES DE MATERIAIS
--
-- Executar no SQL Editor do Supabase DEPOIS de 04 e 16.
-- Pode ser executado mais de uma vez sem duplicar nada.
--
-- Única mudança no que já existe: a lista de funções aceitas em
-- contatos_whatsapp ganha 'supervisora_limpeza'. Nenhum contato
-- é alterado.
--
--                             Ver   Pedir e confirmar
--   administrador             sim   sim
--   limpeza (encarregada)     sim   sim
--   administracao             sim   não
--   zelador                   sim   não
--
-- O número da supervisora continua sendo alterado só pelo
-- administrador (regra do script 04).
-- =========================================================

BEGIN;

-- 1. FUNÇÃO NOVA NOS CONTATOS

ALTER TABLE public.contatos_whatsapp
    DROP CONSTRAINT IF EXISTS contatos_whatsapp_funcao_check;

ALTER TABLE public.contatos_whatsapp
    ADD CONSTRAINT contatos_whatsapp_funcao_check CHECK (funcao IN (
        'administracao', 'zelador', 'limpeza',
        'terceirizado', 'outro', 'supervisora_limpeza'
    ));

-- 2. SOLICITAÇÕES

CREATE TABLE IF NOT EXISTS public.limpeza_solicitacoes (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    condominio_id UUID NOT NULL
        REFERENCES public.condominios(id) ON DELETE CASCADE,

    -- Gerado no celular: o mesmo pedido nunca entra duas vezes
    id_local UUID NOT NULL UNIQUE,

    -- 1, 2, 3... em cada condomínio
    numero INTEGER NOT NULL,

    -- Cópia do cadastro no momento do pedido:
    -- [{ material_id, categoria, nome, unidade, quantidade }]
    itens JSONB NOT NULL CHECK (jsonb_typeof(itens) = 'array'),

    observacoes TEXT CHECK (char_length(observacoes) <= 1000),

    solicitado_por UUID NOT NULL REFERENCES auth.users(id),
    solicitado_por_nome TEXT NOT NULL,

    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- Confirmações manuais (o sistema não sabe se a mensagem chegou)
    envio_confirmado_em TIMESTAMPTZ,
    envio_confirmado_por_nome TEXT,
    recebido_em TIMESTAMPTZ,
    recebido_por_nome TEXT,

    UNIQUE (condominio_id, numero)
);

ALTER TABLE public.limpeza_solicitacoes ENABLE ROW LEVEL SECURITY;

-- Só consulta direta. Gravar: somente pelas funções abaixo.
REVOKE ALL ON public.limpeza_solicitacoes FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.limpeza_solicitacoes TO authenticated;

DROP POLICY IF EXISTS "Visualizar solicitacoes de limpeza" ON public.limpeza_solicitacoes;

CREATE POLICY "Visualizar solicitacoes de limpeza"
ON public.limpeza_solicitacoes FOR SELECT TO authenticated
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'administracao', 'limpeza', 'zelador'
    ])
);

-- 3. REGISTRAR
-- p_itens: [{ "material_id": "...", "quantidade": 2 }]
-- Repetir o mesmo p_id_local devolve o pedido já gravado.

CREATE OR REPLACE FUNCTION public.registrar_solicitacao_limpeza(
    p_condominio UUID,
    p_id_local UUID,
    p_itens JSONB,
    p_observacoes TEXT DEFAULT NULL
)
RETURNS public.limpeza_solicitacoes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_pedido public.limpeza_solicitacoes;
    v_itens JSONB;
    v_nome TEXT;
BEGIN

    IF NOT public.tem_perfil(p_condominio, ARRAY['administrador', 'limpeza']) THEN
        RAISE EXCEPTION 'SOLICITACAO_SEM_PERMISSAO' USING ERRCODE = '42501';
    END IF;

    -- Um pedido por vez em cada condomínio (número sem repetir)
    PERFORM pg_advisory_xact_lock(
        hashtextextended('limpeza_solicitacoes:' || p_condominio::TEXT, 0));

    SELECT * INTO v_pedido
    FROM public.limpeza_solicitacoes AS s
    WHERE s.id_local = p_id_local;

    IF FOUND THEN

        IF v_pedido.condominio_id <> p_condominio
           OR v_pedido.solicitado_por <> auth.uid() THEN
            RAISE EXCEPTION 'SOLICITACAO_SEM_PERMISSAO' USING ERRCODE = '42501';
        END IF;

        RETURN v_pedido;
    END IF;

    IF p_itens IS NULL
       OR jsonb_typeof(p_itens) <> 'array'
       OR jsonb_array_length(p_itens) NOT BETWEEN 1 AND 300 THEN
        RAISE EXCEPTION 'SOLICITACAO_ITENS_INVALIDOS' USING ERRCODE = '22023';
    END IF;

    -- Nomes e unidades vêm do cadastro, só de materiais ativos
    SELECT jsonb_agg(
        jsonb_build_object(
            'material_id', m.id,
            'categoria', m.categoria,
            'nome', m.nome,
            'unidade', m.unidade,
            'quantidade', x.quantidade
        )
        ORDER BY
            array_position(ARRAY['produtos', 'aromatizantes', 'sacos',
                'utensilios', 'protecao'], m.categoria),
            m.ordem, m.nome
    )
    INTO v_itens
    FROM jsonb_to_recordset(p_itens) AS x(material_id UUID, quantidade INTEGER)
    JOIN public.limpeza_materiais AS m ON m.id = x.material_id
    WHERE m.condominio_id = p_condominio
    AND m.ativo = TRUE
    AND x.quantidade BETWEEN 1 AND 999;

    -- Algum item desativado, de outro condomínio ou inválido
    IF COALESCE(jsonb_array_length(v_itens), 0) <> jsonb_array_length(p_itens) THEN
        RAISE EXCEPTION 'SOLICITACAO_MATERIAL_INDISPONIVEL' USING ERRCODE = 'P0001';
    END IF;

    -- Sem material repetido
    IF (SELECT count(DISTINCT i ->> 'material_id') FROM jsonb_array_elements(v_itens) AS i)
       <> jsonb_array_length(v_itens) THEN
        RAISE EXCEPTION 'SOLICITACAO_ITENS_INVALIDOS' USING ERRCODE = '22023';
    END IF;

    SELECT m.nome INTO v_nome
    FROM public.membros AS m
    WHERE m.user_id = auth.uid()
    AND m.condominio_id = p_condominio;

    INSERT INTO public.limpeza_solicitacoes
        (condominio_id, id_local, numero, itens, observacoes,
         solicitado_por, solicitado_por_nome)
    VALUES (
        p_condominio,
        p_id_local,
        (SELECT COALESCE(max(s.numero), 0) + 1
         FROM public.limpeza_solicitacoes AS s
         WHERE s.condominio_id = p_condominio),
        v_itens,
        NULLIF(btrim(p_observacoes), ''),
        auth.uid(),
        COALESCE(v_nome, 'Usuário')
    )
    RETURNING * INTO v_pedido;

    RETURN v_pedido;
END;
$$;

-- 4. CONFIRMAR ENVIO OU RECEBIMENTO (manual)
-- A primeira confirmação é preservada. O pedido nunca muda.

CREATE OR REPLACE FUNCTION public.confirmar_solicitacao_limpeza(
    p_solicitacao UUID,
    p_tipo TEXT
)
RETURNS public.limpeza_solicitacoes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_pedido public.limpeza_solicitacoes;
    v_nome TEXT;
BEGIN

    SELECT * INTO v_pedido
    FROM public.limpeza_solicitacoes AS s
    WHERE s.id = p_solicitacao
    FOR UPDATE;

    IF NOT FOUND OR NOT public.tem_perfil(
        v_pedido.condominio_id, ARRAY['administrador', 'limpeza']) THEN
        RAISE EXCEPTION 'SOLICITACAO_SEM_PERMISSAO' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(m.nome, 'Usuário') INTO v_nome
    FROM public.membros AS m
    WHERE m.user_id = auth.uid()
    AND m.condominio_id = v_pedido.condominio_id;

    IF p_tipo = 'envio' THEN

        UPDATE public.limpeza_solicitacoes AS s
        SET envio_confirmado_em = now(), envio_confirmado_por_nome = v_nome
        WHERE s.id = p_solicitacao AND s.envio_confirmado_em IS NULL;

    ELSIF p_tipo = 'recebimento' THEN

        UPDATE public.limpeza_solicitacoes AS s
        SET recebido_em = now(), recebido_por_nome = v_nome
        WHERE s.id = p_solicitacao AND s.recebido_em IS NULL;

    ELSE
        RAISE EXCEPTION 'SOLICITACAO_TIPO_INVALIDO' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_pedido
    FROM public.limpeza_solicitacoes AS s
    WHERE s.id = p_solicitacao;

    RETURN v_pedido;
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_solicitacao_limpeza(UUID, UUID, JSONB, TEXT)
FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.confirmar_solicitacao_limpeza(UUID, TEXT)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.registrar_solicitacao_limpeza(UUID, UUID, JSONB, TEXT)
TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirmar_solicitacao_limpeza(UUID, TEXT)
TO authenticated;

COMMIT;

-- CONFERIR. Esperado:
--   rls solicitacoes = true | regras das solicitacoes = 1
--   funcoes = 2 | contato supervisora aceito = true

SELECT 'rls solicitacoes' AS item, relrowsecurity::TEXT AS resultado
FROM pg_class WHERE oid = 'public.limpeza_solicitacoes'::regclass
UNION ALL
SELECT 'regras das solicitacoes', count(*)::TEXT
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'limpeza_solicitacoes'
UNION ALL
SELECT 'funcoes', count(*)::TEXT
FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
AND proname IN ('registrar_solicitacao_limpeza', 'confirmar_solicitacao_limpeza')
UNION ALL
SELECT 'contato supervisora aceito',
    (pg_get_constraintdef(oid) LIKE '%supervisora_limpeza%')::TEXT
FROM pg_constraint
WHERE conrelid = 'public.contatos_whatsapp'::regclass
AND conname = 'contatos_whatsapp_funcao_check';
