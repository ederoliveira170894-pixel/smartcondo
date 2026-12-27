
-- =========================================================
-- SMARTCONDO - 00: DIAGNÓSTICO DO BANCO (SOMENTE LEITURA)
--
-- Não altera nada. Pode ser executado quantas vezes quiser,
-- antes e depois de cada script.
-- Compare as colunas "resultado" e "esperado".
-- =========================================================

WITH tabelas AS (

    SELECT t.ordem, t.nome, to_regclass('public.' || t.nome) AS oid

    FROM (
        VALUES
            (1, 'condominios'),
            (2, 'membros'),
            (3, 'equipamentos'),
            (4, 'chamados'),
            (5, 'chamado_atualizacoes'),
            (6, 'manutencoes')
    ) AS t (ordem, nome)
)

SELECT verificacao, resultado, esperado

FROM (

    -- 1. TABELAS E RLS

    SELECT
        10 + t.ordem AS ordem,
        'Tabela ' || t.nome AS verificacao,
        CASE
            WHEN t.oid IS NULL THEN 'NÃO EXISTE'
            WHEN c.relrowsecurity THEN 'existe · RLS ativo'
            ELSE 'existe · RLS DESATIVADO'
        END AS resultado,
        CASE
            WHEN t.nome = 'manutencoes'
                THEN 'tabela antiga: o ideal é NÃO EXISTE'
            ELSE 'existe · RLS ativo'
        END AS esperado
    FROM tabelas AS t
    LEFT JOIN pg_class AS c ON c.oid = t.oid

    -- 2. TABELA ANTIGA "manutencoes"

    UNION ALL

    SELECT
        20,
        'Registros na tabela antiga manutencoes',
        CASE
            WHEN to_regclass('public.manutencoes') IS NULL THEN '-'
            ELSE (xpath('/row/r/text()', query_to_xml(
                'SELECT count(*) AS r FROM public.manutencoes',
                false, true, '')))[1]::text
        END,
        'se maior que 0: decidir se os dados serão migrados'

    -- 3. ACESSO ANÔNIMO (sem login)

    UNION ALL

    SELECT
        30,
        'Tabelas acessíveis sem login (anon)',
        COALESCE((
            SELECT string_agg(c.relname, ', ' ORDER BY c.relname)
            FROM pg_class AS c
            WHERE c.relnamespace = 'public'::regnamespace
            AND c.relkind IN ('r', 'v', 'm', 'p')
            AND (
                has_table_privilege('anon', c.oid, 'SELECT')
                OR has_table_privilege('anon', c.oid, 'INSERT')
                OR has_table_privilege('anon', c.oid, 'UPDATE')
                OR has_table_privilege('anon', c.oid, 'DELETE')
            )
        ), 'nenhuma'),
        'nenhuma'

    -- 4. STATUS SÓ MUDA PELO HISTÓRICO

    UNION ALL

    SELECT
        40,
        'Usuário pode alterar chamados.status direto',
        CASE
            WHEN to_regclass('public.chamados') IS NULL THEN '-'
            WHEN has_column_privilege(
                'authenticated',
                to_regclass('public.chamados'),
                'status',
                'UPDATE'
            ) THEN 'SIM'
            ELSE 'não'
        END,
        'não'

    -- 5. POLÍTICAS E TRIGGERS

    UNION ALL

    SELECT
        50,
        'Políticas RLS por tabela',
        COALESCE((
            SELECT string_agg(tablename || ': ' || n, ', ' ORDER BY tablename)
            FROM (
                SELECT tablename, count(*) AS n
                FROM pg_policies
                WHERE schemaname = 'public'
                GROUP BY tablename
            ) AS p
        ), 'nenhuma'),
        'chamado_atualizacoes: 2, chamados: 3, condominios: 1, equipamentos: 3, membros: 1'

    UNION ALL

    SELECT
        51,
        'Triggers (automações)',
        (
            SELECT count(DISTINCT trigger_name)::text
            FROM information_schema.triggers
            WHERE trigger_schema = 'public'
        ),
        '5'

    UNION ALL

    SELECT
        52,
        'Regra de perfis (membros_perfil_check)',
        COALESCE((
            SELECT pg_get_constraintdef(oid)
            FROM pg_constraint
            WHERE conname = 'membros_perfil_check'
            LIMIT 1
        ), '-'),
        'contém administracao e NÃO contém sindico'

    -- 6. DADOS

    UNION ALL

    SELECT
        60,
        'Condomínios cadastrados',
        CASE
            WHEN to_regclass('public.condominios') IS NULL THEN '-'
            ELSE COALESCE((xpath('/row/r/text()', query_to_xml(
                'SELECT string_agg(nome, '' | '') AS r FROM public.condominios',
                false, true, '')))[1]::text, 'nenhum')
        END,
        'exatamente 1 (use este nome no 03)'

    UNION ALL

    SELECT
        61,
        'Perfis em membros',
        CASE
            WHEN to_regclass('public.membros') IS NULL THEN '-'
            ELSE COALESCE((xpath('/row/r/text()', query_to_xml(
                'SELECT string_agg(perfil || '': '' || n, '', '' ORDER BY perfil) AS r
                 FROM (SELECT perfil, count(*) AS n
                       FROM public.membros GROUP BY perfil) AS s',
                false, true, '')))[1]::text, 'nenhum')
        END,
        'antes do 02: sem sindico/oficial_manutencao'

    UNION ALL

    SELECT
        62,
        'Usuários com mais de 1 condomínio ativo',
        CASE
            WHEN to_regclass('public.membros') IS NULL THEN '-'
            ELSE (xpath('/row/r/text()', query_to_xml(
                'SELECT count(*) AS r FROM (
                     SELECT user_id FROM public.membros
                     WHERE ativo GROUP BY user_id
                     HAVING count(*) > 1) AS s',
                false, true, '')))[1]::text
        END,
        '0 (senão o login é bloqueado)'

    UNION ALL

    SELECT
        63,
        'Contas criadas em Authentication',
        COALESCE((
            SELECT string_agg(email, ', ' ORDER BY email)
            FROM auth.users
        ), 'nenhuma'),
        'as contas da equipe (use estes e-mails no 03)'

    UNION ALL

    SELECT
        64,
        'Equipamentos cadastrados',
        CASE
            WHEN to_regclass('public.equipamentos') IS NULL THEN '-'
            ELSE (xpath('/row/r/text()', query_to_xml(
                'SELECT count(*) AS r FROM public.equipamentos',
                false, true, '')))[1]::text
        END,
        '5 depois do 03'

) AS diagnostico

ORDER BY ordem;
