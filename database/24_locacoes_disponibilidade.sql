-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 24: LOCAÇÕES - DISPONIBILIDADE, EXCEÇÕES E ENCERRAMENTO
--
-- Executar no SQL Editor do Supabase DEPOIS do script 23.
-- Pode ser executado de novo: não duplica nem apaga nada.
-- Não há nada para preencher.
-- Se um dia o 09 for executado de novo, execute o 10 e este em
-- seguida (o 09 retira as permissões dos campos mais novos).
--
-- Nenhuma locação existente é alterada ou apagada: os campos
-- novos ficam vazios nelas.
--
-- O que muda:
--   1. locação concluída ou cancelada não ocupa mais o horário;
--      a trava contra duas reservas ao mesmo tempo continua;
--   2. espaço interditado e chave ainda não devolvida impedem
--      nova reserva e nova entrega de chave;
--   3. reserva fora das regras (menos de 24h, depois do início,
--      fora do horário, acima do limite anual) exige justificativa
--      e grava quem autorizou e quando. É o banco que confere;
--   4. horário real da chave e do encerramento, separados do
--      previsto, podendo ser informados depois.
--
--                       Ver   Registrar   Liberar
--                             e interditar interdição
--   administrador       sim   sim         sim
--   zelador             sim   sim         não
--   administracao       sim   não         não
--   limpeza             não   não         não
--
-- O texto do termo, os nomes dos espaços, os valores e os
-- horários NÃO são alterados. Nenhuma multa é aplicada.
-- =========================================================

BEGIN;

-- =========================================================
-- 1. TRAVA DE HORÁRIO: só reservas ativas ocupam o espaço
-- A regra nova é mais estreita que a antiga, por isso nunca
-- conflita com os registros que já existem. Tudo acontece na
-- mesma transação: o sistema não fica sem trava.
-- =========================================================

DO $$
DECLARE
    v_espaco TEXT;
    v_nome TEXT;
BEGIN
    FOREACH v_espaco IN ARRAY ARRAY['gourmet', 'churrasqueira'] LOOP

        v_nome := 'locacoes_sem_conflito_' || v_espaco;

        IF EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = v_nome
            AND conrelid = 'public.locacoes'::regclass
            AND pg_get_constraintdef(oid) LIKE '%em_utilizacao%'
        ) THEN
            CONTINUE;
        END IF;

        EXECUTE format('ALTER TABLE public.locacoes DROP CONSTRAINT IF EXISTS %I', v_nome);

        EXECUTE format(
            'ALTER TABLE public.locacoes ADD CONSTRAINT %I
             EXCLUDE USING gist (
                 condominio_id WITH =,
                 tstzrange(reserva_inicio, reserva_fim) WITH &&
             ) WHERE (%I AND status IN (''aguardando_entrega'', ''em_utilizacao''))',
            v_nome, 'usa_' || v_espaco);

    END LOOP;
END;
$$;

-- =========================================================
-- 2. CAMPOS NOVOS
-- entrega_em e devolucao_em continuam sendo a hora do registro
-- da vistoria; chave_* é a hora real informada.
-- =========================================================

ALTER TABLE public.locacoes
    ADD COLUMN IF NOT EXISTS limite_regulamentar TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS excecao_tipos TEXT[],
    ADD COLUMN IF NOT EXISTS excecao_justificativa TEXT
        CHECK (char_length(excecao_justificativa) <= 500),
    ADD COLUMN IF NOT EXISTS excecao_autorizada_por UUID REFERENCES auth.users(id),
    ADD COLUMN IF NOT EXISTS excecao_autorizada_por_nome TEXT,
    ADD COLUMN IF NOT EXISTS excecao_autorizada_em TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS chave_entregue_em TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS chave_devolvida_em TIMESTAMPTZ;

-- =========================================================
-- 3. INTERDIÇÕES DE ESPAÇO
-- =========================================================

CREATE TABLE IF NOT EXISTS public.locacao_interdicoes (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    condominio_id UUID NOT NULL REFERENCES public.condominios(id),

    -- Gerado no aparelho: evita gravar duas vezes
    id_local UUID NOT NULL UNIQUE,

    espaco TEXT NOT NULL CHECK (espaco IN ('gourmet', 'churrasqueira', 'ambos')),

    motivo TEXT NOT NULL CHECK (char_length(motivo) BETWEEN 3 AND 500),

    inicio TIMESTAMPTZ NOT NULL,

    -- Vazio = até ser liberado
    fim TIMESTAMPTZ,

    criado_por UUID NOT NULL REFERENCES auth.users(id),
    criado_por_nome TEXT NOT NULL,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    liberado_por UUID REFERENCES auth.users(id),
    liberado_por_nome TEXT,
    liberado_em TIMESTAMPTZ,
    liberado_motivo TEXT CHECK (char_length(liberado_motivo) <= 500),

    CHECK (fim IS NULL OR fim > inicio),
    CHECK ((liberado_em IS NULL) = (liberado_por IS NULL))
);

