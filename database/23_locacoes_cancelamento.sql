-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 23: LOCAÇÕES - CANCELAMENTO COM AUTORIZAÇÃO
--
-- Executar no SQL Editor do Supabase DEPOIS do script 10.
-- Pode ser executado de novo: não duplica nem apaga nada.
--
-- PREENCHA O E-MAIL (seção 1) SOMENTE NO SQL EDITOR.
-- Nunca grave o e-mail real neste arquivo.
--
-- Quem faz o quê:
--                       Ver   Solicitar   Aprovar / recusar
--                             e retirar   e mudar as regras
--   usuário autorizado  sim   sim         sim
--   administrador       sim   sim         não
--   zelador             sim   sim         não
--   administracao       sim   não         não
--   limpeza             não   não         não
--
-- O que muda:
--   - a reserva continua ativa até a aprovação;
--   - com solicitação pendente, a chave não pode ser entregue;
--   - ninguém cancela direto, nem chamando a API;
--   - a taxa é calculada pela hora da SOLICITAÇÃO;
--   - solicitações e decisões não são alteradas nem apagadas.
--
-- O texto do termo, os nomes dos espaços e os horários
-- NÃO são alterados.
-- =========================================================

BEGIN;

-- =========================================================
-- 1. QUEM PODE APROVAR
-- Só quem está nesta tabela E é administrador ativo.
-- Ninguém consegue se incluir pelo sistema.
-- =========================================================

CREATE TABLE IF NOT EXISTS public.locacao_autorizadores (

    condominio_id UUID NOT NULL
        REFERENCES public.condominios(id) ON DELETE CASCADE,

    user_id UUID NOT NULL
        REFERENCES auth.users(id) ON DELETE CASCADE,

    ativo BOOLEAN NOT NULL DEFAULT TRUE,

    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    PRIMARY KEY (condominio_id, user_id)
);

DO $$
DECLARE

    -- >>> PREENCHA AQUI (somente no SQL Editor) <<<
    -- E-mail do login de quem aprova os cancelamentos
    v_email TEXT := 'COLOQUE_O_EMAIL_AQUI';

    v_quantos INTEGER;

BEGIN

    INSERT INTO public.locacao_autorizadores (condominio_id, user_id)
    SELECT m.condominio_id, m.user_id
    FROM public.membros AS m
    JOIN auth.users AS u ON u.id = m.user_id
    WHERE lower(u.email) = lower(btrim(v_email))
    AND m.perfil = 'administrador'
    AND m.ativo = TRUE
    ON CONFLICT (condominio_id, user_id) DO UPDATE SET ativo = TRUE;

    GET DIAGNOSTICS v_quantos = ROW_COUNT;

    IF v_quantos = 0 THEN
        RAISE EXCEPTION 'Nada foi alterado: preencha v_email com o e-mail de um administrador ativo.';
    END IF;

END $$;

