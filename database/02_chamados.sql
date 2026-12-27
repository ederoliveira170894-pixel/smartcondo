
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 02: PERFIS DA EQUIPE, EQUIPAMENTOS, CHAMADOS
--     E HISTÓRICO DE ATUALIZAÇÕES (TROCA DE PLANTÃO)
--
-- Executar no SQL Editor do Supabase DEPOIS de seguranca.sql
-- =========================================================

BEGIN;

-- =========================================================
-- 1. PERFIS DA EQUIPE
--   administrador  → acesso total (inclui cadastro de equipamentos)
--   zelador        → abre, atualiza, muda status e conclui chamados
--   administracao  → vê tudo e comenta (sem mudar status)
--   limpeza        → vê e abre chamados (sempre como Pendente)
--   terceirizado   → reservado para uso futuro (sem acesso)
-- =========================================================

ALTER TABLE public.membros
DROP CONSTRAINT IF EXISTS membros_perfil_check;

ALTER TABLE public.membros
ADD CONSTRAINT membros_perfil_check CHECK (
    perfil IN (
        'administrador',
        'zelador',
        'administracao',
        'limpeza',
        'terceirizado'
    )
);

-- =========================================================
-- 2. FUNÇÃO DE PERMISSÃO
-- Verifica se o usuário conectado tem um dos perfis
-- informados no condomínio (vínculo e condomínio ativos).
-- =========================================================

CREATE OR REPLACE FUNCTION public.tem_perfil(
    p_condominio UUID,
    p_perfis TEXT[]
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.membros AS m
        JOIN public.condominios AS c ON c.id = m.condominio_id
        WHERE m.condominio_id = p_condominio
        AND m.user_id = (SELECT auth.uid())
        AND m.ativo = TRUE
        AND c.ativo = TRUE
        AND m.perfil = ANY (p_perfis)
    );
$$;

REVOKE ALL ON FUNCTION public.tem_perfil(UUID, TEXT[])
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.tem_perfil(UUID, TEXT[])
TO authenticated;

-- =========================================================
-- 3. EQUIPAMENTOS
-- Lista fixa (ex.: Elevador Social 2) para a busca
-- funcionar sempre com o mesmo nome.
-- =========================================================

CREATE TABLE public.equipamentos (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    condominio_id UUID NOT NULL
        REFERENCES public.condominios(id) ON DELETE CASCADE,

    nome TEXT NOT NULL CHECK (char_length(nome) BETWEEN 1 AND 100),

    categoria TEXT NOT NULL CHECK (
        categoria IN (
            'eletrica', 'hidraulica', 'elevadores', 'piscina',
            'climatizacao', 'cftv', 'bombas', 'civil', 'outros'
        )
    ),

    ativo BOOLEAN NOT NULL DEFAULT TRUE,

    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    UNIQUE (condominio_id, nome),

    -- Permite garantir que o chamado use equipamento
    -- do mesmo condomínio
    UNIQUE (id, condominio_id)
);

-- =========================================================
-- 4. CHAMADOS
-- O serviço em si (ex.: TKE avaliou o Elevador Social 2).
-- =========================================================

CREATE TABLE public.chamados (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    condominio_id UUID NOT NULL
        REFERENCES public.condominios(id) ON DELETE CASCADE,

    equipamento_id UUID,

    titulo TEXT NOT NULL CHECK (char_length(titulo) BETWEEN 1 AND 150),

    local TEXT NOT NULL CHECK (char_length(local) BETWEEN 1 AND 150),

    categoria TEXT NOT NULL CHECK (
        categoria IN (
            'eletrica', 'hidraulica', 'elevadores', 'piscina',
            'climatizacao', 'cftv', 'bombas', 'civil', 'outros'
        )
    ),

    prioridade TEXT NOT NULL DEFAULT 'media' CHECK (
        prioridade IN ('baixa', 'media', 'alta', 'urgente')
    ),

    status TEXT NOT NULL DEFAULT 'pendente' CHECK (
        status IN (
            'pendente', 'andamento', 'aguardando_peca',
            'aguardando_retorno', 'concluida'
        )
    ),

    empresa TEXT CHECK (char_length(empresa) <= 150),

    descricao TEXT NOT NULL CHECK (char_length(descricao) BETWEEN 1 AND 5000),

    criado_por UUID NOT NULL REFERENCES auth.users(id),

    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    concluido_em TIMESTAMPTZ,

    UNIQUE (id, condominio_id),

    FOREIGN KEY (equipamento_id, condominio_id)
        REFERENCES public.equipamentos(id, condominio_id)
);