CREATE INDEX IF NOT EXISTS locacao_interdicoes_condominio_idx
ON public.locacao_interdicoes (condominio_id, inicio DESC);

-- =========================================================
-- 4. ENCERRAMENTO REAL DA UTILIZAÇÃO
-- Só acrescenta: o registro mais novo vale e os anteriores
-- continuam guardados.
-- =========================================================

CREATE TABLE IF NOT EXISTS public.locacao_encerramentos (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    condominio_id UUID NOT NULL REFERENCES public.condominios(id),
    locacao_id UUID NOT NULL REFERENCES public.locacoes(id),

    id_local UUID NOT NULL UNIQUE,

    -- false = "Horário de encerramento não verificado"
    verificado BOOLEAN NOT NULL,
    encerrado_em TIMESTAMPTZ,

    -- De onde veio a informação
    origem TEXT CHECK (origem IN ('responsavel', 'colaborador', 'morador')),
    informado_por TEXT CHECK (char_length(informado_por) <= 120),

    -- true / false / vazio = não se sabe
    ultrapassou BOOLEAN,
    limite_regulamentar TIMESTAMPTZ NOT NULL,

    observacoes TEXT CHECK (char_length(observacoes) <= 1000),
    fotos TEXT[] NOT NULL DEFAULT '{}',

    registrado_por UUID NOT NULL REFERENCES auth.users(id),
    registrado_por_nome TEXT NOT NULL,
    registrado_em TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),

    CHECK (verificado = (encerrado_em IS NOT NULL)),
    CHECK (NOT verificado OR origem IS NOT NULL),
    CHECK (cardinality(fotos) <= 6)
);

CREATE INDEX IF NOT EXISTS locacao_encerramentos_locacao_idx
ON public.locacao_encerramentos (locacao_id, registrado_em DESC);

CREATE INDEX IF NOT EXISTS locacao_encerramentos_condominio_idx
ON public.locacao_encerramentos (condominio_id, registrado_em DESC);

-- =========================================================
-- 5. HORÁRIO LIMITE (mesma regra de modules/regras-locacao.js)
-- Segunda a quarta 23h30; quinta a domingo e vésperas de
-- feriado 01h30 do dia seguinte. Sempre no horário de Brasília.
-- =========================================================

CREATE OR REPLACE FUNCTION public.locacoes_feriado(p_dia DATE)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_ano INTEGER := extract(year FROM p_dia);
    a INTEGER := v_ano % 19;
    b INTEGER := v_ano / 100;
    c INTEGER := v_ano % 100;
    h INTEGER;
    l INTEGER;
    m INTEGER;
    v_pascoa DATE;
BEGIN

    IF to_char(p_dia, 'MM-DD') IN ('01-01', '04-21', '05-01', '09-07', '10-12',
        '11-02', '11-15', '11-20', '12-25') THEN
        RETURN TRUE;
    END IF;

    -- Domingo de Páscoa (Meeus / Jones / Butcher)
    h := (19 * a + b - b / 4 - (b - (b + 8) / 25 + 1) / 3 + 15) % 30;
    l := (32 + 2 * (b % 4) + 2 * (c / 4) - h - c % 4) % 7;
    m := (a + 11 * h + 22 * l) / 451;

    v_pascoa := make_date(v_ano, (h + l - 7 * m + 114) / 31, (h + l - 7 * m + 114) % 31 + 1);

    -- Carnaval (2 dias), Sexta-feira Santa e Corpus Christi
    RETURN p_dia - v_pascoa IN (-48, -47, -2, 60);
END;
$$;

CREATE OR REPLACE FUNCTION public.locacoes_limite(p_inicio TIMESTAMPTZ, p_vespera BOOLEAN)
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT CASE
        WHEN extract(dow FROM x.dia) IN (0, 4, 5, 6)
            OR COALESCE(p_vespera, FALSE)
            OR public.locacoes_feriado(x.dia + 1)
        THEN (x.dia + 1 + TIME '01:30') AT TIME ZONE 'America/Sao_Paulo'
        ELSE (x.dia + TIME '23:30') AT TIME ZONE 'America/Sao_Paulo'
    END
    FROM (SELECT (p_inicio AT TIME ZONE 'America/Sao_Paulo')::DATE AS dia) AS x;
$$;