CREATE OR REPLACE FUNCTION public.pode_decidir_cancelamento(p_condominio UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT public.tem_perfil(p_condominio, ARRAY['administrador'])
    AND EXISTS (
        SELECT 1
        FROM public.locacao_autorizadores AS a
        WHERE a.condominio_id = p_condominio
        AND a.user_id = (SELECT auth.uid())
        AND a.ativo = TRUE
    );
$$;

-- =========================================================
-- 2. REGRAS DE COBRANÇA E ISENÇÃO (configuráveis)
-- Valores iniciais: 20% com menos de 24h (regra 2.6 do termo).
-- As isenções dependem de validação da administradora.
-- =========================================================

CREATE TABLE IF NOT EXISTS public.locacao_cancelamento_regras (

    condominio_id UUID PRIMARY KEY
        REFERENCES public.condominios(id) ON DELETE CASCADE,

    taxa_percentual NUMERIC(5, 2) NOT NULL DEFAULT 20
        CHECK (taxa_percentual BETWEEN 0 AND 100),

    antecedencia_horas INTEGER NOT NULL DEFAULT 24
        CHECK (antecedencia_horas BETWEEN 0 AND 720),

    motivos_isentos TEXT[] NOT NULL
        DEFAULT ARRAY['cadastro_incorreto', 'manutencao', 'administracao']
        CHECK (motivos_isentos <@ ARRAY[
            'morador', 'imprevisto', 'alteracao_data',
            'cadastro_incorreto', 'manutencao', 'administracao', 'outros'
        ]),

    -- Preenchidos quando a administradora confirmar as regras
    validado_em TIMESTAMPTZ,
    validado_por_nome TEXT,

    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
    atualizado_por_nome TEXT
);

INSERT INTO public.locacao_cancelamento_regras (condominio_id)
SELECT c.id FROM public.condominios AS c
ON CONFLICT (condominio_id) DO NOTHING;

-- =========================================================
-- 3. SOLICITAÇÕES DE CANCELAMENTO
-- Guarda uma cópia da reserva e da regra usada no cálculo.
-- =========================================================

CREATE TABLE IF NOT EXISTS public.locacao_cancelamentos (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    condominio_id UUID NOT NULL
        REFERENCES public.condominios(id),

    -- Sem exclusão em cascata: o histórico segura a reserva
    locacao_id UUID NOT NULL
        REFERENCES public.locacoes(id),

    -- Gerado no aparelho: evita gravar o mesmo pedido duas vezes
    id_local UUID NOT NULL UNIQUE,

    status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN (
        'pendente', 'aprovada', 'recusada', 'retirada'
    )),

    motivo TEXT NOT NULL CHECK (motivo IN (
        'morador', 'imprevisto', 'alteracao_data',
        'cadastro_incorreto', 'manutencao', 'administracao', 'outros'
    )),

    observacoes TEXT CHECK (char_length(observacoes) <= 1000),

    -- Cópia da reserva no momento da solicitação
    morador_nome TEXT NOT NULL,
    unidade TEXT NOT NULL,
    espaco TEXT NOT NULL,
    reserva_inicio TIMESTAMPTZ NOT NULL,
    reserva_fim TIMESTAMPTZ NOT NULL,
    valor NUMERIC(8, 2),

    -- Cópia da regra e resultado do cálculo
    taxa_percentual NUMERIC(5, 2) NOT NULL,
    antecedencia_horas INTEGER NOT NULL,
    tardio BOOLEAN NOT NULL,
    isento BOOLEAN NOT NULL,
    taxa_valor NUMERIC(8, 2),

    solicitado_por UUID NOT NULL REFERENCES auth.users(id),
    solicitado_por_nome TEXT NOT NULL,
    solicitado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- Aprovação, recusa ou retirada
    decidido_por UUID REFERENCES auth.users(id),
    decidido_por_nome TEXT,
    decidido_em TIMESTAMPTZ,
    decisao_motivo TEXT CHECK (char_length(decisao_motivo) <= 500),

    CHECK (motivo <> 'outros' OR char_length(btrim(COALESCE(observacoes, ''))) >= 3),
    CHECK ((status = 'pendente') = (decidido_em IS NULL)),
    CHECK ((decidido_em IS NULL) = (decidido_por IS NULL)),
    CHECK (status <> 'recusada' OR char_length(btrim(COALESCE(decisao_motivo, ''))) >= 3)
);

-- No máximo uma solicitação pendente por reserva
CREATE UNIQUE INDEX IF NOT EXISTS locacao_cancelamentos_pendente_idx
ON public.locacao_cancelamentos (locacao_id)
WHERE status = 'pendente';

CREATE INDEX IF NOT EXISTS locacao_cancelamentos_condominio_idx
ON public.locacao_cancelamentos (condominio_id, solicitado_em DESC);

CREATE INDEX IF NOT EXISTS locacao_cancelamentos_locacao_idx
ON public.locacao_cancelamentos (locacao_id);

-- =========================================================
-- 4. HISTÓRICO DE AÇÕES (auditoria)
-- =========================================================