-- =========================================================
-- 5. HISTÓRICO DE ATUALIZAÇÕES
-- Cada oficial registra a sua parte com o próprio login.
-- Registros não podem ser alterados nem apagados.
-- =========================================================

CREATE TABLE public.chamado_atualizacoes (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    chamado_id UUID NOT NULL,

    condominio_id UUID NOT NULL,

    autor_id UUID NOT NULL REFERENCES auth.users(id),

    autor_nome TEXT NOT NULL,

    texto TEXT NOT NULL CHECK (char_length(texto) BETWEEN 1 AND 5000),

    status_anterior TEXT,

    status_novo TEXT CHECK (
        status_novo IN (
            'pendente', 'andamento', 'aguardando_peca',
            'aguardando_retorno', 'concluida'
        )
    ),

    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),

    FOREIGN KEY (chamado_id, condominio_id)
        REFERENCES public.chamados(id, condominio_id)
        ON DELETE CASCADE
);

-- =========================================================
-- 6. ÍNDICES (BUSCA RÁPIDA)
-- =========================================================

CREATE INDEX equipamentos_condominio_idx
ON public.equipamentos (condominio_id, nome);

CREATE INDEX chamados_condominio_data_idx
ON public.chamados (condominio_id, criado_em DESC);

CREATE INDEX chamados_condominio_status_idx
ON public.chamados (condominio_id, status);

CREATE INDEX chamados_equipamento_idx
ON public.chamados (equipamento_id);

CREATE INDEX atualizacoes_chamado_idx
ON public.chamado_atualizacoes (chamado_id, criado_em);

-- =========================================================
-- 7. AUTOMAÇÕES
-- =========================================================

-- Ao abrir um chamado: registra autor e datas

CREATE OR REPLACE FUNCTION public.chamados_antes_inserir()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.criado_por := auth.uid();
    NEW.criado_em := now();
    NEW.atualizado_em := now();
    NEW.concluido_em := CASE
        WHEN NEW.status = 'concluida' THEN now()
    END;
    RETURN NEW;
END;
$$;

CREATE TRIGGER chamados_antes_inserir
BEFORE INSERT ON public.chamados
FOR EACH ROW EXECUTE FUNCTION public.chamados_antes_inserir();

-- Após abrir um chamado: cria o primeiro registro do histórico

CREATE OR REPLACE FUNCTION public.chamados_apos_inserir()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.chamado_atualizacoes
        (chamado_id, condominio_id, texto, status_novo)
    VALUES
        (NEW.id, NEW.condominio_id, 'Chamado aberto', NEW.status);
    RETURN NULL;
END;
$$;

CREATE TRIGGER chamados_apos_inserir
AFTER INSERT ON public.chamados
FOR EACH ROW EXECUTE FUNCTION public.chamados_apos_inserir();

-- Ao editar um chamado: atualiza a data da última alteração

CREATE OR REPLACE FUNCTION public.chamados_antes_atualizar()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.atualizado_em := now();
    RETURN NEW;
END;
$$;

CREATE TRIGGER chamados_antes_atualizar
BEFORE UPDATE ON public.chamados
FOR EACH ROW EXECUTE FUNCTION public.chamados_antes_atualizar();

-- Ao registrar uma atualização: grava quem fez, quando,
-- e o status que o chamado tinha antes

CREATE OR REPLACE FUNCTION public.atualizacoes_antes_inserir()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    NEW.autor_id := auth.uid();
    NEW.criado_em := now();

    SELECT m.nome INTO NEW.autor_nome
    FROM public.membros AS m
    WHERE m.user_id = NEW.autor_id
    AND m.condominio_id = NEW.condominio_id;

    NEW.autor_nome := COALESCE(NEW.autor_nome, 'Usuário');

    NEW.status_anterior := NULL;

    -- Status anterior só é gravado quando há mudança de status
    -- (comentários não alteram o status)

    IF NEW.status_novo IS NOT NULL THEN

        SELECT c.status INTO NEW.status_anterior
        FROM public.chamados AS c
        WHERE c.id = NEW.chamado_id
        AND c.condominio_id = NEW.condominio_id
        FOR UPDATE;

    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER atualizacoes_antes_inserir
BEFORE INSERT ON public.chamado_atualizacoes
FOR EACH ROW EXECUTE FUNCTION public.atualizacoes_antes_inserir();

-- Após registrar uma atualização: aplica o novo status
-- ao chamado (o status só muda pelo histórico)

CREATE OR REPLACE FUNCTION public.atualizacoes_apos_inserir()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.chamados AS c
    SET
        status = COALESCE(NEW.status_novo, c.status),
        concluido_em = CASE
            WHEN COALESCE(NEW.status_novo, c.status) = 'concluida'
                THEN COALESCE(c.concluido_em, now())
            ELSE NULL
        END
    WHERE c.id = NEW.chamado_id
    AND c.condominio_id = NEW.condominio_id;

    RETURN NULL;