-- Dois espaços se cruzam? ("ambos" cruza com qualquer um)
CREATE OR REPLACE FUNCTION public.locacoes_mesmo_espaco(a TEXT, b TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT a = b OR a = 'ambos' OR b = 'ambos';
$$;

-- Reserva, entrega e interdição do mesmo condomínio: uma por vez
CREATE OR REPLACE FUNCTION public.locacoes_fila(p_condominio UUID)
RETURNS VOID
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
    SELECT pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('locacoes:' || p_condominio::TEXT, 0));
$$;

-- =========================================================
-- 6. AO REGISTRAR A RESERVA
-- Roda depois de locacoes_antes_inserir (scripts 09 e 10).
-- Os avisos são calculados aqui: o que vem do aparelho não vale.
-- =========================================================

CREATE OR REPLACE FUNCTION public.locacoes_regras_inserir()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_tipos TEXT[] := '{}';
    v_local TIMESTAMP;
    v_no_ano INTEGER;
BEGIN

    IF NOT public.tem_perfil(NEW.condominio_id, ARRAY['administrador', 'zelador']) THEN
        RAISE EXCEPTION 'LOCACAO_SEM_PERMISSAO' USING ERRCODE = '42501';
    END IF;

    NEW.chave_entregue_em := NULL;
    NEW.chave_devolvida_em := NULL;
    NEW.excecao_tipos := NULL;
    NEW.excecao_autorizada_por := NULL;
    NEW.excecao_autorizada_por_nome := NULL;
    NEW.excecao_autorizada_em := NULL;
    NEW.excecao_justificativa := NULLIF(btrim(NEW.excecao_justificativa), '');

    -- Datas vazias ou invertidas: recusadas pelas regras da tabela
    IF NEW.reserva_inicio IS NULL OR NEW.reserva_fim IS NULL
       OR NEW.reserva_fim <= NEW.reserva_inicio THEN
        RETURN NEW;
    END IF;

    PERFORM public.locacoes_fila(NEW.condominio_id);

    -- Envio repetido: quem recusa é a chave única (já gravada)
    IF EXISTS (SELECT 1 FROM public.locacoes AS x WHERE x.id_local = NEW.id_local) THEN
        RETURN NEW;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.locacao_interdicoes AS i
        WHERE i.condominio_id = NEW.condominio_id
        AND i.liberado_em IS NULL
        AND public.locacoes_mesmo_espaco(i.espaco, NEW.espaco)
        AND i.inicio < NEW.reserva_fim
        AND COALESCE(i.fim, 'infinity'::TIMESTAMPTZ) > NEW.reserva_inicio
    ) THEN
        RAISE EXCEPTION 'LOCACAO_ESPACO_INTERDITADO: o espaço está interditado no período'
            USING ERRCODE = '23P01';
    END IF;

    -- Chave não devolvida: o espaço segue ocupado até agora
    IF EXISTS (
        SELECT 1 FROM public.locacoes AS x
        WHERE x.condominio_id = NEW.condominio_id
        AND x.status = 'em_utilizacao'
        AND public.locacoes_mesmo_espaco(x.espaco, NEW.espaco)
        AND x.reserva_fim <= now()
        AND x.reserva_inicio < NEW.reserva_fim
        AND NEW.reserva_inicio <= now()
    ) THEN
        RAISE EXCEPTION 'LOCACAO_CHAVE_NAO_DEVOLVIDA: a chave da locação anterior não foi devolvida'
            USING ERRCODE = '23P01';
    END IF;

    v_local := NEW.reserva_inicio AT TIME ZONE 'America/Sao_Paulo';
    NEW.limite_regulamentar := public.locacoes_limite(NEW.reserva_inicio, NEW.vespera_feriado);

    IF NEW.reserva_inicio <= now() THEN
        v_tipos := v_tipos || 'apos_inicio'::TEXT;
    ELSIF NEW.reserva_inicio - now() < INTERVAL '24 hours' THEN
        v_tipos := v_tipos || 'sem_antecedencia'::TEXT;
    END IF;

    IF v_local::TIME < TIME '10:00' THEN
        v_tipos := v_tipos || 'antes_da_abertura'::TEXT;
    END IF;

    IF NEW.reserva_fim > NEW.limite_regulamentar THEN
        v_tipos := v_tipos || 'apos_limite'::TEXT;
    END IF;

    SELECT count(*) INTO v_no_ano
    FROM public.locacoes AS x
    WHERE x.condominio_id = NEW.condominio_id
    AND x.status <> 'cancelada'
    AND lower(btrim(x.unidade)) = lower(btrim(NEW.unidade))
    AND extract(year FROM x.reserva_inicio AT TIME ZONE 'America/Sao_Paulo')
        = extract(year FROM v_local);

    IF v_no_ano >= 6 THEN
        v_tipos := v_tipos || 'limite_anual'::TEXT;
    END IF;

    NEW.sem_antecedencia := v_tipos && ARRAY['sem_antecedencia', 'apos_inicio'];
    NEW.fora_do_horario := v_tipos && ARRAY['antes_da_abertura', 'apos_limite'];
    NEW.acima_limite_anual := 'limite_anual' = ANY (v_tipos);

    IF cardinality(v_tipos) = 0 THEN
        NEW.excecao_justificativa := NULL;
        RETURN NEW;
    END IF;

    IF char_length(COALESCE(NEW.excecao_justificativa, '')) < 3 THEN
        RAISE EXCEPTION 'LOCACAO_JUSTIFICATIVA_OBRIGATORIA: %', array_to_string(v_tipos, ',')
            USING ERRCODE = 'P0001';
    END IF;

    NEW.excecao_tipos := v_tipos;
    NEW.excecao_autorizada_por := auth.uid();
    NEW.excecao_autorizada_por_nome := public.locacoes_nome_usuario(NEW.condominio_id);
    NEW.excecao_autorizada_em := now();

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS locacoes_regras_inserir ON public.locacoes;