CREATE TABLE IF NOT EXISTS public.locacao_historico (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    condominio_id UUID NOT NULL
        REFERENCES public.condominios(id),

    locacao_id UUID REFERENCES public.locacoes(id),

    acao TEXT NOT NULL CHECK (char_length(acao) BETWEEN 1 AND 60),

    detalhes JSONB NOT NULL DEFAULT '{}'::JSONB,

    usuario_id UUID NOT NULL REFERENCES auth.users(id),
    usuario_nome TEXT NOT NULL,

    criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS locacao_historico_locacao_idx
ON public.locacao_historico (locacao_id, criado_em);

CREATE INDEX IF NOT EXISTS locacao_historico_condominio_idx
ON public.locacao_historico (condominio_id, criado_em DESC);

-- =========================================================
-- 5. TRAVAS (valem para qualquer caminho, inclusive a API)
-- =========================================================

-- Histórico e solicitações decididas não mudam nem são apagados

CREATE OR REPLACE FUNCTION public.locacao_registro_protegido()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN

    IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'locacao_cancelamentos' THEN

        IF OLD.status = 'pendente'
           AND (to_jsonb(NEW) - ARRAY['status', 'decidido_por', 'decidido_por_nome',
                'decidido_em', 'decisao_motivo'])
             = (to_jsonb(OLD) - ARRAY['status', 'decidido_por', 'decidido_por_nome',
                'decidido_em', 'decisao_motivo']) THEN
            RETURN NEW;
        END IF;

    END IF;

    RAISE EXCEPTION 'LOCACAO_HISTORICO_PROTEGIDO: o histórico não pode ser alterado nem apagado'
        USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS locacao_cancelamentos_protegido ON public.locacao_cancelamentos;

CREATE TRIGGER locacao_cancelamentos_protegido
BEFORE UPDATE OR DELETE ON public.locacao_cancelamentos
FOR EACH ROW EXECUTE FUNCTION public.locacao_registro_protegido();

DROP TRIGGER IF EXISTS locacao_historico_protegido ON public.locacao_historico;

CREATE TRIGGER locacao_historico_protegido
BEFORE UPDATE OR DELETE ON public.locacao_historico
FOR EACH ROW EXECUTE FUNCTION public.locacao_registro_protegido();

-- A reserva só vira "cancelada" com uma solicitação aprovada,
-- e a chave não sai enquanto houver solicitação pendente.
-- (protege mesmo que os scripts 09 e 10 sejam rodados de novo)

CREATE OR REPLACE FUNCTION public.locacoes_trava_cancelamento()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN

    IF NEW.status = OLD.status THEN
        RETURN NEW;
    END IF;

    IF OLD.status = 'cancelada' THEN
        RAISE EXCEPTION 'LOCACAO_ETAPA_INVALIDA: a reserva já foi cancelada'
            USING ERRCODE = 'P0001';
    END IF;

    IF NEW.status = 'cancelada' THEN

        IF NOT EXISTS (
            SELECT 1 FROM public.locacao_cancelamentos AS c
            WHERE c.locacao_id = NEW.id AND c.status = 'aprovada'
        ) THEN
            RAISE EXCEPTION 'LOCACAO_CANCELAMENTO_SEM_AUTORIZACAO: o cancelamento precisa ser aprovado'
                USING ERRCODE = '42501';
        END IF;

        RETURN NEW;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.locacao_cancelamentos AS c
        WHERE c.locacao_id = NEW.id AND c.status = 'pendente'
    ) THEN
        RAISE EXCEPTION 'LOCACAO_CANCELAMENTO_PENDENTE: há uma solicitação de cancelamento aguardando decisão'
            USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS locacoes_trava_cancelamento ON public.locacoes;

CREATE TRIGGER locacoes_trava_cancelamento
BEFORE UPDATE ON public.locacoes
FOR EACH ROW EXECUTE FUNCTION public.locacoes_trava_cancelamento();

-- =========================================================
-- 6. SOLICITAR
-- =========================================================

CREATE OR REPLACE FUNCTION public.solicitar_cancelamento_locacao(
    p_locacao UUID,
    p_id_local UUID,
    p_motivo TEXT,
    p_observacoes TEXT DEFAULT NULL
)
RETURNS public.locacao_cancelamentos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    l public.locacoes;
    r public.locacao_cancelamento_regras;
    c public.locacao_cancelamentos;
    v_obs TEXT := NULLIF(btrim(p_observacoes), '');
    v_tardio BOOLEAN;
    v_isento BOOLEAN;