END;
$$;

CREATE TRIGGER atualizacoes_apos_inserir
AFTER INSERT ON public.chamado_atualizacoes
FOR EACH ROW EXECUTE FUNCTION public.atualizacoes_apos_inserir();

-- =========================================================
-- 8. ATIVAÇÃO DO RLS
-- =========================================================

ALTER TABLE public.equipamentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chamados ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chamado_atualizacoes ENABLE ROW LEVEL SECURITY;

-- =========================================================
-- 9. PERMISSÕES (APENAS O NECESSÁRIO)
-- =========================================================

REVOKE ALL ON public.equipamentos FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.chamados FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.chamado_atualizacoes FROM PUBLIC, anon, authenticated;

-- Equipamentos

GRANT SELECT ON public.equipamentos TO authenticated;

GRANT INSERT (condominio_id, nome, categoria)
ON public.equipamentos TO authenticated;

GRANT UPDATE (nome, categoria, ativo)
ON public.equipamentos TO authenticated;

-- Chamados (o status NÃO pode ser alterado diretamente:
-- muda somente por uma atualização no histórico)

GRANT SELECT ON public.chamados TO authenticated;

GRANT INSERT (
    condominio_id, equipamento_id, titulo, local, categoria,
    prioridade, status, empresa, descricao
) ON public.chamados TO authenticated;

GRANT UPDATE (
    equipamento_id, titulo, local, categoria,
    prioridade, empresa, descricao
) ON public.chamados TO authenticated;

-- Histórico (somente inclusão: nada é editado ou apagado)

GRANT SELECT ON public.chamado_atualizacoes TO authenticated;

GRANT INSERT (chamado_id, condominio_id, texto, status_novo)
ON public.chamado_atualizacoes TO authenticated;

-- =========================================================
-- 10. POLÍTICAS DE SEGURANÇA
--
--                      Ver   Abrir   Editar/Status   Comentar
--   administrador      sim   sim     sim             sim
--   zelador            sim   sim     sim             sim
--   administracao      sim   não     não             sim
--   limpeza            sim   sim*    não             não
--   (* sempre com status Pendente)
--
-- Equipamentos: cadastrados somente pelo administrador
-- =========================================================

-- Equipamentos

CREATE POLICY "Visualizar equipamentos"
ON public.equipamentos FOR SELECT TO authenticated
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'zelador', 'administracao', 'limpeza'
    ])
);

CREATE POLICY "Cadastrar equipamentos"
ON public.equipamentos FOR INSERT TO authenticated
WITH CHECK (
    public.tem_perfil(condominio_id, ARRAY['administrador'])
);

CREATE POLICY "Editar equipamentos"
ON public.equipamentos FOR UPDATE TO authenticated
USING (
    public.tem_perfil(condominio_id, ARRAY['administrador'])
)
WITH CHECK (
    public.tem_perfil(condominio_id, ARRAY['administrador'])
);

-- Chamados

CREATE POLICY "Visualizar chamados"
ON public.chamados FOR SELECT TO authenticated
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'zelador', 'administracao', 'limpeza'
    ])
);

CREATE POLICY "Abrir chamados"
ON public.chamados FOR INSERT TO authenticated
WITH CHECK (
    public.tem_perfil(condominio_id, ARRAY['administrador', 'zelador'])
    OR (
        status = 'pendente'
        AND public.tem_perfil(condominio_id, ARRAY['limpeza'])
    )
);

CREATE POLICY "Editar chamados"
ON public.chamados FOR UPDATE TO authenticated
USING (
    public.tem_perfil(condominio_id, ARRAY['administrador', 'zelador'])
)
WITH CHECK (
    public.tem_perfil(condominio_id, ARRAY['administrador', 'zelador'])
);

-- Histórico

CREATE POLICY "Visualizar historico"
ON public.chamado_atualizacoes FOR SELECT TO authenticated
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'zelador', 'administracao', 'limpeza'
    ])
);

CREATE POLICY "Registrar atualizacao"
ON public.chamado_atualizacoes FOR INSERT TO authenticated
WITH CHECK (
    autor_id = (SELECT auth.uid())
    AND (
        public.tem_perfil(condominio_id, ARRAY['administrador', 'zelador'])
        OR (
            -- Administração apenas comenta, sem mudar status
            status_novo IS NULL
            AND public.tem_perfil(condominio_id, ARRAY['administracao'])
        )
    )
);

COMMIT;