CREATE TRIGGER locacoes_regras_inserir
BEFORE INSERT ON public.locacoes
FOR EACH ROW EXECUTE FUNCTION public.locacoes_regras_inserir();

-- Autorização da exceção também no histórico (imutável)

CREATE OR REPLACE FUNCTION public.locacoes_historico_excecao()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN

    INSERT INTO public.locacao_historico
        (condominio_id, locacao_id, acao, detalhes, usuario_id, usuario_nome, criado_em)
    VALUES (NEW.condominio_id, NEW.id, 'reserva_excepcional',
        jsonb_build_object(
            'tipos', NEW.excecao_tipos,
            'justificativa', NEW.excecao_justificativa,
            'reserva_inicio', NEW.reserva_inicio,
            'reserva_fim', NEW.reserva_fim,
            'limite_regulamentar', NEW.limite_regulamentar),
        NEW.excecao_autorizada_por, NEW.excecao_autorizada_por_nome,
        NEW.excecao_autorizada_em);

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS locacoes_historico_excecao ON public.locacoes;

CREATE TRIGGER locacoes_historico_excecao
AFTER INSERT ON public.locacoes
FOR EACH ROW WHEN (NEW.excecao_tipos IS NOT NULL)
EXECUTE FUNCTION public.locacoes_historico_excecao();

-- =========================================================
-- 7. DEPOIS DE REGISTRADA
-- As datas originais não mudam, e a chave só sai com o espaço
-- liberado e sem outra locação com a chave.
-- =========================================================

CREATE OR REPLACE FUNCTION public.locacoes_trava_operacao()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN

    IF (NEW.reserva_inicio, NEW.reserva_fim, NEW.espaco, NEW.condominio_id,
        NEW.limite_regulamentar, NEW.excecao_tipos, NEW.excecao_justificativa,
        NEW.excecao_autorizada_por, NEW.excecao_autorizada_em, NEW.criado_em)
       IS DISTINCT FROM
       (OLD.reserva_inicio, OLD.reserva_fim, OLD.espaco, OLD.condominio_id,
        OLD.limite_regulamentar, OLD.excecao_tipos, OLD.excecao_justificativa,
        OLD.excecao_autorizada_por, OLD.excecao_autorizada_em, OLD.criado_em) THEN
        RAISE EXCEPTION 'LOCACAO_DADOS_ORIGINAIS: os dados originais da reserva não podem ser alterados'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.status = 'em_utilizacao' AND OLD.status <> 'em_utilizacao' THEN

        PERFORM public.locacoes_fila(NEW.condominio_id);

        IF EXISTS (
            SELECT 1 FROM public.locacao_interdicoes AS i
            WHERE i.condominio_id = NEW.condominio_id
            AND i.liberado_em IS NULL
            AND public.locacoes_mesmo_espaco(i.espaco, NEW.espaco)
            AND i.inicio <= now()
            AND COALESCE(i.fim, 'infinity'::TIMESTAMPTZ) > now()
        ) THEN
            RAISE EXCEPTION 'LOCACAO_ESPACO_INTERDITADO: o espaço está interditado'
                USING ERRCODE = 'P0001';
        END IF;

        IF EXISTS (
            SELECT 1 FROM public.locacoes AS x
            WHERE x.condominio_id = NEW.condominio_id
            AND x.id <> NEW.id
            AND x.status = 'em_utilizacao'
            AND public.locacoes_mesmo_espaco(x.espaco, NEW.espaco)
        ) THEN
            RAISE EXCEPTION 'LOCACAO_CHAVE_NAO_DEVOLVIDA: a chave da locação anterior não foi devolvida'
                USING ERRCODE = 'P0001';
        END IF;

    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS locacoes_trava_operacao ON public.locacoes;