BEGIN

    SELECT * INTO l FROM public.locacoes WHERE id = p_locacao FOR UPDATE;

    IF l.id IS NULL
       OR NOT public.tem_perfil(l.condominio_id, ARRAY['administrador', 'zelador']) THEN
        RAISE EXCEPTION 'LOCACAO_SEM_PERMISSAO' USING ERRCODE = '42501';
    END IF;

    -- Envio repetido do mesmo pedido: devolve o que já foi gravado
    SELECT * INTO c FROM public.locacao_cancelamentos WHERE id_local = p_id_local;

    IF c.id IS NOT NULL THEN

        IF c.locacao_id <> l.id OR c.solicitado_por <> auth.uid() THEN
            RAISE EXCEPTION 'LOCACAO_SEM_PERMISSAO' USING ERRCODE = '42501';
        END IF;

        RETURN c;
    END IF;

    IF l.status <> 'aguardando_entrega' THEN
        RAISE EXCEPTION 'LOCACAO_ETAPA_INVALIDA: só é possível cancelar antes da entrega'
            USING ERRCODE = 'P0001';
    END IF;

    IF EXISTS (SELECT 1 FROM public.locacao_cancelamentos AS x
               WHERE x.locacao_id = l.id AND x.status = 'pendente') THEN
        RAISE EXCEPTION 'LOCACAO_CANCELAMENTO_PENDENTE: já existe uma solicitação aguardando decisão'
            USING ERRCODE = 'P0001';
    END IF;

    IF p_motivo IS NULL OR p_motivo NOT IN ('morador', 'imprevisto', 'alteracao_data',
        'cadastro_incorreto', 'manutencao', 'administracao', 'outros') THEN
        RAISE EXCEPTION 'LOCACAO_MOTIVO_OBRIGATORIO' USING ERRCODE = '22023';
    END IF;

    IF p_motivo = 'outros' AND char_length(COALESCE(v_obs, '')) < 3 THEN
        RAISE EXCEPTION 'LOCACAO_OBSERVACAO_OBRIGATORIA' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.locacao_cancelamento_regras (condominio_id)
    VALUES (l.condominio_id)
    ON CONFLICT (condominio_id) DO NOTHING;

    SELECT * INTO r FROM public.locacao_cancelamento_regras
    WHERE condominio_id = l.condominio_id;

    -- Conta a partir da hora da solicitação, não da aprovação
    v_tardio := now() > l.reserva_inicio - make_interval(hours => r.antecedencia_horas);
    v_isento := p_motivo = ANY (r.motivos_isentos);

    INSERT INTO public.locacao_cancelamentos (
        condominio_id, locacao_id, id_local, motivo, observacoes,
        morador_nome, unidade, espaco, reserva_inicio, reserva_fim, valor,
        taxa_percentual, antecedencia_horas, tardio, isento, taxa_valor,
        solicitado_por, solicitado_por_nome
    ) VALUES (
        l.condominio_id, l.id, p_id_local, p_motivo, left(v_obs, 1000),
        l.morador_nome, l.unidade, l.espaco, l.reserva_inicio, l.reserva_fim, l.valor,
        r.taxa_percentual, r.antecedencia_horas, v_tardio, v_isento,
        CASE WHEN v_tardio AND NOT v_isento
            THEN round(l.valor * r.taxa_percentual / 100, 2) END,
        auth.uid(), public.locacoes_nome_usuario(l.condominio_id)
    )
    RETURNING * INTO c;

    INSERT INTO public.locacao_historico
        (condominio_id, locacao_id, acao, detalhes, usuario_id, usuario_nome)
    VALUES (c.condominio_id, c.locacao_id, 'cancelamento_solicitado',
        jsonb_build_object('cancelamento_id', c.id, 'motivo', c.motivo,
            'observacoes', c.observacoes, 'taxa_valor', c.taxa_valor),
        c.solicitado_por, c.solicitado_por_nome);

    RETURN c;
END;
$$;

-- =========================================================
-- 7. APROVAR OU RECUSAR (somente o usuário autorizado)
-- =========================================================

CREATE OR REPLACE FUNCTION public.decidir_cancelamento_locacao(
    p_cancelamento UUID,
    p_aprovar BOOLEAN,
    p_motivo TEXT DEFAULT NULL
)
RETURNS public.locacao_cancelamentos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    l public.locacoes;
    c public.locacao_cancelamentos;
    v_motivo TEXT := left(NULLIF(btrim(p_motivo), ''), 500);
    v_nome TEXT;
