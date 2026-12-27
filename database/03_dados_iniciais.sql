
-- =========================================================
-- SMARTCONDO - 03: DADOS INICIAIS
-- Executar DEPOIS de 02_chamados.sql
--
-- ANTES DE EXECUTAR:
--   1. Crie as contas em Authentication > Users > Add user
--      (marque "Auto Confirm User").
--   2. Preencha abaixo o nome do condomínio e, na lista da
--      equipe, o e-mail e o nome de cada pessoa.
--      Quem ainda não tiver conta é ignorado: rode o script
--      de novo depois de criar a conta.
-- =========================================================

DO $$
DECLARE

    -- >>> PREENCHA AQUI <<<
    v_nome_condominio TEXT := 'Nome do Condomínio';

    v_condominio UUID;
    v_pessoa RECORD;

BEGIN

    -- CONDOMÍNIO (cria se ainda não existir)

    SELECT id INTO v_condominio
    FROM public.condominios
    WHERE nome = v_nome_condominio;

    IF v_condominio IS NULL THEN

        INSERT INTO public.condominios (nome)
        VALUES (v_nome_condominio)
        RETURNING id INTO v_condominio;

    END IF;

    -- ELEVADORES (4 sociais + 1 de carga)

    INSERT INTO public.equipamentos (condominio_id, nome, categoria)
    VALUES
        (v_condominio, 'Elevador Social 1', 'elevadores'),
        (v_condominio, 'Elevador Social 2', 'elevadores'),
        (v_condominio, 'Elevador Social 3', 'elevadores'),
        (v_condominio, 'Elevador Social 4', 'elevadores'),
        (v_condominio, 'Elevador de Carga', 'elevadores')
    ON CONFLICT (condominio_id, nome) DO NOTHING;

    -- EQUIPE
    -- >>> PREENCHA OS E-MAILS E NOMES <<<

    FOR v_pessoa IN
        SELECT p.email, p.nome, p.perfil, u.id AS user_id
        FROM (
            VALUES
                ('email.eder@exemplo.com',          'Eder',          'administrador'),
                ('email.vando@exemplo.com',         'Vando',         'zelador'),
                ('email.administracao@exemplo.com', 'Administração', 'administracao'),
                ('email.limpeza@exemplo.com',       'Encarregada de limpeza', 'limpeza')
        ) AS p (email, nome, perfil)
        LEFT JOIN auth.users AS u
            ON lower(u.email) = lower(p.email)
    LOOP

        IF v_pessoa.user_id IS NULL THEN

            RAISE WARNING 'Conta não encontrada (ignorada): %',
                v_pessoa.email;

            CONTINUE;

        END IF;

        INSERT INTO public.membros
            (user_id, condominio_id, nome, perfil, ativo)
        VALUES
            (v_pessoa.user_id, v_condominio,
             v_pessoa.nome, v_pessoa.perfil, TRUE)
        ON CONFLICT (user_id, condominio_id) DO UPDATE
        SET nome = EXCLUDED.nome,
            perfil = EXCLUDED.perfil,
            ativo = TRUE;

    END LOOP;

END $$;

-- CONFERIR O RESULTADO

SELECT
    c.nome AS condominio,
    m.nome,
    m.perfil,
    u.email
FROM public.membros AS m
JOIN public.condominios AS c ON c.id = m.condominio_id
JOIN auth.users AS u ON u.id = m.user_id
ORDER BY m.perfil;