CREATE TRIGGER locacoes_trava_operacao
BEFORE UPDATE ON public.locacoes
FOR EACH ROW EXECUTE FUNCTION public.locacoes_trava_operacao();

-- Encerramentos: nunca alterados nem apagados (função do 23)

DROP TRIGGER IF EXISTS locacao_encerramentos_protegido ON public.locacao_encerramentos;

CREATE TRIGGER locacao_encerramentos_protegido
BEFORE UPDATE OR DELETE ON public.locacao_encerramentos
FOR EACH ROW EXECUTE FUNCTION public.locacao_registro_protegido();

-- Interdições: só podem ser liberadas, uma vez

CREATE OR REPLACE FUNCTION public.locacao_interdicao_protegida()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN

    IF TG_OP = 'UPDATE' AND OLD.liberado_em IS NULL
       AND (to_jsonb(NEW) - ARRAY['liberado_por', 'liberado_por_nome', 'liberado_em', 'liberado_motivo'])
         = (to_jsonb(OLD) - ARRAY['liberado_por', 'liberado_por_nome', 'liberado_em', 'liberado_motivo'])
    THEN
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'LOCACAO_HISTORICO_PROTEGIDO: a interdição não pode ser alterada nem apagada'
        USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS locacao_interdicoes_protegida ON public.locacao_interdicoes;

CREATE TRIGGER locacao_interdicoes_protegida
BEFORE UPDATE OR DELETE ON public.locacao_interdicoes
FOR EACH ROW EXECUTE FUNCTION public.locacao_interdicao_protegida();

-- =========================================================
-- 8. INTERDITAR E LIBERAR
-- =========================================================

CREATE OR REPLACE FUNCTION public.interditar_espaco_locacao(
    p_condominio UUID,
    p_id_local UUID,
    p_espaco TEXT,
    p_motivo TEXT,
    p_inicio TIMESTAMPTZ DEFAULT NULL,
    p_fim TIMESTAMPTZ DEFAULT NULL
)
RETURNS public.locacao_interdicoes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    i public.locacao_interdicoes;
    v_motivo TEXT := left(btrim(COALESCE(p_motivo, '')), 500);
BEGIN

    IF NOT public.tem_perfil(p_condominio, ARRAY['administrador', 'zelador']) THEN
        RAISE EXCEPTION 'LOCACAO_SEM_PERMISSAO' USING ERRCODE = '42501';
    END IF;

    PERFORM public.locacoes_fila(p_condominio);

    SELECT * INTO i FROM public.locacao_interdicoes
    WHERE id_local = p_id_local AND condominio_id = p_condominio;

    IF i.id IS NOT NULL THEN RETURN i; END IF;

    IF char_length(v_motivo) < 3 THEN
        RAISE EXCEPTION 'LOCACAO_MOTIVO_OBRIGATORIO' USING ERRCODE = '22023';
    END IF;

    IF p_fim IS NOT NULL AND p_fim <= greatest(COALESCE(p_inicio, now()), now()) THEN
        RAISE EXCEPTION 'LOCACAO_PERIODO_INVALIDO' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.locacao_interdicoes (condominio_id, id_local, espaco, motivo,
        inicio, fim, criado_por, criado_por_nome)
    VALUES (p_condominio, p_id_local, p_espaco, v_motivo,
        COALESCE(p_inicio, now()), p_fim, auth.uid(),
        public.locacoes_nome_usuario(p_condominio))
    RETURNING * INTO i;

    INSERT INTO public.locacao_historico
        (condominio_id, acao, detalhes, usuario_id, usuario_nome)
    VALUES (i.condominio_id, 'espaco_interditado',
        jsonb_build_object('interdicao_id', i.id, 'espaco', i.espaco,
            'motivo', i.motivo, 'inicio', i.inicio, 'fim', i.fim),
        i.criado_por, i.criado_por_nome);

    RETURN i;
END;
$$;

CREATE OR REPLACE FUNCTION public.liberar_espaco_locacao(
    p_interdicao UUID,
    p_motivo TEXT
)
RETURNS public.locacao_interdicoes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    i public.locacao_interdicoes;
    v_motivo TEXT := left(btrim(COALESCE(p_motivo, '')), 500);