BEGIN

    SELECT * INTO c FROM public.locacao_cancelamentos WHERE id = p_cancelamento;

    IF c.id IS NULL OR NOT public.pode_decidir_cancelamento(c.condominio_id) THEN
        RAISE EXCEPTION 'LOCACAO_SEM_PERMISSAO' USING ERRCODE = '42501';
    END IF;

    IF p_aprovar IS NULL THEN
        RAISE EXCEPTION 'LOCACAO_DECISAO_INVALIDA' USING ERRCODE = '22023';
    END IF;

    -- Mesma ordem de bloqueio da entrega da chave: primeiro a reserva
    SELECT * INTO l FROM public.locacoes WHERE id = c.locacao_id FOR UPDATE;
    SELECT * INTO c FROM public.locacao_cancelamentos WHERE id = p_cancelamento FOR UPDATE;

    IF c.status <> 'pendente' THEN
        RAISE EXCEPTION 'LOCACAO_ETAPA_INVALIDA: a solicitação já foi encerrada'
            USING ERRCODE = 'P0001';
    END IF;

    IF NOT p_aprovar AND char_length(COALESCE(v_motivo, '')) < 3 THEN
        RAISE EXCEPTION 'LOCACAO_MOTIVO_OBRIGATORIO' USING ERRCODE = '22023';
    END IF;

    v_nome := public.locacoes_nome_usuario(c.condominio_id);

    UPDATE public.locacao_cancelamentos SET
        status = CASE WHEN p_aprovar THEN 'aprovada' ELSE 'recusada' END,
        decidido_por = auth.uid(),
        decidido_por_nome = v_nome,
        decidido_em = now(),
        decisao_motivo = v_motivo
    WHERE id = c.id
    RETURNING * INTO c;

    IF p_aprovar THEN

        -- Libera o espaço: a trava de horário ignora as canceladas
        UPDATE public.locacoes SET
            status = 'cancelada',
            cancelado_motivo = left(concat_ws(': ', CASE c.motivo
                WHEN 'morador' THEN 'Solicitação do morador'
                WHEN 'imprevisto' THEN 'Imprevisto pessoal'
                WHEN 'alteracao_data' THEN 'Alteração da data da reserva'
                WHEN 'cadastro_incorreto' THEN 'Reserva cadastrada incorretamente'
                WHEN 'manutencao' THEN 'Problema de manutenção no espaço'
                WHEN 'administracao' THEN 'Cancelamento pela administração'
                ELSE 'Outros motivos'
            END, c.observacoes), 500),
            cancelado_em = c.decidido_em,
            cancelado_por_nome = v_nome,
            cancelamento_tardio = c.tardio,
            taxa_cancelamento = c.taxa_valor,
            atualizado_em = now()
        WHERE id = l.id;

    END IF;

    INSERT INTO public.locacao_historico
        (condominio_id, locacao_id, acao, detalhes, usuario_id, usuario_nome)
    VALUES (c.condominio_id, c.locacao_id,
        CASE WHEN p_aprovar THEN 'cancelamento_aprovado' ELSE 'cancelamento_recusado' END,
        jsonb_build_object('cancelamento_id', c.id, 'motivo', c.decisao_motivo,
            'taxa_valor', c.taxa_valor),
        c.decidido_por, v_nome);

    RETURN c;
END;
$$;

-- =========================================================
-- 8. RETIRAR A SOLICITAÇÃO (a reserva continua valendo)
-- =========================================================

CREATE OR REPLACE FUNCTION public.retirar_cancelamento_locacao(
    p_cancelamento UUID,
    p_motivo TEXT DEFAULT NULL
)
RETURNS public.locacao_cancelamentos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    c public.locacao_cancelamentos;
BEGIN

    SELECT * INTO c FROM public.locacao_cancelamentos WHERE id = p_cancelamento;

    IF c.id IS NULL
       OR NOT public.tem_perfil(c.condominio_id, ARRAY['administrador', 'zelador']) THEN
        RAISE EXCEPTION 'LOCACAO_SEM_PERMISSAO' USING ERRCODE = '42501';
    END IF;

    PERFORM 1 FROM public.locacoes WHERE id = c.locacao_id FOR UPDATE;
    SELECT * INTO c FROM public.locacao_cancelamentos WHERE id = p_cancelamento FOR UPDATE;

    IF c.status <> 'pendente' THEN
        RAISE EXCEPTION 'LOCACAO_ETAPA_INVALIDA: a solicitação já foi encerrada'
            USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.locacao_cancelamentos SET
        status = 'retirada',
        decidido_por = auth.uid(),
        decidido_por_nome = public.locacoes_nome_usuario(c.condominio_id),
        decidido_em = now(),
        decisao_motivo = left(NULLIF(btrim(p_motivo), ''), 500)
    WHERE id = c.id
    RETURNING * INTO c;

    INSERT INTO public.locacao_historico
        (condominio_id, locacao_id, acao, detalhes, usuario_id, usuario_nome)
    VALUES (c.condominio_id, c.locacao_id, 'cancelamento_retirado',
        jsonb_build_object('cancelamento_id', c.id, 'motivo', c.decisao_motivo),
        c.decidido_por, c.decidido_por_nome);

    RETURN c;