BEGIN

    SELECT * INTO i FROM public.locacao_interdicoes WHERE id = p_interdicao FOR UPDATE;

    IF i.id IS NULL
       OR NOT public.tem_perfil(i.condominio_id, ARRAY['administrador']) THEN
        RAISE EXCEPTION 'LOCACAO_SEM_PERMISSAO' USING ERRCODE = '42501';
    END IF;

    -- Já liberado: mantém o primeiro registro
    IF i.liberado_em IS NOT NULL THEN RETURN i; END IF;

    IF char_length(v_motivo) < 3 THEN
        RAISE EXCEPTION 'LOCACAO_MOTIVO_OBRIGATORIO' USING ERRCODE = '22023';
    END IF;

    UPDATE public.locacao_interdicoes SET
        liberado_por = auth.uid(),
        liberado_por_nome = public.locacoes_nome_usuario(i.condominio_id),
        liberado_em = now(),
        liberado_motivo = v_motivo
    WHERE id = i.id
    RETURNING * INTO i;

    INSERT INTO public.locacao_historico
        (condominio_id, acao, detalhes, usuario_id, usuario_nome)
    VALUES (i.condominio_id, 'espaco_liberado',
        jsonb_build_object('interdicao_id', i.id, 'espaco', i.espaco, 'motivo', i.liberado_motivo),
        i.liberado_por, i.liberado_por_nome);

    RETURN i;
END;
$$;

-- =========================================================
-- 9. ENCERRAMENTO REAL (na devolução, antes ou depois dela)
-- p_dados: id_local, verificado, encerrado_em, origem,
-- informado_por, ultrapassou, observacoes, fotos
-- =========================================================

CREATE OR REPLACE FUNCTION public.registrar_encerramento_locacao(
    p_locacao UUID,
    p_dados JSONB
)
RETURNS public.locacao_encerramentos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    l public.locacoes;
    e public.locacao_encerramentos;
    v_id_local UUID := (p_dados ->> 'id_local')::UUID;
    v_verificado BOOLEAN := COALESCE((p_dados ->> 'verificado')::BOOLEAN, FALSE);
    v_fim TIMESTAMPTZ := (p_dados ->> 'encerrado_em')::TIMESTAMPTZ;
    v_origem TEXT := NULLIF(p_dados ->> 'origem', '');
    v_informado TEXT := left(NULLIF(btrim(p_dados ->> 'informado_por'), ''), 120);
    v_limite TIMESTAMPTZ;
    v_fotos TEXT[];
BEGIN

    SELECT * INTO l FROM public.locacoes WHERE id = p_locacao FOR UPDATE;

    IF l.id IS NULL
       OR NOT public.tem_perfil(l.condominio_id, ARRAY['administrador', 'zelador']) THEN
        RAISE EXCEPTION 'LOCACAO_SEM_PERMISSAO' USING ERRCODE = '42501';
    END IF;

    -- Envio repetido: devolve o que já foi gravado
    SELECT * INTO e FROM public.locacao_encerramentos
    WHERE id_local = v_id_local AND locacao_id = l.id;

    IF e.id IS NOT NULL THEN RETURN e; END IF;

    IF l.status NOT IN ('em_utilizacao', 'finalizada', 'finalizada_irregular') THEN
        RAISE EXCEPTION 'LOCACAO_ETAPA_INVALIDA: o encerramento só vem depois da entrega'
            USING ERRCODE = 'P0001';
    END IF;

    IF v_verificado AND (
        v_fim IS NULL OR v_origem IS NULL
        OR v_fim < date_trunc('minute', least(l.reserva_inicio,
            COALESCE(l.chave_entregue_em, l.entrega_em)))
        OR v_fim > now() + INTERVAL '1 minute'
        OR v_fim > date_trunc('minute', COALESCE(l.chave_devolvida_em, l.devolucao_em,
            'infinity'::TIMESTAMPTZ)) + INTERVAL '1 minute'
    ) THEN
        RAISE EXCEPTION 'LOCACAO_ENCERRAMENTO_INVALIDO' USING ERRCODE = '22023';
    END IF;

    IF v_origem = 'colaborador' AND char_length(COALESCE(v_informado, '')) < 2 THEN
        RAISE EXCEPTION 'LOCACAO_ORIGEM_OBRIGATORIA' USING ERRCODE = '22023';
    END IF;

    SELECT COALESCE(array_agg(f), '{}') INTO v_fotos
    FROM jsonb_array_elements_text(COALESCE(p_dados -> 'fotos', '[]'::JSONB)) AS f;

    -- Só fotos deste registro, na pasta privada do condomínio
    IF EXISTS (
        SELECT 1 FROM unnest(v_fotos) AS f
        WHERE f !~ ('^' || l.condominio_id || '/' || v_id_local || '/[0-9]{2}-[1-6]\.jpg$')
    ) THEN
        RAISE EXCEPTION 'LOCACAO_FOTO_INVALIDA' USING ERRCODE = '22023';
    END IF;

    v_limite := COALESCE(l.limite_regulamentar,
        public.locacoes_limite(l.reserva_inicio, l.vespera_feriado));

    INSERT INTO public.locacao_encerramentos (condominio_id, locacao_id, id_local,
        verificado, encerrado_em, origem, informado_por, ultrapassou,
        limite_regulamentar, observacoes, fotos, registrado_por, registrado_por_nome)
    VALUES (l.condominio_id, l.id, v_id_local,
        v_verificado,
        CASE WHEN v_verificado THEN v_fim END,
        v_origem, v_informado,
        -- Com a hora conhecida, quem decide é a comparação
        CASE WHEN v_verificado THEN v_fim > v_limite
            ELSE (p_dados ->> 'ultrapassou')::BOOLEAN END,
        v_limite,
        left(NULLIF(btrim(p_dados ->> 'observacoes'), ''), 1000),
        v_fotos, auth.uid(), public.locacoes_nome_usuario(l.condominio_id))
    RETURNING * INTO e;

    INSERT INTO public.locacao_historico
        (condominio_id, locacao_id, acao, detalhes, usuario_id, usuario_nome)
    VALUES (e.condominio_id, e.locacao_id, 'encerramento_registrado',
        jsonb_build_object('encerramento_id', e.id, 'verificado', e.verificado,
            'encerrado_em', e.encerrado_em, 'origem', e.origem,
            'ultrapassou', e.ultrapassou),
        e.registrado_por, e.registrado_por_nome);

    RETURN e;
END;
$$;

-- =========================================================
-- 10. ENTREGA E DEVOLUÇÃO COM A HORA REAL DA CHAVE
-- Usam as funções já existentes, na mesma transação. Hora vazia
-- = não informada (nunca é inventada).
-- =========================================================

CREATE OR REPLACE FUNCTION public.entregar_chave_locacao(
    p_locacao UUID,
    p_itens JSONB,
    p_obs TEXT,
    p_chave_em TIMESTAMPTZ
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_status TEXT;
    l public.locacoes;
BEGIN

    v_status := public.registrar_entrega_locacao(p_locacao, p_itens, p_obs);

    SELECT * INTO l FROM public.locacoes WHERE id = p_locacao;

    IF p_chave_em > now() + INTERVAL '1 minute'
       OR p_chave_em < l.reserva_inicio - INTERVAL '1 day' THEN
        RAISE EXCEPTION 'LOCACAO_HORA_CHAVE_INVALIDA' USING ERRCODE = '22023';
    END IF;

    UPDATE public.locacoes SET chave_entregue_em = p_chave_em WHERE id = p_locacao;

    RETURN v_status;
END;
$$;

CREATE OR REPLACE FUNCTION public.concluir_devolucao_locacao(
    p_locacao UUID,
    p_itens JSONB,
    p_obs TEXT,
    p_chamado UUID,
    p_chave_em TIMESTAMPTZ,
    p_encerramento JSONB DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_status TEXT;
    l public.locacoes;
BEGIN

    v_status := public.registrar_devolucao_locacao(p_locacao, p_itens, p_obs, p_chamado);

    SELECT * INTO l FROM public.locacoes WHERE id = p_locacao;

    IF p_chave_em > now() + INTERVAL '1 minute'
       OR p_chave_em < date_trunc('minute', COALESCE(l.chave_entregue_em, l.entrega_em)) THEN
        RAISE EXCEPTION 'LOCACAO_HORA_CHAVE_INVALIDA' USING ERRCODE = '22023';
    END IF;

    UPDATE public.locacoes SET chave_devolvida_em = p_chave_em WHERE id = p_locacao;

    IF p_encerramento IS NOT NULL THEN
        PERFORM public.registrar_encerramento_locacao(p_locacao, p_encerramento);
    END IF;

    RETURN v_status;
END;
$$;

-- =========================================================
-- 11. PERMISSÕES E RLS
-- As tabelas novas são só de leitura: toda gravação passa pelas
-- funções acima, que conferem quem está conectado.
-- =========================================================

GRANT INSERT (excecao_justificativa) ON public.locacoes TO authenticated;

ALTER TABLE public.locacao_interdicoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.locacao_encerramentos ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.locacao_interdicoes FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.locacao_encerramentos FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.locacao_interdicoes TO authenticated;
GRANT SELECT ON public.locacao_encerramentos TO authenticated;

DROP POLICY IF EXISTS "Visualizar interdicoes" ON public.locacao_interdicoes;

CREATE POLICY "Visualizar interdicoes"
ON public.locacao_interdicoes FOR SELECT TO authenticated
USING (public.tem_perfil(condominio_id, ARRAY[
    'administrador', 'zelador', 'administracao'
]));

DROP POLICY IF EXISTS "Visualizar encerramentos" ON public.locacao_encerramentos;

CREATE POLICY "Visualizar encerramentos"
ON public.locacao_encerramentos FOR SELECT TO authenticated
USING (public.tem_perfil(condominio_id, ARRAY[
    'administrador', 'zelador', 'administracao'
]));

-- Uso interno do banco
REVOKE ALL ON FUNCTION public.locacoes_feriado(DATE) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacoes_limite(TIMESTAMPTZ, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacoes_mesmo_espaco(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacoes_fila(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacoes_regras_inserir() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacoes_historico_excecao() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacoes_trava_operacao() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacao_interdicao_protegida() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.interditar_espaco_locacao(UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.liberar_espaco_locacao(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.registrar_encerramento_locacao(UUID, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.entregar_chave_locacao(UUID, JSONB, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.concluir_devolucao_locacao(UUID, JSONB, TEXT, UUID, TIMESTAMPTZ, JSONB) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.interditar_espaco_locacao(UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;
GRANT EXECUTE ON FUNCTION public.liberar_espaco_locacao(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_encerramento_locacao(UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.entregar_chave_locacao(UUID, JSONB, TEXT, TIMESTAMPTZ) TO authenticated;
GRANT EXECUTE ON FUNCTION public.concluir_devolucao_locacao(UUID, JSONB, TEXT, UUID, TIMESTAMPTZ, JSONB) TO authenticated;

COMMIT;

-- =========================================================
-- CONFERIR: a coluna "certo" deve ser true nas 8 linhas
-- =========================================================

SELECT 'travas de horario so com reservas ativas (2)' AS item,
    count(*)::TEXT AS resultado, count(*) = 2 AS certo
FROM pg_constraint
WHERE conname IN ('locacoes_sem_conflito_gourmet', 'locacoes_sem_conflito_churrasqueira')
AND convalidated
AND pg_get_constraintdef(oid) LIKE '%aguardando_entrega%em_utilizacao%'
AND pg_get_constraintdef(oid) NOT LIKE '%cancelada%'
UNION ALL
SELECT 'campos novos em locacoes (8)', count(*)::TEXT, count(*) = 8
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'locacoes'
AND column_name IN ('limite_regulamentar', 'excecao_tipos', 'excecao_justificativa',
    'excecao_autorizada_por', 'excecao_autorizada_por_nome', 'excecao_autorizada_em',
    'chave_entregue_em', 'chave_devolvida_em')
UNION ALL
SELECT 'tabelas com protecao (2)', count(*)::TEXT, count(*) = 2
FROM pg_class
WHERE relnamespace = 'public'::regnamespace AND relrowsecurity
AND relname IN ('locacao_interdicoes', 'locacao_encerramentos')
UNION ALL
SELECT 'regras de acesso (2)', count(*)::TEXT, count(*) = 2
FROM pg_policies
WHERE schemaname = 'public' AND tablename IN ('locacao_interdicoes', 'locacao_encerramentos')
UNION ALL
SELECT 'gatilhos (5)', count(*)::TEXT, count(*) = 5
FROM pg_trigger
WHERE tgname IN ('locacoes_regras_inserir', 'locacoes_historico_excecao',
    'locacoes_trava_operacao', 'locacao_encerramentos_protegido',
    'locacao_interdicoes_protegida')
UNION ALL
SELECT 'gravacao direta fechada', g.pode::TEXT, NOT g.pode
FROM (SELECT bool_or(has_table_privilege('authenticated', t, p)) AS pode
      FROM unnest(ARRAY['public.locacao_interdicoes', 'public.locacao_encerramentos']) AS t
      CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) AS p) AS g
UNION ALL
SELECT 'sem login nao executa', g.pode::TEXT, NOT g.pode
FROM (SELECT bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')) AS pode
      FROM pg_proc AS p
      WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('interditar_espaco_locacao', 'liberar_espaco_locacao',
          'registrar_encerramento_locacao', 'entregar_chave_locacao',
          'concluir_devolucao_locacao')) AS g
UNION ALL
SELECT 'limite na virada do ano (02/01/2027 01:30)',
    to_char(public.locacoes_limite('2027-01-01 10:00-03', FALSE)
        AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI'),
    public.locacoes_limite('2027-01-01 10:00-03', FALSE) = '2027-01-02 01:30-03'::TIMESTAMPTZ;