END;
$$;

-- =========================================================
-- 9. MUDAR AS REGRAS (somente o usuário autorizado)
-- Vale para as próximas solicitações: as antigas guardam a
-- regra que valia no dia.
-- =========================================================

CREATE OR REPLACE FUNCTION public.salvar_regras_cancelamento(
    p_condominio UUID,
    p_taxa NUMERIC,
    p_horas INTEGER,
    p_isentos TEXT[],
    p_validado BOOLEAN
)
RETURNS public.locacao_cancelamento_regras
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_antes JSONB;
    r public.locacao_cancelamento_regras;
    v_nome TEXT;
BEGIN

    IF NOT public.pode_decidir_cancelamento(p_condominio) THEN
        RAISE EXCEPTION 'LOCACAO_SEM_PERMISSAO' USING ERRCODE = '42501';
    END IF;

    v_nome := public.locacoes_nome_usuario(p_condominio);

    SELECT to_jsonb(x) INTO v_antes
    FROM public.locacao_cancelamento_regras AS x
    WHERE x.condominio_id = p_condominio
    FOR UPDATE;

    INSERT INTO public.locacao_cancelamento_regras AS x (condominio_id,
        taxa_percentual, antecedencia_horas, motivos_isentos,
        validado_em, validado_por_nome, atualizado_em, atualizado_por_nome)
    VALUES (p_condominio, p_taxa, p_horas, COALESCE(p_isentos, ARRAY[]::TEXT[]),
        CASE WHEN p_validado THEN now() END,
        CASE WHEN p_validado THEN v_nome END, now(), v_nome)
    ON CONFLICT (condominio_id) DO UPDATE SET
        taxa_percentual = EXCLUDED.taxa_percentual,
        antecedencia_horas = EXCLUDED.antecedencia_horas,
        motivos_isentos = EXCLUDED.motivos_isentos,
        validado_em = EXCLUDED.validado_em,
        validado_por_nome = EXCLUDED.validado_por_nome,
        atualizado_em = EXCLUDED.atualizado_em,
        atualizado_por_nome = EXCLUDED.atualizado_por_nome
    RETURNING * INTO r;

    INSERT INTO public.locacao_historico
        (condominio_id, acao, detalhes, usuario_id, usuario_nome)
    VALUES (p_condominio, 'regras_cancelamento_alteradas',
        jsonb_build_object('antes', v_antes, 'depois', to_jsonb(r)),
        auth.uid(), v_nome);

    RETURN r;
END;
$$;

-- =========================================================
-- 10. NÚMERO DA VERSÁTIL (contato "autorizacao_locacoes")
-- O número é cadastrado na tela, pelo administrador.
-- =========================================================

ALTER TABLE public.contatos_whatsapp
    DROP CONSTRAINT IF EXISTS contatos_whatsapp_funcao_check;

ALTER TABLE public.contatos_whatsapp
    ADD CONSTRAINT contatos_whatsapp_funcao_check CHECK (funcao IN (
        'administracao', 'zelador', 'limpeza', 'terceirizado', 'outro',
        'supervisora_limpeza', 'autorizacao_locacoes'
    ));

-- =========================================================
-- 11. PERMISSÕES E RLS
-- As tabelas novas são só de leitura: toda gravação passa
-- pelas funções acima, que conferem quem está conectado.
-- =========================================================

ALTER TABLE public.locacao_autorizadores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.locacao_cancelamento_regras ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.locacao_cancelamentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.locacao_historico ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.locacao_autorizadores FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.locacao_cancelamento_regras FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.locacao_cancelamentos FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.locacao_historico FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.locacao_autorizadores TO authenticated;
GRANT SELECT ON public.locacao_cancelamento_regras TO authenticated;
GRANT SELECT ON public.locacao_cancelamentos TO authenticated;
GRANT SELECT ON public.locacao_historico TO authenticated;

DROP POLICY IF EXISTS "Ver a propria autorizacao" ON public.locacao_autorizadores;

CREATE POLICY "Ver a propria autorizacao"
ON public.locacao_autorizadores FOR SELECT TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND public.tem_perfil(condominio_id, ARRAY['administrador'])
);

DROP POLICY IF EXISTS "Visualizar regras de cancelamento" ON public.locacao_cancelamento_regras;

CREATE POLICY "Visualizar regras de cancelamento"
ON public.locacao_cancelamento_regras FOR SELECT TO authenticated
USING (public.tem_perfil(condominio_id, ARRAY[
    'administrador', 'zelador', 'administracao'
]));

DROP POLICY IF EXISTS "Visualizar cancelamentos" ON public.locacao_cancelamentos;

CREATE POLICY "Visualizar cancelamentos"
ON public.locacao_cancelamentos FOR SELECT TO authenticated
USING (public.tem_perfil(condominio_id, ARRAY[
    'administrador', 'zelador', 'administracao'
]));

DROP POLICY IF EXISTS "Visualizar historico de locacoes" ON public.locacao_historico;

CREATE POLICY "Visualizar historico de locacoes"
ON public.locacao_historico FOR SELECT TO authenticated
USING (public.tem_perfil(condominio_id, ARRAY[
    'administrador', 'zelador', 'administracao'
]));

-- Cancelamento direto: fechado

REVOKE ALL ON FUNCTION public.cancelar_locacao(UUID, TEXT)
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.locacao_registro_protegido() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacoes_trava_cancelamento() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pode_decidir_cancelamento(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.solicitar_cancelamento_locacao(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.decidir_cancelamento_locacao(UUID, BOOLEAN, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.retirar_cancelamento_locacao(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.salvar_regras_cancelamento(UUID, NUMERIC, INTEGER, TEXT[], BOOLEAN) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.solicitar_cancelamento_locacao(UUID, UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.decidir_cancelamento_locacao(UUID, BOOLEAN, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.retirar_cancelamento_locacao(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.salvar_regras_cancelamento(UUID, NUMERIC, INTEGER, TEXT[], BOOLEAN) TO authenticated;

COMMIT;

-- =========================================================
-- CONFERIR: a coluna "certo" deve ser true nas 7 linhas
-- =========================================================

SELECT 'quem aprova (1 pessoa)' AS item,
    count(*)::TEXT AS resultado, count(*) = 1 AS certo
FROM public.locacao_autorizadores WHERE ativo
UNION ALL
SELECT 'tabelas com protecao (4)', count(*)::TEXT, count(*) = 4
FROM pg_class
WHERE relnamespace = 'public'::regnamespace AND relrowsecurity
AND relname IN ('locacao_autorizadores', 'locacao_cancelamento_regras',
    'locacao_cancelamentos', 'locacao_historico')
UNION ALL
SELECT 'regras de acesso (4)', count(*)::TEXT, count(*) = 4
FROM pg_policies
WHERE schemaname = 'public' AND tablename IN ('locacao_autorizadores',
    'locacao_cancelamento_regras', 'locacao_cancelamentos', 'locacao_historico')
UNION ALL
SELECT 'travas (3)', count(*)::TEXT, count(*) = 3
FROM pg_trigger
WHERE tgname IN ('locacoes_trava_cancelamento',
    'locacao_cancelamentos_protegido', 'locacao_historico_protegido')
UNION ALL
SELECT 'cancelamento direto fechado',
    has_function_privilege('authenticated', 'public.cancelar_locacao(uuid, text)', 'EXECUTE')::TEXT,
    NOT has_function_privilege('authenticated', 'public.cancelar_locacao(uuid, text)', 'EXECUTE')
UNION ALL
SELECT 'gravacao direta fechada', g.pode::TEXT, NOT g.pode
FROM (SELECT bool_or(has_table_privilege('authenticated', t, p)) AS pode
      FROM unnest(ARRAY['public.locacao_autorizadores', 'public.locacao_cancelamento_regras',
          'public.locacao_cancelamentos', 'public.locacao_historico']) AS t
      CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) AS p) AS g
UNION ALL
SELECT 'regras de taxa cadastradas', count(*)::TEXT, count(*) >= 1
FROM public.locacao_cancelamento_regras;
